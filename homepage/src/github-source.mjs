import path from 'node:path';
import {createHash} from 'node:crypto';
import {hash,frontmatter,fail,text} from './common.mjs';
import {references} from './markdown.mjs';
import {summary,imageSize} from './content.mjs';
import {assetDenial} from './asset-policy.mjs';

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
export const sourceKey=config=>hash(JSON.stringify([config.repository.toLowerCase(),config.ref,config.root,config.assetRoots]));
const noteId=(key,p)=>'gh-'+hash(key+':'+p).slice(0,40);
const inside=(p,root)=>!root||p.startsWith(root+'/');
const encodePath=p=>p.split('/').map(encodeURIComponent).join('/');

export class GitHubSource {
  constructor(store,{token='',fetchImpl=fetch,now=Date.now}={}){
    this.store=store;this.token=token;this.fetch=fetchImpl;this.now=now;this.serial=Promise.resolve();this.pending=new Map();this.indexChecked=0;this.status={ok:true};
  }
  config(){const row=this.store.db.prepare('SELECT value FROM settings WHERE key=?').get('github_config');return row?JSON.parse(row.value):null;}
  enabled(){return this.store.db.prepare('SELECT value FROM settings WHERE key=?').get('content_provider')?.value==='github';}
  info(){const row=this.store.db.prepare("SELECT value FROM settings WHERE key='github_sync_status'").get();return {provider:this.enabled()?'github':'snapshot',config:this.config()||defaultGitHubSource,tokenConfigured:Boolean(this.token),connected:this.enabled(),status:row?JSON.parse(row.value):this.status};}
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
    return {key,notes:notes.map(e=>{const rel=config.root?e.path.slice(config.root.length+1):e.path;return {...e,id:noteId(key,e.path),title:path.posix.basename(rel).replace(/\.md$/i,''),topic:rel.includes('/')?rel.split('/')[0]:'未分类'};}),assets:[...files.values()].filter(e=>MIME[path.posix.extname(e.path).toLowerCase()]&&!assetDenial({path:e.path})),manifests:[...files.values()].filter(e=>config.assetRoots.some(root=>e.path===`${root}/attachment_manifest.json`))};
  }
  apply(config,index,{expectedConfig}={}){
    const db=this.store.db;db.exec('BEGIN IMMEDIATE');
    try{
      if(expectedConfig&&JSON.stringify(this.config())!==expectedConfig)fail('来源配置已变化，旧同步任务取消',409);
      db.prepare('UPDATE articles SET active=0').run();
      const insert=db.prepare(`INSERT INTO articles(id,title,topic,body,tags,refs,active,updated,provider,source_key,source_path,source_sha,ready) VALUES (?,?,?,'','[]','{}',1,?,'github',?,?,?,0) ON CONFLICT(id) DO UPDATE SET active=1,topic=excluded.topic,source_sha=excluded.source_sha`);
      for(const n of index.notes){db.prepare('INSERT OR IGNORE INTO topics(key,label) VALUES (?,?)').run(n.topic,n.topic);insert.run(n.id,n.title,n.topic,new Date(this.now()).toISOString(),index.key,n.path,n.sha);}
      const paths=new Set(index.assets.map(a=>a.path));
      for(const old of db.prepare('SELECT id,path,source_key FROM github_assets').all())if(old.source_key!==index.key||!paths.has(old.path))db.prepare('DELETE FROM github_assets WHERE id=?').run(old.id);
      // origin 仅在同步核验过禁发名单后写入；连接与目录刷新不改动已核验的值，新记录保持 NULL（下载时拒绝）。
      const asset=db.prepare('INSERT INTO github_assets(id,source_key,path,mime,source_sha,origin) VALUES (?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET origin=COALESCE(excluded.origin,github_assets.origin),mime=excluded.mime,width=CASE WHEN github_assets.source_sha=excluded.source_sha THEN github_assets.width ELSE NULL END,height=CASE WHEN github_assets.source_sha=excluded.source_sha THEN github_assets.height ELSE NULL END,source_sha=excluded.source_sha');
      for(const a of index.assets)asset.run(noteId(index.key,a.path),index.key,a.path,MIME[path.posix.extname(a.path).toLowerCase()],a.sha||'',index.origins?index.origins.get(a.path)??'':null);
      // Preserve configuration on temporarily removed files, but remove cached private text.
      db.exec("UPDATE articles SET body='',summary='',refs='{}',ready=0,content_sha='' WHERE provider='github' AND active=0");
      db.exec('DELETE FROM github_aliases WHERE article_id IN (SELECT id FROM articles WHERE active=0)');
      db.prepare('INSERT OR REPLACE INTO settings VALUES (?,?)').run('github_config',JSON.stringify(config));
      db.prepare('INSERT OR REPLACE INTO settings VALUES (?,?)').run('content_provider','github');
      db.exec('COMMIT');
    }catch(error){db.exec('ROLLBACK');throw error;}
    this.referenceCatalog=null;
    this.indexChecked=this.now();this.status={ok:true,checkedAt:new Date(this.now()).toISOString(),count:index.notes.length};
  }
  async connect(input){const config=validateGitHubSource(input);const index=await this.scan(config);this.apply(config,index);return this.catalog();}
  async refresh(force=false){
    if(!this.enabled())return;
    if(!force&&this.now()-this.indexChecked<300000)return;
    if(this.refreshing)return this.refreshing;
      this.refreshing=(async()=>{try{const config=this.config();const key=sourceKey(config);const index=await this.scan(config);if(key!==sourceKey(this.config()))return;this.apply(config,index);}catch(error){this.status={ok:false,error:error.message};throw error;}})();
    try{return await this.refreshing;}finally{this.refreshing=null;}
  }
  catalog(){
    const config=this.config();if(!config)return {connected:false,provider:'github',notes:[],message:'尚未连接 GitHub 内容源'};
    const rows=this.store.db.prepare("SELECT id,title,topic,source_path,published,access,kind,position FROM articles WHERE provider='github' AND active=1 ORDER BY source_path").all();
    return {connected:true,provider:'github',updated:this.status.checkedAt,notes:rows.map(n=>({...n,source:n.source_path,selected:Boolean(n.published),sourceUrl:`https://github.com/${config.repository}/blob/${encodeURIComponent(config.ref)}/${encodePath(n.source_path)}`}))};
  }
  async file(p,maxBytes,{sha}={}){
    if(sha&&!/^[a-f0-9]{40,64}$/.test(sha))fail('来源文件版本无效',502);
    const config=this.config();const key=sourceKey(config)+':'+p+(sha?':'+sha:'');
    if(!inside(p,config.root)&&!config.assetRoots.some(root=>inside(p,root)))fail('文件超出配置的 GitHub 目录',404);
    const previous=this.store.db.prepare('SELECT * FROM github_files WHERE cache_key=?').get(key);
    if(previous&&(sha||this.now()-previous.checked<config.cacheSeconds*1000))return Buffer.from(previous.bytes);
    if(this.pending.has(key))return this.pending.get(key);
    const promise=(async()=>{
      const endpoint=sha?`git/blobs/${sha}`:`contents/${encodePath(p)}?ref=${encodeURIComponent(config.ref)}`;
      const response=await this.request(config,endpoint,{raw:true,etag:previous?.etag,maxBytes});
      if(response.notModified){if(!previous)fail('GitHub 缓存响应无效',502);this.store.db.prepare('UPDATE github_files SET checked=? WHERE cache_key=?').run(this.now(),key);return Buffer.from(previous.bytes);}
      if(sha){const digest=createHash(sha.length===64?'sha256':'sha1').update(`blob ${response.bytes.length}\0`).update(response.bytes).digest('hex');if(digest!==sha)fail('来源文件内容与版本不匹配，保留已有内容',502);}
      this.store.db.prepare('INSERT OR REPLACE INTO github_files VALUES (?,?,?,?)').run(key,response.etag,response.bytes,this.now());
      // Keep binary cache bounded; public authorization is checked before every use.
      let total=this.store.db.prepare('SELECT coalesce(sum(length(bytes)),0) AS n FROM github_files').get().n;
      if(total>100*1024*1024)for(const row of this.store.db.prepare('SELECT cache_key,length(bytes) AS size FROM github_files ORDER BY checked').all()){if(total<=100*1024*1024)break;this.store.db.prepare('DELETE FROM github_files WHERE cache_key=?').run(row.cache_key);total-=row.size;}
      return response.bytes;
    })();
    this.pending.set(key,promise);try{return await promise;}finally{this.pending.delete(key);}
  }
  resolve(article,body,targets=article.ref_targets||references(body)){
    const key=article.source_key;
    if(!this.referenceCatalog||this.referenceCatalog.key!==key){
      const notes=this.store.db.prepare("SELECT id,source_path FROM articles WHERE provider='github' AND active=1 AND source_key=?").all(key);
      const assets=this.store.db.prepare('SELECT id,path FROM github_assets WHERE source_key=?').all(key);
      const paths=new Map(),names=new Map(),assetPaths=new Map(),assetNames=new Map();
      const add=(map,name,value)=>map.set(name,[...(map.get(name)||[]),value]);
      for(const n of notes){add(paths,n.source_path.replace(/\.md$/i,''),n.id);add(names,path.posix.basename(n.source_path).replace(/\.md$/i,''),n.id);}
      for(const a of assets){add(assetPaths,a.path,a.id);add(assetNames,path.posix.basename(a.path),a.id);}
      this.referenceCatalog={key,paths,names,assetPaths,assetNames};
    }
    const {paths,names,assetPaths,assetNames}=this.referenceCatalog;
    const refs=Object.create(null);const config=this.config();
    for(const target of targets){
      let value;try{value=decodeURIComponent(target);}catch{value=target;}
      const [raw,anchor='']=value.split('#');if(!raw)continue;
      const relative=path.posix.normalize(path.posix.join(path.posix.dirname(article.source_path),raw));
      const keyPath=raw.replace(/\.md$/i,'');
      const exact=[...new Set([relative.replace(/\.md$/i,''),keyPath,`${config.root}/${keyPath}`].flatMap(p=>paths.get(p)||[]))];
      const aliases=exact.length?[]:this.store.db.prepare('SELECT g.article_id FROM github_aliases g JOIN articles a ON a.id=g.article_id WHERE a.active=1 AND g.source_key=? AND g.alias=?').all(key,keyPath).map(r=>r.article_id);
      const candidates=exact.length?exact:[...new Set([...(names.get(keyPath)||[]),...aliases])];
      if(candidates.length===1){refs[target]={kind:'article',id:candidates[0],anchor};continue;}
      if(candidates.length>1)continue;
      // Obsidian 的路径式链接（assets/images/x.png）相对知识库根目录，即笔记目录（如 Mybase/wiki）的上一级。
      const vaultRelative=path.posix.join(path.posix.dirname(config.root||'.'),raw);
      const exactAssets=[...new Set([relative,raw,vaultRelative].flatMap(p=>assetPaths.get(p)||[]))];
      const matches=exactAssets.length?exactAssets:(assetNames.get(raw)||[]);
      if(matches.length===1)refs[target]={kind:'asset',id:matches[0]};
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
    try{bytes=await this.file(article.source_path,2*1024*1024,{sha:article.source_sha});}catch(error){if(error.status===404)fail('来源版本暂时不可读取，保留已有内容并等待重试',502);throw error;}
    if(!authorized())fail('文章不存在或无权访问',404);
    const {body,meta}=frontmatter(bytes.toString('utf8'));
    const current=this.store.article(article.id);if(current.source_sha!==article.source_sha)fail('来源版本已变化，等待下次同步',409);
    const aliases=Array.isArray(meta.aliases)?meta.aliases:typeof meta.aliases==='string'?[meta.aliases]:[];
    const title=typeof meta.title==='string'&&meta.title.length>0&&meta.title.length<=500?meta.title:article.title;
    const tags=Array.isArray(meta.tags)?meta.tags.filter(t=>typeof t==='string'&&t.length<=200).slice(0,30):[];
    const targets=references(body);
    const db=this.store.db;db.exec('BEGIN IMMEDIATE');
    try{
      if(!authorized()||this.store.article(article.id)?.source_sha!==article.source_sha)fail('来源版本已变化，等待下次同步',409);
      db.prepare('DELETE FROM github_aliases WHERE article_id=?').run(article.id);
      for(const alias of aliases.filter(a=>typeof a==='string'&&a.length>0&&a.length<=200).slice(0,50))db.prepare('INSERT OR IGNORE INTO github_aliases VALUES (?,?,?)').run(article.id,article.source_key,alias);
      const refs=this.resolve(article,body,targets);
      db.prepare('UPDATE articles SET body=?,refs=?,ref_targets=?,title=?,tags=?,summary=?,ready=1,content_sha=?,updated=? WHERE id=?').run(body,JSON.stringify(refs),JSON.stringify(targets),title,JSON.stringify(tags),summary(body),article.source_sha,new Date(this.now()).toISOString(),article.id);
      db.exec('COMMIT');
    }catch(error){db.exec('ROLLBACK');throw error;}
    if(!authorized())fail('文章不存在或无权访问',404);
    return this.store.article(article.id);
  }
  // 读取知识库的 attachment_manifest.json（原始路径 → 附件路径），得到每个附件的原始位置，供禁发名单按目录判断。
  // 清单存在却读不出来时让同步失败（保留上一个有效版本），不能放行无法核验的附件。
  async assetOrigins(config,manifests){
    const origins=new Map();
    for(const entry of manifests){
      const root=config.assetRoots.find(r=>entry.path===`${r}/attachment_manifest.json`);
      const bytes=await this.file(entry.path,2*1024*1024,{sha:entry.sha});
      let data;try{data=JSON.parse(bytes.toString('utf8'));}catch{fail('附件来源清单格式不正确，未更新附件索引',502);}
      if(!data||typeof data!=='object'||Array.isArray(data))fail('附件来源清单格式不正确，未更新附件索引',502);
      const base=path.posix.dirname(root);
      for(const [origin,target] of Object.entries(data)){
        if(typeof target!=='string')continue;
        const file=path.posix.normalize(path.posix.join(base,target));
        if(!inside(file,root))continue;
        origins.set(file,origins.has(file)?`${origins.get(file)}\n${origin}`:origin);
      }
    }
    return origins;
  }
  async syncContents({onProgress=()=>{}}={}){
    if(!this.enabled())return {completed:0,total:0};
    const config=this.config();const key=sourceKey(config);
    const expectedConfig=JSON.stringify(config);
    const index=await this.scan(config);
    // 禁发名单：命中的附件不进入索引（apply 会清除已有记录），其余附件记录核验后的原始位置。
    index.origins=await this.assetOrigins(config,index.manifests);
    index.assets=index.assets.filter(a=>!assetDenial({path:a.path,origin:index.origins.get(a.path)??''}));
    if(!this.enabled()||key!==sourceKey(this.config()))fail('来源已切换，旧同步任务取消',409);
    const previousNotes=new Set(this.store.db.prepare("SELECT id FROM articles WHERE provider='github' AND active=1 AND source_key=?").all(key).map(n=>n.id));
    const previousAssets=new Set(this.store.db.prepare('SELECT id FROM github_assets WHERE source_key=?').all(key).map(a=>a.id));
    const topologyChanged=previousNotes.size!==index.notes.length||index.notes.some(n=>!previousNotes.has(n.id))||previousAssets.size!==index.assets.length||index.assets.some(a=>!previousAssets.has(noteId(key,a.path)));
    this.apply(config,index,{expectedConfig});
    const rows=this.store.db.prepare("SELECT id,source_path FROM articles WHERE provider='github' AND active=1 AND source_key=? AND (ready=0 OR content_sha<>source_sha)").all(key);
    let completed=0;onProgress({completed,total:rows.length});
    const errors=[];
    for(const row of rows){
      if(!this.enabled()||key!==sourceKey(this.config()))fail('来源已切换，旧同步任务取消',409);
      // Immutable blob keys isolate old bytes even if the branch changes during a scan.
      try{await this.hydrate(this.store.article(row.id),{role:'admin'});}catch(error){if(error.status!==404)errors.push(error);}
      completed++;onProgress({completed,total:rows.length,updated:row.id});
      await new Promise(resolve=>setImmediate(resolve));
    }
    // Unchanged content and topology do not require Markdown parsing or writes.
    if(!rows.length&&!topologyChanged)return {completed,total:0};
    // Aliases, additions and deletions can affect references in unchanged documents too.
    for(const row of this.store.db.prepare("SELECT id FROM articles WHERE provider='github' AND active=1 AND ready=1 AND source_key=?").all(key)){
      if(!this.enabled()||key!==sourceKey(this.config()))fail('来源已切换，旧同步任务取消',409);
      const article=this.store.article(row.id);if(!article)continue;const refs=this.resolve(article,article.body);
      this.store.db.prepare('UPDATE articles SET refs=? WHERE id=?').run(JSON.stringify(refs),article.id);
      await new Promise(resolve=>setImmediate(resolve));
    }
    if(errors.length)throw errors[0];
    return {completed,total:rows.length};
  }
  async media(article,assetId,user){
    const current=this.store.article(article.id);
    if(!current?.ready||!this.store.canRead(current,user))fail('附件不存在或无权访问',404);
    if(!Object.values(current.refs).some(r=>r.kind==='asset'&&r.id===assetId))fail('附件不存在或无权访问',404);
    const asset=this.store.db.prepare('SELECT * FROM github_assets WHERE id=? AND source_key=?').get(assetId,current.source_key);
    if(!asset)fail('附件不存在',404);
    // 禁发名单在下载前再判断一次：旧记录、未核验记录或名单调整后都不会被提供，管理员也一样。
    if(assetDenial({path:asset.path,origin:asset.origin}))fail('附件不存在或无权访问',404);
    const bytes=await this.file(asset.path,20*1024*1024,{sha:asset.source_sha||undefined});
    const dimensions=imageSize(bytes);
    if(dimensions.width&&dimensions.height)this.store.db.prepare('UPDATE github_assets SET width=?,height=? WHERE id=?').run(dimensions.width,dimensions.height,asset.id);
    const checked=this.store.article(article.id);if(!this.store.canRead(checked,user)||!Object.values(checked.refs).some(r=>r.kind==='asset'&&r.id===assetId))fail('附件不存在或无权访问',404);
    return {...asset,name:path.posix.basename(asset.path),bytes};
  }
}
