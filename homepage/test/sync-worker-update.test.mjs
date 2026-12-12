import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {Worker} from 'node:worker_threads';
import {once} from 'node:events';
import {createApp} from '../src/app.mjs';
import {request} from './http.mjs';
import {githubRemote} from './helpers/github-remote.mjs';

const source={repository:'owner/wiki',ref:'main',root:'Mybase/wiki',assetRoots:['Mybase/assets'],cacheSeconds:30};
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));

// 真实 worker 线程 + 真实应用 + 各自独立的数据库连接：源文件更新 → 同步 → 前台文章页是新内容。
test('独立 worker 线程完成同步后，已发布文章的页面换成新内容',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'homepage-sync-worker-'));const database=path.join(dir,'db.sqlite');
  const remote=githubRemote(dir);const file='Mybase/wiki/工具/示例文章.md';
  remote.push({[file]:'---\ntitle: 示例文章\n---\n\nVERSION_1 正文。\n'});
  const {app,store,github,jobs}=await createApp({database,contentDir:path.join(dir,'content'),publicUrl:'http://localhost:4310',adminUsername:'admin',adminPassword:'worker-sync-password',githubToken:'unit-only-token',githubFetch:remote.fetchImpl});
  const send=(url,{method='GET',body,auth}={})=>request(app,url,{method,headers:{...(body?{Origin:'http://localhost:4310','Content-Type':'application/json'}:{}),...(auth?{Cookie:auth.cookie,'X-CSRF-Token':auth.csrf}:{})},body:body?JSON.stringify(body):undefined});
  const login=await send('/api/login',{method:'POST',body:{username:'admin',password:'worker-sync-password'}});assert.equal(login.status,200);
  const admin={...await login.json(),cookie:login.headers.get('set-cookie').split(';')[0]};
  let worker;const workerErrors=[];
  t.after(async()=>{if(worker)await worker.terminate();store.close();fs.rmSync(dir,{recursive:true,force:true});});

  assert.equal((await send('/api/admin/github',{method:'POST',auth:admin,body:source})).status,200);
  assert.equal((await jobs.runNext(github)).state,'succeeded');
  const note=store.articles({role:'admin'})[0];
  assert.equal((await send('/api/admin/articles/'+note.id,{method:'PATCH',auth:admin,body:{published:true,access:'public',kind:'blog',position:0}})).status,200);
  assert.match(await(await send('/notes/'+note.id)).text(),/VERSION_1/);

  // “推送”新版本：页面仍是旧内容，等后台任务写入后更新。
  remote.push({[file]:'---\ntitle: 示例文章\n---\n\nVERSION_2 正文（更新后）。\n'});
  assert.match(await(await send('/notes/'+note.id)).text(),/VERSION_1/);
  const click=await send('/api/admin/sync',{method:'POST',auth:admin,body:{}});assert.equal(click.status,202);
  const preload=path.join(dir,'remote-preload.mjs');
  fs.writeFileSync(preload,`import {remotePreload} from ${JSON.stringify(new URL('./helpers/github-remote.mjs',import.meta.url).href)};remotePreload();`);
  worker=new Worker(new URL('../src/sync-worker.mjs',import.meta.url),{workerData:{database,interval:300000,projectsOwner:'fixture',remote:dir},execArgv:['--import',pathToFileURL(preload).href]});
  worker.on('error',error=>workerErrors.push(error));
  await once(worker,'message');
  for(let i=0;i<500&&jobs.latest()?.state!=='succeeded';i++)await sleep(20);
  assert.deepEqual(workerErrors,[]);
  const job=jobs.latest();assert.equal(job.state,'succeeded',job.error);assert.equal(job.id,(await click.json()).job.id);assert.equal(job.total,1);

  const html=await(await send('/notes/'+note.id)).text();
  assert.match(html,/VERSION_2 正文（更新后）/);assert(!html.includes('VERSION_1'));
  assert.equal(store.article(note.id).published,1,'同步更新不改动发布状态');

  // 页面点“同步知识库”后轮询的状态接口给出最终结果：更新了哪一篇、何时完成。
  const status=await(await send('/api/admin/status',{auth:admin})).json();
  assert.equal(status.job.state,'succeeded');assert.deepEqual(status.job.updatedNotes,[{id:note.id,title:'示例文章'}]);assert.match(status.job.finishedAt,/^\d{4}-\d{2}-\d{2}T/);
  const stopped=once(worker,'exit');worker.postMessage({type:'stop'});await stopped;
});
