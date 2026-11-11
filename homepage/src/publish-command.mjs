import fs from 'node:fs';
import {localConfig} from './common.mjs';
import {catalog,exportContent} from './publisher.mjs';
import {writeSourceIndex} from './source-index.mjs';

export function runPublish({command,filename='config/publish.json',selection}) {
  const config=localConfig(filename);
  if(selection){
    const chosen=JSON.parse(fs.readFileSync(selection,'utf8'));
    if(!Array.isArray(chosen.include) || chosen.include.some(x=>typeof x!=='string'))throw new Error('选文清单格式不正确');
    config.include=chosen.include;config.directories=[];
  }
  if(command==='catalog')return catalog(config).map(({aliases,...note})=>note);
  if(command==='index')return writeSourceIndex(config,catalog(config));
  if(command==='export'){
    const result=exportContent(config);
    if(selection){
      const saved=JSON.parse(fs.readFileSync(filename,'utf8'));
      fs.writeFileSync(filename,JSON.stringify({...saved,include:config.include,directories:[]},null,2)+'\n',{mode:0o600});
    }
    return result;
  }
  throw new Error('使用 catalog、index 或 export，支持 --config <文件> 和 --selection <选文清单>');
}
