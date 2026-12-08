import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {createApp} from '../src/app.mjs';
import {request} from './http.mjs';
import {validateGitHubSource} from '../src/github-source.mjs';

const source={repository:'owner/wiki',ref:'main',root:'Mybase/wiki',assetRoots:['Mybase/assets'],cacheSeconds:30};
const digest=bytes=>createHash('sha1').update(`blob ${Buffer.byteLength(bytes)}\0`).update(bytes).digest('hex');
function gitFixture(){
  const files=new Map([
    ['Mybase/wiki/主题/公开.md','---\ntitle: 远程公开文章\ntags: [GitHub]\n---\nVERSION_1\n[[私密]]\n![[私密]]\n[[私密别名]]\n[[附件.txt]]\n[外部私人路径](../../raw/secret.txt)'],
    ['Mybase/wiki/主题/私密.md','---\ntitle: 远程私密文章\naliases: [私密别名]\n---\nPRIVATE_GITHUB_SENTINEL\n[[附件.txt]]'],
    ['Mybase/wiki/主题/另一个.md','OTHER_PRIVATE_SENTINEL'],
    ['Mybase/assets/附件.txt','GITHUB_ATTACHMENT'],
  ]);
  const calls=[];const blobs=new Map();let failure=null;let rawFailure=null;let corrupt=false;let gate=null;let truncated=false;
  const json=value=>new Response(JSON.stringify(value),{headers:{'Content-Type':'application/json'}});
  const fetchImpl=async(input,options)=>{
    const url=new URL(input);assert.equal(url.hostname,'api.github.com');
    calls.push({url:url.href,headers:{...options.headers}});
    assert.equal(options.headers.Authorization,'Bearer unit-only-token');
    if(failure)return new Response('{}',{status:failure});
    if(gate&&options.headers.Accept.includes('raw'))await gate.promise;
    if(rawFailure&&options.headers.Accept.includes('raw'))return new Response('{}',{status:rawFailure});
    const prefix='/repos/owner/wiki/';if(!url.pathname.startsWith(prefix))return new Response('{}',{status:404});
    const endpoint=decodeURIComponent(url.pathname.slice(prefix.length));
    if(endpoint==='contents/Mybase')return json([{name:'wiki',type:'dir',sha:'a'.repeat(40)},{name:'assets',type:'dir',sha:'b'.repeat(40)}]);
    if(endpoint.startsWith('git/trees/')){
      const root=endpoint.endsWith('a'.repeat(40))?'Mybase/wiki/':'Mybase/assets/';
      const tree=[...files].filter(([p])=>p.startsWith(root)).map(([p,bytes])=>{blobs.set(digest(bytes),bytes);return {path:p.slice(root.length),sha:digest(bytes),mode:'100644',type:'blob'};});
      if(root.includes('/wiki/'))tree.push({path:'危险链接.md',sha:'c'.repeat(40),mode:'120000',type:'blob'});
      return json({tree,truncated});
    }
    if(endpoint.startsWith('contents/')||endpoint.startsWith('git/blobs/')){
      const p=endpoint.slice('contents/'.length);const bytes=endpoint.startsWith('git/blobs/')?blobs.get(endpoint.slice('git/blobs/'.length)):files.get(p);
      if(bytes===undefined)return new Response('{}',{status:404});
      const etag='"'+digest(bytes)+'"';
      if(options.headers['If-None-Match']===etag)return new Response(null,{status:304,headers:{etag}});
      return new Response(corrupt?'CORRUPTED_BYTES':bytes,{headers:{etag}});
    }
    return new Response('{}',{status:404});
  };
  return {files,calls,fetchImpl,setFailure:value=>failure=value,setRawFailure:value=>rawFailure=value,setCorrupt:value=>corrupt=value,setTruncated:value=>truncated=value,block:()=>{let resolve;const promise=new Promise(r=>resolve=r);gate={promise};return ()=>{gate=null;resolve();};}};
}

