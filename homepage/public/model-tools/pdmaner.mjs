// PDManer 项目文件（.pdma.json）的核心逻辑：把解析好的 Hive 表写成 PDManer 的实体，追加进项目，或替换掉同名表。
// 输入输出都是文本，不读写本机文件：页面把用户选的文件读成文本传进来，再把返回的新文本交给用户下载；文件不上传。
// 项目文件里这里不认识的键原样保留，除了新增或替换的那个实体、视图分组里的引用和 updatedTime，别的内容不动。
//
// appendTableToProject(projectText, parsedTable, { replaceExisting, fileName, now })
//   projectText     .pdma.json 文件的内容；parsedTable 是 parseHiveCreateTable 的结果。
//   replaceExisting 项目里已有同名表时是否替换。不替换会报错；项目里没有这张表时直接追加，勾不勾都一样。
//   fileName        用户选的文件名，给了就要求以 .pdma.json 结尾。
//   now             写进 updatedTime 的时间，默认当前时间。
// 返回 { projectText, tableName, fieldCount, replaced, viewGroup }：projectText 是改完之后的项目文件内容，
// replaced 表示是替换还是新追加，viewGroup 是实体归到的主题域（没匹配上为 null）。
// 出错时抛出 Error，message 可以直接显示给用户。

// PDManer 内置的基础类型 id，字段按类型对应到其中一个，对不上的留空。
const BASE_TYPES={
  string:'FC9790A7-36B8-4A48-8F9A-BC1042BCFE64',
  number:'1D764C4A-6F9F-421E-B11A-6F3E23B51811',
  decimal:'1A0BDC09-0792-4174-9E8E-80BE8DF44B8E',
  date:'89D69E81-EA34-42EE-9FA2-93B8BD27E098',
  timestamp:'21D440EC-41E7-45FF-B4FF-A67B82A6AD3F',
  boolean:'AF26E502-D247-4C9C-BC51-6B631B4DBB6F',
  arrayString:'9B898D37-9308-465E-8722-2E71AC1DF6A3',
  arrayStruct:'2C79D46E-472F-4B37-8392-3DF4451B4293',
};

// 实体没有可沿用的表头时用的字段表头。
const DEFAULT_HEADERS=[
  {refKey:'hideInGraph',hideInGraph:true},
  {refKey:'defKey',freeze:false,hideInGraph:false},
  {refKey:'defName',freeze:false,hideInGraph:false},
  {refKey:'primaryKey',freeze:false,hideInGraph:false},
  {refKey:'notNull',freeze:false,hideInGraph:true},
  {refKey:'autoIncrement',freeze:false,hideInGraph:true},
  {refKey:'domain',freeze:false,hideInGraph:true},
  {refKey:'type',freeze:false,hideInGraph:false},
  {refKey:'len',freeze:false,hideInGraph:false},
  {refKey:'scale',freeze:false,hideInGraph:false},
  {refKey:'comment',freeze:false,hideInGraph:true},
  {refKey:'refDict',freeze:false,hideInGraph:true},
  {refKey:'defaultValue',freeze:false,hideInGraph:true},
  {refKey:'isStandard',freeze:false,hideInGraph:false},
  {refKey:'uiHint',freeze:false,hideInGraph:true},
  {refKey:'extProps',freeze:false,hideInGraph:true},
  {refKey:'attr1',freeze:false,hideInGraph:true},
  {refKey:'attr2',freeze:false,hideInGraph:true},
  {refKey:'attr3',freeze:false,hideInGraph:true},
  {refKey:'attr4',freeze:false,hideInGraph:true},
  {refKey:'attr5',freeze:false,hideInGraph:true},
  {refKey:'attr6',freeze:false,hideInGraph:true},
  {refKey:'attr7',freeze:false,hideInGraph:true},
  {refKey:'attr8',freeze:false,hideInGraph:true},
  {refKey:'attr9',freeze:false,hideInGraph:true},
];

// 实体 properties 里预先放好的 Hive 存储参数；有分区字段时 partitioned by 换成实际的分区字段。
const DEFAULT_PROPERTIES={
  'partitioned by':'(date string)',
  'row format delimited':'',
  "fields terminated by ','":'',
  "collection items terminated by '-'":'',
  "map keys terminated by ':'":'',
  'store as textfile;':'',
};

export function appendTableToProject(projectText,parsedTable,{replaceExisting=false,fileName='',now=new Date()}={}){
  if(fileName&&!fileName.endsWith('.pdma.json'))throw new Error('请选择 .pdma.json 结尾的 PDManer 项目文件');
  const project=parseProject(projectText);
  const tableName=parsedTable.tableName.trim();
  if(!tableName)throw new Error('未识别到表名，无法追加到 PDManer');
  const entities=project.entities??=[];
  if(!Array.isArray(entities))throw new Error('PDManer 项目文件的 entities 不是列表');
  const existing=entities.findIndex(entity=>entity?.defKey===tableName);
  if(existing!==-1&&!replaceExisting)throw new Error(`PDManer项目中已存在同名表: ${tableName}`);
  const entity=buildEntity(project,parsedTable);
  const oldId=entities[existing]?.id;
  if(existing===-1)entities.push(entity);
  else entities[existing]=entity;
  // 替换出来的实体换了 id，原来那个 id 从各视图分组的引用里去掉，再按库名归到主题域。
  if(oldId&&oldId!==entity.id)removeEntityFromViewGroups(project,oldId);
  const viewGroup=assignEntityToViewGroup(project,entity.id,parsedTable.schemaName);
  project.updatedTime=formatPdmanerTime(now);
  return {projectText:JSON.stringify(project,null,4)+'\n',tableName,fieldCount:entity.fields.length,replaced:existing!==-1,viewGroup};
}

