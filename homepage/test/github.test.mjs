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
const digest=bytes=>createHash('sha1').update(bytes).digest('hex');
function gitFixture(){
  const files=new Map([
    ['Mybase/wiki/主题/公开.md','---\ntitle: 远程公开文章\ntags: [GitHub]\n---\nVERSION_1\n[[私密]]\n![[私密]]\n[[私密别名]]\n[[附件.txt]]\n[外部私人路径](../../raw/secret.txt)'],
    ['Mybase/wiki/主题/私密.md','---\ntitle: 远程私密文章\naliases: [私密别名]\n---\nPRIVATE_GITHUB_SENTINEL\n[[附件.txt]]'],
    ['Mybase/wiki/主题/另一个.md','OTHER_PRIVATE_SENTINEL'],
    ['Mybase/assets/附件.txt','GITHUB_ATTACHMENT'],
  ]);
  const calls=[];let failure=null;let gate=null;let truncated=false;
  const json=value=>new Response(JSON.stringify(value),{headers:{'Content-Type':'application/json'}});
  const fetchImpl=async(input,options)=>{
    const url=new URL(input);assert.equal(url.hostname,'api.github.com');
    calls.push({url:url.href,headers:{...options.headers}});
    assert.equal(options.headers.Authorization,'Bearer unit-only-token');
    if(failure)return new Response('{}',{status:failure});
    if(gate&&options.headers.Accept.includes('raw'))await gate.promise;
    const prefix='/repos/owner/wiki/';if(!url.pathname.startsWith(prefix))return new Response('{}',{status:404});
    const endpoint=decodeURIComponent(url.pathname.slice(prefix.length));
    if(endpoint==='contents/Mybase')return json([{name:'wiki',type:'dir',sha:'a'.repeat(40)},{name:'assets',type:'dir',sha:'b'.repeat(40)}]);
    if(endpoint.startsWith('git/trees/')){
      const root=endpoint.endsWith('a'.repeat(40))?'Mybase/wiki/':'Mybase/assets/';
      const tree=[...files].filter(([p])=>p.startsWith(root)).map(([p,bytes])=>({path:p.slice(root.length),sha:digest(bytes),mode:'100644',type:'blob'}));
      if(root.includes('/wiki/'))tree.push({path:'危险链接.md',sha:'c'.repeat(40),mode:'120000',type:'blob'});
      return json({tree,truncated});
    }
    if(endpoint.startsWith('contents/')){
      const p=endpoint.slice('contents/'.length);const bytes=files.get(p);
      if(bytes===undefined)return new Response('{}',{status:404});
      const etag='"'+digest(bytes)+'"';
      if(options.headers['If-None-Match']===etag)return new Response(null,{status:304,headers:{etag}});
      return new Response(bytes,{headers:{etag}});
    }
    return new Response('{}',{status:404});
  };
  return {files,calls,fetchImpl,setFailure:value=>failure=value,setTruncated:value=>truncated=value,block:()=>{let resolve;const promise=new Promise(r=>resolve=r);gate={promise};return ()=>{gate=null;resolve();};}};
}

test('GitHub 来源拒绝任意 URL 与越界目录',()=>{
  assert.equal(validateGitHubSource({...source,repository:'https://github.com/owner/wiki.git'}).repository,'owner/wiki');
  assert.throws(()=>validateGitHubSource({...source,repository:'https://127.0.0.1/private'}));
  assert.throws(()=>validateGitHubSource({...source,root:'../raw'}));
  assert.throws(()=>validateGitHubSource({...source,cacheSeconds:0}));
});

