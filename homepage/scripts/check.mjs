import fs from 'node:fs';
import path from 'node:path';
import {SourceTextModule,Script} from 'node:vm';

let checked=0;
for(const directory of ['src','scripts','public'])for(const filename of fs.readdirSync(directory)){
  if(!/\.(mjs|js)$/.test(filename))continue;
  const file=path.join(directory,filename);const source=fs.readFileSync(file,'utf8');
  if(filename.endsWith('.mjs'))new SourceTextModule(source,{identifier:file});
  else new Script(source,{filename:file});
  checked++;
}
console.log(`已解析检查 ${checked} 个应用和脚本文件；页面在运行时渲染。`);
