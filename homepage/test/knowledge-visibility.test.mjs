import {test} from 'node:test';
import assert from 'node:assert/strict';
import {harness} from './helpers/github-vault.mjs';

// 知识库栏（kind='knowledge'）是私人数据底座：只有管理员可见。
// 游客与成员在列表、搜索、首页、侧栏计数、文章页、附件、嵌入引用与 API 里都看不到它；
// 博客文章的逐篇权限（public/members/admin）不受影响。

const KB=['---','title: 私密知识笔记','summary: 应当保密的知识摘要','---','## 底座小节','','KNOWLEDGE_BODY_SENTINEL','','![[notes.txt]]'].join('\n');
const BLOG=['---','title: 公开博客文章','summary: 人人可读的博客摘要','---','## 公开小节','','BLOG_BODY_SENTINEL','','![[私密知识笔记]]'].join('\n');
const MEMBERS=['---','title: 成员博客文章','summary: 成员可见的摘要','---','MEMBERS_BLOG_SENTINEL'].join('\n');
const vault=()=>new Map([
  ['Mybase/wiki/主题/私密知识笔记.md',KB],
  ['Mybase/wiki/主题/公开博客文章.md',BLOG],
  ['Mybase/wiki/主题/成员博客文章.md',MEMBERS],
  ['Mybase/assets/documents/notes.txt','NOTES_BYTES'],
]);

async function site(t){
  const h=await harness(t,vault());
  const index=await h.connect();assert.equal((await h.sync()).state,'succeeded');
  const byTitle=title=>index.notes.find(n=>n.title===title).id;
  // 知识库文章即使设为公开（published+public）也只对管理员可见；博客逐篇权限照旧。
  h.store.db.prepare("UPDATE articles SET ready=1,published=1,access='public',kind='knowledge' WHERE id=?").run(byTitle('私密知识笔记'));
  h.store.db.prepare("UPDATE articles SET ready=1,published=1,access='public',kind='blog' WHERE id=?").run(byTitle('公开博客文章'));
  h.store.db.prepare("UPDATE articles SET ready=1,published=1,access='members',kind='blog' WHERE id=?").run(byTitle('成员博客文章'));
  await h.store.createUser('reader','reader-test-password','member');
  const login=await h.send('/api/login',{method:'POST',body:{username:'reader',password:'reader-test-password'}});
  assert.equal(login.status,200);
  h.member={...await login.json(),cookie:login.headers.get('set-cookie').split(';')[0]};
  h.ids={kb:byTitle('私密知识笔记'),blog:byTitle('公开博客文章'),members:byTitle('成员博客文章')};
  return h;
}

test('游客与成员访问知识库栏和知识库文章得到无权访问页（403），不存在的文章仍 404',async t=>{
  const {send,ids,member}=await site(t);
  for(const [who,auth] of [['游客',null],['成员',member]]){
    const page=await send('/knowledge',{auth:auth||undefined});
    assert.equal(page.status,403,who+' 访问知识库栏返回 403');
    const html=await page.text();
    assert(html.includes('只对主人开放')&&html.includes('私人数据底座'),who+'看到的无权访问页点明知识库是私人数据底座');
    assert(html.includes('403 · PRIVATE GARDEN')&&html.includes('forbidden-lock'),who+'看到守门花园动画');
    assert(!html.includes('私密知识笔记')&&!html.includes('KNOWLEDGE_BODY_SENTINEL'),who+'的无权访问页不泄露知识库内容');
    assert.equal(html.includes('data-login-trigger'),!auth,who+'版登录按钮出现与否正确');
    const filtered=await send('/knowledge?topic=%E4%B8%BB%E9%A2%98&page=2',{auth:auth||undefined});
    assert.equal(filtered.status,403,who+'带筛选分页参数访问知识库栏同样 403');
    const note=await send('/notes/'+ids.kb,{auth:auth||undefined});
    assert.equal(note.status,403,who+'访问知识库文章地址返回 403');
    const noteHtml=await note.text();
    assert(!noteHtml.includes('私密知识笔记')&&!noteHtml.includes('KNOWLEDGE_BODY_SENTINEL')&&!noteHtml.includes('应当保密的知识摘要'),who+'的无权访问页不带标题、正文或摘要');
  }
  assert.equal((await send('/notes/不存在的文章')).status,404,'不存在的文章仍返回 404');
});

