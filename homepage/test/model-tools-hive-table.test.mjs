import {test} from 'node:test';
import assert from 'node:assert/strict';
import {convertHiveToTsv,fieldsToTsv,parseHiveCreateTable} from '../public/model-tools/hive-table.mjs';

const DDL=[
  "CREATE TABLE ods_demo.ods_demo_order_df (",
  "  pk_order_id bigint COMMENT '订单ID',",
  "  sk_order_code string COMMENT '订单编码,全局唯一',",
  "  pay_amt decimal(16,2) COMMENT '支付金额,单位:元',",
  "  order_dt timestamp COMMENT '下单时间 yyyy-mm-dd',",
  "  demo_tag string COMMENT '演示标签',",
  "  dt string COMMENT '日期分区'",
  ") COMMENT '演示订单表'",
  "PARTITIONED BY (demo_day string COMMENT '分区日期')",
].join('\n');

test('建表语句解析：主键代理键前缀、DECIMAL 精度小数位、dt 过滤',()=>{
  const p=parseHiveCreateTable(DDL);
  assert.equal(p.tableName,'ods_demo_order');
  assert.equal(p.rawTableName,'ods_demo_order_df');
  assert.equal(p.schemaName,'ods_demo');
  assert.equal(p.tableComment,'演示订单表');
  assert.equal(p.isPartitioned,true);
  assert.equal(p.databaseType,'Hive');
  assert.equal(p.fields.length,6,'名为 dt 的字段被过滤：普通 5 个加分区 1 个');
  assert.equal(p.dictionaryFields.length,7,'dictionaryFields 保留全部字段');
  const pk=p.fields[0];
  assert.equal(pk.fieldNameEn,'pk_order_id');
  assert.equal(pk.isPk,'TRUE');
  assert.equal(pk.isSk,'TRUE');
  const sk=p.fields[1];
  assert.equal(sk.isPk,'FALSE');
  assert.equal(sk.isSk,'TRUE');
  const amt=p.fields[2];
  assert.equal(amt.dataType,'DECIMAL');
  assert.equal(amt.rawDataType,'DECIMAL(16,2)');
  assert.equal(amt.precision,'16');
  assert.equal(amt.scale,'2');
  assert.equal(amt.fieldNameCn,'支付金额');
  assert.equal(amt.extraDesc,'单位:元');
  const partition=p.fields.at(-1);
  assert.equal(partition.fieldNameEn,'demo_day');
  assert.equal(partition.isPartition,true);
});

test('建表语句解析：TSV 十列，列序与补零规则固定',()=>{
  const tsv=convertHiveToTsv(DDL);
  const lines=tsv.split('\n');
  assert.equal(lines.length,6);
  assert.deepEqual(lines[0].split('\t'),['pk_order_id','订单ID','TRUE','TRUE','FALSE','','BIGINT','','','']);
  assert.deepEqual(lines[1].split('\t'),['sk_order_code','订单编码','FALSE','TRUE','FALSE','','STRING','','',',全局唯一']);
  assert.deepEqual(lines[2].split('\t'),['pay_amt','支付金额','FALSE','FALSE','FALSE','','DECIMAL','16','2',',单位:元']);
  assert.deepEqual(lines[3].split('\t'),['order_dt','下单时间 yyyy-mm-dd','FALSE','FALSE','FALSE','','TIMESTAMP','','','']);
  assert.deepEqual(lines[5].split('\t'),['demo_day','分区日期','FALSE','FALSE','FALSE','','STRING','','','']);
  assert.equal(tsv,fieldsToTsv(parseHiveCreateTable(DDL).fields));
});

test('建表语句解析：无库名、IF NOT EXISTS、大小写混合与刷新周期后缀',()=>{
  const noDb=parseHiveCreateTable("CREATE TABLE demo_order (pk_order_id bigint COMMENT '订单ID') COMMENT '演示表'");
  assert.equal(noDb.rawSchemaName,'');
  assert.equal(noDb.schemaName,'');
  assert.equal(noDb.tableName,'demo_order');
  const lower=parseHiveCreateTable("create Table IF NOT EXISTS dwd_demo.dwd_demo_trade_di (pk_trade_id BIGINT comment '交易ID') comment '演示交易表'");
  assert.equal(lower.tableName,'dwd_demo_trade');
  assert.equal(lower.fields[0].dataType,'BIGINT');
  const suffix=parseHiveCreateTable("CREATE TABLE ods_demo_prod.ods_demo_pay_wf (pk_pay_id bigint COMMENT '支付ID') COMMENT '演示支付表'");
  assert.equal(suffix.tableName,'ods_demo_pay');
  assert.equal(suffix.schemaName,'ods_demo');
});

