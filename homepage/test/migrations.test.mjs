import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {Store} from '../src/store.mjs';

test('旧知识库迁移保留权限、回填本地元数据与索引，重启不重复迁移',t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'chen-migration-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const database=path.join(dir,'legacy.sqlite');const legacy=new DatabaseSync(database);
  legacy.exec(`CREATE TABLE articles (id TEXT PRIMARY KEY,title TEXT NOT NULL,topic TEXT NOT NULL,body TEXT NOT NULL,tags TEXT NOT NULL,refs TEXT NOT NULL,active INTEGER NOT NULL DEFAULT 1,published INTEGER NOT NULL DEFAULT 0,access TEXT NOT NULL DEFAULT 'admin',kind TEXT NOT NULL DEFAULT 'knowledge',position INTEGER NOT NULL DEFAULT 0,updated TEXT NOT NULL,provider TEXT NOT NULL DEFAULT 'snapshot',source_key TEXT NOT NULL DEFAULT '',source_path TEXT NOT NULL DEFAULT '',source_sha TEXT NOT NULL DEFAULT '');
    INSERT INTO articles(id,title,topic,body,tags,refs,updated,published,access,kind,provider,source_sha) VALUES ('ready','旧文章','中文','数仓内容 [[关联]]','[]','{}','2026-11-11',1,'members','blog','github','old-sha');
    INSERT INTO articles(id,title,topic,body,tags,refs,updated,published,access,provider,source_sha) VALUES ('pending','未同步文章','中文','','[]','{}','2026-11-11',0,'admin','github','pending-sha');`);
  legacy.close();
  let store=new Store(database);
  try{
    const ready=store.article('ready');assert.equal(ready.access,'members');assert.equal(ready.published,1);assert.equal(ready.ready,1);assert.equal(ready.content_sha,'old-sha');assert(ready.summary.includes('数仓内容'));assert.deepEqual(ready.ref_targets,['关联']);
    assert.equal(store.article('pending').ready,0);assert.equal(store.articlePage(null,{query:'数仓'}).total,0);assert.equal(store.articlePage({role:'member'},{query:'数仓'}).total,1);
    assert.equal(store.db.prepare('SELECT count(*) AS n FROM schema_migrations').get().n,5);
  }finally{store.close();}
  store=new Store(database);try{assert.equal(store.db.prepare('SELECT count(*) AS n FROM schema_migrations').get().n,5);assert.equal(store.article('ready').access,'members');}finally{store.close();}
});
