import {test} from 'node:test';
import assert from 'node:assert/strict';
import {digest,harness} from './helpers/github-vault.mjs';

const RESUME_PDF='Mybase/assets/pdf/20230629_C00197005-邓俊-ETL工程师.pdf';
const NOTE='---\ntitle: 附件策略\n---\n正文\n![[assets/images/ok.png|ok]]\n![[assets/images/shot.png|shot]]\n[[assets/documents/spec.docx|spec]]\n[[assets/pdf/20230629_C00197005-邓俊-ETL工程师.pdf|resume]]\n';
const MANIFEST={
  '数据库/Hive/ok.png':'assets/images/ok.png',
  '项目经历/wfwg/UI/shot.png':'assets/images/shot.png',
  '数据库/spec.docx':'assets/documents/spec.docx',
  '面试/简历/C00197005-邓俊-ETL工程师.pdf':'assets/pdf/20230629_C00197005-邓俊-ETL工程师.pdf',
};

const vault=manifest=>new Map([
  ['Mybase/wiki/主题/文章.md',NOTE],
  ['Mybase/assets/images/ok.png','OK_IMAGE'],
  ['Mybase/assets/images/shot.png','SHOT_IMAGE'],
  ['Mybase/assets/documents/spec.docx','DOCX_BYTES'],
  [RESUME_PDF,'RESUME_PDF_BYTES'],
  ['Mybase/assets/attachment_manifest.json',manifest],
]);

test('同步后禁发附件不入库、不渲染为链接、不可下载，普通附件照常提供',async t=>{
  const {store,send,sync,connect}=await harness(t,vault(JSON.stringify(MANIFEST)));
  const index=await connect();const note=index.notes[0];
  const job=await sync();assert.equal(job.state,'succeeded',job.error);
  assert.deepEqual(store.db.prepare('SELECT path FROM github_assets').all().map(r=>r.path),['Mybase/assets/images/ok.png']);
  assert.equal(store.db.prepare('SELECT origin FROM github_assets').get().origin,'数据库/Hive/ok.png');
  store.db.prepare("UPDATE articles SET published=1,access='public',kind='blog' WHERE id=?").run(note.id);
  const html=await(await send('/notes/'+note.id)).text();
  const okId=Object.values(store.article(note.id).refs).find(r=>r.kind==='asset').id;
  assert(html.includes(`/media/${note.id}/${okId}`));
  assert(!html.includes('引用未发布或无权访问'),'被禁发的附件不留占位文字');
  assert(!html.includes('shot.png')&&!html.includes('spec.docx'));
  const ok=await send(`/media/${note.id}/${okId}`);assert.equal(ok.status,200);assert.equal(await ok.text(),'OK_IMAGE');
});

test('旧记录与未核验记录即使被正文引用也不能下载，管理员同样被拒绝',async t=>{
  const {store,send,admin,sync,connect}=await harness(t,vault(JSON.stringify(MANIFEST)));
  const note=(await connect()).notes[0];assert.equal((await sync()).state,'succeeded');
  store.db.prepare("UPDATE articles SET published=1,access='public',kind='blog' WHERE id=?").run(note.id);
  const key=store.article(note.id).source_key;
  const insert=store.db.prepare('INSERT INTO github_assets(id,source_key,path,mime,source_sha,origin) VALUES (?,?,?,?,?,?)');
  insert.run('legacy-docx',key,'Mybase/assets/documents/spec.docx','application/vnd.openxmlformats-officedocument.wordprocessingml.document','','');
  insert.run('legacy-dir',key,'Mybase/assets/images/shot.png','image/png','','项目经历/wfwg/UI/shot.png');
  insert.run('legacy-null',key,'Mybase/assets/images/ok.png','image/png',digest('OK_IMAGE'),null);
  const refs={...store.article(note.id).refs,a:{kind:'asset',id:'legacy-docx'},b:{kind:'asset',id:'legacy-dir'},c:{kind:'asset',id:'legacy-null'}};
  store.db.prepare('UPDATE articles SET refs=? WHERE id=?').run(JSON.stringify(refs),note.id);
  for(const id of ['legacy-docx','legacy-dir','legacy-null']){
    assert.equal((await send(`/media/${note.id}/${id}`)).status,404,id+' 游客');
    assert.equal((await send(`/media/${note.id}/${id}`,{auth:admin})).status,404,id+' 管理员');
  }
});

test('附件来源清单损坏时同步失败，不放行任何附件',async t=>{
  const {store,sync,connect}=await harness(t,vault('{这不是 JSON'));
  await connect();
  const job=await sync();assert.notEqual(job.state,'succeeded');
  assert.equal(store.db.prepare('SELECT count(*) AS n FROM github_assets WHERE origin IS NOT NULL').get().n,0);
});

test('缺少附件来源清单时仍按路径、扩展名与文件名过滤',async t=>{
  const files=vault('');files.delete('Mybase/assets/attachment_manifest.json');
  const {store,sync,connect}=await harness(t,files);
  await connect();assert.equal((await sync()).state,'succeeded');
  assert.deepEqual(store.db.prepare('SELECT path FROM github_assets ORDER BY path').all().map(r=>r.path),['Mybase/assets/images/ok.png','Mybase/assets/images/shot.png']);
});

test('快照模式：Office 与简历附件同样不可下载',async t=>{
  const {store,send,admin}=await harness(t,new Map());
  const insertAsset=store.db.prepare('INSERT INTO assets(id,name,mime,bytes) VALUES (?,?,?,?)');
  insertAsset.run('a-ok','图.png','image/png',Buffer.from('OK'));
  insertAsset.run('a-docx','规格.docx','application/octet-stream',Buffer.from('X'));
  insertAsset.run('a-cv','20230629_C00197005-邓俊-ETL工程师.pdf','application/pdf',Buffer.from('X'));
  store.db.prepare("INSERT INTO articles(id,title,topic,body,tags,refs,active,published,access,kind,position,updated,provider,ready) VALUES ('n1','快照','主题','正文','[]','{}',1,1,'public','blog',0,'2026-01-01','snapshot',1)").run();
  for(const id of ['a-ok','a-docx','a-cv'])store.db.prepare('INSERT INTO article_assets VALUES (?,?)').run('n1',id);
  assert.equal((await send('/media/n1/a-ok')).status,200);
  for(const id of ['a-docx','a-cv']){
    assert.equal((await send(`/media/n1/${id}`)).status,404,id);
    assert.equal((await send(`/media/n1/${id}`,{auth:admin})).status,404,id+' 管理员');
  }
});
