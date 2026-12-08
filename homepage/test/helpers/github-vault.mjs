import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {createApp} from '../../src/app.mjs';
import {request} from '../http.mjs';

export const source={repository:'owner/wiki',ref:'main',root:'Mybase/wiki',assetRoots:['Mybase/assets'],cacheSeconds:30};
export const digest=bytes=>createHash('sha1').update(`blob ${Buffer.byteLength(bytes)}\0`).update(bytes).digest('hex');

// 最小化的 GitHub API 替身：目录树、blob 与 contents，不依赖网络。
export function githubFixture(files){
  const blobs=new Map();
  const json=value=>new Response(JSON.stringify(value),{headers:{'Content-Type':'application/json'}});
  const fetchImpl=async input=>{
    const url=new URL(input);const prefix='/repos/owner/wiki/';
    if(!url.pathname.startsWith(prefix))return new Response('{}',{status:404});
    const endpoint=decodeURIComponent(url.pathname.slice(prefix.length));
    if(endpoint==='contents/Mybase')return json([{name:'wiki',type:'dir',sha:'a'.repeat(40)},{name:'assets',type:'dir',sha:'b'.repeat(40)}]);
    if(endpoint.startsWith('git/trees/')){
      const root=endpoint.endsWith('a'.repeat(40))?'Mybase/wiki/':'Mybase/assets/';
      return json({truncated:false,tree:[...files].filter(([p])=>p.startsWith(root)).map(([p,bytes])=>{blobs.set(digest(bytes),bytes);return {path:p.slice(root.length),sha:digest(bytes),mode:'100644',type:'blob'};})});
    }
    if(endpoint.startsWith('contents/')||endpoint.startsWith('git/blobs/')){
      const bytes=endpoint.startsWith('git/blobs/')?blobs.get(endpoint.slice('git/blobs/'.length)):files.get(endpoint.slice('contents/'.length));
      return bytes===undefined?new Response('{}',{status:404}):new Response(bytes,{headers:{etag:'"'+digest(bytes)+'"'}});
    }
    return new Response('{}',{status:404});
  };
  return {fetchImpl};
}

export async function harness(t,files){
  const temporary=fs.mkdtempSync(path.join(os.tmpdir(),'homepage-asset-policy-'));
  const {app,store,github,jobs}=await createApp({database:path.join(temporary,'db.sqlite'),contentDir:path.join(temporary,'content'),publicUrl:'http://localhost:4310',adminUsername:'admin',adminPassword:'asset-policy-password',githubToken:'unit-only-token',githubFetch:githubFixture(files).fetchImpl});
  t.after(()=>{store.close();fs.rmSync(temporary,{recursive:true,force:true});});
  const send=(url,{method='GET',body,auth}={})=>request(app,url,{method,headers:{...(body?{Origin:'http://localhost:4310','Content-Type':'application/json'}:{}),...(auth?{Cookie:auth.cookie,'X-CSRF-Token':auth.csrf}:{})},body:body?JSON.stringify(body):undefined});
  const response=await send('/api/login',{method:'POST',body:{username:'admin',password:'asset-policy-password'}});
  assert.equal(response.status,200);
  const admin={...await response.json(),cookie:response.headers.get('set-cookie').split(';')[0]};
  const sync=async()=>{jobs.enqueue();return jobs.runNext(github);};
  return {app,store,send,admin,sync,connect:async()=>(await(await send('/api/admin/github',{method:'POST',auth:admin,body:source})).json())};
}

