import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import assert from 'node:assert/strict';
import {request as memoryRequest} from '../test/http.mjs';
import {createPublisherApp} from '../src/publisher-app.mjs';
import { chromium } from '@playwright/test';
import { createApp } from '../src/app.mjs';
import { catalog, exportContent } from '../src/publisher.mjs';

const temporary=fs.mkdtempSync(path.join(os.tmpdir(),'workbench-browser-'));
const port=Number(process.env.QA_PORT || 14310);
const publisherPort=port+1;
const url=`http://127.0.0.1:${port}`;
const config={vault:path.resolve('example'),root:'wiki',attachmentRoots:['assets'],output:path.join(temporary,'content'),state:path.join(temporary,'state.json')};
config.include=catalog(config).map(n=>n.source);
exportContent(config);
const {app,store}=await createApp({database:path.join(temporary,'storage','qa.sqlite'),contentDir:config.output,publicUrl:url,adminUsername:'tester',adminPassword:'isolated-browser-test-password'});
store.importContent(config.output);
store.db.prepare("UPDATE articles SET published=1,access='public'").run();
const publishFile=path.join(temporary,'publish.json');
fs.writeFileSync(publishFile,JSON.stringify({...config,include:[]}));
const publisher=createPublisherApp({filename:publishFile,origin:`http://127.0.0.1:${publisherPort}`});
let browser;
try {
  browser=await chromium.launch({headless:true,...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE ? {executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE} : {})});
  const context=await browser.newContext({viewport:{width:1440,height:1080}});
  async function attach(context){
    await context.route('**/*',async route=>{
      const request=route.request();const target=new URL(request.url());
      const handler=target.port === String(publisherPort) ? publisher : target.port === String(port) ? app : null;
      if(!handler)return route.abort();
      const response=await memoryRequest(handler,request.url(),{method:request.method(),headers:await request.allHeaders(),body:request.postDataBuffer()});
      await route.fulfill({status:response.status,headers:Object.fromEntries(response.headers),body:Buffer.from(await response.arrayBuffer())});
    });
  }
  await attach(context);
  const page=await context.newPage();
  const errors=[];page.on('pageerror',error=>errors.push(error.message));
  const overflow=async()=>assert(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),'页面横向溢出：'+page.url());
  await page.goto(url);await page.locator('.note-card').first().waitFor();assert.equal(await page.locator('.note-card').count(),3);await overflow();
  fs.mkdirSync('.local',{recursive:true});await page.evaluate(()=>document.fonts.ready);await page.screenshot({path:'.local/qa-desktop.png',fullPage:true});
  await page.goto(url+'/login');await page.getByLabel('用户名',{exact:true}).fill('tester');await page.getByLabel('密码',{exact:true}).fill('isolated-browser-test-password');await page.getByRole('button',{name:'登录 →',exact:true}).click();await page.waitForURL(url+'/');
  await page.goto(url+'/admin');await page.locator('.article-row').first().waitFor();assert.equal(await page.locator('.article-row').count(),3);
  const row=page.locator('.article-row').first();await row.locator('[name=published]').uncheck();await row.getByRole('button',{name:'保存',exact:true}).click();await page.getByRole('status').filter({hasText:'已保存'}).waitFor();
  const guest=await browser.newContext();await attach(guest);const guestPage=await guest.newPage();await guestPage.goto(url+'/knowledge');assert.equal(await guestPage.locator('.note-card').count(),2);await guest.close();
  await row.locator('[name=published]').check();await row.getByRole('button',{name:'保存',exact:true}).click();
  await page.screenshot({path:'.local/qa-admin.png',fullPage:true});
  await page.goto(url+'/tools');await page.locator('[data-text-tool]').fill('你好 world');assert.equal(await page.locator('[data-char-count]').textContent(),'8');
  await page.locator('[data-json-tool]').fill('{"hello":"world"}');await page.locator('[data-format-json]').click();assert((await page.locator('[data-json-tool]').inputValue()).includes('\n'));
  await page.setViewportSize({width:390,height:844});
  for(const route of ['/','/knowledge','/tools','/admin','/about']){await page.goto(url+route);await overflow();}
  await page.goto(url);await page.evaluate(()=>document.fonts.ready);await page.screenshot({path:'.local/qa-mobile.png',fullPage:true});
  await page.setViewportSize({width:1440,height:1080});await page.goto(`http://127.0.0.1:${publisherPort}`);await page.locator('.publisher-file').first().waitFor();
  assert.equal(await page.locator('.publisher-file').count(),3);
  for(const group of await page.locator('.publisher-group>label input').all())await group.check();
  await page.getByRole('button',{name:'预览',exact:true}).first().click();await page.waitForFunction(()=>document.querySelector('[data-preview]').textContent.includes('wiki/'));
  await page.getByRole('button',{name:'保存选择并导出 →',exact:true}).click();await page.waitForFunction(()=>document.querySelector('[data-log]').textContent.includes('已导出 3 篇文章'));
  assert(fs.existsSync(path.join(config.output,'current.json')));await overflow();
  await page.screenshot({path:'.local/qa-publisher.png',fullPage:true});
  await page.goto(url+'/admin/source');await page.locator('[data-github-config]').waitFor();assert((await page.locator('[name=repository]').inputValue()).includes('Obsidian-Knowledge'));
  await page.goto(url+'/workspace');assert((await page.locator('h1').textContent()).includes('我的工作台'));
  assert.deepEqual(errors,[]);
  console.log('浏览器验证通过：数字花园、登录、后台展示、游客权限、GitHub 配置页面、工具箱与手机布局；本地兼容发布工具亦通过。');
} finally {
  if(browser)await browser.close();
  store.close();fs.rmSync(temporary,{recursive:true,force:true});
}