test('建表语句解析：注释里的中文逗号、冒号、分号和括号补充说明',()=>{
  const cjk=parseHiveCreateTable("CREATE TABLE ods_demo.ods_demo_cjk (c1 string COMMENT '金额，单位：元；口径：日累计') COMMENT '中文逗号表'");
  assert.deepEqual([cjk.fields[0].fieldNameCn,cjk.fields[0].extraDesc],['金额','单位：元；口径：日累计']);
  const bracket=parseHiveCreateTable("CREATE TABLE ods_demo.ods_demo_br (a1 string COMMENT '金额（万元）') COMMENT '括号表'");
  assert.deepEqual([bracket.fields[0].fieldNameCn,bracket.fields[0].extraDesc],['金额','万元']);
  const hyphen=parseHiveCreateTable("CREATE TABLE ods_demo.ods_demo_hy (a2 string COMMENT '汇率-元', a3 string COMMENT '名称-样例值') COMMENT '连字符表'");
  assert.deepEqual([hyphen.fields[0].fieldNameCn,hyphen.fields[0].extraDesc],['汇率-元',''],'连字符后不像补充说明时不拆');
  assert.deepEqual([hyphen.fields[1].fieldNameCn,hyphen.fields[1].extraDesc],['名称','样例值'],'连字符后带样例词时拆');
});

test('建表语句解析：复杂类型整体取类型，struct 内部 COMMENT 不误取',()=>{
  const p=parseHiveCreateTable([
    "CREATE TABLE ods_demo.ods_demo_complex (",
    "  pk_complex_id bigint COMMENT '复杂ID',",
    "  tags array<string> COMMENT '标签列表',",
    "  detail struct<a:string,b:array<int>> COMMENT '明细结构,嵌套',",
    "  attrs map<string,bigint>,",
    "  ratio decimal(10) COMMENT '比率'",
    ") COMMENT '演示复杂类型表'",
  ].join('\n'));
  assert.deepEqual(p.fields.map(f=>f.dataType),['BIGINT','ARRAY<STRING>','STRUCT<A:STRING,B:ARRAY<INT>>','MAP<STRING,BIGINT>','DECIMAL'],'复合类型保留完整写法，只有 DECIMAL 拆精度');
  assert.equal(p.fields[2].fieldNameCn,'明细结构');
  assert.equal(p.fields[2].extraDesc,'嵌套');
  assert.equal(p.fields[3].fieldNameCn,'attrs','无注释字段用英文名补中文名');
});

test('建表语句解析：引号标识符、行注释、多语句与非法字段名',()=>{
  const quoted=parseHiveCreateTable([
    'CREATE TABLE `ods_demo`.`ods_demo_q` (',
    '  -- 独立行注释',
    "  `pk_q_id` bigint COMMENT '引号ID', -- 行尾注释",
    '  "q_nm" string COMMENT \'引号名称\'',
    ") COMMENT '引号表'",
  ].join('\n'));
  assert.equal(quoted.tableName,'ods_demo_q');
  assert.deepEqual(quoted.fields.map(f=>f.fieldNameEn),['pk_q_id','q_nm']);
  const first=parseHiveCreateTable([
    "CREATE TABLE ods_demo.ods_demo_first (pk_first_id bigint COMMENT '第一条') COMMENT '演示一'",
    "CREATE TABLE ods_demo.ods_demo_second (pk_second_id bigint COMMENT '第二条') COMMENT '演示二'",
  ].join('\n'));
  assert.equal(first.tableName,'ods_demo_first');
  const bad=parseHiveCreateTable([
    "CREATE TABLE ods_demo.ods_demo_bad (",
    "  `1abc` string COMMENT '数字开头',",
    "  `with-dash` string COMMENT '带横线',",
    "  `中文名` string COMMENT '中文',",
    "  pk_good_id bigint COMMENT '合法字段'",
    ") COMMENT '演示非法名表'",
  ].join('\n'));
  assert.deepEqual(bad.fields.map(f=>f.fieldNameEn),['pk_good_id']);
});