test('GitHub 直读：配置即展示、缓存更新、权限、附件、删除与失败保持配置',async t=>{
  const temporary=fs.mkdtempSync(path.join(os.tmpdir(),'homepage-github-'));
  const mock=gitFixture();let clock=Date.now();
  const {app,store,github}=await createApp({database:path.join(temporary,'db.sqlite'),contentDir:path.join(temporary,'content'),publicUrl:'http://localhost:4310',adminUsername:'admin',adminPassword:'github-admin-password',githubToken:'unit-only-token',githubFetch:mock.fetchImpl,now:()=>clock});
  t.after(()=>{store.close();fs.rmSync(temporary,{recursive:true,force:true});});
  const send=(url,{method='GET',body,auth}={})=>request(app,url,{method,headers:{...(body?{Origin:'http://localhost:4310','Content-Type':'application/json'}:{}),...(auth?{Cookie:auth.cookie,'X-CSRF-Token':auth.csrf}:{})},body:body?JSON.stringify(body):undefined});
  const login=async(username,password)=>{const response=await send('/api/login',{method:'POST',body:{username,password}});assert.equal(response.status,200);return {...await response.json(),cookie:response.headers.get('set-cookie').split(';')[0]};};
  const admin=await login('admin','github-admin-password');
  const setVisibility=(note,access='public',published=true)=>send('/api/admin/articles/'+note.id,{method:'PATCH',auth:admin,body:{published,access,kind:'knowledge',position:0}});
  let pub,secret,other;
  await t.test('连接只读取目录，默认无文章公开，不读取全部正文',async()=>{
    assert.equal((await send('/api/admin/github')).status,401);
    const response=await send('/api/admin/github',{method:'POST',auth:admin,body:source});assert.equal(response.status,200);
    const index=await response.json();assert.equal(index.notes.length,3);
    pub=index.notes.find(n=>n.source.endsWith('/公开.md'));secret=index.notes.find(n=>n.source.endsWith('/私密.md'));other=index.notes.find(n=>n.source.endsWith('/另一个.md'));
    assert.equal(mock.calls.filter(c=>c.headers.Accept.includes('raw')).length,0);
    assert.equal(store.articles(null).length,0);assert.equal(store.article(pub.id).body,'');
    assert(index.notes.every(n=>n.sourceUrl.startsWith('https://github.com/owner/wiki/blob/main/')));
    const info=JSON.stringify(await(await send('/api/admin/github',{auth:admin})).json());assert(!info.includes('unit-only-token'));
  });
  await t.test('保存展示权限后直接读取 GitHub，没有导出或构建步骤',async()=>{
    assert.equal((await setVisibility(pub)).status,200);
    const response=await send('/notes/'+pub.id);const html=await response.text();assert.equal(response.status,200);assert(html.includes('VERSION_1'));assert(html.includes('远程公开文章'));
    assert(!html.includes('PRIVATE_GITHUB_SENTINEL'));assert(!html.includes('unit-only-token'));assert(!html.includes('secret.txt'));
    const publicList=await(await send('/api/articles')).json();assert.equal(publicList.length,1);assert.equal(publicList[0].title,'远程公开文章');
    const page=await(await send('/admin/source',{auth:admin})).text();assert(page.includes('GitHub 原文'));assert(!page.includes('data-source-download'));
  });
  await t.test('未授权正文、附件和目录请求不触发 GitHub 读取',async()=>{
    const before=mock.calls.length;
    assert.equal((await send('/notes/'+secret.id)).status,404);
    const assetId=Object.values(store.article(secret.id).refs).find(r=>r.kind==='asset').id;
    assert.equal((await send(`/media/${secret.id}/${assetId}`)).status,404);
    assert.equal((await send('/api/admin/source')).status,401);
    assert.equal((await send('/api/admin/github')).status,401);assert.equal(mock.calls.length,before);
    assert.deepEqual(await(await send('/api/articles?q=PRIVATE_GITHUB_SENTINEL')).json(),[]);
  });
  let member;
  await t.test('成员权限、嵌入和附件仍执行服务端鉴权',async()=>{
    await store.createUser('reader','github-reader-password','member');member=await login('reader','github-reader-password');
    assert.equal((await setVisibility(secret,'members')).status,200);
    assert.equal((await send('/notes/'+secret.id)).status,404);
    const html=await(await send('/notes/'+pub.id,{auth:member})).text();assert(html.includes('PRIVATE_GITHUB_SENTINEL'));assert.equal(store.article(pub.id).refs['私密别名'].id,secret.id);
    const assetId=Object.values(store.article(pub.id).refs).find(r=>r.kind==='asset').id;
    assert.equal(await(await send(`/media/${pub.id}/${assetId}`)).text(),'GITHUB_ATTACHMENT');
    assert.equal((await send(`/media/${secret.id}/${assetId}`)).status,404);
    assert.equal(await(await send(`/media/${secret.id}/${assetId}`,{auth:member})).text(),'GITHUB_ATTACHMENT');
    assert.equal((await send('/api/admin/github',{auth:member})).status,403);
  });
  await t.test('GitHub 更新经过条件缓存直接生效，保留展示与权限',async()=>{
    mock.files.set('Mybase/wiki/主题/公开.md','---\ntitle: 更新后的文章\n---\nVERSION_2\n[[附件.txt]]');clock+=31000;
    const html=await(await send('/notes/'+pub.id)).text();assert(html.includes('VERSION_2'));assert(!html.includes('VERSION_1'));
    assert.equal(store.article(pub.id).published,1);assert.equal(store.article(pub.id).access,'public');
    const before=mock.calls.length;await send('/notes/'+pub.id);assert.equal(mock.calls.length,before);
    clock+=31000;await send('/notes/'+pub.id);assert(mock.calls.at(-1).headers['If-None-Match']);
  });
  await t.test('正文移除引用后，旧附件链接不能继续访问',async()=>{
    const assetId=Object.values(store.article(pub.id).refs).find(r=>r.kind==='asset').id;
    mock.files.set('Mybase/wiki/主题/公开.md','VERSION_3 without attachments');clock+=31000;
    assert.equal((await send(`/media/${pub.id}/${assetId}`)).status,404);
  });
  await t.test('读取期间撤销权限会阻止响应，缓存不绕过权限',async()=>{
    clock+=31000;const release=mock.block();
    const before=mock.calls.length;const inFlight=send('/notes/'+pub.id);
    for(let i=0;i<100&&mock.calls.length===before;i++)await new Promise(resolve=>setTimeout(resolve,1));
    store.db.prepare('UPDATE articles SET published=0 WHERE id=?').run(pub.id);release();assert.equal((await inFlight).status,404);
    assert.equal((await setVisibility(pub)).status,200);
  });
  await t.test('配置或目录读取失败不会替换有效来源与展示配置',async()=>{
    mock.setFailure(404);const failed=await send('/api/admin/github',{method:'POST',auth:admin,body:{...source,ref:'missing'}});assert.equal(failed.status,404);
    assert.equal(github.config().ref,'main');assert.equal(store.article(pub.id).published,1);mock.setFailure(null);
    mock.setTruncated(true);const truncated=await send('/api/admin/github/refresh',{method:'POST',auth:admin,body:{}});assert.equal(truncated.status,502);assert(store.article(pub.id));mock.setTruncated(false);
    const before=mock.calls.length;assert.equal((await send('/api/admin/github',{method:'POST',auth:admin,body:{...source,repository:'https://evil.test/repo'}})).status,400);assert.equal(mock.calls.length,before);
  });
  await t.test('源文件删除后撤回正文与列表，目录刷新保留其余文章设置',async()=>{
    mock.files.delete('Mybase/wiki/主题/公开.md');clock+=31000;
    assert.equal((await send('/notes/'+pub.id)).status,404);assert.equal(store.article(pub.id),null);
    assert.equal((await send('/api/admin/github/refresh',{method:'POST',auth:admin,body:{}})).status,200);
    assert.equal(store.article(secret.id).access,'members');assert.equal(store.article(secret.id).published,1);assert.equal(store.article(other.id).published,0);
    assert.deepEqual(await(await send('/api/articles')).json(),[]);
  });
});
