// 标准字段名生成器的核心逻辑：中文段名 → 标准英文名。
// 规则与原工具一致：先在常用词库里找整词；没命中再用词根库从左到右贪心最长匹配分词，
// 各段英文用下划线连接。这里不碰文件和页面：词条和字段名都是普通数据，读表格文件见 workbook.mjs。
//
// 用法：readCommonDict / readRootDict 把词库表格的行变成词条，new StandardFieldNameGenerator(常用词, 词根)
// 之后调 generate（单个）或 generateMany（一批）。输入的名字直接给字符串数组，或先用 namesFromText 按行拆开。

export const OUTPUT_HEADERS=['源字段名','匹配方式','常用词匹配-中文','常用词匹配-英文','词根拆分-中文','词根拆分-英文','推荐英文名','推荐英文全大写','参考缩写'];
// 结果对象的九个字段，顺序与 OUTPUT_HEADERS 一致（resultsToCsv 按这个顺序导出）。
export const RESULT_KEYS=['sourceName','matchType','commonMatchCn','commonMatchEn','rootSegmentsCn','rootSegmentsEn','recommendedEn','recommendedUpper','refAbbreviations'];
// 词库表格里的工作表名：带序号的是完整词库的写法，不带序号的是简写，取找到的第一个。
export const COMMON_SHEETS=['3-常用词库','常用词库'];
export const ROOT_SHEETS=['4-词根库','词根库'];
export const SAMPLE_SHEETS=['2-main'];

export const findSheet=(names,candidates)=>candidates.find(name=>names.includes(name));

// 单元格转文本，空单元格当作空串。
const cell=value=>value==null?'':String(value).trim();

// 常用词库：第一列常用词，第二列常用词英文。rows 从表头之下那一行开始，每行是单元格数组；后面的同名词覆盖前面的。
export function readCommonDict(rows){
  const entries=new Map();
  for(const row of rows){
    if(!row?.[0])continue;
    const chinese=cell(row[0]);
    entries.set(chinese,{chinese,english:row[1]?cell(row[1]):''});
  }
  return entries;
}

// 词根库：词根、英文简称、英文全称、参考英文缩写、参考英文全称。
export function readRootDict(rows){
  const entries=new Map();
  for(const row of rows){
    if(!row?.[0])continue;
    const chinese=cell(row[0]);
    entries.set(chinese,{chinese,english:row[1]?cell(row[1]):'',englishFull:row[2]?cell(row[2]):'',refEnglish:row[3]?cell(row[3]):'',refEnglishFull:row[4]?cell(row[4]):''});
  }
  return entries;
}

const emptyResult=name=>({sourceName:name,matchType:'未匹配',commonMatchCn:'',commonMatchEn:'',rootSegmentsCn:'',rootSegmentsEn:'',recommendedEn:'',recommendedUpper:'',refAbbreviations:''});

export class StandardFieldNameGenerator{
  // common、root 是 readCommonDict / readRootDict 得到的 Map。
  constructor(common,root){
    this.common=common;
    this.root=root;
    // 长词根在前，每个位置先试最长的；同长度的保持词库里的顺序。
    // 空词根（比如那一格只有空格）跳过，否则对不上的字会原地打转、分词停不下来。
    this.sortedRoots=[...root.keys()].filter(name=>name).sort((a,b)=>b.length-a.length);
  }

  // 一个字段名 → 结果对象。matchType 为「常用词整词命中」「词根拆分」「未匹配」（只有空白输入才是未匹配）。
  // 对不上任何词根的字会原样留着（segments 里 source 为 literal），所以英文名里可能夹着中文。
  generate(name){
    name=name.trim();
    if(!name)return emptyResult(name);
    const entry=this.common.get(name);
    if(entry!==undefined)return {sourceName:name,matchType:'常用词整词命中',commonMatchCn:name,commonMatchEn:entry.english,rootSegmentsCn:'',rootSegmentsEn:'',recommendedEn:entry.english,recommendedUpper:entry.english.toUpperCase(),refAbbreviations:''};
    const segments=this.segmentByRoots(name);
    const rootSegmentsCn=segments.map(segment=>segment.chinese).join('_');
    const rootSegmentsEn=segments.map(segment=>segment.english).join('_');
    const refAbbreviations=segments.map(segment=>this.root.get(segment.chinese)?.refEnglish).filter(Boolean).join(' ');
    return {sourceName:name,matchType:'词根拆分',commonMatchCn:'',commonMatchEn:'',rootSegmentsCn,rootSegmentsEn,recommendedEn:rootSegmentsEn,recommendedUpper:rootSegmentsEn.toUpperCase(),refAbbreviations,segments};
  }