test('建表语句解析：bk_ 前缀算主键也算代理键，大写前缀同样生效',()=>{
  const p=parseHiveCreateTable([
    "CREATE TABLE ods_demo.ods_demo_bk (",
    "  bk_demo_id bigint COMMENT '业务主键',",
    "  PK_UPPER_ID bigint COMMENT '大写主键',",
    "  sk_upper_cd string COMMENT '大写代理键',",
    "  x_pk_demo_id bigint COMMENT '中段不算'",
    ") COMMENT '演示前缀表'",
  ].join('\n'));
  assert.deepEqual(p.fields.map(f=>[f.isPk,f.isSk]),[['TRUE','TRUE'],['TRUE','TRUE'],['FALSE','TRUE'],['FALSE','FALSE']]);
});

test('建表语句解析：注释转义引号、双引号 COMMENT 与跨行字段定义',()=>{
  const esc=parseHiveCreateTable([
    "CREATE TABLE ods_demo.ods_demo_esc (",
    "  pk_esc_id bigint COMMENT '转义\\'ID\\'',",
    "  esc3 string COMMENT \"双引注释'text'\",",
    "  pk_multi_id",
    "    bigint",
    "    COMMENT '跨行ID'",
    ") COMMENT '演示转义表'",
  ].join('\n'));
  assert.equal(esc.fields[0].fieldNameCn,'转义\\','反斜杠不保护引号，注释在第一个引号处截断（与原工具一致）');
  assert.equal(esc.fields[1].fieldNameCn,"双引注释'text'");
  assert.equal(esc.fields[2].fieldNameCn,'跨行ID');
});

test('建表语句解析：按首条注释行识别 ClickHouse、GaussDB，其余按 Hive',()=>{
  const ck=parseHiveCreateTable("-- CK 演示表\nCREATE TABLE ckd_demo.ckd_demo_ck (pk_ck_id UInt64 COMMENT '缩写ID') ENGINE = MergeTree");
  assert.equal(ck.databaseType,'CK');
  const ckMid=parseHiveCreateTable("-- 这是ck表的演示\nCREATE TABLE ckd_demo.ckd_demo_mid (pk_mid_id UInt32 COMMENT '句中ID')");
  assert.equal(ckMid.databaseType,'Hive','紧贴文字的 ck 不算标记（与原工具一致）');
  const ckSpaced=parseHiveCreateTable("-- 这是 ck 表的演示\nCREATE TABLE ckd_demo.ckd_demo_mid (pk_mid_id UInt32 COMMENT '句中ID')");
  assert.equal(ckSpaced.databaseType,'CK');
  const gauss=parseHiveCreateTable("-- gaussdb 演示\nCREATE TABLE dws_demo.dws_demo_gauss (pk_gauss_id bigint COMMENT '高斯ID')");
  assert.equal(gauss.databaseType,'GaussDB');
  const plain=parseHiveCreateTable("CREATE TABLE ods_demo.ods_demo_plain (pk_plain_id bigint COMMENT '朴素ID') COMMENT '-- 不是开头的注释'");
  assert.equal(plain.databaseType,'Hive');
});

test('建表语句解析：尾随逗号、空段、CRLF 与无法识别的语句',()=>{
  const trail=parseHiveCreateTable([
    "CREATE TABLE ods_demo.ods_demo_trail (",
    "  pk_trail_id bigint COMMENT '尾随ID',",
    "  ,",
    "  trail_nm string COMMENT '尾随名称',",
    ") COMMENT '演示尾随表'",
  ].join('\r\n'));
  assert.deepEqual(trail.fields.map(f=>f.fieldNameEn),['pk_trail_id','trail_nm']);
  assert.equal(convertHiveToTsv('this is not a create table statement'),'');
  const empty=parseHiveCreateTable("CREATE TABLE ods_demo.ods_demo_empty ( ) COMMENT '演示空表'");
  assert.deepEqual(empty.fields,[]);
  assert.deepEqual(empty.dictionaryFields,[]);
});
