import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createApp} from '../src/app.mjs';
import {readingMinutes} from '../src/common.mjs';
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
    insert.run('n'+i,`文章标题${i}`,topic,'正文内容。'.repeat(120*(i+1)),JSON.stringify(['标签甲','标签乙','标签丙']),'blog',i,`2026-11-${String(10+i).padStart(2,'0')}T08:00:00Z`,`这是第${i}篇文章的摘要`);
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
  assert(side.includes('/blog?topic='),'游客侧栏主题链接指向博客栏（知识库仅管理员可见）');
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

test('文章页代码块带语法高亮且输出保持净化，标题卡片结构完整',async t=>{
  const {store,send}=await site(t,{articles:2});
  const body=['```js\nconst greeting = "hello"; // 注释\nif (greeting) { console.log(greeting); }\n```','','行内 `const code` 与 <script>alert(1)</script><img src=x onerror=alert(1)> 演示。'].join('\n');
  store.db.prepare("UPDATE articles SET body=? WHERE id='n0'").run(body);
  const html=await(await send('/notes/n0')).text();
  assert(html.includes('<span class="hljs-keyword">const</span>'),'代码块关键字高亮');
  assert(html.includes('hljs-string'),'字符串高亮');
  assert(html.includes('language-js'),'fence 语言类名保留');
  assert(html.includes('<code>const code</code>'),'行内代码标记');
  assert(!html.includes('<script>'),'脚本标签被净化');
  assert(!/<[a-z][^>]*\sonerror/i.test(html),'事件属性被净化');
  assert(!/\sstyle=/i.test(html),'高亮不引入内联样式');
  assert(html.includes('class="reading-header'),'标题卡片');
  assert(html.includes('reading-title-accent'),'标题渐变段');
  assert(html.includes('<span class="reading-title-accent">文章标题0</span>'),'无断点标题整段渐变');
  assert(html.includes('class="reading-tag"'),'标签胶囊');
  assert(html.includes('class="reading-chip"'),'日期与阅读时长信息块');
  assert(html.includes('分钟阅读'),'阅读时长文案');
  store.db.prepare("UPDATE articles SET title='公网 VPS 初始化：从装系统到安全基线' WHERE id='n0'").run();
  const colon=await(await send('/notes/n0')).text();
  assert(colon.includes('<span class="reading-title-accent">公网 VPS 初始化</span>：从装系统到安全基线</h1>'),'冒号前段作渐变');
});

test('悬停高亮：侧栏与模块磁贴悬停用橙黄字、不再铺灰黑底色块，光晕焦点色还原为加深前亮度',async t=>{
  const {send}=await site(t,{articles:1});
  const css=(await(await send('/assets/app.css')).text()).replace(/\s+/g,'');
  const bodyOf=selector=>css.split(selector.replace(/\s+/g,'')+'{')[1]?.split('}')[0]||'';
  const hover=bodyOf('.sidebar-links a:hover');
  assert(hover&&!hover.includes('var(--subtle)'),'侧栏悬停不再铺灰黑底色块');
  assert(hover.includes('color:var(--accent)'),'侧栏悬停文字用选中态的橙黄主题色');
  const tileHover=bodyOf('.module-tile:hover');
  assert(tileHover&&!tileHover.includes('var(--subtle)'),'模块磁贴悬停不再铺灰黑底色块');
  assert(bodyOf('.module-tile:hoverstrong').includes('color:var(--accent)'),'磁贴标题悬停变橙黄');
  const glow=bodyOf('.site-cursor-glow');
  assert(glow.includes('var(--accent)8%,transparent)0%'),'光晕焦点色还原为 8%');
  assert(glow.includes('var(--accent)3%,transparent)40%'),'光晕外圈还原为 3%');
});

