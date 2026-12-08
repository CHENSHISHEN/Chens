import {hash,fail,boolean,choice,integer} from './common.mjs';
import {sourceKey} from './github-source.mjs';

export class SourceSelection {
  constructor(store,github){this.db=store.db;this.github=github;}
  snapshot(){
    if(!this.github.enabled())fail('请先连接 GitHub 知识库',409);
    const config=this.github.config();const key=sourceKey(config);
    const notes=this.db.prepare("SELECT id,title,source_path AS path,published,access,ready,kind,position,source_sha FROM articles WHERE provider='github' AND active=1 AND source_key=? ORDER BY source_path,id").all(key);
    const version=hash(JSON.stringify([key,notes]));
    return {sourceKey:key,version,root:config.root,repository:config.repository,ref:config.ref,notes:notes.map(({source_sha,...note})=>note)};
  }
  save(input,{permissions=false}={}){
    if(typeof input.sourceKey!=='string'||typeof input.version!=='string'||!Array.isArray(input.changes)||input.changes.length>5000)fail('目录选择格式不正确');
    const seen=new Set();
    for(const change of input.changes){
      if(!change||typeof change.id!=='string'||seen.has(change.id))fail('文章标识无效或重复');
      if(permissions){
        const fields=Object.keys(change).filter(key=>key!=='id');
        if(!fields.length||fields.some(key=>!['published','access','kind','position'].includes(key)))fail('文章设置字段不正确');
        if('published' in change)boolean(change.published);
        if('access' in change)choice(change.access,['public','members','admin']);
        if('kind' in change)choice(change.kind,['knowledge','blog']);
        if('position' in change)integer(change.position);
      }else boolean(change.published);
      seen.add(change.id);
    }
    this.db.exec('BEGIN IMMEDIATE');
    try{
      const current=this.snapshot();
      if(current.sourceKey!==input.sourceKey||current.version!==input.version)fail('目录或文章设置已更新，请重新加载目录后再保存',409);
      const notes=new Map(current.notes.map(n=>[n.id,n]));
      for(const change of input.changes){
        const note=notes.get(change.id);
        if(!note)fail('所选文章已移除或不属于当前来源',409);
        if(change.published&&!note.ready)fail('包含尚未同步完成的文章，请等待同步后再选择',409);
      }
      const statements=new Map();let changed=0;
      for(const change of input.changes){
        const fields=(permissions?['published','access','kind','position']:['published']).filter(key=>key in change);
        const value=key=>key==='published'?Number(change[key]):change[key];
        if(fields.every(key=>notes.get(change.id)[key]===value(key)))continue;
        const signature=fields.join(',');
        if(!statements.has(signature))statements.set(signature,this.db.prepare("UPDATE articles SET "+fields.map(key=>key+'=?').join(',')+" WHERE id=? AND provider='github' AND active=1 AND source_key=?"));
        statements.get(signature).run(...fields.map(value),change.id,current.sourceKey);changed++;
      }
      const saved=this.snapshot();this.db.exec('COMMIT');
      return {ok:true,changed,sourceKey:saved.sourceKey,version:saved.version};
    }catch(error){this.db.exec('ROLLBACK');throw error;}
  }
}
