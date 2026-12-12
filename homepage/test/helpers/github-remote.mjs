import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {workerData} from 'node:worker_threads';

const digest=bytes=>createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');
// 磁盘上的“远程仓库”：{路径: base64 正文}。测试改写它等于推送；主线程和 worker 线程读同一份。
export function githubRemote(dir){
  const file=path.join(dir,'remote.json');const blobs=new Map();
  const files=()=>Object.entries(JSON.parse(fs.readFileSync(file,'utf8'))).map(([p,data])=>[p,Buffer.from(data,'base64')]);
  const json=value=>new Response(JSON.stringify(value),{headers:{'Content-Type':'application/json'}});
  const fetchImpl=async input=>{
    const url=new URL(input);const prefix='/repos/owner/wiki/';
    if(url.pathname==='/users/fixture/repos')return json([]);
    if(!url.pathname.startsWith(prefix))return new Response('{}',{status:404});
    const endpoint=decodeURIComponent(url.pathname.slice(prefix.length));
    if(endpoint==='contents/Mybase')return json([{name:'wiki',type:'dir',sha:'a'.repeat(40)},{name:'assets',type:'dir',sha:'b'.repeat(40)}]);
    if(endpoint.startsWith('git/trees/')){
      const root=endpoint.endsWith('a'.repeat(40))?'Mybase/wiki/':'Mybase/assets/';
      return json({truncated:false,tree:files().filter(([p])=>p.startsWith(root)).map(([p,bytes])=>{blobs.set(digest(bytes),bytes);return {path:p.slice(root.length),sha:digest(bytes),mode:'100644',type:'blob'};})});
    }
    if(endpoint.startsWith('git/blobs/')){const bytes=blobs.get(endpoint.slice('git/blobs/'.length));return bytes?new Response(bytes,{headers:{etag:'"'+digest(bytes)+'"'}}):new Response('{}',{status:404});}
    return new Response('{}',{status:404});
  };
  return {fetchImpl,push:values=>fs.writeFileSync(file,JSON.stringify(Object.fromEntries(Object.entries(values).map(([p,body])=>[p,Buffer.from(body).toString('base64')]))))};
}
// worker 线程预加载入口：让独立的 sync-worker 线程用同一套 GitHub 替身，不访问网络。
export function remotePreload(){const remote=githubRemote(workerData.remote);globalThis.fetch=(input,options)=>remote.fetchImpl(input,options);}
