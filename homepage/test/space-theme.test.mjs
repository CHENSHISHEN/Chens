import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createApp} from '../src/app.mjs';
import {request} from './http.mjs';

const TOPICS=[['practice','实践'],['start','开始'],['data','数据工程'],['ai','AI 与自动化'],['dev','开发工具'],['think','思考记录'],['misc','杂项']];
async function site(t,{articles=8}={}){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'space-theme-'));
  const {app,store}=await createApp({database:path.join(dir,'db.sqlite'),contentDir:dir,publicUrl:'http://localhost:4310',adminUsername:'owner',adminPassword:'space-theme-password'});
  t.after(()=>{store.close();fs.rmSync(dir,{recursive:true,force:true});});
  for(const [key,label] of TOPICS)store.db.prepare('INSERT OR IGNORE INTO topics(key,label) VALUES (?,?)').run(key,label);
  const insert=store.db.prepare("INSERT INTO articles(id,title,topic,body,tags,refs,active,published,access,kind,position,updated,provider,ready,summary) VALUES (?,?,?,?,?,'{}',1,1,'public',?,?,?,'snapshot',1,?)");
  for(let i=0;i<articles;i++){
    const topic=TOPICS[i%TOPICS.length][0];
    insert.run('n'+i,`文章标题${i}`,topic,'正文内容。'.repeat(120*(i+1)),JSON.stringify(['标签甲','标签乙','标签丙']),i%2?'blog':'knowledge',i,`2026-11-${String(10+i).padStart(2,'0')}T08:00:00Z`,`这是第${i}篇文章的摘要`);
  }
  const send=(url,{cookie}={})=>request(app,url,{headers:cookie?{Cookie:cookie}:{}});
  return {app,store,send};
}

test('首页：顶部导航、搜索与主题按钮、侧栏分类，精选与最近更新不重复',async t=>{
  const {send}=await site(t);
  const html=await(await send('/')).text();
  for(const marker of ['class="space-header"','class="desktop-nav"','data-search-trigger','id="theme-btn"','class="space-sidebar"','class="space-hero"','class="module-grid"','class="now-panel"','class="space-footer"'])
    assert(html.includes(marker),'缺少：'+marker);
  assert.equal(html.split('featured-post').length-1,2,'精选两篇');
  assert.equal(html.split('class="space-post').length-1,6,'精选 2 篇加最近 4 篇');
  for(let i=0;i<8;i++)assert(html.split(`>文章标题${i}<`).length-1<=1,`文章标题${i} 重复出现`);
  assert(html.includes('分钟阅读'));
});

test('侧栏最多显示 6 个主题，按文章数从多到少',async t=>{
  const {send}=await site(t,{articles:10});
  const html=await(await send('/')).text();
  const side=html.slice(html.indexOf('class="space-sidebar"'),html.indexOf('</aside>'));
  assert.equal(side.split('class="topic-dot').length-1,6);
  assert(side.includes('/knowledge?topic='));
});

test('主题由 Cookie 决定，缺省与非法值回退为深色',async t=>{
  const {send}=await site(t,{articles:1});
  assert((await(await send('/')).text()).includes('<html lang="zh-CN" data-theme="dark">'));
  assert((await(await send('/',{cookie:'theme=light'})).text()).includes('<html lang="zh-CN" data-theme="light">'));
  assert((await(await send('/',{cookie:'theme=evil" onload="x'})).text()).includes('data-theme="dark"'));
  assert((await(await send('/',{cookie:'theme=light'})).text()).includes('<meta name="color-scheme" content="light">'));
});

test('所有页面满足 CSP：没有内联样式、内联脚本和事件属性',async t=>{
  const {send}=await site(t,{articles:3});
  const pages=['/','/knowledge','/blog','/notes/n0','/login','/tools','/about','/projects','/missing-page'];
  for(const url of pages){
    const html=await(await send(url)).text();
    assert(!/\sstyle=/i.test(html),`${url} 含内联 style`);
    assert(!/<script(?![^>]*\ssrc=)[^>]*>/i.test(html),`${url} 含内联脚本`);
    assert(!/\son[a-z]+=/i.test(html),`${url} 含事件属性`);
  }
});

test('列表数据带正文长度，用于阅读时长；按分类统计篇数',async t=>{
  const {store}=await site(t,{articles:4});
  const page=store.articlePage(null,{pageSize:4});
  assert(page.items.every(a=>Number.isInteger(a.chars)&&a.chars>0),'items 应含 chars');
  assert.deepEqual(store.kindCounts(null),{blog:2,knowledge:2});
});

test('后台页面使用同一套新外壳并保留退出按钮',async t=>{
  const {app}=await site(t,{articles:1});
  const login=await request(app,'/api/login',{method:'POST',headers:{Origin:'http://localhost:4310','Content-Type':'application/json'},body:JSON.stringify({username:'owner',password:'space-theme-password'})});
  assert.equal(login.status,200);const cookie=login.headers.get('set-cookie').split(';')[0];
  const html=await(await request(app,'/admin',{headers:{Cookie:cookie}})).text();
  assert(html.includes('class="space-header"')&&html.includes('data-logout')&&html.includes('/admin'));
  assert(html.includes('noindex'),'后台保持 noindex');
});