test('无权访问页的访客差异：游客带登录按钮，成员无登录按钮但引导去博客',async t=>{
  const {send,member}=await site(t);
  const guest=await(await send('/knowledge')).text();
  assert(guest.includes('<button type="button" class="button-primary" data-login-trigger>登录 ↗</button>'),'游客版提供登录按钮');
  assert(guest.includes('href="/"'),'提供回首页入口');
  const memberPage=await(await send('/knowledge',{auth:member})).text();
  assert(!memberPage.includes('data-login-trigger'),'成员版没有登录按钮');
  assert(memberPage.includes('href="/blog"'),'成员版引导去博客');
  assert(memberPage.includes('博客与项目依然向你开放'),'成员文案有调整');
});

test('管理员照常使用知识库：列表、文章页与 API 都正常',async t=>{
  const {send,admin,ids,member}=await site(t);
  const listing=await send('/knowledge',{auth:admin});
  assert.equal(listing.status,200);
  const listingHtml=await listing.text();
  assert(listingHtml.includes('私密知识笔记'),'管理员的知识库列表含知识库文章');
  assert.equal((await send('/notes/'+ids.kb,{auth:admin})).status,200,'管理员可读知识库文章');
  const api=await(await send('/api/articles',{auth:admin})).json();
  assert(api.some(a=>a.id===ids.kb),'管理员的文章 API 含知识库文章');
  const memberApi=await(await send('/api/articles',{auth:member})).json();
  assert(memberApi.some(a=>a.id===ids.members)&&!memberApi.some(a=>a.id===ids.kb),'成员的文章 API 只含博客、不含知识库');
  const guestApi=await(await send('/api/articles')).json();
  assert(guestApi.length===1&&guestApi[0].id===ids.blog,'游客的文章 API 只含公开博客');
  const search=await(await send('/api/articles?q=KNOWLEDGE_BODY_SENTINEL')).json();
  assert.deepEqual(search,[],'游客搜索知识库正文不泄露结果');
});

test('首页与侧栏计数不含知识库，附件与嵌入引用按权限收口，博客逐篇权限不变',async t=>{
  const {send,ids,member,store}=await site(t);
  const home=await(await send('/')).text();
  assert(!home.includes('私密知识笔记'),'游客首页精选与最近更新不含知识库文章');
  assert(home.includes('>知识库</span></a>'),'游客侧栏知识库入口没有计数徽章');
  const assetId=Object.values(store.article(ids.kb).refs).find(r=>r.kind==='asset').id;
  assert.equal((await send(`/media/${ids.kb}/${assetId}`)).status,404,'游客取知识库附件 404');
  assert.equal((await send(`/media/${ids.kb}/${assetId}`,{auth:member})).status,404,'成员取知识库附件 404');
  assert.equal((await send(`/media/${ids.kb}/${assetId}`,{auth:{cookie:'workbench_session=invalid'}})).status,404,'无效会话取知识库附件 404');
  const blogPage=await(await send('/notes/'+ids.blog)).text();
  assert(blogPage.includes('BLOG_BODY_SENTINEL'),'游客可读公开博客');
  assert(blogPage.includes('引用未发布或无权访问')&&!blogPage.includes('KNOWLEDGE_BODY_SENTINEL'),'博客里嵌入的知识库文章对游客只显示占位');
  assert.equal((await send('/notes/'+ids.members)).status,404,'members 博客对游客仍 404');
  assert.equal((await send('/notes/'+ids.members,{auth:member})).status,200,'members 博客对成员仍可读');
  assert.equal((await send('/notes/'+ids.members,{auth:{cookie:'workbench_session=invalid'}})).status,404,'无效会话读 members 博客仍 404');
  assert.equal((await send('/blog')).status,200,'游客可以浏览博客栏列表');
  const blogList=await(await send('/blog')).text();
  assert(!blogList.includes('私密知识笔记'),'博客栏列表不含知识库文章');
});