test('GitHub 来源拒绝任意 URL 与越界目录',()=>{
  assert.equal(validateGitHubSource({...source,repository:'https://github.com/owner/wiki.git'}).repository,'owner/wiki');
  assert.throws(()=>validateGitHubSource({...source,repository:'https://127.0.0.1/private'}));
  assert.throws(()=>validateGitHubSource({...source,root:'../raw'}));
  assert.throws(()=>validateGitHubSource({...source,cacheSeconds:0}));
});

test('GitHub 本地读取：后台同步、原子版本、权限、附件和失败恢复',async t=>{
  const temporary=fs.mkdtempSync(path.join(os.tmpdir(),'homepage-github-'));
  const mock=gitFixture();let clock=Date.now();
  const {app,store,github,jobs}=await createApp({database:path.join(temporary,'db.sqlite'),contentDir:path.join(temporary,'content'),publicUrl:'http://localhost:4310',adminUsername:'admin',adminPassword:'github-admin-password',githubToken:'unit-only-token',githubFetch:mock.fetchImpl,now:()=>clock});
  t.after(()=>{store.close();fs.rmSync(temporary,{recursive:true,force:true});});
  const send=(url,{method='GET',body,auth}={})=>request(app,url,{method,headers:{...(body?{Origin:'http://localhost:4310','Content-Type':'application/json'}:{}),...(auth?{Cookie:auth.cookie,'X-CSRF-Token':auth.csrf}:{})},body:body?JSON.stringify(body):undefined});
  const login=async(username,password)=>{const response=await send('/api/login',{method:'POST',body:{username,password}});assert.equal(response.status,200);return {...await response.json(),cookie:response.headers.get('set-cookie').split(';')[0]};};
  const admin=await login('admin','github-admin-password');
  const setVisibility=(note,access='public',published=true)=>send('/api/admin/articles/'+note.id,{method:'PATCH',auth:admin,body:{published,access,kind:'knowledge',position:0}});
  const sync=async()=>{jobs.enqueue();const job=await jobs.runNext(github);assert.equal(job.state,'succeeded',job.error);return job;};
  let pub,secret,other;
  await t.test('连接只扫描目录、任务去重、未就绪不能展示',async()=>{
    assert.equal((await send('/api/admin/github')).status,401);
    const response=await send('/api/admin/github',{method:'POST',auth:admin,body:source});assert.equal(response.status,200);
    const index=await response.json();assert.equal(index.notes.length,3);assert.equal(index.job.state,'queued');
    pub=index.notes.find(n=>n.source.endsWith('/公开.md'));secret=index.notes.find(n=>n.source.endsWith('/私密.md'));other=index.notes.find(n=>n.source.endsWith('/另一个.md'));
    assert.equal(jobs.enqueue().id,index.job.id);
    assert.equal(mock.calls.filter(c=>c.headers.Accept.includes('raw')).length,0);
    assert.equal(store.articles(null).length,0);assert.equal(store.article(pub.id).ready,0);
    assert.equal((await setVisibility(pub)).status,409);
    assert.equal((await send('/notes/'+pub.id,{auth:admin})).status,503);
    assert(index.notes.every(n=>n.sourceUrl.startsWith('https://github.com/owner/wiki/blob/main/')));
    const info=JSON.stringify(await(await send('/api/admin/github',{auth:admin})).json());assert(!info.includes('unit-only-token'));
  });
  await t.test('后台准备内容，发布及所有正文读取不访问网络',async()=>{
    await sync();assert.equal(store.article(secret.id).ready,1);
    const before=mock.calls.length;
    assert.equal((await setVisibility(pub)).status,200);
    const response=await send('/notes/'+pub.id);const html=await response.text();assert.equal(response.status,200);assert(html.includes('VERSION_1'));assert(html.includes('远程公开文章'));
    assert(!html.includes('PRIVATE_GITHUB_SENTINEL'));assert(!html.includes('unit-only-token'));assert(!html.includes('secret.txt'));
    const publicList=await(await send('/api/articles')).json();assert.equal(publicList.length,1);assert.equal(publicList[0].title,'远程公开文章');
    await send('/');await send('/knowledge');await send('/knowledge?q=VERSION_1');
    const page=await(await send('/admin/source',{auth:admin})).text();assert(page.includes('GitHub 原文'));
    assert.equal(mock.calls.length,before);
  });
  await t.test('未授权正文、附件、搜索和来源不泄露内容或触发网络',async()=>{
    const before=mock.calls.length;
    assert.equal((await send('/notes/'+secret.id)).status,404);
    const assetId=Object.values(store.article(secret.id).refs).find(r=>r.kind==='asset').id;
    assert.equal((await send(`/media/${secret.id}/${assetId}`)).status,404);
    assert.equal((await send('/api/admin/source')).status,401);
    assert.deepEqual(await(await send('/api/articles?q=PRIVATE_GITHUB_SENTINEL')).json(),[]);
    assert.equal(mock.calls.length,before);
  });
  let member;
  await t.test('嵌入与别名按当前权限渲染，token缓存不泄露成员内容',async()=>{
    await store.createUser('reader','github-reader-password','member');member=await login('reader','github-reader-password');
    assert.equal((await setVisibility(secret,'members')).status,200);
    const html=await(await send('/notes/'+pub.id,{auth:member})).text();assert(html.includes('PRIVATE_GITHUB_SENTINEL'));assert.equal(store.article(pub.id).refs['私密别名'].id,secret.id);
    const guest=await(await send('/notes/'+pub.id)).text();assert(!guest.includes('PRIVATE_GITHUB_SENTINEL'));
    const assetId=Object.values(store.article(pub.id).refs).find(r=>r.kind==='asset').id;
    assert.equal(await(await send(`/media/${pub.id}/${assetId}`)).text(),'GITHUB_ATTACHMENT');
    assert.equal((await send(`/media/${secret.id}/${assetId}`)).status,404);
    assert.equal(await(await send(`/media/${secret.id}/${assetId}`,{auth:member})).text(),'GITHUB_ATTACHMENT');
    assert.equal((await send('/api/admin/github',{auth:member})).status,403);
  });
  await t.test('SHA不变不下载与重新解析正文；新版本同步后切换',async()=>{
    const oldUpdated=store.article(pub.id).updated;
    let refWrites=0;const prepare=store.db.prepare.bind(store.db);store.db.prepare=(sql,...args)=>{if(sql.includes('UPDATE articles SET refs='))refWrites++;return prepare(sql,...args);};
    let before=mock.calls.length;await sync();store.db.prepare=prepare;assert.equal(refWrites,0);assert(!mock.calls.slice(before).some(c=>c.headers.Accept.includes('raw')));assert.equal(store.article(pub.id).updated,oldUpdated);
    mock.files.set('Mybase/wiki/主题/公开.md','---\ntitle: 更新后的文章\n---\nVERSION_2\n[[附件.txt]]');clock+=31000;
    before=mock.calls.length;assert((await(await send('/notes/'+pub.id)).text()).includes('VERSION_1'));assert.equal(mock.calls.length,before);
    await sync();const html=await(await send('/notes/'+pub.id)).text();assert(html.includes('VERSION_2'));assert(!html.includes('VERSION_1'));
    assert.equal(store.article(pub.id).published,1);assert.equal(store.article(pub.id).access,'public');
    assert.equal(mock.calls.slice(before).filter(c=>c.headers.Accept.includes('raw')).length,1);
  });
  await t.test('同步进行中旧版本可读、撤权立即生效，新版本完成不恢复权限',async()=>{
    mock.files.set('Mybase/wiki/主题/公开.md','VERSION_3 without attachments');clock+=31000;
    const release=mock.block();jobs.enqueue();const inFlight=jobs.runNext(github);
    for(let i=0;i<100&&!mock.calls.at(-1)?.headers.Accept.includes('raw');i++)await new Promise(resolve=>setTimeout(resolve,1));
    const html=await(await send('/notes/'+pub.id)).text();assert(html.includes('VERSION_2'));
    assert.equal((await setVisibility(pub,'public',false)).status,200);
    assert.equal((await send('/notes/'+pub.id)).status,404);release();assert.equal((await inFlight).state,'succeeded');
    assert.equal(store.article(pub.id).published,0);assert.equal((await setVisibility(pub)).status,200);
    assert((await(await send('/notes/'+pub.id)).text()).includes('VERSION_3'));
  });
  await t.test('下载失败或blob版本不匹配时保留已有正文、摘要与搜索版本',async()=>{
    mock.files.set('Mybase/wiki/主题/公开.md','BROKEN_NEXT_VERSION');clock+=31000;
    mock.setRawFailure(404);await assert.rejects(github.syncContents(),{status:502});mock.setRawFailure(null);
    assert.equal(store.article(pub.id).body,'VERSION_3 without attachments');assert.equal(store.articlePage(null,{query:'BROKEN_NEXT_VERSION'}).total,0);
    mock.setCorrupt(true);await assert.rejects(github.syncContents(),{status:502});mock.setCorrupt(false);
    assert.equal(store.article(pub.id).body,'VERSION_3 without attachments');
    mock.files.set('Mybase/wiki/主题/公开.md','VERSION_3 without attachments');await sync();
  });
  await t.test('正文移除引用后旧附件不可访问，附件请求期间撤权也生效',async()=>{
    const assetId=Object.values(store.article(secret.id).refs).find(r=>r.kind==='asset').id;
    assert.equal((await send(`/media/${pub.id}/${assetId}`)).status,404);
    clock+=31000;store.db.exec('DELETE FROM github_files');const release=mock.block();const before=mock.calls.length;
    const inFlight=send(`/media/${secret.id}/${assetId}`,{auth:member});
    for(let i=0;i<100&&mock.calls.length===before;i++)await new Promise(resolve=>setTimeout(resolve,1));
    await setVisibility(secret,'admin',false);release();assert.equal((await inFlight).status,404);
    await setVisibility(secret,'members');
  });
  await t.test('目录失败保留内容，后台任务记录失败且退避重试',async()=>{
    mock.setFailure(404);assert.equal((await send('/api/admin/github',{method:'POST',auth:admin,body:{...source,ref:'missing'}})).status,404);
    assert.equal(github.config().ref,'main');assert.equal(store.article(pub.id).published,1);mock.setFailure(null);
    mock.setTruncated(true);const response=await send('/api/admin/github/refresh',{method:'POST',auth:admin,body:{}});assert.equal(response.status,202);
    const job=await jobs.runNext(github);assert.equal(job.state,'queued');assert.equal(job.attempts,1);assert(job.error);assert.equal(await jobs.runNext(github),null);
    assert((await(await send('/notes/'+pub.id)).text()).includes('VERSION_3'));
    mock.setTruncated(false);clock+=31000;assert.equal((await jobs.runNext(github)).state,'succeeded');
    const before=mock.calls.length;assert.equal((await send('/api/admin/github',{method:'POST',auth:admin,body:{...source,repository:'https://evil.test/repo'}})).status,400);assert.equal(mock.calls.length,before);
  });
  await t.test('GitHub断连时已同步页面可读，源文件删除在成功同步后撤回',async()=>{
    mock.setFailure(503);clock+=600000;const before=mock.calls.length;
    for(const route of ['/','/knowledge','/knowledge?q=VERSION_3','/notes/'+pub.id])assert.equal((await send(route)).status,200);
    assert.equal(mock.calls.length,before);mock.setFailure(null);
    mock.files.delete('Mybase/wiki/主题/公开.md');await sync();
    assert.equal((await send('/notes/'+pub.id)).status,404);assert.equal(store.article(pub.id),null);
    assert.equal(store.article(secret.id).access,'members');assert.equal(store.article(secret.id).published,1);assert.equal(store.article(other.id).published,0);
    assert.deepEqual(await(await send('/api/articles')).json(),[]);
  });
});
