import {test} from 'node:test';
import assert from 'node:assert/strict';
import {renderMarkdown,outlineOf} from '../src/markdown.mjs';
import {harness} from './helpers/github-vault.mjs';

test('大纲取正文的二、三级标题：id 与正文一致，一级标题与代码块里的 # 不算',()=>{
  const body=['# 顶级标题不算','','## 安装','','先看安装。','','```bash','# 这不是标题，是注释','echo hi','```','','## 安装','','重复的标题。','','### 子小节','内容。'].join('\n');
  const article={id:'outline-unit',body,refs:{},ref_targets:[],provider:'snapshot'};
  const html=renderMarkdown(article,null,null);
  const outline=outlineOf(article,html);
  assert.deepEqual(outline.map(item=>[item.level,item.text,item.id]),[[2,'安装','安装'],[2,'安装','安装-2'],[3,'子小节','子小节']],'重复标题沿用 obsidian_anchors 的 -2 后缀');
  for(const item of outline)assert(html.includes(`id="${item.id}"`),'大纲 id 与正文锚点一致：'+item.id);
  assert(!html.includes('顶级标题不算')||!outline.some(item=>item.text==='顶级标题不算'),'一级标题不进大纲');
  assert(!outline.some(item=>item.text.includes('这不是标题')),'代码块里的 # 行不进大纲');
});

test('大纲 id 直接取 obsidian_anchors 写入的值：一级标题同名时二、三级不漏项',()=>{
  const body=['# 安装','','## 安装','','正文一。','','## 安装','','正文二。'].join('\n');
  const article={id:'outline-dup-h1',body,refs:{},ref_targets:[],provider:'snapshot'};
  const html=renderMarkdown(article,null,null);
  assert(html.includes('<h1 id="安装">')&&html.includes('<h2 id="安装-2">')&&html.includes('<h2 id="安装-3">'),'正文锚点按全部级别标题累计重名');
  const outline=outlineOf(article,html);
  assert.deepEqual(outline.map(item=>[item.level,item.text,item.id]),[[2,'安装','安装-2'],[2,'安装','安装-3']],'两个二级标题都保留，id 与正文一致');
});

