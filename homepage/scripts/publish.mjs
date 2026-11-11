import {parseArgs} from 'node:util';
import {runPublish} from '../src/publish-command.mjs';

try {
  const {values,positionals}=parseArgs({options:{config:{type:'string',default:'config/publish.json'},selection:{type:'string'}},allowPositionals:true});
  console.log(JSON.stringify(runPublish({command:positionals[0],filename:values.config,selection:values.selection}),null,2));
}catch(error){console.error('发布失败：',error.message);process.exitCode=1;}
