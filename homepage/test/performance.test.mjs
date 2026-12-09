import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {Store} from '../src/store.mjs';

test('本地元数据分页、中文搜索、权限计数与固定查询数量',t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'chen-query-'));
  const store=new Store(path.join(dir,'db.sqlite'));t.after(()=>{store.close();fs.rmSync(dir,{recursive:true,force:true});});
  const insert=store.db.prepare("INSERT INTO articles(id,title,topic,body,tags,refs,updated,published,access,kind,summary) VALUES (?,?,? ,?,'[]','{}',?,1,?,'blog',?)");
  store.db.prepare('INSERT INTO topics VALUES (?,?,1,0)').run('中文','中文');
  for(let i=0;i<125;i++)insert.run(`article-${i}`,`标题 ${i}`,'中文',i===0?'数仓 中文短词测试 literal % _ " OR *':'普通正文','2026-11-11',i<100?'public':'admin','预生成摘要');
  const first=store.articlePage(null);assert.equal(first.total,100);assert.equal(first.items.length,24);assert.equal(first.pages,5);assert(!('body' in first.items[0]));assert.equal(first.items[0].summary,'预生成摘要');
  assert.equal(store.articlePage(null,{page:100}).items.length,4);
  assert.equal(store.articlePage({role:'admin'},{pageSize:50}).total,125);
  for(const query of ['数仓','中文短词','%','_','" OR *'])assert.equal(store.articlePage(null,{query}).total,1,query);
  store.db.prepare("UPDATE articles SET body='HIDDEN_SEARCH_SENTINEL' WHERE access='admin'").run();
  assert.equal(store.articlePage(null,{query:'HIDDEN_SEARCH_SENTINEL'}).total,0);
  assert.equal(store.articlePage({role:'admin'},{query:'HIDDEN_SEARCH_SENTINEL'}).total,25);
  assert.equal(store.topicCounts(null)[0].count,100);
  let count=0;const prepare=store.db.prepare.bind(store.db);store.db.prepare=(...args)=>{count++;return prepare(...args);};
  store.articlePage(null,{page:2});store.topicCounts(null);store.articleStats(null);assert.equal(count,4);
  store.db.prepare("UPDATE articles SET published=0 WHERE id='article-0'").run();
  assert.equal(store.articlePage(null,{query:'数仓'}).total,0);
  assert.equal(store.articleStats(null).total,99);
});
