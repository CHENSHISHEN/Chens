import {fail} from './common.mjs';

export const defaultProjectsOwner='CHENSHISHEN';
export function projectsOwner(value=defaultProjectsOwner){
  if(typeof value!=='string'||!/^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,37}[a-zA-Z0-9])?$/.test(value))fail('GitHub 项目账号格式不正确');
  return value;
}

export class GitHubProjects {
  constructor(store,{owner=defaultProjectsOwner,fetchImpl=fetch,now=Date.now}={}){
    this.db=store.db;this.owner=projectsOwner(owner);this.fetch=fetchImpl;this.now=now;this.pending=null;
    this.key='github_projects_status:'+this.owner.toLowerCase();
  }
  status(){const row=this.db.prepare('SELECT value FROM settings WHERE key=?').get(this.key);return row?JSON.parse(row.value):null;}
  saveStatus(status){this.db.prepare('INSERT OR REPLACE INTO settings VALUES (?,?)').run(this.key,JSON.stringify(status));}
  page(page=1){
    const owner=this.owner.toLowerCase();
    const total=this.db.prepare('SELECT count(*) AS n FROM github_projects WHERE owner=?').get(owner).n;
    const pages=Math.max(1,Math.ceil(total/24));page=Math.min(pages,Math.max(1,Number.isSafeInteger(page)?page:1));
    const items=this.db.prepare('SELECT * FROM github_projects WHERE owner=? ORDER BY pushed_at DESC,name LIMIT 24 OFFSET ?').all(owner,(page-1)*24);
    return {owner:this.owner,items,total,page,pages,pageSize:24,status:this.status()};
  }
  async syncIfDue(){if((this.status()?.nextCheck||0)>this.now())return;return this.sync();}
  async sync(){
    if(this.pending)return this.pending;
    const previous=this.status();
    this.saveStatus({...previous,state:'running',nextCheck:this.now()+300000});
    this.pending=this.load().catch(error=>{
      this.saveStatus({...previous,state:'failed',error:error.status?error.message:'公开项目同步失败，稍后自动重试',nextCheck:this.now()+Math.max(300000,error.retryMs||0)});
      throw error;
    }).finally(()=>{this.pending=null;});
    return this.pending;
  }
  async load(){
    const repos=new Map();let complete=false;
    for(let page=1;page<=51;page++){
      const url=`https://api.github.com/users/${encodeURIComponent(this.owner)}/repos?type=owner&sort=pushed&direction=desc&per_page=100&page=${page}`;
      let response;
      try{response=await this.fetch(url,{headers:{Accept:'application/vnd.github+json','User-Agent':'Chen-Homepage','X-GitHub-Api-Version':'2022-11-28'},redirect:'error',signal:AbortSignal.timeout(15000)});}catch{fail('无法同步 GitHub 公开项目，请稍后重试',503);}
      if(response.status===403||response.status===429){
        const number=value=>Number.isFinite(Number(value))?Number(value):0;
        const reset=number(response.headers.get('x-ratelimit-reset'))*1000-this.now();
        const retry=number(response.headers.get('retry-after'))*1000;
        throw Object.assign(new Error('GitHub 公开项目请求受到限流，稍后自动重试'),{status:503,retryMs:Math.min(3600000,Math.max(300000,reset,retry))});
      }
      if(!response.ok)fail(response.status===404?'GitHub 项目账号不存在或不可访问':'GitHub 公开项目服务暂时不可用',502);
      const reader=response.body.getReader();const chunks=[];let size=0;
      for(;;){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>4*1024*1024){await reader.cancel();fail('公开项目目录响应过大，保留已有项目',502);}chunks.push(Buffer.from(value));}
      let rows;try{rows=JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{fail('GitHub 公开项目响应不正确',502);}
      if(!Array.isArray(rows)||rows.length>100)fail('GitHub 公开项目响应不正确',502);
      for(const repo of rows){
        if(repo.private!==false||(repo.visibility!==undefined&&repo.visibility!=='public')||repo.owner?.login?.toLowerCase()!==this.owner.toLowerCase())continue;
        if(!Number.isSafeInteger(repo.id)||repo.id<1||typeof repo.name!=='string'||!/^[a-zA-Z0-9_.-]{1,100}$/.test(repo.name)||['.','..'].includes(repo.name))fail('GitHub 公开项目数据不完整，保留已有项目',502);
        const pushed=repo.pushed_at||repo.updated_at||repo.created_at;
        if(!Number.isFinite(Date.parse(pushed)))fail('GitHub 公开项目更新时间无效',502);
        const count=value=>Number.isSafeInteger(value)&&value>=0?value:0;
        repos.set(repo.id,{id:repo.id,name:repo.name,description:typeof repo.description==='string'?repo.description.slice(0,2000):'',language:typeof repo.language==='string'?repo.language.slice(0,100):'',stars:count(repo.stargazers_count),forks:count(repo.forks_count),fork:repo.fork?1:0,archived:repo.archived?1:0,pushed_at:new Date(pushed).toISOString()});
      }
      if(repos.size>5000)fail('公开项目目录超过容量限制，保留已有项目',502);
      const next=/(?:^|,)\s*<[^>]+>;\s*rel="next"/.test(response.headers.get('link')||'');
      if(!next&&rows.length<100){complete=true;break;}
    }
    if(!complete)fail('公开项目目录超过容量限制，保留已有项目',502);
    this.db.exec('BEGIN IMMEDIATE');
    try{
      const owner=this.owner.toLowerCase();this.db.prepare('DELETE FROM github_projects WHERE owner=?').run(owner);
      const insert=this.db.prepare('INSERT INTO github_projects(owner,id,name,description,language,stars,forks,fork,archived,pushed_at) VALUES (?,?,?,?,?,?,?,?,?,?)');
      for(const repo of repos.values())insert.run(owner,repo.id,repo.name,repo.description,repo.language,repo.stars,repo.forks,repo.fork,repo.archived,repo.pushed_at);
      const status={state:'succeeded',count:repos.size,syncedAt:new Date(this.now()).toISOString(),nextCheck:this.now()+300000};
      this.saveStatus(status);this.db.exec('COMMIT');return status;
    }catch(error){this.db.exec('ROLLBACK');throw error;}
  }
}
