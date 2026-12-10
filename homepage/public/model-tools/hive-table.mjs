// 模型/数据字典的核心逻辑：Hive 的 CREATE TABLE 语句 → 字段清单，输出可以直接粘贴进 PDManer 的 10 列制表符文本。
// 这里只做纯文本处理，不碰文件和页面；把结果写进 PDManer 项目文件见 pdmaner.mjs。
//
// parseHiveCreateTable(sql) 返回
//   { databaseType, rawSchemaName, schemaName, rawTableName, tableName, tableComment, isPartitioned, fields, dictionaryFields }
//   schemaName、tableName 是去掉 _prod、刷新周期后缀（_df/_mf/_wf/_di）之后的；fields 是进 TSV 和 PDManer 的字段
//   （不含名为 dt 的），dictionaryFields 保留全部字段。每个字段：
//   { fieldNameEn, fieldNameCn, isPk, isSk, dataType, rawDataType, precision, scale, extraDesc, isPartition }
//   isPk、isSk 是 'TRUE' 或 'FALSE'；dataType 是基础类型（DECIMAL 的精度和小数位拆到 precision、scale），rawDataType 是原文里的完整类型。

// Python 的 \w 认各种文字的字母和数字，JS 的只认 ASCII；表名可能带中文，这里按前者的范围写。
const CREATE_TABLE=/CREATE\s+(?:EXTERNAL\s+)?TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?([`"\p{L}\p{M}\p{N}_.]+)/iu;
const CREATE_TABLE_FIELDS=/CREATE\s+(?:EXTERNAL\s+)?TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?[`"\p{L}\p{M}\p{N}_.]+\s*\(/iu;
const IDENTIFIER=/^[A-Za-z_][A-Za-z0-9_]*$/;
const stripQuotes=value=>value.replace(/^[`"]+|[`"]+$/g,'');

// 从某些数据库客户端复制 DDL 时，每一行会被包成 C 风格的字符串，例如 "  `col` bigint COMMENT 'xxx', "；这里去掉这层包裹。
function stripCStyleLineWrappers(sql){
  return sql.split('\n').map(line=>{
    const stripped=line.trim();
    return stripped.length>2&&stripped.startsWith('"')&&stripped.endsWith('"')?stripped.slice(1,-1).trimEnd():line;
  }).join('\n');
}

// 去掉 -- 开头的单行注释，引号里的 -- 不动。
function stripSqlLineComments(sql){
  let result='',quote=null;
  for(let i=0;i<sql.length;i++){
    const char=sql[i];
    if(char==="'"||char==='"'){
      if(quote===null)quote=char;
      else if(quote===char)quote=null;
      result+=char;
      continue;
    }
    if(quote===null&&char==='-'&&sql[i+1]==='-'){
      while(i<sql.length&&sql[i]!=='\r'&&sql[i]!=='\n')i++;
      i--;
      continue;
    }
    result+=char;
  }
  return result;
}

// 从 start 位置上的左括号起取出括号里的内容，支持嵌套，返回 [内容, 右括号的位置]；括号没配对时位置落在文本末尾。
function extractBracketContent(text,start){
  if(start>=text.length||text[start]!=='(')return ['',start];
  let depth=0,content='';
  for(let i=start;i<text.length;i++){
    const char=text[i];
    if(char==='('){depth++;if(depth>1)content+=char;}
    else if(char===')'){depth--;if(depth===0)return [content,i];content+=char;}
    else if(depth>0)content+=char;
  }
  return [content,text.length];
}

// 表的库名和表名：`db.tbl`、`tbl`、带反引号或双引号都认；没有库名时库名为空串，认不出建表语句时两个都是空串。
function extractTableIdentifier(sql){
  const match=CREATE_TABLE.exec(stripSqlLineComments(stripCStyleLineWrappers(sql)));
  if(!match)return ['',''];
  const parts=stripQuotes(match[1]).split('.').map(stripQuotes);
  return parts.length>1?[parts.at(-2),parts.at(-1)]:['',parts.at(-1)];
}

// PDManer 里的表名不带刷新周期后缀，库名不带 _prod。
const normalizeTableName=name=>name.replace(/_(?:df|mf|wf|di)$/i,'');
const normalizeSchemaName=name=>name.replace(/_prod$/i,'');

// 取出字段定义：普通字段、分区字段各一组，外加紧跟在右括号后面的表注释。
function extractTableParts(sql){
  sql=stripSqlLineComments(stripCStyleLineWrappers(sql));
  const match=CREATE_TABLE_FIELDS.exec(sql);
  let normalFields=[],partitionFields=[],tableComment='';
  if(match){
    const [fieldText,bracketEnd]=extractBracketContent(sql,match.index+match[0].length-1);
    normalFields=parseFieldDefinitions(fieldText);
    const tableCommentMatch=/^\s*COMMENT\s+'([^']*)'/i.exec(sql.slice(bracketEnd+1));
    if(tableCommentMatch)tableComment=tableCommentMatch[1];
    const partitionMatch=/PARTITIONED\s+BY\s*\(/i.exec(sql.slice(bracketEnd));
    if(partitionMatch){
      const [partitionText]=extractBracketContent(sql,bracketEnd+partitionMatch.index+partitionMatch[0].length-1);
      partitionFields=parseFieldDefinitions(partitionText);
    }
  }
  return {normalFields,partitionFields,tableComment};
}

// 把括号里的字段定义按逗号拆成一条条：括号和尖括号里的逗号不算，引号里的也不算；单独成行的 -- 注释先去掉。
function parseFieldDefinitions(text){
  text=text.split('\n').filter(line=>!line.trim().startsWith('--')).join('\n');
  const fields=[];
  let current='',parenDepth=0,angleDepth=0,quote=null;
  for(const char of text){
    if((char==="'"||char==='"')&&!parenDepth&&!angleDepth){
      quote=quote===null?char:quote===char?null:quote;
      current+=char;
    }else if(quote!==null)current+=char;
    else if(char==='('){parenDepth++;current+=char;}
    else if(char===')'){parenDepth--;current+=char;}
    else if(char==='<'){angleDepth++;current+=char;}
    else if(char=='>'){if(angleDepth>0)angleDepth--;current+=char;}
    else if(char===','&&!parenDepth&&!angleDepth){
      if(current.trim())fields.push(current.trim());
      current='';
    }else current+=char;
  }
  if(current.trim())fields.push(current.trim());
  return fields;
}

// 取出完整的类型：ARRAY<…>、STRUCT<…>、MAP<…>、DECIMAL(…) 连括号算一个整体；取不到时记为 UNKNOWN。
function extractFullDataType(fieldDef){
  const afterName=fieldDef.replace(/^\s*(?:`[^`]+`|"[^"]+"|[\p{L}\p{M}\p{N}_]+)\s+/u,'').trim();
  if(!afterName)return 'UNKNOWN';
  let type='',parenDepth=0,angleDepth=0;
  for(const char of afterName){
    if(/\s/u.test(char)&&!parenDepth&&!angleDepth)break;
    if(char==='(')parenDepth++;
    else if(char===')')parenDepth--;
    else if(char==='<')angleDepth++;
    else if(char=='>'){if(angleDepth>0)angleDepth--;}
    type+=char;
  }
  return type.trim().toUpperCase()||'UNKNOWN';
}

const TYPE_KEYWORDS=new Set(['STRING','BIGINT','INT','INTEGER','DOUBLE','DECIMAL','TIMESTAMP','ARRAY','STRUCT','MAP','BOOLEAN','FLOAT','DATE','VARCHAR','SMALLINT','TINYINT','BINARY']);
const isTypeToken=value=>{
  const token=value.trim().toUpperCase();
  return TYPE_KEYWORDS.has(token)||/^(?:DECIMAL|VARCHAR|CHAR)\s*\([^)]*\)$/.test(token)||['ARRAY','STRUCT','MAP'].some(keyword=>token.startsWith(keyword+'<'));
};

// 兼容把类型也包进反引号的写法（`字段名 类型` COMMENT …），拆成「字段名 类型」。
// [^\n] 对应正则里的「任意字符」（换行除外）：这里不把 \r 当换行，否则只有 \r 换行的语句会和原工具对不上。
function normalizeLeadingFieldDef(fieldDef){
  const match=/^\s*`([^`]+)`([^\n]*)(?:$|(?=\n$))/.exec(fieldDef);
  if(!match)return fieldDef;
  const wrappedName=match[1].trim();
  const remainder=match[2].replace(/^\s+/,'');
  if(!wrappedName)return fieldDef;
  const wrappedParts=wrappedName.split(/\s+/);
  if(wrappedParts.length>=2&&isTypeToken(wrappedParts.at(-1))){
    const actualName=wrappedParts.slice(0,-1).join(' ').trim(),actualType=wrappedParts.at(-1).trim();
    if(IDENTIFIER.test(actualName))return `${actualName} ${actualType} ${remainder}`.trim();
  }
  if(IDENTIFIER.test(wrappedName))return `${wrappedName} ${remainder}`.trim();
  return fieldDef;
}

// 取出字段名和规整后的字段定义。字段名不是字母、数字、下划线组成的普通标识符时返回 null，这条定义会被跳过。
function extractFieldName(fieldDef){
  const normalized=normalizeLeadingFieldDef(fieldDef);
  const match=/^\s*(?:`([^`]+)`|"([^"]+)"|([A-Za-z_][A-Za-z0-9_]*))\s+/.exec(normalized);
  if(!match)return null;
  const fieldName=match[1]||match[2]||match[3];
  return IDENTIFIER.test(fieldName)?[fieldName,normalized]:null;
}

const OPENING='（(',CLOSING='）)';
const STRONG_SEPARATORS='，,：:；;',HYPHEN_SEPARATORS='-—–';
// 像「格式、枚举、默认值」这类补充说明的词。连字符平时不算分隔符，后面跟着这些词时才算。
const DESCRIPTION_MARKERS=['格式','枚举','默认','分隔','单位','精度','长度','范围','值域','取值','样例','示例','原始','注册地','所在地','yyyy','yyyymm','万元','百分比','毫秒','秒','分钟'];
const looksLikeFieldDescription=value=>{const normalized=String(value??'').trim().toLowerCase();return DESCRIPTION_MARKERS.some(marker=>normalized.includes(marker));};

// 「名称(说明)」→ [名称, 说明]；整个值就是一对括号时不拆。
function splitTrailingBracket(value){
  if(value.startsWith('（')||value.startsWith('('))return [value,''];
  const match=/^(.+?)[（(]([^\n]+)[）)](?:$|(?=\n$))/.exec(value);
  return match?[match[1].trim(),match[2].trim()]:[value,''];
}

// 把字段说明分成「中文名」和「格式、枚举等补充说明」，括号里的分隔符不算。
// 逗号、冒号、分号优先；都没有时才看连字符，而且连字符后面得像补充说明，免得把「名称-xxxx」切开。
function splitFieldComment(comment){
  const value=String(comment??'').trim();
  if(!value)return ['',''];
  for(const separators of [STRONG_SEPARATORS,HYPHEN_SEPARATORS]){
    let depth=0;
    for(let index=0;index<value.length;index++){
      const char=value[index];
      if(OPENING.includes(char)){depth++;continue;}
      if(CLOSING.includes(char)){depth=Math.max(depth-1,0);continue;}
      if(depth||!separators.includes(char))continue;
      const name=value.slice(0,index).trim(),description=value.slice(index+1).trim();
      if(!name||!description)continue;
      if(HYPHEN_SEPARATORS.includes(char)&&!looksLikeFieldDescription(description))continue;
      const [base,bracket]=splitTrailingBracket(name);
      return [base,[bracket,description].filter(Boolean).join('；')];
    }
  }
  return splitTrailingBracket(value);
}

// 解析一条字段定义，认不出字段名时返回 null。
function parseField(fieldDef,isPartition=false){
  fieldDef=fieldDef.trim();
  const parsed=extractFieldName(fieldDef);
  if(!parsed)return null;
  const [fieldName,normalized]=parsed;
  fieldDef=normalized;
  const lower=fieldName.toLowerCase();
  // pk_、bk_ 开头是主键；pk_、bk_、sk_ 开头是代理键。
  const isPk=lower.startsWith('pk_')||lower.startsWith('bk_')?'TRUE':'FALSE';
  const isSk=isPk==='TRUE'||lower.startsWith('sk_')?'TRUE':'FALSE';
  const dataType=extractFullDataType(fieldDef);
  let comment='';
  // 取最后一个 COMMENT 作为字段说明，免得拿到复杂类型内部的；先按单引号找，没有再按双引号找。
  const singleQuoted=[...fieldDef.matchAll(/COMMENT\s+'([^']*)'/gi)];
  const found=singleQuoted.length?singleQuoted:[...fieldDef.matchAll(/COMMENT\s+"([^"]*)"/gi)];
  if(found.length)comment=found.at(-1)[1];
  if(!comment)comment=fieldName;
  const [fieldNameCn,extraDesc]=splitFieldComment(comment);
  let precision='',scale='',baseDataType=dataType;
  const decimal=/DECIMAL\s*\(\s*(\d+)\s*(?:,\s*(\d+))?\s*\)/i.exec(dataType);
  if(decimal){precision=decimal[1];scale=decimal[2]||'';baseDataType='DECIMAL';}
  return {fieldNameEn:fieldName,fieldNameCn,isPk,isSk,dataType:baseDataType,rawDataType:dataType,precision,scale,extraDesc,isPartition};
}

// 字段 → PDManer 可粘贴的 TSV：一行一个字段，十列，依次是英文名、中文名、是否主键、是否代理键、
// FALSE、空、类型、精度、小数位、补充说明（前面带一个逗号）。两列之间是制表符，行之间是换行。
export const fieldsToTsv=fields=>fields.map(field=>[field.fieldNameEn,field.fieldNameCn,field.isPk,field.isSk,'FALSE','',field.dataType,field.precision,field.scale,field.extraDesc?','+field.extraDesc:''].join('\t')).join('\n');

// 按第一条非空注释行判断是哪种库的建表语句：写了 clickhouse 或 ck 记为 CK，写了 gauss 记为 GaussDB，其余按 Hive。
function detectDatabaseType(sql){
  const first=sql.split(/\r\n|[\n\r\v\f\x1c-\x1e\x85\u2028\u2029]/).map(line=>line.trim()).find(Boolean)||'';
  if(!/^(?:--|\/\*|#)/.test(first))return 'Hive';
  const marker=first.toLowerCase();
  if(marker.includes('clickhouse')||/(?<![\p{L}\p{M}\p{N}_])ck(?![\p{L}\p{M}\p{N}_])/iu.test(marker))return 'CK';
  if(/gauss|guass/i.test(marker))return 'GaussDB';
  return 'Hive';
}

export function parseHiveCreateTable(sql){
  const {normalFields,partitionFields,tableComment}=extractTableParts(sql);
  const allFields=[
    ...normalFields.map(field=>parseField(field,false)),
    ...partitionFields.map(field=>parseField(field,true)),
  ].filter(Boolean);
  const [rawSchemaName,rawTableName]=extractTableIdentifier(sql);
  // 名为 dt 的字段不进 TSV 和 PDManer；dictionaryFields 保留全部字段。
  const fields=allFields.filter(field=>field.fieldNameEn.toLowerCase()!=='dt');
  return {
    databaseType:detectDatabaseType(sql),
    rawSchemaName,
    schemaName:normalizeSchemaName(rawSchemaName),
    rawTableName,
    tableName:normalizeTableName(rawTableName),
    tableComment,
    isPartitioned:Boolean(partitionFields.length),
    fields,
    dictionaryFields:allFields,
  };
}

// 建表语句 → TSV 文本；认不出字段时得到空串。
export const convertHiveToTsv=sql=>fieldsToTsv(parseHiveCreateTable(sql).fields);