test('选中文字：全站琥珀黄底深色字，代码块里高亮 span 单独命中选中样式且对比度达标',async t=>{
  const {send}=await site(t,{articles:1});
  const css=(await(await send('/assets/app.css')).text()).replace(/\s+/g,'');
  assert(/[^a-z]::selection\{background:#eab464;color:#111218\}/.test(css),'全站选中：琥珀黄底 + 深色字');
  assert(css.includes('.prosepre::selection{background:#eab464;color:#111218}'),'代码块里 code 与每个高亮 span 命中选中样式');
  const luminance=hex=>{const c=[1,3,5].map(i=>Number.parseInt(hex.slice(i,i+2),16)/255).map(v=>v<=0.03928?v/12.92:((v+0.055)/1.055)**2.4);return 0.2126*c[0]+0.7152*c[1]+0.0722*c[2];};
  const contrast=(a,b)=>{const [x,y]=[luminance(a),luminance(b)].sort((m,n)=>n-m);return (x+0.05)/(y+0.05);};
  assert(contrast('#111218','#eab464')>=7,'选中文字对比度 ≥ 7:1（实际 9.98:1）');
});

test('代码块复制按钮由前端注入：服务端输出无按钮，页面加载 app.js 负责注入',async t=>{
  const {store,send}=await site(t,{articles:1});
  store.db.prepare("UPDATE articles SET body=? WHERE id='n0'").run('```bash\necho hi && whoami\n```\n\n行内 `code` 文本。');
  const html=await(await send('/notes/n0')).text();
  assert(html.includes('<pre><code class="language-bash">'),'fence 输出保持原结构');
  assert(!html.includes('code-copy'),'服务端不注入复制按钮');
  assert(html.includes('/assets/app.js'),'页面加载 app.js，由它注入按钮');
  const css=(await(await send('/assets/app.css')).text()).replace(/\s+/g,'');
  assert(css.includes('.code-block{position:relative}'),'按钮定位在相对容器上');
  assert(css.includes('.code-copy{position:absolute'),'按钮绝对定位在预留空行里，不随代码横向滚动');
});

test('站点图标：head 声明同源 SVG 与 PNG 图标，静态文件可访问且不含脚本、样式或外部资源',async t=>{
  const {send}=await site(t,{articles:1});
  const html=await(await send('/')).text();
  assert(html.includes('<link rel="icon" href="/assets/favicon.svg" type="image/svg+xml">'),'head 声明 SVG 图标');
  assert(html.includes('<link rel="icon" href="/assets/favicon-32.png" type="image/png" sizes="32x32">'),'head 声明 PNG 兜底图标');
  const svgPage=await send('/assets/favicon.svg');
  assert.equal(svgPage.status,200);assert.equal(svgPage.headers.get('content-type'),'image/svg+xml');
  const svg=await svgPage.text();
  assert(svg.includes('eab464'),'图标用主题琥珀色');
  assert(!/<style|<script|url\(|\shref=|\ssrc=/i.test(svg),'SVG 内无样式、脚本或外部资源引用（xmlns 命名空间除外）');
  const png=await send('/assets/favicon-32.png');
  assert.equal(png.status,200);assert.equal(png.headers.get('content-type'),'image/png');
  assert((await png.arrayBuffer()).byteLength>200,'PNG 兜底非空');
});

test('页头标志：方框内的 c_ 用内联 SVG（favicon 同源路径）绘制，不依赖字体字形，装饰内容对读屏隐藏',async t=>{
  const {send}=await site(t,{articles:1});
  const html=await(await send('/')).text();
  const start=html.indexOf('<span class="brand-mark">');
  assert(start>0,'页头输出品牌标志');
  const mark=html.slice(start,html.indexOf('</span>',start));
  assert(mark.includes('<svg viewBox="0 0 32 32"'),'标志主体是内联 SVG');
  assert(mark.includes('M16.1 11.14 A6 6 0 1 0 16.1 18.86')&&mark.includes('M19.6 23.5 H26.3'),'两条路径与站点图标 favicon.svg 同源');
  assert(mark.includes('stroke="currentColor"'),'笔画跟随主题色');
  assert(mark.includes('aria-hidden="true"'),'SVG 装饰内容对读屏隐藏');
  assert(!mark.replace(/<[^>]*>/g,'').trim(),'方框内不再用文字字形排版');
  const css=(await(await send('/assets/app.css')).text()).replace(/\s+/g,'');
  const bodyOf=selector=>css.split(selector.replace(/\s+/g,'')+'{')[1]?.split('}')[0]||'';
  const markRule=bodyOf('.brand-mark');
  assert(markRule.includes('width:33px;height:33px;display:grid;place-items:center'),'桌面方框保持 33×33，内容居中');
  assert(!markRule.includes('grid-template-columns')&&!markRule.includes('font-size'),'不再用固定列宽和字体排字形');
  assert.equal(bodyOf('.brand-mark svg'),'width:26px;height:26px;','桌面 SVG 26px');
  assert(css.includes('.brand-mark{width:29px;height:29px;}.brand-marksvg{width:23px;height:23px;}'),'手机方框缩到 29px 时 SVG 同步缩到 23px');
});

test('登录浮窗：游客页面带隐藏浮窗与按钮入口，登录成功刷新当前页；登录页保留原行为',async t=>{
  const {app,send}=await site(t,{articles:1});
  const html=await(await send('/')).text();
  assert(html.includes('data-login-modal hidden'),'游客页面输出隐藏的登录浮窗');
  assert(html.includes('role="dialog" aria-modal="true" aria-labelledby="login-modal-title"'),'浮窗带可读标题的对话框语义');
  assert(html.includes('<form data-login="reload">'),'浮窗表单带刷新标记');
  assert(html.includes('data-login-trigger'),'登录入口交给脚本打开浮窗');
  assert(!/href="\/login"/.test(html),'游客页面不再用链接跳转登录');
  assert(html.includes('autocomplete="current-password"'),'浮窗表单带 autocomplete');
  const loginPage=await(await send('/login')).text();
  assert(loginPage.includes('<form data-login>'),'/login 独立页保留原表单（登录成功仍跳首页）');
  assert(loginPage.includes('data-login="reload"'),'/login 页也带隐藏浮窗，供页头入口使用');
  const login=await request(app,'/api/login',{method:'POST',headers:{Origin:'http://localhost:4310','Content-Type':'application/json'},body:JSON.stringify({username:'owner',password:'space-theme-password'})});
  assert.equal(login.status,200);const cookie=login.headers.get('set-cookie').split(';')[0];
  const authed=await(await request(app,'/',{headers:{Cookie:cookie}})).text();
  assert(!authed.includes('data-login-modal'),'登录后页面不再输出浮窗');
  assert(!authed.includes('data-login-trigger'),'登录后页面没有浮窗入口');
  const css=(await(await send('/assets/app.css')).text()).replace(/\s+/g,'');
  assert(css.includes('.login-modal{position:fixed'),'浮窗覆盖层样式存在');
  assert(css.includes('.login-box{position:relative'),'浮窗卡片样式存在');
});

test('阅读时长按内容成分估算：正文、表格、代码命令行不同速',()=>{
  assert.equal(readingMinutes(''),1,'空正文最小 1 分钟');
  assert.equal(readingMinutes('字'.repeat(350)),1,'350 字正文 1 分钟');
  assert.equal(readingMinutes('字'.repeat(1400)),4,'纯正文按 350 字/分');
  assert.equal(readingMinutes('|'+'字'.repeat(700)+'|'),1,'同样 700 字进表格行按 2 倍速只算 1 分钟');
  assert.equal(readingMinutes('字'.repeat(700)),2,'对照组：700 字正文算 2 分钟');
  const code='```js\n'+'a;\n'.repeat(39)+'\n```';
  assert.equal(readingMinutes(code),2,'39 行代码按 20 行/分向上取整');
  assert.equal(readingMinutes('```bash\n'+'echo hi\n'.repeat(39)+'\n```'),2,'命令行与代码块同按行数计');
  const mixed=['```bash\n'+'echo hi\n'.repeat(20)+'```','','|列一|列二|','|---|---|','|'+'字'.repeat(350)+'|其他|','正文'+'字'.repeat(350)].join('\n');
  assert.equal(readingMinutes(mixed),3,'代码 1 分 + 表格 0.5 分 + 正文 1 分，合计后统一向上取整');
});

test('列表数据带预算阅读时长且不携带正文；按分类统计篇数',async t=>{
  const {store}=await site(t,{articles:4});
  const page=store.articlePage(null,{pageSize:4});
  assert(page.items.every(a=>!('body' in a)),'items 不应携带正文');
  assert(page.items.every(a=>Number.isInteger(a.minutes)&&a.minutes>=1),'items 应含预算好的阅读时长');
  assert.deepEqual(store.kindCounts(null),{blog:4,knowledge:0},'游客计数不含知识库栏');
  assert.deepEqual(store.kindCounts({role:'admin'}),{blog:4,knowledge:0});
});

test('后台页面使用同一套新外壳并保留退出按钮',async t=>{
  const {app}=await site(t,{articles:1});
  const login=await request(app,'/api/login',{method:'POST',headers:{Origin:'http://localhost:4310','Content-Type':'application/json'},body:JSON.stringify({username:'owner',password:'space-theme-password'})});
  assert.equal(login.status,200);const cookie=login.headers.get('set-cookie').split(';')[0];
  const html=await(await request(app,'/admin',{headers:{Cookie:cookie}})).text();
  assert(html.includes('class="space-header"')&&html.includes('data-logout')&&html.includes('/admin'));
  assert(html.includes('noindex'),'后台保持 noindex');
});