test('大纲只列文章自己的标题：嵌入文章的标题与被隐藏的空小节不算',async t=>{
  const OUTER=['---','title: 外层文章','---','开头','','## 会被隐藏的小节','','![[assets/documents/spec.docx]]','','## 保留的小节','','可见正文。','','## 外层小节','','![[内层文章]]'].join('\n');
  const INNER=['---','title: 内层文章','---','## 嵌入小节','','嵌入正文。'].join('\n');
  const vault=()=>new Map([
    ['Mybase/wiki/主题/外层文章.md',OUTER],
    ['Mybase/wiki/主题/内层文章.md',INNER],
    ['Mybase/assets/documents/spec.docx','DOCX_BYTES'],
  ]);
  const {store,send,admin,sync,connect}=await harness(t,vault());
  const index=await connect();assert.equal((await sync()).state,'succeeded');
  const outer=index.notes.find(n=>n.title==='外层文章');
  store.db.prepare("UPDATE articles SET published=1,access='public',kind='blog' WHERE id=?").run(outer.id);
  const article=store.article(outer.id);
  const outline=outlineOf(article,renderMarkdown(article,null,store));
  assert.deepEqual(outline.map(item=>item.text),['保留的小节','外层小节'],'被隐藏附件清空的空小节与嵌入文章的标题都不进大纲');

  const page=await(await send('/notes/'+outer.id)).text();
  assert(page.includes('<details class="reading-toc" data-reading-toc open>'),'文章页输出可折叠大纲');
  assert(page.includes(`href="#${encodeURIComponent('外层小节')}"`),'大纲项指向正文锚点');
  assert(page.includes('title="外层小节"'),'长标题带原生提示');
  const innerPage=await(await send('/notes/'+index.notes.find(n=>n.title==='内层文章').id,{auth:admin})).text();
  assert(innerPage.includes('toc-l2'),'文章自己的标题正常进大纲');
  const css=(await(await send('/assets/app.css')).text()).replace(/\s+/g,'');
  const bodyOf=selector=>css.split(selector.replace(/\s+/g,'')+'{')[1]?.split('}')[0]||'';
  assert(css.includes('.proseh2[id],.proseh3[id]{scroll-margin-top:96px}'),'锚点定位为固定页头预留偏移');
  const layoutRule=bodyOf('.reading-layout');
  assert(layoutRule.startsWith('display:grid;grid-template-columns:192pxminmax(0,800px);column-gap:48px;justify-content:end'),'宽屏下大纲是 192px 细线列、正文列贴右缘且保持 800px');
  const wideToc=bodyOf('.reading-layout.reading-toc');
  assert(wideToc.includes('position:sticky;top:94px')&&wideToc.includes('margin:36px00'),'宽屏大纲列在文章左上角粘性停留');
  const wideSummary=bodyOf('.reading-layout.reading-tocsummary');
  assert(wideSummary.includes('pointer-events:none')&&wideSummary.includes('border:0'),'宽屏表头压成一行小字，不再是大面板的开关');
  const wideList=bodyOf('.reading-layout.toc-list');
  assert(!wideList.includes('border:1px')&&!wideList.includes('background:color-mix'),'宽屏目录没有面板边框和底色');
  assert(css.includes('@media(min-width:1360px){'),'1360px 以上才展开侧栏目录');
  assert(bodyOf('.reading-layout.reading').includes('margin:32px00'),'宽屏正文占满 800px 轨道，短文不再因 auto 边距缩窄悬中');
  assert(bodyOf('.reading-toc').includes('max-width:800px;margin:14pxauto0'),'窄屏目录收成文章顶部一行，与正文同宽对齐');
  assert(bodyOf('.reading-tocsummary').includes('border:1pxsolidvar(--line);border-radius:9px'),'窄屏收起态是一个可点的「大纲」折叠条');
  const lineRule=bodyOf('.toc-list::before');
  assert(lineRule.includes("content:'';position:absolute;left:14px;top:9px;bottom:9px;width:1px"),'目录是一条细竖线，不是一排胶囊');
  assert(bodyOf('.reading-layout.toc-list::before').includes('left:4px'),'宽屏细竖线贴着目录列左缘');
  const itemRule=bodyOf('.toc-lista');
  assert(itemRule.includes('font-size:12px')&&itemRule.includes('overflow-wrap:anywhere'),'小节 12px，长标题换行');
  assert(!itemRule.includes('white-space:nowrap')&&!itemRule.includes('text-overflow'),'长标题不用省略号截断');
  const l2Rule=bodyOf('.toc-list:where(li.toc-l2)a');
  assert(l2Rule.includes('65%')&&l2Rule.includes('var(--text)'),'二级标题比三级亮一档');
  assert(bodyOf('.toc-listli.toc-l3a').includes('padding-left:44px'),'三级标题缩进并淡一档');
  const markerRule=bodyOf('.toc-lista::before');
  assert(markerRule.includes('background:var(--accent)')&&markerRule.includes('opacity:0'),'琥珀色当前位置标记默认隐藏');
  assert(bodyOf('.toc-lista.toc-current::before').includes('opacity:1'),'读到哪一节，标记停在哪一节');
  assert(bodyOf('.toc-lista.toc-current').includes('color:var(--accent);font-weight:500'),'当前小节文字变琥珀色');
});

test('没有可用标题时不输出大纲，版面保持原样',async t=>{
  const NOTE=['---','title: 纯段落文章','---','只有段落，没有小节标题。','','再来一段。'].join('\n');
  const vault=()=>new Map([['Mybase/wiki/主题/纯段落文章.md',NOTE]]);
  const {store,send,sync,connect}=await harness(t,vault());
  const index=await connect();assert.equal((await sync()).state,'succeeded');
  const note=index.notes[0];
  store.db.prepare("UPDATE articles SET published=1,access='public',kind='blog' WHERE id=?").run(note.id);
  const article=store.article(note.id);
  assert.deepEqual(outlineOf(article,renderMarkdown(article,null,store)),[]);
  const page=await(await send('/notes/'+note.id)).text();
  assert(!page.includes('data-reading-toc'),'无标题文章不输出大纲');
  assert(!page.includes('reading-layout'),'版面回到原来的单栏居中');
});