function parseProject(text){
  let project;
  try{project=JSON.parse(text);}
  catch(error){throw new Error('PDManer 项目文件不是合法的 JSON：'+error.message,{cause:error});}
  if(!project||typeof project!=='object'||Array.isArray(project))throw new Error('PDManer 项目文件的最外层须是一个 JSON 对象');
  return project;
}

// 一张表 → 一个 PDManer 实体（type 为 P 的物理表实体）。
function buildEntity(project,parsedTable){
  const fields=parsedTable.fields.map(field=>buildField(field));
  if(!fields.length)throw new Error('未识别到字段，无法追加到 PDManer');
  const properties={...DEFAULT_PROPERTIES};
  const partitions=parsedTable.fields.filter(field=>field.isPartition);
  if(partitions.length)properties['partitioned by']='('+partitions.map(field=>`${field.fieldNameEn} ${(field.rawDataType||field.dataType||'STRING').toLowerCase()}`).join(', ')+')';
  // 表头沿用项目里第一张带表头的表的，没有就用默认的。
  const template=(project.entities||[]).find(entity=>entity?.type==='P'&&entity?.headers);
  return {
    id:newId(),
    env:{base:{nameSpace:'',codeRoot:''}},
    defKey:parsedTable.tableName??'',
    defName:parsedTable.tableComment||parsedTable.tableName,
    comment:'',
    properties,
    sysProps:{nameTemplate:'{defKey}[{defName}]'},
    notes:{},
    headers:template?template.headers:DEFAULT_HEADERS,
    fields,
    correlations:[],
    indexes:[],
    type:'P',
  };
}

function buildField(field){
  const dataType=field.dataType||'STRING';
  const isKey=field.isPk==='TRUE'||field.isSk==='TRUE';
  return {
    id:newId(),
    defKey:field.fieldNameEn??'',
    defName:field.fieldNameCn||field.fieldNameEn,
    primaryKey:field.isPk==='TRUE',
    notNull:isKey,
    autoIncrement:false,
    domain:'',
    type:dataType,
    len:field.precision??'',
    scale:field.scale??'',
    comment:field.extraDesc??'',
    refDict:'',
    defaultValue:'',
    uiHint:'',
    attr1:field.isPartition?'partition':'',
    baseType:inferBaseType(dataType),
  };
}

const STRING_TYPES=new Set(['STRING','VARCHAR','CHAR','TEXT']);
const INTEGER_TYPES=new Set(['INT','INTEGER','BIGINT','SMALLINT','TINYINT']);
const DECIMAL_TYPES=new Set(['DOUBLE','FLOAT','DECIMAL','NUMERIC']);
// 按类型推断 baseType：复合类型，然后依次是字符串、整数、小数、日期、时间、布尔。
function inferBaseType(dataType){
  const type=dataType.trim().toUpperCase();
  if(type.startsWith('ARRAY<STRUCT'))return BASE_TYPES.arrayStruct;
  if(type.startsWith('ARRAY<'))return BASE_TYPES.arrayString;
  if(type.startsWith('STRUCT<')||type.startsWith('MAP<'))return BASE_TYPES.arrayStruct;
  if(STRING_TYPES.has(type))return BASE_TYPES.string;
  if(INTEGER_TYPES.has(type))return BASE_TYPES.number;
  if(DECIMAL_TYPES.has(type))return BASE_TYPES.decimal;
  if(type==='DATE')return BASE_TYPES.date;
  if(type==='TIMESTAMP'||type==='DATETIME')return BASE_TYPES.timestamp;
  if(type==='BOOLEAN'||type==='BOOL')return BASE_TYPES.boolean;
  return '';
}

// 主题域：视图分组（viewGroups）里 defKey 在第一个「-」之前的部分等于库名的那个分组。找到就把实体 id 加进它的引用。
function assignEntityToViewGroup(project,entityId,schemaName){
  const normalized=schemaName.trim().toLowerCase();
  if(!normalized)return null;
  const group=(project.viewGroups||[]).find(group=>String(group.defKey??'').split('-',1)[0].trim().toLowerCase()===normalized);
  if(!group)return null;
  if(!Array.isArray(group.refEntities))group.refEntities=[];
  if(!group.refEntities.includes(entityId))group.refEntities.push(entityId);
  return group.defKey||group.defName;
}

function removeEntityFromViewGroups(project,entityId){
  for(const group of project.viewGroups||[])if(Array.isArray(group.refEntities))group.refEntities=group.refEntities.filter(id=>id!==entityId);
}

// 与原工具一致：取本地时间，不补零，例如 2026-12-10 9:5:7。
const formatPdmanerTime=value=>`${value.getFullYear()}-${value.getMonth()+1}-${value.getDate()} ${value.getHours()}:${value.getMinutes()}:${value.getSeconds()}`;

// 实体和字段的 id：带连字符的大写 UUID（版本 4），与原工具生成的格式一致。
// 用 getRandomValues 而不用 randomUUID：后者只在 HTTPS 和 localhost 页面里才有。
function newId(){
  const bytes=crypto.getRandomValues(new Uint8Array(16));
  bytes[6]=bytes[6]&0x0f|0x40;
  bytes[8]=bytes[8]&0x3f|0x80;
  const hex=Array.from(bytes,byte=>byte.toString(16).padStart(2,'0')).join('').toUpperCase();
  return `${hex.slice(0,8)}-${hex.slice(8,12)}-${hex.slice(12,16)}-${hex.slice(16,20)}-${hex.slice(20)}`;
}
