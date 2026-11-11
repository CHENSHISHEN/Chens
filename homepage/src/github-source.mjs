import path from 'node:path';
import {hash,frontmatter,fail,text} from './common.mjs';
import {references,parser} from './markdown.mjs';

const MIME={'.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.gif':'image/gif','.webp':'image/webp','.avif':'image/avif','.pdf':'application/pdf','.txt':'text/plain','.csv':'text/csv','.docx':'application/vnd.openxmlformats-officedocument.wordprocessingml.document'};
export const defaultGitHubSource={repository:'CHENSHISHEN/Obsidian-Knowledge',ref:'main',root:'Mybase/wiki',assetRoots:['Mybase/assets'],cacheSeconds:30};
function cleanPath(value,allowEmpty=false){
  text(value,1000,allowEmpty?0:1);
  if(value.startsWith('/')||/[\\\u0000-\u001f]/.test(value)||value.split('/').some(p=>p==='..'||p==='.'||(!p&&value)))fail('目录必须是仓库内的相对路径，不能包含 ..');
  return value.replace(/\/$/,'');
}
export function validateGitHubSource(input){
  let repository=text(input.repository,300,3).trim();
  if(repository.startsWith('https://')){
    let url;try{url=new URL(repository);}catch{fail('GitHub 仓库地址格式不正确');}if(url.hostname!=='github.com'||url.port||url.username||url.password||url.search||url.hash)fail('请填写 github.com 上的仓库地址');
    repository=url.pathname.replace(/^\/|\/$/g,'');
  }
  repository=repository.replace(/\.git$/,'');
  if(!/^[a-zA-Z0-9][a-zA-Z0-9-]{0,38}\/[a-zA-Z0-9_.-]{1,100}$/.test(repository))fail('仓库格式应为 owner/repository，不是任意原文 URL');
  const ref=text(input.ref,200,1);if(/[\u0000-\u0020\\?#]/.test(ref))fail('分支名称不正确');
  const root=cleanPath(input.root,true);
  const assetRoots=Array.isArray(input.assetRoots)?input.assetRoots:String(input.assetRoots||'').split(',').map(x=>x.trim()).filter(Boolean);
  if(assetRoots.length>5)fail('最多配置 5 个附件目录');
  const cacheSeconds=Number(input.cacheSeconds??30);if(!Number.isInteger(cacheSeconds)||cacheSeconds<5||cacheSeconds>600)fail('缓存秒数须为 5–600');
  return {repository,ref,root,assetRoots:assetRoots.map(p=>cleanPath(p)),cacheSeconds};
}
const sourceKey=config=>hash(JSON.stringify([config.repository.toLowerCase(),config.ref,config.root,config.assetRoots]));
const noteId=(key,p)=>'gh-'+hash(key+':'+p).slice(0,40);
const inside=(p,root)=>!root||p.startsWith(root+'/');
const encodePath=p=>p.split('/').map(encodeURIComponent).join('/');

export class GitHubSource {
  constructor(store,{token='',fetchImpl=fetch,now=Date.now}={}){
    this.store=store;this.token=token;this.fetch=fetchImpl;this.now=now;this.serial=Promise.resolve();this.pending=new Map();this.indexChecked=0;this.status={ok:true};
  }
  config(){const row=this.store.db.prepare('SELECT value FROM settings WHERE key=?').get('github_config');return row?JSON.parse(row.value):null;}
  enabled(){return this.store.db.prepare('SELECT value FROM settings WHERE key=?').get('content_provider')?.value==='github';}
  info(){return {provider:this.enabled()?'github':'snapshot',config:this.config()||defaultGitHubSource,tokenConfigured:Boolean(this.token),connected:this.enabled(),status:this.status};}
  async request(config,endpoint,{raw=false,etag,maxBytes=10*1024*1024}={}){
    const run=async()=>{
      if(this.blockedUntil>this.now())fail('GitHub 请求受到限流，请稍后刷新',503);
      const headers={Accept:raw?'application/vnd.github.raw+json':'application/vnd.github+json','User-Agent':'Chen-Homepage','X-GitHub-Api-Version':'2022-11-28',...(this.token?{Authorization:`Bearer ${this.token}`} : {}),...(etag?{'If-None-Match':etag}:{})};
      let url=`https://api.github.com/repos/${config.repository}/${endpoint}`;
      for(let redirects=0;redirects<4;redirects++){
        let response;
        try{response=await this.fetch(url,{headers,redirect:'manual',signal:AbortSignal.timeout(15000)});}catch{fail('无法连接 GitHub，请稍后重试',503);}
        if([301,302,307,308].includes(response.status)){
          const target=new URL(response.headers.get('location'),url);
          if(target.protocol!=='https:'||target.hostname!=='api.github.com'||target.port||target.username||target.password||!target.pathname.startsWith('/repos/'))fail('GitHub 返回了不允许的重定向',502);
          url=target.href;continue;
        }
        if(response.status===304)return {notModified:true,etag};
        if(!response.ok){
          if(response.status===429||response.status===403){const value=Number(response.headers.get('retry-after')||60);const retry=Number.isFinite(value)?value:60;this.blockedUntil=this.now()+Math.min(Math.max(retry,1),3600)*1000;}
          if(response.status===401||response.status===403)fail('GitHub 凭据无效、权限不足或受到限流；请检查后端只读令牌',503);
          if(response.status===404)fail('GitHub 仓库、分支或文件不可访问；私有仓库需要后端只读令牌',404);
          fail('GitHub 内容服务暂时不可用',503);
        }
        const length=Number(response.headers.get('content-length')||0);if(length>maxBytes)fail('GitHub 文件超过大小限制',413);
        const reader=response.body.getReader();const parts=[];let size=0;
        for(;;){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>maxBytes){await reader.cancel();fail('GitHub 文件超过大小限制',413);}parts.push(Buffer.from(value));}
        const bytes=Buffer.concat(parts);
        return {bytes,etag:response.headers.get('etag')||null,...(!raw?{json:JSON.parse(bytes.toString('utf8'))}:{})};
      }
      fail('GitHub 重定向次数过多',502);
    };
    const result=this.serial.then(run,run);this.serial=result.catch(()=>{});return result;
  }
  async tree(config,root,optional=false){
    let treeSha=config.ref;
    if(root){
      const parent=path.posix.dirname(root);const name=path.posix.basename(root);
      let result;
      try{result=await this.request(config,`contents/${parent==='.'?'':encodePath(parent)}?ref=${encodeURIComponent(config.ref)}`);}catch(error){if(optional&&error.status===404)return [];throw error;}
      if(!Array.isArray(result.json))fail('GitHub 目录响应不正确',502);
      if(result.json.length>=1000)fail('父目录可能超过 GitHub Contents 上限，请选择更小目录',502);
      const entry=result.json.find(e=>e.name===name&&e.type==='dir');
      if(!entry){if(optional)return [];fail('配置的 GitHub 知识目录不存在',404);}
      if(!/^[a-f0-9]{40,64}$/.test(entry.sha))fail('GitHub 目录标识无效',502);
      treeSha=entry.sha;
    }
    const {json}=await this.request(config,`git/trees/${encodeURIComponent(treeSha)}?recursive=1`);
    if(!Array.isArray(json.tree)||json.truncated)fail('GitHub 目录过大或响应被截断，未替换原目录',502);
    return json.tree.filter(e=>e.type==='blob'&&['100644','100755'].includes(e.mode)&&typeof e.path==='string'&&!e.path.split('/').some(p=>!p||p==='..'||p==='.'||p.startsWith('.'))&&!e.path.includes('\\')).map(e=>({...e,path:root?`${root}/${e.path}`:e.path}));
  }
  async scan(config){
    const entries=await this.tree(config,config.root);
    const files=new Map(entries.map(e=>[e.path,e]));
    for(const root of config.assetRoots)if(!inside(root,config.root))for(const e of await this.tree(config,root,true))files.set(e.path,e);
    const notes=entries.filter(e=>/\.md$/i.test(e.path));
    if(notes.length>5000||files.size>15000)fail('GitHub 来源超过当前目录容量限制',413);
    const key=sourceKey(config);
    return {key,notes:notes.map(e=>{const rel=config.root?e.path.slice(config.root.length+1):e.path;return {...e,id:noteId(key,e.path),title:path.posix.basename(rel).replace(/\.md$/i,''),topic:rel.includes('/')?rel.split('/')[0]:'未分类'};}),assets:[...files.values()].filter(e=>MIME[path.posix.extname(e.path).toLowerCase()])};
  }
  apply(config,index){
    const db=this.store.db;db.exec('BEGIN IMMEDIATE');
    try{
      db.prepare('UPDATE articles SET active=0').run();
      const insert=db.prepare(`INSERT INTO articles(id,title,topic,body,tags,refs,active,updated,provider,source_key,source_path,source_sha) VALUES (?,?,?,'','[]','{}',1,?,'github',?,?,?) ON CONFLICT(id) DO UPDATE SET active=1,topic=excluded.topic,body=CASE WHEN articles.source_sha=excluded.source_sha THEN articles.body ELSE '' END,refs=CASE WHEN articles.source_sha=excluded.source_sha THEN articles.refs ELSE '{}' END,source_sha=excluded.source_sha`);
      for(const n of index.notes){db.prepare('INSERT OR IGNORE INTO topics(key,label) VALUES (?,?)').run(n.topic,n.topic);insert.run(n.id,n.title,n.topic,new Date(this.now()).toISOString(),index.key,n.path,n.sha);}
      db.exec('DELETE FROM github_assets');
      const asset=db.prepare('INSERT INTO github_assets VALUES (?,?,?,?)');
      for(const a of index.assets)asset.run(noteId(index.key,a.path),index.key,a.path,MIME[path.posix.extname(a.path).toLowerCase()]);
      // Preserve configuration on temporarily removed files, but remove cached private text.
      db.exec("UPDATE articles SET body='',refs='{}' WHERE provider='github' AND active=0");
      db.prepare('INSERT OR REPLACE INTO settings VALUES (?,?)').run('github_config',JSON.stringify(config));
      db.prepare('INSERT OR REPLACE INTO settings VALUES (?,?)').run('content_provider','github');
      db.exec('COMMIT');
    }catch(error){db.exec('ROLLBACK');throw error;}
    this.indexChecked=this.now();this.status={ok:true,checkedAt:new Date(this.now()).toISOString(),count:index.notes.length};
  }
  async connect(input){const config=validateGitHubSource(input);const index=await this.scan(config);this.apply(config,index);return this.catalog();}
  async refresh(force=false){
    if(!this.enabled())return;
    if(!force&&this.now()-this.indexChecked<300000)return;
    if(this.refreshing)return this.refreshing;
    this.refreshing=(async()=>{try{const config=this.config();const index=await this.scan(config);this.apply(config,index);if(force){this.store.db.exec('DELETE FROM github_files');}}catch(error){this.status={ok:false,error:error.message};throw error;}})();
    try{return await this.refreshing;}finally{this.refreshing=null;}
  }
  catalog(){
    const config=this.config();if(!config)return {connected:false,provider:'github',notes:[],message:'尚未连接 GitHub 内容源'};
    const rows=this.store.db.prepare("SELECT id,title,topic,source_path,published,access,kind,position FROM articles WHERE provider='github' AND active=1 ORDER BY source_path").all();
    return {connected:true,provider:'github',updated:this.status.checkedAt,notes:rows.map(n=>({...n,source:n.source_path,selected:Boolean(n.published),sourceUrl:`https://github.com/${config.repository}/blob/${encodeURIComponent(config.ref)}/${encodePath(n.source_path)}`}))};
  }
  async file(p,maxBytes){
    const config=this.config();const key=sourceKey(config)+':'+p;
    if(!inside(p,config.root)&&!config.assetRoots.some(root=>inside(p,root)))fail('文件超出配置的 GitHub 目录',404);
    const previous=this.store.db.prepare('SELECT * FROM github_files WHERE cache_key=?').get(key);
    if(previous&&this.now()-previous.checked<config.cacheSeconds*1000)return Buffer.from(previous.bytes);
    if(this.pending.has(key))return this.pending.get(key);
    const promise=(async()=>{
      const response=await this.request(config,`contents/${encodePath(p)}?ref=${encodeURIComponent(config.ref)}`,{raw:true,etag:previous?.etag,maxBytes});
      if(response.notModified){if(!previous)fail('GitHub 缓存响应无效',502);this.store.db.prepare('UPDATE github_files SET checked=? WHERE cache_key=?').run(this.now(),key);return Buffer.from(previous.bytes);}
      this.store.db.prepare('INSERT OR REPLACE INTO github_files VALUES (?,?,?,?)').run(key,response.etag,response.bytes,this.now());
      // Keep binary cache bounded; public authorization is checked before every use.
      let total=this.store.db.prepare('SELECT coalesce(sum(length(bytes)),0) AS n FROM github_files').get().n;
      for(const row of this.store.db.prepare('SELECT cache_key,length(bytes) AS size FROM github_files ORDER BY checked').all()){if(total<=100*1024*1024)break;this.store.db.prepare('DELETE FROM github_files WHERE cache_key=?').run(row.cache_key);total-=row.size;}
      return response.bytes;
    })();
    this.pending.set(key,promise);try{return await promise;}finally{this.pending.delete(key);}
  }
  resolve(article,body){
    const key=article.source_key;
    const notes=this.store.db.prepare("SELECT id,source_path FROM articles WHERE provider='github' AND active=1 AND source_key=?").all(key);
    const assets=this.store.db.prepare('SELECT id,path FROM github_assets WHERE source_key=?').all(key);
    const refs=Object.create(null);const config=this.config();
    for(const target of references(body)){
      let value;try{value=decodeURIComponent(target);}catch{value=target;}
      const [raw,anchor='']=value.split('#');if(!raw)continue;
      const relative=path.posix.normalize(path.posix.join(path.posix.dirname(article.source_path),raw));
      const keyPath=raw.replace(/\.md$/i,'');
      const exact=notes.filter(n=>[relative.replace(/\.md$/i,''),keyPath,`${config.root}/${keyPath}`].includes(n.source_path.replace(/\.md$/i,'')));
      const aliases=this.store.db.prepare('SELECT g.article_id FROM github_aliases g JOIN articles a ON a.id=g.article_id WHERE a.active=1 AND g.source_key=? AND g.alias=?').all(key,keyPath).map(r=>r.article_id);
      const candidates=exact.length?exact:notes.filter(n=>path.posix.basename(n.source_path).replace(/\.md$/i,'')===keyPath||aliases.includes(n.id));
      if(candidates.length===1){refs[target]={kind:'article',id:candidates[0].id,anchor};continue;}
      if(candidates.length>1)continue;
      const exactAssets=assets.filter(a=>a.path===relative||a.path===raw);
      const matches=exactAssets.length?exactAssets:assets.filter(a=>path.posix.basename(a.path)===raw);
      if(matches.length===1)refs[target]={kind:'asset',id:matches[0].id};
    }
    return refs;
  }
  async hydrate(article,user,trail=[]){
    if(!article||!this.store.canRead(article,user))fail('文章不存在或无权访问',404);
    if(article.provider!=='github'||trail.includes(article.id)||trail.length>4)return article;
    const boundKey=article.source_key;
    const authorized=()=>{const current=this.store.article(article.id);return this.enabled()&&current&&current.source_key===boundKey&&boundKey===sourceKey(this.config())&&this.store.canRead(current,user);};
    if(!authorized())fail('文章不存在或无权访问',404);
    let bytes;
    try{bytes=await this.file(article.source_path,2*1024*1024);}catch(error){if(error.status===404){this.store.db.prepare("UPDATE articles SET active=0,body='',refs='{}' WHERE id=?").run(article.id);}throw error;}
    if(!authorized())fail('文章不存在或无权访问',404);
    const {body,meta}=frontmatter(bytes.toString('utf8'));
    const aliases=Array.isArray(meta.aliases)?meta.aliases:typeof meta.aliases==='string'?[meta.aliases]:[];
    this.store.db.prepare('DELETE FROM github_aliases WHERE article_id=?').run(article.id);
    for(const alias of aliases.filter(a=>typeof a==='string'&&a.length>0&&a.length<=200).slice(0,50))this.store.db.prepare('INSERT OR IGNORE INTO github_aliases VALUES (?,?,?)').run(article.id,article.source_key,alias);
    const refs=this.resolve(article,body);
    const title=typeof meta.title==='string'&&meta.title.length>0&&meta.title.length<=500?meta.title:article.title;
    const tags=Array.isArray(meta.tags)?meta.tags.filter(t=>typeof t==='string'&&t.length<=200).slice(0,30):[];
    this.store.db.prepare('UPDATE articles SET body=?,refs=?,title=?,tags=? WHERE id=?').run(body,JSON.stringify(refs),title,JSON.stringify(tags),article.id);
    const embeds=new Set();for(const block of parser().parse(body,{}))for(const token of block.children||[])if(token.type==='wiki'&&token.meta.embed)embeds.add(token.meta.target);
    for(const [target,ref] of Object.entries(refs))if(ref.kind==='article'&&embeds.has(target)){
      const linked=this.store.article(ref.id);
      if(linked&&this.store.canRead(linked,user)&&!trail.includes(linked.id))try{await this.hydrate(linked,user,[...trail,article.id]);}catch(error){if(error.status!==404)throw error;}
    }
    if(!authorized())fail('文章不存在或无权访问',404);
    return this.store.article(article.id);
  }
  async prepare(user,{query='',limit=12,...filters}={}){
    if(!this.enabled())return;
    const visible=this.store.articles(user,filters);
    for(const article of (query?visible:visible.slice(0,limit)))if(article.provider==='github')await this.hydrate(article,user);
  }
  async media(article,assetId,user){
    const current=await this.hydrate(article,user);
    if(!Object.values(current.refs).some(r=>r.kind==='asset'&&r.id===assetId))fail('附件不存在或无权访问',404);
    const asset=this.store.db.prepare('SELECT * FROM github_assets WHERE id=? AND source_key=?').get(assetId,current.source_key);
    if(!asset)fail('附件不存在',404);
    const bytes=await this.file(asset.path,20*1024*1024);
    const checked=this.store.article(article.id);if(!this.store.canRead(checked,user)||!Object.values(checked.refs).some(r=>r.kind==='asset'&&r.id===assetId))fail('附件不存在或无权访问',404);
    return {...asset,name:path.posix.basename(asset.path),bytes};
  }
}
