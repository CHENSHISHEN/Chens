import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { request as memoryRequest } from './http.mjs';
import { createApp } from '../src/app.mjs';
import { catalog, exportContent } from '../src/publisher.mjs';
import { hash, safeFile } from '../src/common.mjs';
import {createPublisherApp} from '../src/publisher-app.mjs';
import {runPublish} from '../src/publish-command.mjs';
import {readSourceIndex} from '../src/source-index.mjs';

function fixture(t) {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'chen-workbench-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const vault=path.join(root,'vault');
  fs.mkdirSync(path.join(vault,'wiki','主题'),{recursive:true});
  fs.mkdirSync(path.join(vault,'assets'),{recursive:true});
  fs.writeFileSync(path.join(vault,'wiki','主题','公开.md'),'---\ntitle: 公开文章\ntags: [测试]\nsource: /private/secret/source\n---\n# 中文标题\n初始正文 [[私密]] [[未选择]] [[下载.txt]]\n\n`[[未选择]]`\n\n<script>alert("xss")</script>\n');
  fs.writeFileSync(path.join(vault,'wiki','主题','私密.md'),'---\ntitle: 绝密标题\n---\nPRIVATE_SENTINEL\n![[下载.txt]]');
  fs.writeFileSync(path.join(vault,'wiki','主题','未选择.md'),'NEVER_EXPORT_THIS');
  fs.writeFileSync(path.join(vault,'assets','下载.txt'),'ATTACHMENT_SENTINEL');
  return {root,vault,config:{vault,root:'wiki',attachmentRoots:['assets'],include:['wiki/主题/公开.md','wiki/主题/私密.md'],directories:[],output:path.join(root,'content'),state:path.join(root,'state.json')}};
}

test('发布只包含显式选择与实际引用的附件，剥离私有 frontmatter',t=>{
  const {config}=fixture(t);
  const output=exportContent(config);
  assert.equal(output.articles,2);assert.equal(output.assets,1);
  assert(output.warnings.some(w=>w.target === '未选择'));
  const pointer=JSON.parse(fs.readFileSync(path.join(config.output,'current.json')));
  const raw=fs.readFileSync(path.join(config.output,pointer.manifest),'utf8');
  assert.equal(hash(raw),pointer.hash);
  assert(!raw.includes('NEVER_EXPORT_THIS'));assert(!raw.includes('/private/secret/source'));
  const manifest=JSON.parse(raw);const first=manifest.articles.find(a=>a.title === '公开文章');
  assert(!Object.hasOwn(first.refs,'未选择'));assert.equal(first.refs['私密'].kind,'article');
  const again=exportContent(config);const second=JSON.parse(fs.readFileSync(path.join(config.output,`releases/${again.version}/manifest.json`)));
  assert.equal(first.id,second.articles.find(a=>a.title === first.title).id);
});

test('发布默认不选择笔记，拒绝越界路径、软链接与 vault 内输出',t=>{
  const {root,vault,config}=fixture(t);
  assert.equal(exportContent({...config,include:[]}).articles,0);
  assert.throws(()=>exportContent({...config,include:['../secret.md']}),/不存在/);
  fs.writeFileSync(path.join(root,'outside.txt'),'secret');
  fs.symlinkSync(path.join(root,'outside.txt'),path.join(vault,'assets','escape.txt'));
  assert.throws(()=>safeFile(vault,'assets/escape.txt'),/超出/);
  assert.throws(()=>exportContent({...config,output:path.join(vault,'published')}),/之外/);
  assert(!catalog(config).some(n=>n.source.includes('escape')));
});

test('重名双链不静默选择；代码中的链接不触发附件导出',t=>{
  const {vault,config}=fixture(t);
  fs.mkdirSync(path.join(vault,'wiki','另一个主题'));
  fs.writeFileSync(path.join(vault,'wiki','另一个主题','私密.md'),'second private note');
  fs.writeFileSync(path.join(vault,'wiki','顶层.md'),'[[私密]]\n\n```text\n[[代码附件.txt]]\n```');
  fs.writeFileSync(path.join(vault,'assets','代码附件.txt'),'DO_NOT_EXPORT_CODE_REF');
  const result=exportContent({...config,include:['wiki/顶层.md']});
  assert.equal(result.assets,0);assert(result.warnings.some(w=>w.reason.includes('歧义')));
});

