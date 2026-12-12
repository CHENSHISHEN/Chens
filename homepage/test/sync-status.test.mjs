import {test} from 'node:test';
import assert from 'node:assert/strict';
import {harness} from './helpers/github-vault.mjs';
import {SyncJobs} from '../src/jobs.mjs';

const statusLine=html=>/<div class="sync-status[^"]*"[^>]*>([\s\S]*?)<\/div>/.exec(html)?.[1]||'';
const clock=/^已同步，更新 1 篇 · \d{2}:\d{2}:\d{2}：/;

test('同步状态如实说明结果：有更新、没有变化、进行中、失败',async t=>{
  const file='Mybase/wiki/工具/示例文章.md';
  const files=new Map([[file,'---\ntitle: 示例文章\n---\n\nVERSION_1 正文。\n']]);
  const {store,send,admin,sync,connect}=await harness(t,files);
  await connect();
  const page=async()=>statusLine(await(await send('/admin',{auth:admin})).text());

  await t.test('有更新：完成时间、篇数，以及能点进文章的篇目',async()=>{
    assert.equal((await sync()).state,'succeeded');
    const id=store.articles({role:'admin'})[0].id;
    const html=await page();
    assert.match(html,clock);
    assert(html.endsWith(`：<span class="sync-notes"><a href="/notes/${id}" target="_blank" rel="noopener">示例文章</a></span>`));
    const job=(await(await send('/api/admin/status',{auth:admin})).json()).job;
    assert.equal(job.state,'succeeded');assert.deepEqual(job.updatedNotes,[{id,title:'示例文章'}]);assert.match(job.finishedAt,/^\d{4}-\d{2}-\d{2}T/);
  });

  await t.test('目录里看不到变化（如目录树短暂返回旧结果）：已检查，源文件没有变化，不再写已同步',async()=>{
    assert.equal((await sync()).total,0);
    const html=await page();
    assert.match(html,/^已检查，源文件没有变化 · \d{2}:\d{2}:\d{2}$/);assert(!html.includes('知识库已同步'));
    assert.deepEqual((await(await send('/api/admin/status',{auth:admin})).json()).job.updatedNotes,[]);
  });

  await t.test('改过的那一篇被列出来，没改的不列',async()=>{
    files.set('Mybase/wiki/工具/另一篇.md','另一篇正文');
    await sync();
    files.set(file,'---\ntitle: 示例文章\n---\n\nVERSION_2 正文。\n');
    assert.equal((await sync()).state,'succeeded');
    const html=await page();
    assert.match(html,clock);assert(html.includes('>示例文章</a>'));assert(!html.includes('另一篇'));
  });

  await t.test('失败：文字不变，带上失败原因',async()=>{
    let time=Date.now();const jobs=new SyncJobs(store,{now:()=>time});jobs.enqueue();
    const failing={syncContents:async()=>{throw Object.assign(new Error('合成远程故障'),{status:503});}};
    let job;for(let attempt=0;attempt<3;attempt++){job=await jobs.runNext(failing);time=job.run_after;}
    assert.equal(job.state,'failed');
    const html=await page();
    assert.match(html,/^本次同步失败 · 合成远程故障$/);assert(!html.includes('已同步'));
    assert((await(await send('/admin',{auth:admin})).text()).includes('sync-status sync-failed'));
  });

  await t.test('进行中：文字不变，带进度',async()=>{
    const jobs=new SyncJobs(store);jobs.enqueue();const job=jobs.claim();
    store.db.prepare('UPDATE sync_jobs SET completed=1,total=3 WHERE id=?').run(job.id);
    const html=await(await send('/admin',{auth:admin})).text();
    assert.equal(statusLine(html),'正在同步知识库 · 1 / 3');assert(html.includes('data-state="running"'));
  });
});

test('任务失败后重试：两次尝试里更新过的文章都列出来',async t=>{
  const {store,sync,connect}=await harness(t,new Map([['Mybase/wiki/工具/甲.md','甲正文'],['Mybase/wiki/工具/乙.md','乙正文']]));
  await connect();await sync();
  const 甲=store.articles({role:'admin'}).find(a=>a.title==='甲'),乙=store.articles({role:'admin'}).find(a=>a.title==='乙');
  let time=Date.now(),attempt=0;const jobs=new SyncJobs(store,{now:()=>time});jobs.enqueue();
  const flaky={syncContents:async({onProgress})=>{attempt++;onProgress({completed:1,total:2,updated:甲.id});if(attempt===1)throw Object.assign(new Error('合成远程故障'),{status:503});onProgress({completed:2,total:2,updated:乙.id});}};
  let job=await jobs.runNext(flaky);assert.equal(job.state,'queued');
  time=job.run_after;job=await jobs.runNext(flaky);
  assert.equal(job.state,'succeeded');
  assert.deepEqual(jobs.decorate(job).updatedNotes.map(n=>n.title),['甲','乙']);
});

test('迁移前的旧任务没有篇目记录：只按篇数说明，不编造篇目',async t=>{
  const {store,send,admin,sync,connect}=await harness(t,new Map([['Mybase/wiki/工具/示例文章.md','---\ntitle: 示例文章\n---\n\n正文。\n']]));
  await connect();await sync();
  const forget=()=>store.db.prepare('UPDATE sync_jobs SET updated_notes=NULL').run();
  const page=async()=>statusLine(await(await send('/admin',{auth:admin})).text());
  forget();assert.match(await page(),/^已同步，更新 1 篇 · \d{2}:\d{2}:\d{2}$/);
  await sync();forget();assert.match(await page(),/^已检查，源文件没有变化 · \d{2}:\d{2}:\d{2}$/);
});
