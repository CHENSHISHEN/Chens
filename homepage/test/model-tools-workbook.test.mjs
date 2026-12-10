import {test} from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createApp} from '../src/app.mjs';
import {request} from './http.mjs';
import {generatorFromWorkbook,readSourceNames,sampleCheckFromWorkbook} from '../public/model-tools/workbook.mjs';
import {utils,write} from '../public/model-tools/vendor/xlsx/xlsx.mjs';

const ROOT=path.join(path.dirname(fileURLToPath(import.meta.url)),'..','public','model-tools');

const dictBytes=()=>{
  const wb=utils.book_new();
  utils.book_append_sheet(wb,utils.aoa_to_sheet([['演示词库']]),'1-说明');
  utils.book_append_sheet(wb,utils.aoa_to_sheet([
    ['版本','演示词库'],
    ['源字段名','','常用词英文','','期望英文名'],
    ['客户','','customer','','customer'],
    ['订单金额','','','','order_amt'],
  ]),'2-main');
  utils.book_append_sheet(wb,utils.aoa_to_sheet([['常用词','常用词英文'],['客户','customer'],['订单','order']]),'3-常用词库');
  utils.book_append_sheet(wb,utils.aoa_to_sheet([['词根','简称','全称','参考缩写','参考全称'],['金额','amt','amount','amt','amount'],['日期','dt','date','dt','date'],['订单','od','order','','']]),'4-词根库');
  return write(wb,{type:'array',bookType:'xlsm'});
};

test('词库文件：文件内容到词条再到推荐英文名的全流程',async()=>{
  const bytes=dictBytes();
  const gen=await generatorFromWorkbook(bytes);
  assert.equal(gen.generate('订单金额').recommendedEn,'od_amt');
  assert.equal(gen.generate('客户').recommendedEn,'customer');
  assert.equal(gen.generate('订单日期').rootSegmentsCn,'订单_日期');
  const check=await sampleCheckFromWorkbook(gen,bytes);
  assert.deepEqual(check,{total:2,passed:1,mismatches:['订单金额: expected=order_amt, got=od_amt']});
});

test('词库文件：缺工作表时按缺的那张报错',async()=>{
  const wb=utils.book_new();
  utils.book_append_sheet(wb,utils.aoa_to_sheet([['常用词','常用词英文']]),'3-常用词库');
  await assert.rejects(generatorFromWorkbook(write(wb,{type:'array',bookType:'xlsm'})),/词典文件缺少工作表: 4-词根库/);
  const wb2=utils.book_new();
  utils.book_append_sheet(wb2,utils.aoa_to_sheet([['常用词','常用词英文']]),'常用词库');
  utils.book_append_sheet(wb2,utils.aoa_to_sheet([['词根','简称']]),'词根库');
  const gen=await generatorFromWorkbook(write(wb2,{type:'array',bookType:'xlsm'}));
  await assert.rejects(sampleCheckFromWorkbook(gen,write(wb2,{type:'array',bookType:'xlsm'})),/词典文件不包含样例工作表/);
});

test('词库文件：非表格文件在入口就被拦下',async()=>{
  await assert.rejects(generatorFromWorkbook(new TextEncoder().encode('不是表格').buffer),/不是 xlsx 或 xlsm 表格文件/);
});

test('源字段名清单：表格按列号列名、指定工作表读取，CSV 与纯文本分流',async()=>{
  const wb=utils.book_new();
  utils.book_append_sheet(wb,utils.aoa_to_sheet([['字段名','备注'],['客户','演示'],['订单金额','演示2']]),'清单');
  utils.book_append_sheet(wb,utils.aoa_to_sheet([['列A','列B'],['金额','x'],['名称','y']]),'第二页');
  const bytes=write(wb,{type:'array',bookType:'xlsx'});
  assert.deepEqual(await readSourceNames({extension:'.xlsx',bytes},{column:'1'}),['字段名','客户','订单金额'],'表头那一格也会取到，与原工具一致');
  assert.deepEqual(await readSourceNames({extension:'.xlsx',bytes},{column:'字段名'}),['字段名','客户','订单金额']);
  assert.deepEqual(await readSourceNames({extension:'.xlsx',bytes},{column:'2',sheet:'第二页'}),['列B','x','y']);
  const csv='\uFEFF字段名,备注\r\n"客户,演示","带""引号"""\r\n\r\n订单金额,普通\r\n';
  assert.deepEqual(await readSourceNames({extension:'.csv',text:csv},{column:'1'}),['字段名','客户,演示','订单金额']);
  assert.deepEqual(await readSourceNames({extension:'.txt',text:'客户\r\n\r\n 金额 \n订单日期\r\n'}),['客户','金额','订单日期']);
  assert.deepEqual(await readSourceNames({extension:'.csv',text:'字段名\n客户\n'},{column:'不存在'}),['字段名','客户'],'CSV 里不是数字的列按第 1 列读');
});