  generateMany(names){
    return names.map(name=>this.generate(name));
  }

  // 用词库里的样例表做回归：rows 从第三行开始，第一列是源字段名，第五列（没有则第三列）是期望的英文名。
  // 返回 { total, passed, mismatches }，mismatches 是「源字段名: expected=…, got=…」这样的说明。
  validateAgainstSample(rows){
    let total=0,passed=0;
    const mismatches=[];
    for(const row of rows){
      if(!row?.[0])continue;
      const source=cell(row[0]);
      const expected=row[4]==null?row[2]:row[4];
      if(expected==null)continue;
      const wanted=cell(expected);
      total++;
      const actual=this.generate(source).recommendedEn;
      if(actual===wanted)passed++;
      else mismatches.push(`${source}: expected=${wanted}, got=${actual}`);
    }
    return {total,passed,mismatches};
  }

  segmentByRoots(text){
    const segments=[];
    let rest=text;
    while(rest){
      const root=this.sortedRoots.find(name=>rest.startsWith(name));
      if(root!==undefined){
        segments.push({chinese:root,english:this.root.get(root).english,source:'root'});
        rest=rest.slice(root.length);
      }else{
        const literal=String.fromCodePoint(rest.codePointAt(0));
        segments.push({chinese:literal,english:literal,source:'literal'});
        rest=rest.slice(literal.length);
      }
    }
    return segments;
  }
}

// 手工输入或纯文本文件：每行一个字段名，去掉首尾空白，空行不要；重复的行各算一条。
export const namesFromText=text=>text.split(/\r\n|[\r\n]/).map(line=>line.trim()).filter(Boolean);

// 从表格行里取一列字段名：column 是从 1 开始的列号，或第一行里的表头名（此时表头那一格也会被取到）。空单元格跳过。
export function namesFromRows(rows,column='1'){
  const index=/^\d+$/.test(column)?Number(column):headerColumn(rows,column);
  return rows.map(row=>row?.[index-1]?cell(row[index-1]):'').filter(Boolean);
}

function headerColumn(rows,column){
  const index=(rows[0]||[]).findIndex(value=>value&&cell(value)===column.trim());
  if(index<0)throw new Error(`未找到列: ${column}`);
  return index+1;
}

// CSV 文本 → 行数组：逗号分隔，双引号包住的字段里可以有逗号和换行，连写两个双引号表示一个引号；只有空字段的行不输出。
export function parseCsv(text){
  const rows=[];
  let row=[],field='',quoted=false;
  const endLine=()=>{if(field!==''||row.length)rows.push([...row,field]);row=[];field='';};
  for(let i=0;i<text.length;i++){
    const char=text[i];
    if(quoted){
      if(char==='"'&&text[i+1]==='"'){field+='"';i++;}
      else if(char==='"')quoted=false;
      else field+=char;
    }else if(char==='"'&&field==='')quoted=true;
    else if(char===','){row.push(field);field='';}
    else if(char==='\n'||char==='\r'){if(char==='\r'&&text[i+1]==='\n')i++;endLine();}
    else field+=char;
  }
  endLine();
  return rows;
}

// 结果 → CSV 文本（表头 + 每条结果一行，逗号分隔，含逗号、引号或换行的格子用双引号包住，行尾 CRLF）。
// 不带 BOM；下载给表格软件用时在文本最前面补一个 \ufeff，它才按 UTF-8 识别中文。
const csvField=value=>{const text=String(value??'');return /[",\r\n]/.test(text)?'"'+text.replaceAll('"','""')+'"':text;};
export const resultsToCsv=results=>[OUTPUT_HEADERS,...results.map(result=>RESULT_KEYS.map(key=>result[key]))].map(row=>row.map(csvField).join(',')).join('\r\n')+'\r\n';