test('不规范 YAML 不阻断整个知识库目录；仅选中时给出元数据提示',t=>{
  const {vault,config}=fixture(t);
  fs.writeFileSync(path.join(vault,'wiki','格式错误.md'),'---\ntitle: Redis:\nsource: secret\n---\n正文依然可读');
  const notes=catalog(config);const note=notes.find(n=>n.source === 'wiki/格式错误.md');assert.equal(note.title,'格式错误');assert(note.warning);
  const result=exportContent({...config,include:['wiki/格式错误.md']});assert.equal(result.articles,1);assert(result.warnings.some(w=>w.target === 'frontmatter'));
});

test('本地发布端检查 Host 与请求令牌；下载清单可通过 CLI 导入且持久保存选择',async t=>{
  const {root,config}=fixture(t);
  const filename=path.join(root,'publish.json');fs.writeFileSync(filename,JSON.stringify({...config,include:[]}));
  const app=createPublisherApp({filename,origin:'http://127.0.0.1:4311'});
  assert.equal((await memoryRequest(app,'http://evil.test:4311/api/catalog')).status,403);
  const page=await(await memoryRequest(app,'http://127.0.0.1:4311/')).text();
  const token=/name="csrf-token" content="([a-f0-9]+)"/.exec(page)[1];
  const notes=await(await memoryRequest(app,'http://127.0.0.1:4311/api/catalog')).json();assert.equal(notes.notes.length,3);
  const send=origin=>memoryRequest(app,'http://127.0.0.1:4311/api/export',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json','X-CSRF-Token':token},body:JSON.stringify({include:['wiki/主题/公开.md']})});
  assert.equal((await send('https://other.test')).status,403);assert.equal((await send('http://127.0.0.1:4311')).status,200);
  const selection=path.join(root,'homepage-selection.json');fs.writeFileSync(selection,JSON.stringify({include:['wiki/主题/私密.md']}));
  const result=runPublish({command:'export',filename,selection});assert.equal(result.articles,1);
  assert.deepEqual(JSON.parse(fs.readFileSync(filename)).include,['wiki/主题/私密.md']);
  const index=readSourceIndex(config.output);assert.equal(index.notes.length,3);assert.equal(index.notes.filter(n=>n.selected).length,1);assert(!JSON.stringify(index).includes('PRIVATE_SENTINEL'));
});

test('旧数据库升级保留自定义挂载点并默认设为私人',async t=>{
  const {root}=fixture(t);const filename=path.join(root,'legacy.sqlite');
  const {DatabaseSync}=await import('node:sqlite');const legacy=new DatabaseSync(filename);
  legacy.exec('CREATE TABLE apps(id TEXT PRIMARY KEY,label TEXT,description TEXT,href TEXT,visible INTEGER,position INTEGER)');
  legacy.prepare('INSERT INTO apps VALUES (?,?,?,?,?,?)').run('legacy','PRIVATE_LEGACY','private','https://private.example.test',1,0);legacy.close();
  const {Store}=await import('../src/store.mjs');const store=new Store(filename);t.after(()=>store.close());
  assert(store.apps(true).some(a=>a.id==='legacy'&&a.audience==='admin'));assert(!store.apps().some(a=>a.id==='legacy'));assert.equal(store.navigation().length,5);
});

test('端到端：认证、ACL、正文更新、附件、撤回、导入失败与持久化',async t=>{
  const {root,vault,config}=fixture(t);
  exportContent(config);
  const options={database:path.join(root,'data','test.sqlite'),contentDir:config.output,publicUrl:'http://localhost:4310',adminUsername:'chen',adminPassword:'administrator-test-password'};
  const {app,store}=await createApp(options);
  t.after(()=>store.close());
  const base='http://localhost:4310';
  const request=(url,{method='GET',body,auth,origin='http://localhost:4310',csrf=true}={})=>memoryRequest(app,base+url,{method,headers:{...(body?{'Content-Type':'application/json'}:{}),...(method!=='GET'?{Origin:origin}:{}),...(auth?{Cookie:auth.cookie,...(csrf?{'X-CSRF-Token':auth.csrf}:{})}: {})},body:body?JSON.stringify(body):undefined,redirect:'manual'});
  const login=async(username,password)=>{
    const response=await request('/api/login',{method:'POST',body:{username,password}});assert.equal(response.status,200);
    const data=await response.json();return {...data,cookie:response.headers.get('set-cookie').split(';')[0],setCookie:response.headers.get('set-cookie')};
  };
  await t.test('没有发布的内容对游客不可见，新文章默认仅管理员草稿',async()=>{
    assert.deepEqual(await (await request('/api/articles')).json(),[]);
    assert.equal((await request('/admin')).status,302);
    assert.equal((await request('/api/admin/status')).status,401);
    for(const a of store.articles({role:'admin'})){assert.equal(a.published,0);assert.equal(a.access,'admin');}
  });
  const admin=await login('chen',options.adminPassword);
  const publicArticle=store.articles(admin.user).find(a=>a.title === '公开文章');
  const privateArticle=store.articles(admin.user).find(a=>a.title === '绝密标题');
  await t.test('会话受 HttpOnly 与 SameSite 保护；错误密码和跨站登录失败',async()=>{
    assert.match(admin.setCookie,/HttpOnly/);assert.match(admin.setCookie,/SameSite=Strict/);
    assert.equal((await request('/api/login',{method:'POST',body:{username:'chen',password:'wrong'}})).status,401);
    assert.equal((await request('/api/login',{method:'POST',origin:'https://other.test',body:{username:'chen',password:options.adminPassword}})).status,403);
  });
  const update=(article,auth,overrides={},csrf=true)=>request('/api/admin/articles/'+article.id,{method:'PATCH',auth,csrf,body:{published:true,access:'public',kind:'blog',position:0,...overrides}});
  await t.test('管理员写操作必须通过 CSRF；公开正文与受保护引用分开处理',async()=>{
    assert.equal((await update(publicArticle,admin,{},false)).status,403);
    assert.equal((await update(publicArticle,admin)).status,200);
    const page=await (await request('/notes/'+publicArticle.id)).text();
    assert(page.includes('公开文章'));assert(!page.includes('绝密标题'));assert(!page.includes('<script>alert'));
    assert(page.includes('id="中文标题"'));assert(page.includes('引用未发布或无权访问'));
    assert.equal((await request('/notes/'+privateArticle.id)).status,403,'知识库栏文章对游客输出无权访问页');
  });
  await t.test('游客搜索不泄露私有标题、正文或数量，附件须经所属文章权限判定',async()=>{
    const search=await (await request('/api/articles?q=PRIVATE_SENTINEL')).json();assert.deepEqual(search,[]);
    const guest=await (await request('/api/articles')).json();assert.equal(guest.length,1);
    const assetId=publicArticle.refs['下载.txt'].id;
    assert.equal((await request(`/media/${publicArticle.id}/${assetId}`)).status,200);
    assert.equal((await request(`/media/${privateArticle.id}/${assetId}`)).status,404);
    assert.equal((await request(`/media/${publicArticle.id}/wrong-id`)).status,404);
    assert.equal((await request('/content/current.json')).status,404);
    assert.equal((await request('/assets/../.env')).status,404);
  });
  let member;
  await t.test('成员仅可读取授权内容，不能写入管理员接口',async()=>{
    assert.equal((await request('/api/admin/users',{method:'POST',auth:admin,body:{username:'reader',password:'reader-test-password',role:'member'}})).status,200);
    member=await login('reader','reader-test-password');
    await update(privateArticle,admin,{access:'members'});
    assert.equal((await request('/notes/'+privateArticle.id)).status,404);
    assert.equal((await request('/notes/'+privateArticle.id,{auth:member})).status,200);
    assert.equal((await update(privateArticle,member)).status,403);
    assert.equal((await request('/api/admin/status',{auth:member})).status,403);
  });
  await t.test('无需重启，内容导入后立即更新，同时保留发布与权限配置',async()=>{
    const file=path.join(vault,'wiki','主题','公开.md');fs.appendFileSync(file,'\nUPDATED_WITHOUT_REBUILD');
    exportContent(config);
    const response=await request('/notes/'+publicArticle.id);assert.equal(response.status,200);assert((await response.text()).includes('UPDATED_WITHOUT_REBUILD'));
    assert.equal(store.article(publicArticle.id).published,1);assert.equal(store.article(privateArticle.id).access,'members');
  });
  await t.test('篡改清单或附件时保留旧完整版本，不发生部分导入',async()=>{
    exportContent(config);
    const pointer=JSON.parse(fs.readFileSync(path.join(config.output,'current.json')));
    const manifestFile=path.join(config.output,pointer.manifest);
    fs.appendFileSync(manifestFile,' ');
    assert.equal((await request('/notes/'+publicArticle.id)).status,200);assert.equal(store.syncStatus.ok,false);
    exportContent(config);
    const p=JSON.parse(fs.readFileSync(path.join(config.output,'current.json')));const m=JSON.parse(fs.readFileSync(path.join(config.output,p.manifest)));
    fs.writeFileSync(path.join(path.dirname(path.join(config.output,p.manifest)),m.assets[0].file),'tampered');
    assert.equal((await request('/notes/'+publicArticle.id)).status,200);assert.equal(store.syncStatus.ok,false);
    assert((await (await request('/notes/'+publicArticle.id)).text()).includes('UPDATED_WITHOUT_REBUILD'));
  });
  await t.test('隐藏主题只改导航；应用链接拒绝脚本和协议相对地址',async()=>{
    const response=await request('/api/admin/topics/'+encodeURIComponent('主题'),{method:'PATCH',auth:admin,body:{label:'新的主题名称',visible:false,position:3}});assert.equal(response.status,200);
    assert.equal((await request('/notes/'+publicArticle.id)).status,200);
    assert.equal((await request('/api/admin/apps',{method:'POST',auth:admin,body:{label:'unsafe',description:'',href:'javascript:alert(1)',visible:true,position:1}})).status,400);
    assert.equal((await request('/api/admin/apps',{method:'POST',auth:admin,body:{label:'unsafe',description:'',href:'//evil.test',visible:true,position:1}})).status,400);
  });
  await t.test('完整撤回移除正文、附件和搜索；重新导入恢复为草稿',async()=>{
    exportContent({...config,include:[]});await request('/');
    assert.equal((await request('/notes/'+publicArticle.id,{auth:admin})).status,404);
    assert.equal(store.db.prepare('SELECT count(*) AS n FROM assets').get().n,0);
    assert.equal(store.db.prepare('SELECT count(*) AS n FROM articles').get().n,0);
    exportContent(config);await request('/');
    assert.equal(store.article(publicArticle.id).published,0);assert.equal(store.article(publicArticle.id).access,'admin');
  });
  await t.test('配置和登录在重新打开数据库后仍保留',async()=>{
    const {Store}=await import('../src/store.mjs');const reopened=new Store(options.database);
    assert.equal(reopened.topics()[0].label,'新的主题名称');assert.equal(reopened.topics()[0].visible,0);assert.equal(reopened.session(admin.cookie.split('=')[1]).username,'chen');reopened.close();
  });
  await t.test('公开花园与私人工作台隔离，来源目录仅管理员可读',async()=>{
    const privateMount=await request('/api/admin/apps',{method:'POST',auth:admin,body:{label:'PRIVATE_WORKBENCH_ENTRY',description:'private',href:'https://private.example.test',visible:true,position:1}});assert.equal(privateMount.status,200);
    const publicMount=await request('/api/admin/apps',{method:'POST',auth:admin,body:{label:'PUBLIC_GARDEN_LINK',description:'public',href:'https://public.example.test',visible:true,position:2,audience:'public'}});assert.equal(publicMount.status,200);
    const html=await(await request('/')).text();assert(html.includes('数字花园'));assert(html.includes('PUBLIC_GARDEN_LINK'));assert(!html.includes('PRIVATE_WORKBENCH_ENTRY'));assert(!html.includes('private.example.test'));assert(!html.includes('私人工作台'));assert(!html.includes('PERSONAL OPERATING SPACE'));
    assert.equal((await request('/workspace')).status,404);assert.equal((await request('/workspace',{auth:member})).status,404);
    const privateHtml=await(await request('/workspace',{auth:admin})).text();assert(privateHtml.includes('PRIVATE_WORKBENCH_ENTRY'));assert(privateHtml.includes('noindex,nofollow'));
    assert.equal((await request('/api/admin/source')).status,401);assert.equal((await request('/api/admin/source',{auth:member})).status,403);
    const source=await(await request('/api/admin/source',{auth:admin})).json();assert.equal(source.connected,true);assert.equal(source.notes.length,3);assert(!JSON.stringify(source).includes('NEVER_EXPORT_THIS'));
    assert.equal((await request('/source-catalog.json')).status,404);
    const sourcePage=await(await request('/admin/source',{auth:admin})).text();assert(sourcePage.includes('GitHub 内容源'));assert(!sourcePage.includes('PRIVATE_SENTINEL'));
  });
  await t.test('修改密码撤销现有会话，旧密码不能再次登录',async()=>{
    assert.equal((await request('/api/account/password',{method:'POST',auth:member,body:{currentPassword:'reader-test-password',newPassword:'new-reader-test-password'}})).status,200);
    assert.equal((await (await request('/api/session',{auth:member})).json()).user,null);
    assert.equal((await request('/api/login',{method:'POST',body:{username:'reader',password:'reader-test-password'}})).status,401);
    assert.equal((await login('reader','new-reader-test-password')).user.role,'member');
  });
});
