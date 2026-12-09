import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {Worker} from 'node:worker_threads';
import {once} from 'node:events';
import {Store} from '../src/store.mjs';
import {SyncJobs} from '../src/jobs.mjs';
import {defaultGitHubSource} from '../src/github-source.mjs';

function fixture(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'chen-jobs-'));const database=path.join(dir,'test.sqlite');
  const store=new Store(database);
  const config={...defaultGitHubSource,repository:'fixture/test',root:'',assetRoots:[]};
  store.db.prepare('INSERT OR REPLACE INTO settings VALUES (?,?)').run('github_config',JSON.stringify(config));
  store.db.prepare('INSERT OR REPLACE INTO settings VALUES (?,?)').run('content_provider','github');
  t.after(()=>{store.close();fs.rmSync(dir,{recursive:true,force:true});});
  return {dir,database,store,config};
}

test('同步任务持久化、去重、指数退避、上限和重启恢复',async t=>{
  const {store}=fixture(t);let time=1000;const jobs=new SyncJobs(store,{now:()=>time});
  const first=jobs.enqueue();assert.equal(jobs.enqueue().id,first.id);
  assert.equal(jobs.claim().state,'running');
  jobs.recover();assert.equal(jobs.latest().state,'queued');
  let calls=0;
  const failing={syncContents:async()=>{calls++;throw Object.assign(new Error('合成远程故障'),{status:503});}};
  let job=await jobs.runNext(failing);assert.equal(job.attempts,2);assert.equal(job.state,'queued');assert(job.run_after>time);
  assert.equal(await jobs.runNext(failing),null);assert.equal(calls,1);
  time=job.run_after;job=await jobs.runNext(failing);assert.equal(job.state,'failed');assert.equal(job.attempts,3);
  const next=jobs.enqueue();assert.notEqual(next.id,first.id);
  const success={syncContents:async({onProgress})=>{onProgress({completed:0,total:2});onProgress({completed:2,total:2});}};
  job=await jobs.runNext(success);assert.equal(job.state,'succeeded');assert.equal(job.completed,2);
  assert.equal(JSON.parse(store.db.prepare("SELECT value FROM settings WHERE key='github_sync_status'").get().value).state,'succeeded');
});

test('来源切换取消旧任务并保持新来源任务状态隔离',async t=>{
  const {store,config}=fixture(t);const jobs=new SyncJobs(store);const old=jobs.enqueue();
  const job=await jobs.runNext({syncContents:async()=>{
    store.db.prepare("UPDATE settings SET value=? WHERE key='github_config'").run(JSON.stringify({...config,ref:'other'}));
    jobs.enqueue();
  }});
  assert.equal(job.id,old.id);assert.equal(job.state,'cancelled');assert.equal(jobs.latest().state,'queued');
});

test('独立 worker 恢复数据库任务并完成真实同步流水线，无网络和监听端口',async t=>{
  const {dir,database,store}=fixture(t);const jobs=new SyncJobs(store);const task=jobs.enqueue();jobs.claim();
  const preload=path.join(dir,'fetch-fixture.mjs');
  fs.writeFileSync(preload,`import {createHash} from 'node:crypto';
import {parentPort} from 'node:worker_threads';
let release;const gate=new Promise(resolve=>release=resolve);parentPort.on('message',message=>{if(message.type==='releaseKnowledge')release();});
const body='worker 正文与搜索索引';const sha=createHash('sha1').update('blob '+Buffer.byteLength(body)+'\\0').update(body).digest('hex');
globalThis.fetch=async input=>{
 const url=new URL(input);
 if(url.pathname==='/users/fixture/repos')return new Response(JSON.stringify([{id:1,name:'public-project',owner:{login:'fixture'},private:false,pushed_at:'2026-11-11T00:00:00Z'}]));
 if(url.pathname.endsWith('/git/trees/main')){await gate;return new Response(JSON.stringify({tree:[{path:'note.md',sha,type:'blob',mode:'100644'}],truncated:false}));}
 if(url.pathname.endsWith('/git/blobs/'+sha))return new Response(body);
 throw new Error('Unexpected fixture request '+url.pathname);
};`);
  const worker=new Worker(new URL('../src/sync-worker.mjs',import.meta.url),{workerData:{database,interval:300000,projectsOwner:'fixture'},execArgv:['--import',pathToFileURL(preload).href]});
  const workerErrors=[];worker.on('error',error=>workerErrors.push(error));
  try{
    await once(worker,'message');
    for(let i=0;i<100&&!store.db.prepare("SELECT 1 FROM github_projects WHERE owner='fixture'").get();i++)await new Promise(resolve=>setTimeout(resolve,20));
    assert.equal(store.db.prepare("SELECT name FROM github_projects WHERE owner='fixture'").get()?.name,'public-project');
    assert.equal(jobs.latest().state,'running');worker.postMessage({type:'releaseKnowledge'});
    for(let i=0;i<100&&jobs.latest()?.state!=='succeeded';i++)await new Promise(resolve=>setTimeout(resolve,20));
    assert.deepEqual(workerErrors,[]);assert.equal(jobs.latest().id,task.id);assert.equal(jobs.latest().state,'succeeded',jobs.latest().error);
    const article=store.articles({role:'admin'})[0];assert.equal(article.body,'worker 正文与搜索索引');assert.equal(article.ready,1);
    store.db.prepare("UPDATE articles SET published=1,access='public',kind='blog'").run();assert.equal(store.articlePage(null,{query:'搜索索引'}).total,1);
    const exited=once(worker,'exit');worker.postMessage({type:'stop'});await exited;
  }finally{await worker.terminate();}
});
