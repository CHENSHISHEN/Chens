import {test} from 'node:test';
import assert from 'node:assert/strict';
import {OUTPUT_HEADERS,RESULT_KEYS,StandardFieldNameGenerator,findSheet,namesFromRows,namesFromText,parseCsv,readCommonDict,readRootDict,resultsToCsv} from '../public/model-tools/field-names.mjs';

const gen=()=>new StandardFieldNameGenerator(
  readCommonDict([
    ['常用词','常用词英文'],
    ['客户','customer'],
    ['金额','money'],
    ['消费金额','consume_amount'],
  ]),
  readRootDict([
    ['词根','简称','全称','参考缩写','参考全称'],
    ['金额','amt','amount','amt','amount'],
    ['日期','dt','date','dt','date'],
    ['编号','no','number','',''],
    ['客户','cust','customer','',''],
    ['名称','nm','name','',''],
    ['消费','csm','consume','',''],
    ['消费金额','csm_amt','consume_amount','csm_amt','consume_amount'],
  ]));

test('字段名标准化：常用词整词命中优先，输出推荐名与大写',()=>{
  const r=gen().generate('客户');
  assert.equal(r.matchType,'常用词整词命中');
  assert.equal(r.commonMatchCn,'客户');
  assert.equal(r.commonMatchEn,'customer');
  assert.equal(r.recommendedEn,'customer');
  assert.equal(r.recommendedUpper,'CUSTOMER');
  assert.equal(r.rootSegmentsCn,'');
  assert.equal(r.refAbbreviations,'');
  assert.deepEqual(RESULT_KEYS.map(key=>r[key]),['客户','常用词整词命中','客户','customer','','','customer','CUSTOMER','']);
});

test('字段名标准化：词根从左到右贪心最长匹配，下划线连接',()=>{
  const r=gen().generate('消费金额日期');
  assert.equal(r.matchType,'词根拆分');
  assert.equal(r.rootSegmentsCn,'消费金额_日期');
  assert.equal(r.rootSegmentsEn,'csm_amt_dt');
  assert.equal(r.recommendedEn,'csm_amt_dt');
  assert.equal(r.recommendedUpper,'CSM_AMT_DT');
  assert.deepEqual(r.segments.map(segment=>segment.chinese),['消费金额','日期']);
  const shorter=gen().generate('消费日期');
  assert.equal(shorter.rootSegmentsCn,'消费_日期');
});

test('字段名标准化：对不上的字符原样保留在英文名里',()=>{
  const r=gen().generate('客户x金额');
  assert.equal(r.matchType,'词根拆分');
  assert.equal(r.rootSegmentsCn,'客户_x_金额');
  assert.equal(r.recommendedEn,'cust_x_amt');
  assert.equal(r.recommendedUpper,'CUST_X_AMT');
});

test('字段名标准化：参考缩写用空格连接并跳过空缺',()=>{
  const r=gen().generate('金额日期编号');
  assert.equal(r.rootSegmentsEn,'amt_dt_no');
  assert.equal(r.refAbbreviations,'amt dt');
});

test('字段名标准化：空白输入输出未匹配',()=>{
  for(const name of ['','   ']){
    const r=gen().generate(name);
    assert.equal(r.matchType,'未匹配');
    assert.equal(r.recommendedEn,'');
    assert.equal(r.recommendedUpper,'');
    assert.deepEqual(Object.keys(r),RESULT_KEYS);
  }
});

test('字段名标准化：词条重复时后者覆盖前者',()=>{
  const g=new StandardFieldNameGenerator(
    readCommonDict([['客户','customer'],['客户','client']]),
    readRootDict([['编号','no','number','',''],['编号','code','code','','']]));
  assert.equal(g.generate('客户').recommendedEn,'client');
  assert.equal(g.generate('编号').recommendedEn,'code');
});

test('字段名标准化：批量生成保持顺序，重复行各算一条',()=>{
  const rows=gen().generateMany(namesFromText('客户\r\n\r\n  消费日期  \n客户'));
  assert.deepEqual(rows.map(r=>r.sourceName),['客户','消费日期','客户']);
  assert.deepEqual(rows.map(r=>r.matchType),['常用词整词命中','词根拆分','常用词整词命中']);
});

test('结果导出 CSV：表头在前，含逗号引号换行的格子加引号转义',()=>{
  const csv=resultsToCsv(gen().generateMany(['客户']));
  const lines=csv.split('\r\n');
  assert.deepEqual(lines[0].split(','),OUTPUT_HEADERS);
  assert.equal(lines[1],'客户,常用词整词命中,客户,customer,,,customer,CUSTOMER,');
  assert.equal(csv.endsWith('\r\n'),true);
  const quoted=resultsToCsv([{sourceName:'a"b',matchType:'x,y',commonMatchCn:'z\nw',commonMatchEn:'',rootSegmentsCn:'',rootSegmentsEn:'',recommendedEn:'',recommendedUpper:'',refAbbreviations:''}]);
  assert.equal(quoted,OUTPUT_HEADERS.join(',')+'\r\n'+'"a""b","x,y","z\nw",,,,,,\r\n');
});

test('工作表定位：按候选顺序取找到的第一张',()=>{
  assert.equal(findSheet(['1-说明','4-词根库','3-常用词库'],['3-常用词库','常用词库']),'3-常用词库');
  assert.equal(findSheet(['1-说明','常用词库'],['3-常用词库','常用词库']),'常用词库');
  assert.equal(findSheet(['1-说明'],['3-常用词库','常用词库']),undefined);
});

test('字段名清单：纯文本每行一个，空行丢弃，重复保留',()=>{
  assert.deepEqual(namesFromText('客户\r\n\r\n 金额  \n订单日期\r\n'),['客户','金额','订单日期']);
});

test('字段名清单：从表格行取列，列号从 1 数，表头名也能定位',()=>{
  const rows=[['字段名','备注'],['客户','演示'],['订单金额','演示2']];
  assert.deepEqual(namesFromRows(rows,'1'),['字段名','客户','订单金额']);
  assert.deepEqual(namesFromRows(rows,'字段名'),['字段名','客户','订单金额']);
  assert.deepEqual(namesFromRows(rows,'2'),['备注','演示','演示2']);
  assert.deepEqual(namesFromRows([[],['客户']],1),['客户'],'空表头行也按列号取');
  assert.throws(()=>namesFromRows(rows,'不存在'),/未找到列: 不存在/);
});

test('CSV 解析：引号里的逗号换行与转义引号，空行不输出',()=>{
  assert.deepEqual(parseCsv('a,b\r\n"x,""y""",2\n\n3,4'),[['a','b'],['x,"y"','2'],['3','4']]);
  assert.deepEqual(parseCsv('a\n\nb'),[['a'],['b']]);
  assert.deepEqual(parseCsv('a,b'),[['a','b']]);
  assert.deepEqual(parseCsv(''),[]);
});
