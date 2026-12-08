import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createApp} from '../src/app.mjs';
import {projectsOwner} from '../src/github-projects.mjs';
import {request} from './http.mjs';

const owner='ChenOwner';
const repo=i=>({id:i+1,name:`project-${i}`,owner:{login:owner},private:false,visibility:'public',description:i===124?'<script>untrusted</script>':'公开项目简介',language:i%2?'TypeScript':null,stargazers_count:i,forks_count:2,fork:i===124,archived:i===123,pushed_at:new Date(Date.UTC(2026,0,1+i)).toISOString()});

test('项目账号只接受GitHub用户名',()=>{
  assert.equal(projectsOwner(),'CHENSHISHEN');assert.equal(projectsOwner(owner),owner);
  for(const value of ['https://evil.test','../private','a/b','',null,'-invalid'])assert.throws(()=>projectsOwner(value));
});

test('公开项目多页同步、本地展示与分页、私有过滤和失败保留',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'chen-projects-'));let now=Date.now();let failPage=0;let limited=false;let malformed=false;
  let rows=[...Array.from({length:125},(_,i)=>repo(i)),{...repo(500),private:true,name:'PRIVATE_PROJECT_SENTINEL'},{...repo(501),visibility:'private',name:'VISIBILITY_SENTINEL'},{...repo(502),owner:{login:'foreign'},name:'FOREIGN_SENTINEL'}];
  const calls=[];
  const {app,store,projects}=await createApp({database:path.join(dir,'db.sqlite'),contentDir:dir,publicUrl:'http://localhost:4310',adminUsername:'tester',adminPassword:'project-fixture-password',githubToken:'private-knowledge-token',projectsOwner:owner,now:()=>now,projectsFetch:async(input,options)=>{
    const url=new URL(input);calls.push(url);assert.equal(url.origin,'https://api.github.com');assert.equal(url.pathname,`/users/${owner}/repos`);assert.equal(url.searchParams.get('type'),'owner');assert.equal(url.searchParams.get('sort'),'pushed');assert.equal(options.headers.Authorization,undefined);assert.equal(options.redirect,'error');
    const page=Number(url.searchParams.get('page'));
    if(limited)return new Response('{}',{status:429,headers:{'retry-after':'900'}});
    if(page===failPage)return new Response('{}',{status:503});
    return new Response(malformed?'{}':JSON.stringify(rows.slice((page-1)*100,page*100)),{headers:{'Content-Type':'application/json'}});
  }});
  t.after(()=>{store.close();fs.rmSync(dir,{recursive:true,force:true});});
  const before=await(await request(app,'/projects')).text();assert(before.includes('公开项目正在准备'));assert(before.includes(`https://github.com/${owner}?tab=repositories`));assert.equal(calls.length,0);
  await projects.sync();assert.equal(calls.length,2);assert.equal(projects.page().total,125);assert.equal(projects.page().items[0].id,125);assert.equal(projects.page(6).items.length,5);
  const callCount=calls.length;
  const first=await(await request(app,'/projects')).text();const second=await(await request(app,'/projects?page=2')).text();
  assert.equal((first.match(/class="note-card project-card"/g)||[]).length,24);assert(first.includes('Stars 124'));assert(first.includes('Fork 项目'));assert(first.includes('已归档'));assert(first.includes('&lt;script&gt;untrusted&lt;/script&gt;'));assert(!first.includes('<script>untrusted'));
  assert(first.includes('/projects?page=2'));assert(!second.includes('project-124</h3>'));assert(second.includes('项目分页'));assert(!first.includes('PRIVATE_PROJECT_SENTINEL'));assert(!first.includes('VISIBILITY_SENTINEL'));assert(!first.includes('FOREIGN_SENTINEL'));assert(!first.includes('private-knowledge-token'));assert.equal(calls.length,callCount);
  assert.equal((await request(app,'/projects?page=bad')).status,400);
  await projects.syncIfDue();assert.equal(calls.length,callCount);
  failPage=2;now+=300001;await assert.rejects(projects.syncIfDue());assert.equal(projects.page().total,125);assert.equal(projects.status().state,'failed');
  assert((await(await request(app,'/projects')).text()).includes('上次同步的公开项目'));
  failPage=0;malformed=true;await assert.rejects(projects.sync());assert.equal(projects.page().total,125);malformed=false;
  limited=true;await assert.rejects(projects.sync());assert(projects.status().nextCheck>=now+900000);const limitedCalls=calls.length;await projects.syncIfDue();assert.equal(calls.length,limitedCalls);limited=false;
  rows=[{...repo(124),private:true},repo(0)];await projects.sync();assert.equal(projects.page().total,1);assert.equal(projects.page().items[0].id,1);
  rows=[];await projects.sync();const empty=await(await request(app,'/projects')).text();assert(empty.includes('暂无公开项目'));assert.equal(projects.page().total,0);
});
