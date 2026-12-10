import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parseHiveCreateTable} from '../public/model-tools/hive-table.mjs';
import {appendTableToProject} from '../public/model-tools/pdmaner.mjs';

const SQL=[
  "CREATE TABLE ods_demo.ods_demo_order_df (",
  "  pk_order_id bigint COMMENT '订单ID',",
  "  pay_amt decimal(16,2) COMMENT '支付金额,单位:元',",
  "  demo_tag string COMMENT '演示标签',",
  "  dt string COMMENT '日期分区'",
  ") COMMENT '演示订单表'",
  "PARTITIONED BY (demo_day string COMMENT '分区日期')",
].join('\n');

const UUID=/^[0-9A-F]{8}-[0-9A-F]{4}-4[0-9A-F]{3}-[89AB][0-9A-F]{3}-[0-9A-F]{12}$/;
const options={fileName:'demo.pdma.json',now:new Date(2026,11,10,9,5,7)};

test('PDManer 追加：新表写成实体，字段、主键、小数位与分区属性齐备',()=>{
  const r=appendTableToProject('{}',parseHiveCreateTable(SQL),options);
  assert.equal(r.tableName,'ods_demo_order');
  assert.equal(r.fieldCount,4,'普通字段 3 个加分区字段 1 个，dt 被过滤');
  assert.equal(r.replaced,false);
  assert.equal(r.viewGroup,null);
  const project=JSON.parse(r.projectText);
  assert.equal(project.entities.length,1);
  const entity=project.entities[0];
  assert.equal(entity.defKey,'ods_demo_order');
  assert.equal(entity.defName,'演示订单表');
  assert.equal(entity.comment,'');
  assert.equal(entity.type,'P');
  assert.match(entity.id,UUID);
  assert.equal(entity.sysProps.nameTemplate,'{defKey}[{defName}]');
  assert.equal(project.updatedTime,'2026-12-10 9:5:7','时间取本地值且不补零');
  assert.equal(entity.properties['partitioned by'],'(demo_day string)');
  assert.equal(entity.properties["fields terminated by ','"],'');
  assert.equal(entity.fields.length,4);
  const [pk,amt,tag,partition]=entity.fields;
  assert.equal(pk.defKey,'pk_order_id');
  assert.equal(pk.defName,'订单ID');
  assert.equal(pk.primaryKey,true);
  assert.equal(pk.notNull,true);
  assert.equal(pk.type,'BIGINT');
  assert.match(pk.id,UUID);
  assert.equal(amt.type,'DECIMAL');
  assert.equal(amt.len,'16');
  assert.equal(amt.scale,'2');
  assert.equal(amt.baseType,'1A0BDC09-0792-4174-9E8E-80BE8DF44B8E');
  assert.equal(tag.attr1,'');
  assert.equal(tag.baseType,'FC9790A7-36B8-4A48-8F9A-BC1042BCFE64');
  assert.equal(partition.defKey,'demo_day');
  assert.equal(partition.attr1,'partition');
  assert.equal(partition.notNull,false);
});

test('PDManer 追加：按库名归入主题域并在引用里积累',()=>{
  const project={entities:[],viewGroups:[{defKey:'ods_demo-演示域',defName:'演示域',refEntities:['ent-first']}]};
  const r=appendTableToProject(JSON.stringify(project),parseHiveCreateTable(SQL),options);
  assert.equal(r.viewGroup,'ods_demo-演示域');
  const after=JSON.parse(r.projectText);
  assert.deepEqual(after.viewGroups[0].refEntities,['ent-first',after.entities[0].id]);
  const missed=appendTableToProject('{}',parseHiveCreateTable(SQL),options);
  assert.equal(missed.viewGroup,null,'没有匹配的分组时不新增分组');
});

test('PDManer 替换：同名表换成新实体 id，旧 id 从引用移除，其余原样保留',()=>{
  const project={
    version:'1.0',ratio:2.5,flag:null,
    entities:[{id:'ENT-OLD',defKey:'ods_demo_order',defName:'旧表',type:'P',headers:[{refKey:'defKey'}],custom:{deep:[1,2]},fields:[{id:'FLD-OLD',defKey:'x'}]}],
    viewGroups:[{defKey:'ods_demo-演示域',refEntities:['ENT-OLD','ENT-KEEP']},{defKey:'dwd_demo-其他域',refEntities:['ENT-OLD']}],
    otherKey:{keep:true},
  };
  const r=appendTableToProject(JSON.stringify(project),parseHiveCreateTable(SQL),{...options,replaceExisting:true});
  assert.equal(r.replaced,true);
  const after=JSON.parse(r.projectText);
  assert.equal(after.entities.length,1);
  const entity=after.entities[0];
  assert.match(entity.id,UUID);
  assert.notEqual(entity.id,'ENT-OLD');
  assert.equal(entity.defKey,'ods_demo_order');
  assert.equal(entity.defName,'演示订单表','替换后 defName 用新表的注释');
  assert.deepEqual(entity.headers,[{refKey:'defKey'}],'沿用项目里第一张带表头的 P 实体');
  assert.deepEqual(after.viewGroups[0].refEntities,['ENT-KEEP',entity.id]);
  assert.deepEqual(after.viewGroups[1].refEntities,[],'另一个分组里的旧 id 也移除');
  assert.equal(after.version,'1.0');
  assert.equal(after.ratio,2.5);
  assert.equal(after.flag,null);
  assert.deepEqual(after.otherKey,{keep:true});
});

test('PDManer 追加：错误场景的文案可以直接展示给用户',()=>{
  const parsed=parseHiveCreateTable(SQL);
  assert.throws(()=>appendTableToProject(JSON.stringify({entities:[{defKey:'ods_demo_order'}]}),parsed,options),/PDManer项目中已存在同名表: ods_demo_order/);
  assert.throws(()=>appendTableToProject('not json',parsed,options),/不是合法的 JSON/);
  assert.throws(()=>appendTableToProject('{}',parsed,{...options,fileName:'demo.txt'}),/请选择 \.pdma\.json 结尾的 PDManer 项目文件/);
  assert.throws(()=>appendTableToProject('{}',{tableName:''},options),/未识别到表名，无法追加到 PDManer/);
  assert.throws(()=>appendTableToProject('{}',parseHiveCreateTable("CREATE TABLE ods_demo.ods_demo_empty ( ) COMMENT '空表'"),options),/未识别到字段，无法追加到 PDManer/);
  assert.throws(()=>appendTableToProject('[]',parsed,options),/最外层须是一个 JSON 对象/);
  assert.throws(()=>appendTableToProject(JSON.stringify({entities:{}}),parsed,options),/entities 不是列表/);
});

test('PDManer 追加：每次生成新的实体与字段 id，多次追加互不冲突',()=>{
  const first=appendTableToProject('{}',parseHiveCreateTable(SQL),options);
  const second=appendTableToProject(first.projectText,parseHiveCreateTable(SQL),{...options,replaceExisting:true});
  const a=JSON.parse(first.projectText),b=JSON.parse(second.projectText);
  assert.notEqual(a.entities[0].id,b.entities[0].id);
  assert.deepEqual(b.entities[0].fields.map(f=>f.defKey),a.entities[0].fields.map(f=>f.defKey));
});