test('模型工具模块按静态资源直出：类型正确、字节与磁盘一致、校验和不变',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'model-tools-assets-'));
  const {app,store}=await createApp({database:path.join(dir,'db.sqlite'),contentDir:dir,publicUrl:'http://localhost:4310',adminUsername:'owner',adminPassword:'model-tools-password'});
  t.after(()=>{store.close();fs.rmSync(dir,{recursive:true,force:true});});
  const files=['field-names.mjs','hive-table.mjs','pdmaner.mjs','workbook.mjs','vendor/xlsx/xlsx.mjs','vendor/xlsx/LICENSE','vendor/xlsx/README.md'];
  for(const file of files){
    const res=await request(app,'/assets/model-tools/'+file);
    assert.equal(res.status,200,'应能访问 '+file);
    if(file.endsWith('.mjs'))assert.match(res.headers.get('content-type')||'',/^text\/javascript/,'mjs 按 JS 直出: '+file);
    const disk=fs.readFileSync(path.join(ROOT,file));
    assert.equal(Buffer.compare(Buffer.from(await res.arrayBuffer()),disk),0,'服务出的字节和磁盘一致: '+file);
  }
  const sha256=file=>crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT,file))).digest('hex');
  assert.equal(sha256('vendor/xlsx/xlsx.mjs'),'1a0fb062ee9781b13f6687371b202aaefc53b6ce55b530c027e01f9c087b77db','SheetJS 构建未被改动');
  assert.equal(sha256('vendor/xlsx/LICENSE'),'4d2a38ac35cda06a555c84074a819d413339cd3691b822cae50f8f322fe01f64','Apache-2.0 许可证文本未被改动');
});

test('表格解析库只在选了文件后才加载：页面与核心模块不引用它',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'model-tools-pages-'));
  const {app,store}=await createApp({database:path.join(dir,'db.sqlite'),contentDir:dir,publicUrl:'http://localhost:4310',adminUsername:'owner',adminPassword:'model-tools-password'});
  t.after(()=>{store.close();fs.rmSync(dir,{recursive:true,force:true});});
  const workbookSrc=fs.readFileSync(path.join(ROOT,'workbook.mjs'),'utf8');
  assert.match(workbookSrc,/import\('\.\/vendor\/xlsx\/xlsx\.mjs'\)/,'workbook.mjs 用动态 import 引入解析库');
  for(const name of ['field-names.mjs','hive-table.mjs','pdmaner.mjs'])
    assert.doesNotMatch(fs.readFileSync(path.join(ROOT,name),'utf8'),/import\s*(?:\{[^}]*\}\s*from\s*)?['"]\.[^'"]*(?:workbook\.mjs|vendor\/xlsx)/,'核心模块互不拖累: '+name);
  const scan=dirPath=>fs.readdirSync(dirPath,{withFileTypes:true}).flatMap(entry=>entry.isDirectory()?scan(path.join(dirPath,entry.name)):[path.join(dirPath,entry.name)]);
  for(const file of scan(path.join(ROOT,'..','..','src'))){
    assert.doesNotMatch(fs.readFileSync(file,'utf8'),/model-tools/,'src 里的页面只引用 /assets/tools.js，模型工具模块全部由 tools.js 按需加载: '+path.basename(file));
  }
  for(const page of ['/','/tools','/blog','/about']){
    const html=await(await request(app,page)).text();
    assert.ok(!html.includes('model-tools'),page+' 的 HTML 不直接引用模型工具模块（懒加载从 tools.js 发起）');
  }
});
