import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import assert from 'node:assert/strict';
import {request as memoryRequest} from '../test/http.mjs';
import {createPublisherApp} from '../src/publisher-app.mjs';
import { chromium } from '@playwright/test';
import { createApp } from '../src/app.mjs';
import { catalog, exportContent } from '../src/publisher.mjs';
import { sourceKey } from '../src/github-source.mjs';
import { hash } from '../src/common.mjs';

const temporary=fs.mkdtempSync(path.join(os.tmpdir(),'workbench-browser-'));
const port=Number(process.env.QA_PORT || 14310);
const publisherPort=port+1;
const url=`http://127.0.0.1:${port}`;
const config={vault:path.resolve('example'),root:'wiki',attachmentRoots:['assets'],output:path.join(temporary,'content'),state:path.join(temporary,'state.json')};
config.include=catalog(config).map(n=>n.source);
exportContent(config);
const {app,store,github,jobs,projects}=await createApp({database:path.join(temporary,'storage','qa.sqlite'),contentDir:config.output,publicUrl:url,adminUsername:'tester',adminPassword:'isolated-browser-test-password',githubFetch:async()=>{throw new Error('Browser fixtures must never contact GitHub');},projectsOwner:'fixture',projectsFetch:async()=>new Response(JSON.stringify(Array.from({length:25},(_,i)=>({id:i+1,name:`public-project-${i}`,owner:{login:'fixture'},private:false,description:'公开项目与中文简介',language:'JavaScript',stargazers_count:i,forks_count:2,pushed_at:new Date(Date.UTC(2026,0,i+1)).toISOString()}))))});
store.importContent(config.output);
store.db.prepare("UPDATE articles SET published=1,access='public',kind='blog'").run();
// 复制按钮与选中样式的正文夹具：外层文章带一个 bash 代码块并嵌入另一篇带代码块的文章（内容均为固定假值）。
const copyNote=store.db.prepare('SELECT id FROM articles WHERE title=?').get('示例｜让文章更新直接生效').id;
const copyBody=['外层说明，附一段命令。','','```bash','modprobe tcp_bbr   # 加载模块','sysctl -w net.ipv4.tcp_congestion_control=bbr','```','','## 部署步骤','','按大纲继续。','','![[知识如何连接#从一个问题出发]]'].join('\n');
const copyCode='modprobe tcp_bbr   # 加载模块\nsysctl -w net.ipv4.tcp_congestion_control=bbr\n';
store.db.prepare('UPDATE articles SET body=?,summary=? WHERE id=?').run(copyBody,'外层说明，附一段命令。',copyNote);
store.db.prepare("UPDATE articles SET body=? WHERE title='示例｜知识如何连接'").run('## 从一个问题出发\n\n嵌入的文章里也有代码块：\n\n```bash\ncat > /etc/sysctl.d/99-bbr.conf <<EOF\nnet.ipv4.tcp_congestion_control = bbr\nEOF\n```\n');
const publishFile=path.join(temporary,'publish.json');
fs.writeFileSync(publishFile,JSON.stringify({...config,include:[]}));
const publisher=createPublisherApp({filename:publishFile,origin:`http://127.0.0.1:${publisherPort}`});
const errors=[];const fontRequests=[];
let browser;
try {
  browser=await chromium.launch({headless:true,...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE ? {executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE} : {})});
  const context=await browser.newContext({viewport:{width:1440,height:1080}});
  async function attach(context){
    context.on('page',page=>{page.on('pageerror',error=>errors.push(error.message));page.on('request',request=>{if(new URL(request.url()).pathname.startsWith('/fonts/'))fontRequests.push(request.url());});});
    await context.route('**/*',async route=>{
      const request=route.request();const target=new URL(request.url());
      const handler=target.port === String(publisherPort) ? publisher : target.port === String(port) ? app : null;
      if(!handler)return route.abort();
      const response=await memoryRequest(handler,request.url(),{method:request.method(),headers:await request.allHeaders(),body:request.postDataBuffer()});
      try{await route.fulfill({status:response.status,headers:Object.fromEntries(response.headers),body:Buffer.from(await response.arrayBuffer())});}
      catch(error){if(!/Route is already handled|Target page, context or browser has been closed/.test(error.message))throw error;}
    });
  }
  await attach(context);
  // 灯箱夹具：一张 1200×900 的合成图（现截图得到，内容是固定文字）挂到「欢迎来到数字花园」末尾，走和真实附件一样的 /media 路由。
  const fixturePage=await context.newPage();await fixturePage.setViewportSize({width:1200,height:900});
  await fixturePage.setContent('<body style="margin:0;height:900px;background:#3a2f55;color:#eee;font:48px system-ui;display:grid;place-items:center">灯箱夹具 1200 × 900</body>');
  const fixturePng=await fixturePage.screenshot();await fixturePage.close();
  const lightboxArticle=store.article(store.db.prepare('SELECT id FROM articles WHERE title=?').get('示例｜欢迎来到数字花园').id);
  const lightboxAsset=hash(fixturePng);
  store.db.prepare('INSERT INTO assets(id,name,mime,bytes,width,height) VALUES (?,?,?,?,?,?)').run(lightboxAsset,'lightbox-fixture.png','image/png',fixturePng,1200,900);
  store.db.prepare('INSERT INTO article_assets VALUES (?,?)').run(lightboxArticle.id,lightboxAsset);
  store.db.prepare('UPDATE articles SET body=?,refs=? WHERE id=?').run(lightboxArticle.body+'\n\n![[lightbox-fixture.png]]\n',JSON.stringify({...lightboxArticle.refs,'lightbox-fixture.png':{kind:'asset',id:lightboxAsset}}),lightboxArticle.id);
  const page=await context.newPage();
  const overflow=async()=>assert(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),'页面横向溢出：'+page.url());
  // 页头标志：c_ 由内联 SVG 绘制，每条笔画都要完整落在方框内（距边框内沿 ≥ 2px），桌面与手机视口各量一次。
  const brandInkWithinBox=async label=>{
    const ink=await page.evaluate(() => {
      const mark=document.querySelector('.space-brand .brand-mark');
      const box=mark.getBoundingClientRect();
      const border=parseFloat(getComputedStyle(mark).borderLeftWidth)||0;
      return {box:{left:box.left,top:box.top,right:box.right,bottom:box.bottom},border,paths:[...mark.querySelectorAll('svg path')].map(path => {
        const b=path.getBBox();const m=path.getScreenCTM();const half=Number(path.getAttribute('stroke-width'))/2;
        return {left:m.e+b.x*m.a-half*m.a,right:m.e+(b.x+b.width)*m.a+half*m.a,top:m.f+b.y*m.d-half*m.d,bottom:m.f+(b.y+b.height)*m.d+half*m.d};
      })};
    });
    assert(ink.paths.length===2,'页头标志由两条笔画路径绘制（'+label+'）');
    for(const path of ink.paths)assert(path.left>=ink.box.left+ink.border+2&&path.right<=ink.box.right-ink.border-2&&path.top>=ink.box.top+ink.border+2&&path.bottom<=ink.box.bottom-ink.border-2,label+'视口下标志笔画完整落在方框内（距边框内沿 ≥ 2px）：'+JSON.stringify(path));
  };
  await page.goto(url);await page.locator('.space-post').first().waitFor();assert.equal(await page.locator('.space-post').count(),3);await overflow();await brandInkWithinBox('桌面');
  fs.mkdirSync('.local',{recursive:true});await page.evaluate(()=>document.fonts.ready);await page.screenshot({path:'.local/qa-desktop.png',fullPage:true});
  // 文章代码块复制按钮：前端注入、复制原文、键盘可用、失败有提示；390 宽不溢出、按钮不压代码也不跟着滚走。
  await page.goto(url+'/notes/'+copyNote);await page.locator('.prose').waitFor();await overflow();
  assert.equal(await page.locator('.prose pre').count(),2,'外层与嵌入文章的代码块都渲染');
  assert.equal(await page.locator('.code-copy').count(),2,'每个代码块都有复制按钮');
  assert.equal(await page.locator('.code-copy').first().getAttribute('aria-label'),'复制代码');
  const selection=await page.evaluate(() => {
    const pair=el=>{const s=getComputedStyle(el,'::selection');return s.backgroundColor+'/'+s.color;};
    return {paragraph:pair(document.querySelector('.prose p')),code:pair(document.querySelector('.prose pre code')),highlight:pair(document.querySelector('.prose [class*=hljs]')),input:pair(document.querySelector('[data-search-input]'))};
  });
  for(const [part,value] of Object.entries(selection))assert.equal(value,'rgb(234, 180, 100)/rgb(17, 18, 24)',`${part} 选中样式为琥珀黄底深色字`);
  await context.grantPermissions(['clipboard-read','clipboard-write'],{origin:url});
  const copyButton=page.locator('.code-copy').first();
  await copyButton.click();await page.waitForFunction(() => document.querySelector('.code-copy').textContent==='已复制');
  assert.equal(await page.evaluate(code => navigator.clipboard.readText().then(text => text===code),copyCode),true,'复制的内容等于代码原文');
  await page.getByRole('status').filter({hasText:'已复制'}).waitFor();
  await page.waitForFunction(() => document.querySelector('.code-copy').textContent==='复制',null,{timeout:3000});
  await page.evaluate(() => document.querySelector('.back').focus());
  let reached=false;for(let i=0;i<40&&!reached;i++){await page.keyboard.press('Tab');reached=await page.evaluate(() => document.activeElement?.classList.contains('code-copy'));}
  assert(reached,'复制按钮可经 Tab 聚焦');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.querySelector('.code-copy').textContent==='已复制');
  assert.equal(await page.evaluate(code => navigator.clipboard.readText().then(text => text===code),copyCode),true,'回车触发复制');
  await page.waitForFunction(() => document.querySelector('.code-copy').textContent==='复制',null,{timeout:3000});
  await page.evaluate(() => Object.defineProperty(navigator,'clipboard',{configurable:true,get:() => undefined}));
  await copyButton.click();await page.getByRole('status').filter({hasText:'复制失败'}).waitFor();
  assert.equal(await copyButton.textContent(),'复制','复制失败时不显示已复制，改为可见提示');
  await page.setViewportSize({width:390,height:844});
  await page.goto(url+'/notes/'+copyNote);await overflow();await brandInkWithinBox('390 手机');
  assert(await page.evaluate(() => {
    const pre=[...document.querySelectorAll('.prose pre')].find(n => n.textContent.includes('modprobe'));
    const rect=pre.parentElement.querySelector('.code-copy').getBoundingClientRect();
    const line=document.createRange();line.selectNodeContents(document.createTreeWalker(pre.querySelector('code'),NodeFilter.SHOW_TEXT).nextNode());
    const lineRect=line.getBoundingClientRect();
    return rect.bottom<=lineRect.top||rect.top>=lineRect.bottom||rect.left>=lineRect.right||rect.right<=lineRect.left;
  }),'390 宽下复制按钮不遮住代码第一行');
  const buttonBox=await copyButton.boundingBox();
  await page.locator('.prose pre').first().evaluate(n => { n.scrollLeft=n.scrollWidth; });
  const scrolledBox=await copyButton.boundingBox();
  assert(Math.abs(scrolledBox.x-buttonBox.x)<0.5&&Math.abs(scrolledBox.y-buttonBox.y)<0.5,'代码横向滚动时复制按钮不跟着滚走');
  // 窄屏大纲：默认收成一行折叠条（与正文同宽对齐），点开是同款细线列表；点某一节先收起再跳转。
  const narrowToc=await page.evaluate(() => {
    const toc=document.querySelector('[data-reading-toc]');
    const rect=toc.getBoundingClientRect();
    const article=document.querySelector('.reading').getBoundingClientRect();
    return {open:toc.open,tabIndex:toc.querySelector('summary').tabIndex,width:rect.width,left:rect.left,articleLeft:article.left,articleWidth:article.width,lineWidth:getComputedStyle(toc.querySelector('.toc-list'),'::before').width};
  });
  assert(narrowToc.open===false&&narrowToc.tabIndex===0,'窄屏大纲默认收起且表头可键盘开合');
  assert(Math.abs(narrowToc.width-narrowToc.articleWidth)<0.5&&Math.abs(narrowToc.left-narrowToc.articleLeft)<0.5,'窄屏折叠条与正文同宽对齐（width='+narrowToc.width.toFixed(0)+' vs 正文 '+narrowToc.articleWidth.toFixed(0)+'）');
  assert(narrowToc.lineWidth==='1px','窄屏展开后同样是细线列表');
  await page.click('.reading-toc summary');
  assert(await page.evaluate(()=>document.querySelector('[data-reading-toc]').open),'点「大纲」展开细线列表');
  await page.click('.toc-list a');
  await page.waitForTimeout(1500);
  assert(await page.evaluate(()=>!document.querySelector('[data-reading-toc]').open),'点某一节后目录收起');
  const narrowHeadingTop=await page.evaluate(()=>document.querySelector('.prose > h2[id]').getBoundingClientRect().top);
  assert(narrowHeadingTop>=78,'收起后落点不被固定页头盖住（top='+narrowHeadingTop.toFixed(0)+'）');
  await page.setViewportSize({width:1440,height:1080});
  // ===== 文章图片灯箱：点图片本身不关，点暗区和最外圈留白都关；拖完松手不关，拖完再点照常关；工具条（含控件之间的底色）和 ✕ 不算「图片以外」。
  // 鼠标一轮、手机触摸一轮（CDP：touchStart/touchMove 列出全部手指，touchEnd 带空数组 = 全部松开）；键盘在鼠标轮后面测。
  const lbShown=pg=>pg.evaluate(()=>!document.querySelector('.img-lightbox').hidden);
  const lbPct=pg=>pg.locator('.lb-pct').textContent();
  const lbView=pg=>pg.evaluate(()=>['--lb-scale','--lb-x','--lb-y'].map(k=>document.querySelector('.lb-img').style.getPropertyValue(k)).join(' '));
  // 各区域的整数坐标，都按实测矩形算：图片取舞台内可见部分的中心，暗区取舞台内图片外的中心（桌面在左右、手机在上下）
  const lbPoints=pg=>pg.evaluate(()=>{const r=s=>document.querySelector(s).getBoundingClientRect(),mid=(a,b)=>Math.round((a+b)/2),box=r('.img-lightbox'),stage=r('.lb-stage'),img=r('.lb-img'),bar=r('.lb-bar'),center=s=>{const q=r(s);return [mid(q.left,q.right),mid(q.top,q.bottom)];};return {image:[mid(Math.max(stage.left,img.left),Math.min(stage.right,img.right)),mid(Math.max(stage.top,img.top),Math.min(stage.bottom,img.bottom))],dark:img.left-stage.left>=12?[mid(stage.left,img.left),mid(stage.top,stage.bottom)]:[mid(stage.left,stage.right),mid(stage.top,img.top)],pad:[mid(box.left,stage.left),mid(stage.top,stage.bottom)],padTop:[mid(stage.left,stage.right),mid(box.top,stage.top)],padBottom:[mid(box.left,bar.left),mid(stage.bottom,box.bottom)],bar:[Math.round(bar.left+5),mid(bar.top,bar.bottom)],close:center('.lb-close'),plus:center('[data-lb="in"]'),pixel:center('[data-lb="pixel"]'),fit:center('[data-lb="fit"]')};});
  // input：open 打开灯箱；click(p) 点一下；move(p,d) 按住横向移动 d 像素再松开
  async function checkLightbox(pg,input,label){
    await pg.goto(url+'/notes/'+lightboxArticle.id);await pg.locator('.prose .img-zoom').waitFor();
    assert.equal(await pg.locator('.prose .img-zoom').count(),1,label+'正文图片包成放大按钮');
    const open=async()=>{if(await lbShown(pg))return;await input.open();await pg.waitForSelector('.img-lightbox:not([hidden])');await pg.waitForFunction(()=>{const i=document.querySelector('.lb-img');return i.naturalWidth&&!i.classList.contains('lb-loading');});};
    await open();const p=await lbPoints(pg),fit=await lbPct(pg),view=await lbView(pg);
    await input.click(p.image);assert(await lbShown(pg),label+'点图片本身不关闭');assert.equal(await lbView(pg),view,label+'点图片后缩放和位置不变');
    await input.move(p.image,1);assert(await lbShown(pg),label+'按住图片移动 1px 松开不关闭');
    await input.move(p.image,120);assert(await lbShown(pg),label+'按住图片拖 120px 松开不关闭');
    await input.click(p.dark);assert(!await lbShown(pg),label+'拖完再点暗区照常关闭');
    await open();await input.click(p.dark);assert(!await lbShown(pg),label+'点暗区关闭');
    for(const[name,point]of[['左',p.pad],['顶',p.padTop],['底部工具条左侧',p.padBottom]]){await open();await input.click(point);assert(!await lbShown(pg),label+'点外圈留白（'+name+'）关闭');}
    await open();await input.click(p.pixel);assert(await lbShown(pg),label+'点「1:1」放大不关闭');await input.click(p.pad);assert(!await lbShown(pg),label+'图片放大到超出舞台后，点外圈留白照样关闭');
    await open();await input.click(p.bar);assert(await lbShown(pg),label+'点工具条控件之间的底色不关闭');
    const before=await lbPct(pg);await input.click(p.plus);assert(await lbShown(pg)&&parseInt(await lbPct(pg))>parseInt(before),label+'点工具条「+」放大且不关闭');
    await input.click(p.pixel);await input.click(p.fit);assert(await lbShown(pg)&&await lbPct(pg)===fit,label+'点「1:1」「适应」各管各的，不关闭');
    if(input.extra)await input.extra(open,p);
    await open();await pg.evaluate(()=>{window.__lbFocus=0;document.querySelector('.prose .img-zoom').addEventListener('focus',()=>window.__lbFocus++);});
    await input.click(p.close);assert(!await lbShown(pg),label+'点右上角 ✕ 关闭');assert.equal(await pg.evaluate(()=>window.__lbFocus),1,label+'点 ✕ 只关闭一次');
  }
  await checkLightbox(page,{open:()=>page.locator('.prose .img-zoom').click(),click:p=>page.mouse.click(...p),move:async(p,d)=>{await page.mouse.move(...p);await page.mouse.down();await page.mouse.move(p[0]+d,p[1],{steps:Math.min(d,12)});await page.mouse.up();}},'桌面：');
  // 键盘：放大按钮上回车打开，焦点落在 ✕；Tab 依次到四个控件，控件上回车、空格生效且不关闭；Esc 关闭；✕ 上空格关闭且只一次。
  await page.locator('.prose .img-zoom').focus();await page.keyboard.press('Enter');await page.waitForSelector('.img-lightbox:not([hidden])');
  assert.equal(await page.evaluate(()=>document.activeElement.className),'lb-close','回车打开灯箱后焦点在 ✕');
  const tabbed=[];for(let i=0;i<4;i++){await page.keyboard.press('Tab');tabbed.push(await page.evaluate(()=>document.activeElement.dataset.lb||''));}
  assert.deepEqual(tabbed,['out','in','pixel','fit'],'Tab 依次到工具条的 −、+、1:1、适应');
  await page.focus('[data-lb="in"]');const start=await lbPct(page);await page.keyboard.press('Enter');const enter=await lbPct(page);await page.keyboard.press('Space');const space=await lbPct(page);
  assert(await lbShown(page)&&enter!==start&&space!==enter,'控件上回车、空格都生效且不关闭（'+start+'→'+enter+'→'+space+'）');
  await page.keyboard.press('Escape');assert(!await lbShown(page),'Esc 关闭');
  await page.locator('.prose .img-zoom').focus();await page.keyboard.press('Space');await page.waitForSelector('.img-lightbox:not([hidden])');
  await page.evaluate(()=>{window.__lbKeyFocus=0;document.querySelector('.prose .img-zoom').addEventListener('focus',()=>window.__lbKeyFocus++);});
  await page.keyboard.press('Space');assert(!await lbShown(page)&&await page.evaluate(()=>window.__lbKeyFocus)===1,'✕ 上按空格关闭且只关闭一次');
  const touch=await browser.newContext({viewport:{width:390,height:844},hasTouch:true,isMobile:true});await attach(touch);const touchPage=await touch.newPage();
  const cdp=await touch.newCDPSession(touchPage);
  const send=(type,touchPoints)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints});
  const tap=async p=>{await send('touchStart',[{id:1,x:p[0],y:p[1]}]);await send('touchEnd',[]);};
  const drag=async(p,d)=>{await send('touchStart',[{id:1,x:p[0],y:p[1]}]);for(let i=1;i<=d;i++)await send('touchMove',[{id:1,x:p[0]+i,y:p[1]}]);await send('touchEnd',[]);};
  // 触摸拖完、捏完没有 click，「拖动过」的标记会留到下一次按下；之后点不经过舞台的外圈留白也要照常关闭
  const afterGesture=async(open,p)=>{await open();const c=p.image;await send('touchStart',[{id:1,x:c[0]-40,y:c[1]},{id:2,x:c[0]+40,y:c[1]}]);for(let i=1;i<=10;i++)await send('touchMove',[{id:1,x:c[0]-40-5*i,y:c[1]},{id:2,x:c[0]+40+5*i,y:c[1]}]);await send('touchEnd',[]);assert(await lbShown(touchPage),'手机：双指捏合不关闭');await tap(p.pad);assert(!await lbShown(touchPage),'手机：捏完再点外圈留白照常关闭');await open();await drag(p.image,120);await tap(p.pad);assert(!await lbShown(touchPage),'手机：拖完再点外圈留白照常关闭');};
  await checkLightbox(touchPage,{open:()=>touchPage.locator('.prose .img-zoom').tap(),click:tap,move:drag,extra:afterGesture},'手机：');
  await touchPage.close();await touch.close();
  // 文章大纲：只列文章自己的标题（嵌入文章的标题不算），点击定位不被页头盖住，滚动高亮当前小节。
  await page.goto(url+'/notes/'+copyNote);await page.locator('.prose').waitFor();
  assert.equal(await page.locator('.toc-list a').count(),1,'大纲只含文章自己的标题');
  assert.equal(await page.locator('.toc-list a').first().getAttribute('href'),'#'+encodeURIComponent('部署步骤'));
  assert.equal(await page.locator('.toc-list a:has-text("从一个问题出发")').count(),0,'嵌入文章的标题不进大纲');
  await page.click('.toc-list a');
  await page.waitForTimeout(900);
  const headingTop=await page.evaluate(()=>document.querySelector('.prose > h2[id]').getBoundingClientRect().top);
  assert(headingTop>=78,'点击大纲后标题不被固定页头盖住（top='+headingTop.toFixed(0)+'）');
  assert(await page.evaluate(()=>document.querySelector('.toc-list a.toc-current')!==null),'滚动后大纲高亮当前小节');
  // 宽屏细线目录：192px 窄列 + 48px 间距、无面板边框底色、1px 细竖线、表头不是开关、当前位置带琥珀色标记。
  const wideToc=await page.evaluate(() => {
    const toc=document.querySelector('[data-reading-toc]');
    const list=toc.querySelector('.toc-list');
    const tocRect=toc.getBoundingClientRect();
    const article=document.querySelector('.reading').getBoundingClientRect();
    const marker=getComputedStyle(document.querySelector('.toc-list a.toc-current'),'::before');
    return {width:tocRect.width,gap:article.left-tocRect.right,sticky:getComputedStyle(toc).position,summaryBorder:getComputedStyle(toc.querySelector('summary')).borderTopWidth,tabIndex:toc.querySelector('summary').tabIndex,listBorder:getComputedStyle(list).borderTopWidth,listBackground:getComputedStyle(list).backgroundColor,lineWidth:getComputedStyle(list,'::before').width,markerOpacity:marker.opacity,markerColor:marker.backgroundColor,articleWidth:article.width};
  });
  assert(Math.abs(wideToc.width-192)<0.5&&Math.abs(wideToc.gap-24)<0.5,'宽屏大纲是 192px 窄列、与正文间隔 24px（width='+wideToc.width.toFixed(0)+' gap='+wideToc.gap.toFixed(0)+'）');
  assert(wideToc.articleWidth>800,'宽屏正文吃满余量、不再固定 800px（实测 '+wideToc.articleWidth.toFixed(0)+'）');
  assert(wideToc.sticky==='sticky','宽屏大纲列粘性停留');
  assert(wideToc.summaryBorder==='0px'&&wideToc.listBorder==='0px'&&wideToc.listBackground==='rgba(0, 0, 0, 0)','宽屏大纲没有面板边框和底色');
  assert(wideToc.lineWidth==='1px','宽屏目录是一条 1px 细竖线');
  assert.equal(wideToc.tabIndex,-1,'宽屏表头不是可聚焦的开关');
  assert(wideToc.markerOpacity==='1'&&wideToc.markerColor==='rgb(234, 180, 100)','当前位置带琥珀色标记');
  // 宽屏布局矩阵（bug 第 11 条）：左间距/目录宽/目录→正文间距/正文宽，在三个典型宽度下实测；1360 以下回到居中 800。
  const EXPECT={1660:[54,192,24,874],1920:[54,192,24,874],1366:[48,192,24,816]};
  for(const [w,h] of Object.keys(EXPECT).map(Number).map(w=>[w,w===1366?768:900])){
    await page.setViewportSize({width:w,height:h});await page.evaluate(()=>scrollTo(0,0));await page.waitForTimeout(120);
    const m=await page.evaluate(()=>{const g=s=>document.querySelector(s).getBoundingClientRect();const toc=g('.reading-toc'),rd=g('.reading'),sb=g('.space-sidebar');return [Math.round(toc.left-sb.right),Math.round(toc.width),Math.round(rd.left-toc.right),Math.round(rd.width)]});
    assert(JSON.stringify(m)===JSON.stringify(EXPECT[w]),'宽屏 '+w+' 布局是 左'+EXPECT[w][0]+'/目录'+EXPECT[w][1]+'/间距'+EXPECT[w][2]+'/正文'+EXPECT[w][3]+'（实测 '+m.join('/')+'）');
  }
  await page.goto(url+'/login');const pageLogin=page.locator('.auth [data-login]');await pageLogin.getByLabel('用户名',{exact:true}).fill('tester');await pageLogin.getByLabel('密码',{exact:true}).fill('isolated-browser-test-password');await pageLogin.getByRole('button',{name:'登录 →',exact:true}).click();await page.waitForURL(url+'/');
  await page.goto(url+'/admin');await page.locator('.article-row').first().waitFor();assert.equal(await page.locator('.article-row').count(),3);
  const row=page.locator('.article-row').first();await row.locator('[name=published]').uncheck();await row.getByRole('button',{name:'保存',exact:true}).click();await page.getByRole('status').filter({hasText:'已保存'}).waitFor();
  const guest=await browser.newContext();await attach(guest);const guestPage=await guest.newPage();await guestPage.goto(url+'/blog');assert.equal(await guestPage.locator('.space-post').count(),2);
  // 登录浮窗：当前页弹出、地址不变；密码错误提示留在浮窗；ESC 收起后仍停留在当前页。
  const guestUrl=guestPage.url();
  await guestPage.click('.header-login');
  assert(await guestPage.locator('[data-login-modal]').isVisible(),'登录入口在当前页打开浮窗');
  assert.equal(guestPage.url(),guestUrl,'浮窗打开不改变地址');
  assert.equal(await guestPage.evaluate(()=>document.activeElement?.name),'username','打开浮窗后焦点落在用户名输入框');
  await guestPage.fill('[data-login-modal] input[name=username]','tester');
  await guestPage.fill('[data-login-modal] input[name=password]','wrong-password-value');
  await guestPage.click('[data-login-modal] .button');
  await guestPage.locator('[data-login-modal] .form-message').filter({hasText:/.+/}).waitFor();
  assert((await guestPage.locator('[data-login-modal] .form-message').textContent()).includes('用户名或密码不正确'),'失败提示显示在浮窗里');
  assert(await guestPage.locator('[data-login-modal]').isVisible(),'登录失败后浮窗保持打开');
  await guestPage.keyboard.press('Escape');
  assert(await guestPage.locator('[data-login-modal]').isHidden(),'ESC 收起浮窗');
  assert.equal(guestPage.url(),guestUrl,'收起浮窗后仍停留在当前页面');
  // 手机：菜单里的登录先收起菜单再开浮窗。
  await guestPage.setViewportSize({width:390,height:844});
  await guestPage.click('.mobile-menu-toggle');
  await guestPage.click('.mobile-auth');
  assert(await guestPage.locator('[data-login-modal]').isVisible(),'手机菜单登录打开浮窗');
  assert(await guestPage.locator('.space-mobile-nav').isHidden(),'打开浮窗前先收起手机菜单');
  await guestPage.keyboard.press('Escape');
  // 知识库栏只有管理员可见：游客访问 /knowledge（含筛选参数）得到「无权访问」页，页内登录按钮直接打开浮窗。
  const denied=await guestPage.goto(url+'/knowledge?topic=x&page=2');
  assert.equal(denied.status(),403,'游客访问知识库栏返回 403');
  assert((await guestPage.locator('.forbidden-page h1').textContent()).includes('只对主人开放'),'无权访问页点明只对主人开放');
  assert((await guestPage.locator('.forbidden-page').innerText()).includes('私人数据底座'),'无权访问页说明知识库是私人数据底座');
  assert(await guestPage.evaluate(()=>document.querySelector('.forbidden-art svg .forbidden-lock')!==null),'守门花园 SVG 动画存在');
  assert.equal(await guestPage.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true,'无权访问页 390 宽不横向溢出');
  assert.equal(await guestPage.locator('.forbidden-page [data-login-trigger]').count(),1,'游客版带登录按钮');
  await guestPage.click('.forbidden-page [data-login-trigger]');
  assert(await guestPage.locator('[data-login-modal]').isVisible(),'无权访问页的登录按钮打开当前页浮窗');
  assert.ok(guestPage.url().startsWith(url+'/knowledge'),'从无权访问页打开浮窗不跳转');
  await guestPage.keyboard.press('Escape');
  assert(await guestPage.locator('[data-login-modal]').isHidden(),'ESC 收起浮窗');
  await guestPage.close();await guest.close();
  await row.locator('[name=published]').check();
  const restored=page.waitForResponse(response=>response.request().method()==='PATCH'&&new URL(response.url()).pathname.startsWith('/api/admin/articles/')&&response.status()===200);
  await row.getByRole('button',{name:'保存',exact:true}).click();await restored;
  await page.screenshot({path:'.local/qa-admin.png',fullPage:true});
  // ===== 工具箱：图标墙就地打开、hash 地址、键盘操作；四个面板的端到端（含按需加载的模型工具与 SheetJS）。
  // 词库与 PDManer 文件用 SheetJS 现做的假数据（与单元测试同款），全部在本机，不上传。
  const {utils:xlsxUtils,write:xlsxWrite}=await import('../public/model-tools/vendor/xlsx/xlsx.mjs');
  const dictWb=xlsxUtils.book_new();
  xlsxUtils.book_append_sheet(dictWb,xlsxUtils.aoa_to_sheet([['演示词库']]),'1-说明');
  xlsxUtils.book_append_sheet(dictWb,xlsxUtils.aoa_to_sheet([['版本','演示词库'],['源字段名','','常用词英文','','期望英文名'],['客户','','customer','','customer'],['订单金额','','','','od_amt']]),'2-main');
  xlsxUtils.book_append_sheet(dictWb,xlsxUtils.aoa_to_sheet([['常用词','常用词英文'],['客户','customer'],['订单','order']]),'3-常用词库');
  xlsxUtils.book_append_sheet(dictWb,xlsxUtils.aoa_to_sheet([['词根','简称','全称','参考缩写','参考全称'],['金额','amt','amount','amt','amount'],['日期','dt','date','dt','date'],['订单','od','order','','']]),'4-词根库');
  const dictPath=path.join(temporary,'演示词库.xlsm');
  fs.writeFileSync(dictPath,Buffer.from(xlsxWrite(dictWb,{type:'array',bookType:'xlsm'})));
  const demoDdl="CREATE TABLE ods.demo_order_detail (\n  pk_order_detail_id STRING COMMENT '订单明细ID,主键',\n  sk_user_id BIGINT COMMENT '用户ID',\n  sk_product_id BIGINT COMMENT '商品ID',\n  order_amount DECIMAL(12,2) COMMENT '订单金额,元',\n  pay_time TIMESTAMP COMMENT '支付时间',\n  order_status TINYINT COMMENT '状态,1-待支付,2-已支付'\n) COMMENT '订单明细表';";
  const pdmaPath=path.join(temporary,'demo_order_detail.pdma.json');
  fs.writeFileSync(pdmaPath,JSON.stringify({name:'演示项目',entities:[],refs:[],diagrams:[],images:[],dataTypeMapping:{mappings:{}}}));
  const toolsCell=(row,col)=>page.locator('[data-field-table] tbody tr').nth(row).locator('td').nth(col).innerText();

  await page.goto(url+'/tools');
  await page.locator('[data-tools-wall]').waitFor();
  assert.equal(await page.locator('[data-tool-tile]').count(),4,'图标墙有四个工具');
  assert.equal(await page.locator('[data-cat-chip][aria-pressed="true"]').getAttribute('data-cat-chip'),'all','默认全部分类');
  await overflow();
  // 文本统计：点瓦片就地打开（面板在页面里，不重载），统计行为保持原样。
  await page.click('[data-tool-tile="text"]');
  assert.equal(new URL(page.url()).hash,'#tool=text','打开工具写入 hash 地址');
  assert.equal(await page.evaluate(()=>document.activeElement===document.querySelector('[data-stage-title]')),true,'打开后焦点落在工具标题');
  assert.equal(await page.locator('[data-tools-wall]').isHidden(),true,'图标墙收起');
  await page.locator('[data-text-tool]').fill('你好 world');assert.equal(await page.locator('[data-char-count]').textContent(),'8');
  // 返回图标墙（从墙里点开的工具）：history.back() 退回墙上那条记录——不新增历史、焦点回到来源瓦片，
  // 之后浏览器后退直接离开工具箱页，而不是回到工具。
  // 最坏情况先测：同一个事件循环里连点两下返回，popstate 还没到——第二次点击必须被忽略，只退一步。
  const depthAtTool=await page.evaluate(()=>history.length);
  await page.evaluate(()=>{const b=document.querySelector('[data-tools-back]');b.click();b.click();});
  await page.waitForFunction(()=>!document.querySelector('[data-tools-wall]').hidden);
  assert.equal(new URL(page.url()).pathname.endsWith('/tools'),true,'连点两下返回仍停在工具箱页');
  assert.equal(new URL(page.url()).hash,'','连点两下返回后 hash 清空');
  assert.equal(await page.evaluate(()=>history.length),depthAtTool,'连点两下只退一步：history.length 不变');
  assert.equal(await page.evaluate(()=>document.activeElement===document.querySelector('[data-tool-tile="text"]')),true,'连点返回后焦点仍回到来源瓦片');
  // 再从墙点开，单击返回走同样的断言（正常路径）。
  await page.click('[data-tool-tile="text"]');
  assert.equal(new URL(page.url()).hash,'#tool=text','再次从墙打开工具');
  await page.click('[data-tools-back]');
  await page.waitForFunction(()=>!document.querySelector('[data-tools-wall]').hidden);
  assert.equal(new URL(page.url()).hash,'','返回后 hash 清空');
  assert.equal(await page.evaluate(()=>history.length),depthAtTool,'返回不新增历史记录');
  await page.goBack();
  assert(!new URL(page.url()).hash.includes('tool='),'返回后浏览器后退离开工具箱页');
  // 直接用网址打开的工具（深链接、刷新后）没有可退回的墙：返回按钮补一条墙记录，浏览器后退仍回到工具。
  await page.goto(url+'/tools#tool=text');
  assert.equal(await page.evaluate(()=>document.querySelector('[data-tool-panel="text"]').hidden),false,'网址直达工具面板打开');
  await page.click('[data-tools-back]');
  await page.waitForFunction(()=>!document.querySelector('[data-tools-wall]').hidden);
  assert.equal(new URL(page.url()).hash,'','深链接返回仍停在工具箱页');
  assert.equal(await page.evaluate(()=>document.activeElement===document.querySelector('[data-tool-tile="text"]')),true,'深链接返回后焦点回到工具瓦片');
  await page.goBack();
  assert.equal(new URL(page.url()).hash,'#tool=text','深链接返回后浏览器后退回到工具');
  assert.equal(await page.evaluate(()=>document.querySelector('[data-tool-panel="text"]').hidden),false,'后退后面板恢复');
  // 刷新后是新的页面实例：工具记录上的标记来自旧实例，返回按钮同样按深链接处理。
  await page.reload();
  assert.equal(await page.evaluate(()=>document.querySelector('[data-tool-panel="text"]').hidden),false,'刷新后仍在工具里');
  await page.click('[data-tools-back]');
  await page.waitForFunction(()=>!document.querySelector('[data-tools-wall]').hidden);
  assert.equal(new URL(page.url()).hash,'','刷新后返回按深链接处理，仍停在工具箱页');
  // 分类筛选写进 hash；从筛选后的墙打开工具再返回：回到筛选后的墙，焦点回到刚才的瓦片。
  await page.click('[data-cat-chip="model"]');
  assert.equal(new URL(page.url()).hash,'#cat=model');
  assert.equal(await page.evaluate(()=>document.querySelector('[data-cat-group="basic"]').hidden),true,'筛选后基础工具分组隐藏');
  await page.click('[data-tool-tile="dict"]');
  assert.equal(new URL(page.url()).hash,'#cat=model&tool=dict','分类保留在地址里');
  await page.click('[data-tools-back]');
  await page.waitForFunction(()=>!document.querySelector('[data-tools-wall]').hidden);
  assert.equal(new URL(page.url()).hash,'#cat=model','返回到筛选后的图标墙');
  assert.equal(await page.evaluate(()=>document.activeElement===document.querySelector('[data-tool-tile="dict"]')),true,'返回后焦点回到来源瓦片');
  await page.click('[data-cat-chip="all"]');
  // 键盘：Tab 聚焦瓦片后回车打开（瓦片是原生按钮，无事件属性）。
  await page.locator('[data-tool-tile="json"]').focus();
  await page.keyboard.press('Enter');
  assert.equal(await page.evaluate(()=>document.querySelector('[data-tool-panel="json"]').hidden),false,'键盘回车打开工具');
  await page.locator('[data-json-tool]').fill('{"hello":"world"}');await page.locator('[data-format-json]').click();assert((await page.locator('[data-json-tool]').inputValue()).includes('\n'));
  assert((await page.locator('[data-json-message]').innerText()).includes('格式正确'),'JSON 面板提示格式正确');
  // 字段标准化端到端：先报「请先选择词库文件」（错误出现在触发按钮旁），再选假词库 → 生成 → 复制/下载。
  await page.goto(url+'/tools#tool=field');
  await page.locator('[data-field-generate]').click();
  assert((await page.locator('[data-field-message]').innerText()).includes('请先选择词库文件'),'错误提示出现在按钮旁');
  await page.locator('[data-field-dict]').setInputFiles(dictPath);
  await page.locator('[data-field-meta]').filter({hasText:/词条/}).waitFor();
  assert((await page.locator('[data-field-meta]').innerText()).includes('演示词库.xlsm'),'文件名与词条数展示出来');
  await page.locator('[data-field-names]').fill('客户\n订单日期');
  await page.locator('[data-field-generate]').click();
  await page.locator('[data-field-table] tbody tr').first().waitFor();
  assert.equal(await page.locator('[data-field-table] tbody tr').count(),2);
  assert.equal(await toolsCell(0,1),'✓ 命中');assert.equal(await toolsCell(0,2),'—（整词）');assert.equal(await toolsCell(0,3),'customer');assert.equal(await toolsCell(0,4),'CUSTOMER');
  assert.equal(await toolsCell(1,1),'✗ 未命中');assert.equal(await toolsCell(1,2),'od · dt');assert.equal(await toolsCell(1,3),'od_dt');assert.equal(await toolsCell(1,4),'OD_DT');
  await page.evaluate(()=>navigator.clipboard.writeText('__等待复制__'));
  await page.click('[data-field-copy]');
  await page.waitForFunction(()=>navigator.clipboard.readText().then(text=>text!=='__等待复制__'),null,{timeout:5000});
  assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),'中文名\t常用词库整词命中\t词根拆分\t推荐英文名\t全大写\n客户\t✓ 命中\t—（整词）\tcustomer\tCUSTOMER\n订单日期\t✗ 未命中\tod · dt\tod_dt\tOD_DT','复制结果与表格一致');
  const [csvDownload]=await Promise.all([page.waitForEvent('download'),page.click('[data-field-download]')]);
  const csv=fs.readFileSync(await csvDownload.path(),'utf8');
  assert.equal(csv.charCodeAt(0),0xFEFF,'CSV 带 UTF-8 BOM');
  assert.ok(csv.includes('源字段名,匹配方式,常用词匹配-中文')&&csv.includes('参考缩写')&&csv.includes('订单日期,词根拆分'),'CSV 是全部九列');
  assert(await page.evaluate(()=>{const sc=document.querySelector('[data-field-table]').parentElement;return sc.scrollWidth<=sc.clientWidth;}),'1440 下字段结果表完整显示（无横向滚动）');
  // 模型字典端到端：贴建表语句 → 转换 → 预览与复制；再走「更新 PDManer 文件」的追加/报错/替换三种分支。
  await page.goto(url+'/tools#tool=dict');
  await page.locator('[data-dict-sql]').fill(demoDdl);
  await page.locator('[data-dict-convert]').click();
  await page.locator('[data-dict-table] tbody tr').first().waitFor();
  assert.equal(await page.locator('[data-dict-count]').textContent(),'6');
  assert.equal(await page.locator('[data-dict-table] tbody tr').count(),6);
  await page.evaluate(()=>navigator.clipboard.writeText('__等待复制__'));
  await page.click('[data-dict-copy]');
  await page.waitForFunction(()=>navigator.clipboard.readText().then(text=>text!=='__等待复制__'),null,{timeout:5000});
  const dictClip=await page.evaluate(()=>navigator.clipboard.readText());
  assert.equal(dictClip.split('\n').length,6);assert.equal(dictClip.split('\n')[0].split('\t').length,10);
  assert.ok(dictClip.startsWith('pk_order_detail_id\t订单明细ID\tTRUE\tTRUE'),'复制结果是 PDManer 可粘贴的 10 列 TSV');
  await page.locator('[data-dict-pdma]').setInputFiles(pdmaPath);
  assert((await page.locator('[data-dict-pdma-meta]').innerText()).includes('demo_order_detail.pdma.json'));
  const [pdmaDownload]=await Promise.all([page.waitForEvent('download'),page.locator('[data-dict-pdma-generate]').click()]);
  const written=JSON.parse(fs.readFileSync(await pdmaDownload.path(),'utf8'));
  assert.equal(written.entities.length,1);assert.equal(written.entities[0].defKey,'demo_order_detail');
  await page.locator('[data-dict-pdma-message]').filter({hasText:'已写入表 demo_order_detail'}).waitFor();
  // 把下载结果写回同名文件再选进来：同名表已在项目里，不勾选替换 → 报错在按钮旁；勾选 → 替换并下载。
  fs.copyFileSync(await pdmaDownload.path(),pdmaPath);
  await page.locator('[data-dict-pdma]').setInputFiles(pdmaPath);
  await page.locator('[data-dict-pdma-generate]').click();
  await page.locator('[data-dict-pdma-message]').filter({hasText:'已存在同名表'}).waitFor();
  await page.locator('[data-dict-replace]').check();
  const [replaceDownload]=await Promise.all([page.waitForEvent('download'),page.locator('[data-dict-pdma-generate]').click()]);
  await page.locator('[data-dict-pdma-message]').filter({hasText:'已替换表'}).waitFor();
  assert.equal(JSON.parse(fs.readFileSync(await replaceDownload.path(),'utf8')).entities.length,1,'替换后仍是一张表');
  assert(await page.evaluate(()=>{const sc=document.querySelector('[data-dict-table]').parentElement;return sc.scrollWidth<=sc.clientWidth;}),'1440 下模型字典表完整显示（无横向滚动）');
  await page.setViewportSize({width:390,height:844});
  for(const route of ['/','/knowledge','/tools','/admin','/about']){await page.goto(url+route);await overflow();}
  // 手机工具箱：图标墙两列；面板顶栏两行（返回独占一行）；字段结果表横向滚动而不是挤压换行。
  await page.goto(url+'/tools');
  assert.equal(await page.evaluate(()=>getComputedStyle(document.querySelector('.tools-grid')).gridTemplateColumns.split(' ').length),2,'手机图标墙两列');
  await page.goto(url+'/tools#tool=json');
  assert(await page.evaluate(()=>{const back=document.querySelector('[data-tools-back]').getBoundingClientRect();const icon=document.querySelector('[data-stage-icon]').getBoundingClientRect();return back.bottom<=icon.top+1;}),'手机顶栏两行：返回按钮独占一行');
  await overflow();
  await page.goto(url+'/tools#tool=field');
  await page.locator('[data-field-dict]').setInputFiles(dictPath);
  await page.locator('[data-field-meta]').filter({hasText:/词条/}).waitFor();
  await page.locator('[data-field-names]').fill('企业名称\n统一社会信用代码\n最近登录时间');
  await page.locator('[data-field-generate]').click();
  await page.locator('[data-field-table] tbody tr').first().waitFor();
  assert.equal(await page.locator('[data-field-table] tbody tr').count(),3);
  assert(await page.evaluate(()=>{const sc=document.querySelector('[data-field-table]').parentElement;return sc.scrollWidth>sc.clientWidth;}),'字段结果表在容器里横向滚动');
  await overflow();
  await page.goto(url+'/tools#tool=dict');
  assert.equal(await page.evaluate(()=>document.querySelector('[data-tool-panel="dict"]').hidden),false,'手机深链接直达模型字典');
  await page.locator('[data-dict-sql]').fill(demoDdl);
  await page.locator('[data-dict-convert]').click();
  await page.locator('[data-dict-table] tbody tr').first().waitFor();
  assert(await page.evaluate(()=>{const sc=document.querySelector('[data-dict-table]').parentElement;return sc.scrollWidth>sc.clientWidth;}),'手机上模型字典表仍在容器里横向滚动');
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

  // A larger, entirely local GitHub fixture exercises real pagination and search.
  const fixtureSource={repository:'fixture/wiki',ref:'main',root:'wiki',assetRoots:[],cacheSeconds:30};
  const fixtureKey=sourceKey(fixtureSource);
  const fixtureNotes=Array.from({length:125},(_,i)=>({id:`browser-note-${String(i).padStart(3,'0')}`,title:`知识检索 ${String(i).padStart(3,'0')}`,topic:i<100?'分页主题':'其他主题',path:`wiki/${i<100?'分页主题':'其他主题'}/${i<3?'子层/更深/':''}${i}.md`,sha:'a'.repeat(40)}));
  github.apply(fixtureSource,{key:fixtureKey,notes:fixtureNotes,assets:[]});
  const prepareArticle=store.db.prepare("UPDATE articles SET body=?,summary=?,ready=1,content_sha=source_sha,published=1,access='public',updated='2026-11-11T00:00:00.000Z' WHERE id=?");
  store.db.exec('BEGIN');
  try{for(const article of fixtureNotes)prepareArticle.run('知识检索正文，支持中文短词和分页。','知识检索摘要',article.id);store.db.exec('COMMIT');}
  catch(error){store.db.exec('ROLLBACK');throw error;}
  store.db.prepare("UPDATE articles SET ready=0,published=0 WHERE id='browser-note-124'").run();
  await page.goto(url+'/knowledge');assert.equal(await page.locator('.space-post').count(),24);
  const firstPage=await page.locator('.space-post .post-main-link').evaluateAll(nodes=>nodes.map(node=>node.getAttribute('href')));
  await page.getByRole('link',{name:'下一页 →',exact:true}).click();assert.equal(await page.locator('.space-post').count(),24);
  const secondPage=await page.locator('.space-post .post-main-link').evaluateAll(nodes=>nodes.map(node=>node.getAttribute('href')));
  assert.equal(firstPage.filter(id=>secondPage.includes(id)).length,0);assert.equal(new URL(page.url()).searchParams.get('page'),'2');
  // 没有小节标题的文章不输出大纲，版面保持单栏居中。
  await page.goto(url+'/notes/browser-note-010');await page.locator('.prose').waitFor();
  assert.equal(await page.locator('[data-reading-toc]').count(),0,'无标题文章不输出大纲');
  assert.equal(await page.locator('.reading-layout').count(),0,'无标题文章回到原版面');
  const filtered=new URL('/knowledge',url);filtered.searchParams.set('q','知识检索');filtered.searchParams.set('topic','分页主题');
  await page.goto(filtered.href);assert.equal(await page.locator('.space-post').count(),24);
  await page.getByRole('link',{name:'下一页 →',exact:true}).click();
  const filteredPage=new URL(page.url());assert.equal(filteredPage.searchParams.get('q'),'知识检索');assert.equal(filteredPage.searchParams.get('topic'),'分页主题');assert.equal(filteredPage.searchParams.get('page'),'2');
  assert((await page.locator('.filter-bar').innerText()).includes('共 100 篇文章'));
  await page.goto(url+'/admin/source');assert.equal(await page.locator('[data-source-tree]').count(),0);
  await page.goto(url+'/admin');
  const rootCheck=()=>page.locator('[data-directory-select="wiki"]');
  await rootCheck().waitFor();assert.equal(await rootCheck().isChecked(),false);
  assert.equal(await page.locator('#articles [data-permission-tree]').count(),1);assert.equal(await page.locator('.space-sidebar .topic-links').count(),0);
  assert.equal(await page.locator('[data-file-id]').count(),0,'初始只创建目录，不平铺所有文章');
  await page.locator('[data-directory-toggle="wiki/分页主题"]').click();assert((await page.locator('[data-file-id]').count())<=50);
  await page.locator('[data-tree-more]').first().getByRole('button').click();assert.equal(await page.locator('[data-file-id]').count(),97);
  await page.locator('[data-directory-toggle="wiki/分页主题/子层"]').click();
  await page.locator('[data-directory-toggle="wiki/分页主题/子层/更深"]').click();
  const leaf=page.locator('[data-file-select="browser-note-000"]');await leaf.check();assert(await rootCheck().evaluate(n=>n.indeterminate));
  const bulk=page.locator('[data-tree-bulk]');
  await bulk.locator('[name=access]').selectOption('members');await page.locator('[data-tree-save]').click();
  await page.locator('[data-tree-status]').filter({hasText:'已保存 1 篇'}).waitFor();
  assert.equal(store.article('browser-note-000').access,'members');assert.equal(store.article('browser-note-000').published,1);assert.equal(store.article('browser-note-000').kind,'knowledge');assert.equal(await leaf.isChecked(),false);
  await page.locator('[data-directory-select="wiki/分页主题/子层"]').check();await bulk.locator('[name=access]').selectOption('admin');await page.locator('[data-tree-save]').click();
  await page.locator('[data-tree-status]').filter({hasText:'已保存 3 篇'}).waitFor();assert.equal(store.db.prepare("SELECT count(*) AS n FROM articles WHERE active=1 AND access='admin'").get().n,3);assert.equal(store.article('browser-note-003').access,'public');
  await rootCheck().check();await bulk.locator('[name=access]').selectOption('members');await bulk.locator('[name=published]').selectOption('true');await page.locator('[data-tree-save]').click();
  await page.locator('[data-tree-status]').filter({hasText:'尚未同步完成'}).waitFor();assert.equal(store.article('browser-note-000').access,'admin');
  await bulk.locator('[name=published]').selectOption('');await page.locator('[data-tree-save]').click();await page.locator('[data-tree-status]').filter({hasText:'已保存 125 篇'}).waitFor();
  assert.equal(store.db.prepare("SELECT count(*) AS n FROM articles WHERE active=1 AND access='members'").get().n,125);assert.equal(store.db.prepare('SELECT sum(published) AS n FROM articles WHERE active=1').get().n,124);
  await page.getByLabel('筛选文章',{exact:true}).fill('知识检索 124');await page.getByRole('button',{name:'筛选',exact:true}).click();assert.equal(new URL(page.url()).searchParams.get('q'),'知识检索 124');assert.equal(new URL(page.url()).searchParams.has('page'),false);
  await page.locator('[data-directory-toggle="wiki/其他主题"]').click();assert.equal(await page.locator('[data-file-id]').count(),1);
  const pendingForm=page.locator('[data-permission-id="browser-note-124"]');assert(await pendingForm.locator('[name=published]').isDisabled());assert.equal(await page.locator('[data-file-select="browser-note-124"]').isDisabled(),false);
  await pendingForm.locator('[name=access]').selectOption('admin');await pendingForm.getByRole('button',{name:'保存此篇'}).click();await page.locator('[data-tree-status]').filter({hasText:'已保存 1 篇'}).waitFor();assert.equal(store.article('browser-note-124').access,'admin');assert.equal(store.article('browser-note-124').published,0);
  await rootCheck().check();assert((await page.locator('[data-tree-pending]').innerText()).includes('已选 1 篇'));await bulk.locator('[name=access]').selectOption('public');await page.locator('[data-tree-save]').click();await page.locator('[data-tree-status]').filter({hasText:'已保存 1 篇'}).waitFor();assert.equal(store.article('browser-note-000').access,'members','筛选后的目录选择只修改匹配文章');
  await page.getByLabel('筛选文章',{exact:true}).fill('');await page.getByRole('button',{name:'筛选',exact:true}).click();await page.locator('[data-directory-toggle="wiki/分页主题"]').click();await overflow();await page.screenshot({path:'.local/qa-permission-tree-desktop.png',fullPage:true});
  await rootCheck().check();let logoutRequests=0;
  page.on('request',request=>{if(new URL(request.url()).pathname==='/api/logout')logoutRequests++;});page.once('dialog',dialog=>dialog.dismiss());await page.locator('.header-user [data-logout]').click();assert.equal(logoutRequests,0);assert.equal((await page.evaluate(()=>fetch('/api/session').then(r=>r.json()))).user.role,'admin');await page.locator('[data-tree-revert]').click();

  // Persisted progress is visible on load and completion reloads the page once.
  const progressJob=jobs.enqueue();store.db.prepare("UPDATE sync_jobs SET state='running',completed=10,total=125 WHERE id=?").run(progressJob.id);
  await page.goto(url+'/admin');await page.locator('[data-sync-status]').filter({hasText:'10 / 125'}).waitFor();
  const completedReload=page.waitForEvent('domcontentloaded');
  store.db.prepare("UPDATE sync_jobs SET state='succeeded',completed=125 WHERE id=?").run(progressJob.id);
  await completedReload;
  await page.locator('[data-sync-status]').filter({hasText:'已同步，更新 125 篇'}).waitFor();

  const dirtyJob=jobs.enqueue();store.db.prepare("UPDATE sync_jobs SET state='running',completed=20,total=125 WHERE id=?").run(dirtyJob.id);
  await page.reload();await rootCheck().waitFor();await rootCheck().check();
  store.db.prepare("UPDATE sync_jobs SET state='succeeded',completed=125 WHERE id=?").run(dirtyJob.id);
  await page.locator('[data-sync-status]').filter({hasText:'当前文章选择或编辑已保留'}).waitFor();
  assert(await page.evaluate(()=>window.chenSourceTreeDirty()));await page.locator('[data-tree-revert]').click();

  await projects.sync();await page.goto(url+'/projects');
  assert.equal(await page.locator('.project-card').count(),24);
  assert((await page.locator('.project-card').first().getAttribute('href')).startsWith('https://github.com/fixture/'));
  await page.getByRole('link',{name:'下一页 →',exact:true}).click();assert.equal(await page.locator('.project-card').count(),1);
  await overflow();await page.screenshot({path:'.local/qa-projects.png',fullPage:true});

  await page.goto(url+'/projects');
  let releaseHome;const homeGate=new Promise(resolve=>releaseHome=resolve);
  const holdHome=async route=>{await homeGate;await route.fallback();};
  await page.route(url+'/',holdHome);
  let sawFeedback;const feedback=new Promise(resolve=>sawFeedback=resolve);
  await page.exposeFunction('reportNavigationFeedback',value=>sawFeedback(value));
  await page.evaluate(()=>{
    const observer=new MutationObserver(()=>{if(document.documentElement.dataset.navigating==='true'&&!document.querySelector('#navigation-status').hidden){window.reportNavigationFeedback(true);observer.disconnect();}});
    observer.observe(document.documentElement,{attributes:true,childList:false,subtree:true,attributeFilter:['hidden','data-navigating']});
  });
  try{
    const clickHome=page.locator('.space-sidebar .sidebar-links a[href="/"]').click({noWaitAfter:true});
    let timer;const observed=await Promise.race([feedback,new Promise(resolve=>timer=setTimeout(()=>resolve(false),3000))]);clearTimeout(timer);assert(observed,'导航发出时应立即显示反馈');releaseHome();await clickHome;await page.waitForURL(url+'/');
    assert.equal(await page.evaluate(()=>document.documentElement.hasAttribute('data-navigating')),false);
  }finally{releaseHome();await page.unroute(url+'/',holdHome);}

  await page.setViewportSize({width:390,height:844});
  for(const target of ['/knowledge','/knowledge?page=2','/admin','/admin/source','/projects','/projects?page=2']){await page.goto(url+target);await overflow();}
  await page.goto(url+'/knowledge');
  const scroll=await page.evaluate(()=>new Promise(resolve=>{
    const intervals=[];const frames=60;let previous;let count=0;
    const distance=Math.max(0,document.documentElement.scrollHeight-innerHeight);
    function frame(time){
      if(previous!==undefined)intervals.push(time-previous);previous=time;
      scrollTo(0,distance*(count/frames));
      if(++count>frames){const sorted=[...intervals].sort((a,b)=>a-b);resolve({samples:intervals.length,medianMs:sorted[Math.floor(sorted.length/2)],p95Ms:sorted[Math.floor(sorted.length*.95)],maxMs:sorted.at(-1),over33ms:intervals.filter(ms=>ms>33).length});}
      else requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
  }));
  assert(scroll.samples>=30);fs.writeFileSync('.local/scroll-diagnostics.json',JSON.stringify({viewport:'390x844',fixtureArticles:125,cardsPerPage:24,...scroll},null,2)+'\n');
  console.log('滚动帧间隔诊断（不作跨设备 FPS 断言）：',JSON.stringify(scroll));
  await page.screenshot({path:'.local/qa-paginated-mobile.png',fullPage:true});

  await page.goto(url+'/admin');await rootCheck().waitFor();await rootCheck().check();
  let logoutDialogs=0;const acceptLogout=async dialog=>{logoutDialogs++;await dialog.accept();};page.on('dialog',acceptLogout);
  // 窄屏（≤420px）退出入口在手机菜单里，其余宽度在顶栏。
  if(await page.locator('.header-user').isVisible())await page.locator('.header-user [data-logout]').click();
  else{await page.locator('.mobile-menu-toggle').click();await page.locator('.mobile-auth[data-logout]').click();}
  await page.waitForURL(url+'/');page.off('dialog',acceptLogout);
  assert.equal(logoutDialogs,1,'确认退出后不应再次触发离页确认');assert.equal(logoutRequests,1);
  assert.equal((await page.evaluate(()=>fetch('/api/session').then(r=>r.json()))).user,null);
  assert.deepEqual(fontRequests,[],'页面导航不应下载网页字体');
  assert.deepEqual(errors,[]);
  console.log('浏览器验证通过：数字花园、权限、工具箱、125 篇分页、多层目录批量赋权、目录筛选、主题与搜索参数、同步进度、手机布局及兼容发布工具。');
} finally {
  if(browser)await browser.close();
  store.close();fs.rmSync(temporary,{recursive:true,force:true});
}
