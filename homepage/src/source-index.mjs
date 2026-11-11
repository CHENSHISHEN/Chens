import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { safeFile, fail } from './common.mjs';

export function writeSourceIndex(config, notes) {
  const selected=new Set(config.include || []);
  for (const directory of config.directories || []) for (const note of notes) if (note.source.startsWith(directory.replace(/\/$/,'')+'/')) selected.add(note.source);
  const index={schema:1,updated:new Date().toISOString(),notes:notes.map(({source,title,topic,warning})=>({source,title,topic,selected:selected.has(source),...(warning?{warning}:{})}))};
  fs.mkdirSync(config.output,{recursive:true});
  const temporary=path.join(config.output,`source-catalog.${randomUUID()}.tmp`);
  fs.writeFileSync(temporary,JSON.stringify(index),{mode:0o600});
  fs.renameSync(temporary,path.join(config.output,'source-catalog.json'));
  return {count:index.notes.length,selected:index.notes.filter(n=>n.selected).length,metadataWarnings:index.notes.filter(n=>n.warning).length};
}

export function readSourceIndex(contentDir) {
  const filename=path.join(contentDir,'source-catalog.json');
  if (!fs.existsSync(filename)) return {connected:false,notes:[],message:'尚未生成来源目录。请在本地运行 npm run source:index。'};
  try {
    const file=safeFile(contentDir,'source-catalog.json');
    if (fs.statSync(file).size>4*1024*1024) fail('来源目录过大');
    const index=JSON.parse(fs.readFileSync(file,'utf8'));
    if(index.schema !== 1 || !Array.isArray(index.notes) || index.notes.length>5000) fail('来源目录格式不正确');
    for(const n of index.notes)if(typeof n.source !== 'string' || typeof n.title !== 'string' || typeof n.topic !== 'string' || n.source.length>2000 || n.title.length>500 || n.topic.length>200)fail('来源目录条目不正确');
    return {...index,connected:true};
  }catch{return {connected:false,notes:[],message:'来源目录无法读取，请重新生成。'};}
}
