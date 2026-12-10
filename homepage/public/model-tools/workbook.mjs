// 词库文件这一层：文件内容 → 词条。不读写本机路径，也不上传；页面把用户选的文件读成 ArrayBuffer（.xlsx/.xlsm）
// 或文本（.csv/.txt）传进来。解析表格的第三方库只在下面的函数被调用时才用 import() 加载，所以只有用户真的
// 选了表格文件才会下载它，首页和文章页不背这个体积。库的来源和许可见 vendor/xlsx/README.md。
import {COMMON_SHEETS,ROOT_SHEETS,SAMPLE_SHEETS,StandardFieldNameGenerator,findSheet,namesFromRows,namesFromText,parseCsv,readCommonDict,readRootDict} from './field-names.mjs';

let library;
const loadLibrary=()=>library||=import('./vendor/xlsx/xlsx.mjs');

// 表格文件的内容（ArrayBuffer 或 Uint8Array）→ { names: 工作表名, rows(工作表名, 起始行号) }。
// rows 返回从起始行（从 1 数，默认第一行）起的单元格，每行一个数组，空单元格为 null。
async function openWorkbook(bytes){
  const XLSX=await loadLibrary();
  // xlsx、xlsm 都是 zip 包，开头两个字节是 PK。不是的话就是选错了文件；解析库会把别的内容当文本读而不报错。
  const data=bytes instanceof ArrayBuffer?new Uint8Array(bytes):bytes;
  if(data[0]!==0x50||data[1]!==0x4b)throw new Error('不是 xlsx 或 xlsm 表格文件');
  const workbook=XLSX.read(data,{type:'array'});
  const rows=(name,minRow=1)=>XLSX.utils.sheet_to_json(workbook.Sheets[name],{header:1,defval:null}).slice(minRow-1);
  return {names:workbook.SheetNames,rows};
}

// 词库文件的内容 → 生成器。词库里要有「常用词库」和「词根库」两张表，第一行是表头；缺哪张表就抛出 Error 说明。
export async function generatorFromWorkbook(bytes){
  const {names,rows}=await openWorkbook(bytes);
  const commonName=findSheet(names,COMMON_SHEETS),rootName=findSheet(names,ROOT_SHEETS);
  if(!commonName)throw new Error('词典文件缺少工作表: '+COMMON_SHEETS[0]);
  if(!rootName)throw new Error('词典文件缺少工作表: '+ROOT_SHEETS[0]);
  return new StandardFieldNameGenerator(readCommonDict(rows(commonName,2)),readRootDict(rows(rootName,2)));
}

// 用词库文件里的样例表（2-main）校验生成器，返回 { total, passed, mismatches }；没有样例表时抛出 Error。
export async function sampleCheckFromWorkbook(generator,bytes){
  const {names,rows}=await openWorkbook(bytes);
  const name=findSheet(names,SAMPLE_SHEETS);
  if(!name)throw new Error('词典文件不包含样例工作表 (2-main)');
  return generator.validateAgainstSample(rows(name,3));
}

// 读一份字段名清单，和原工具一样按扩展名分流，返回字符串数组：
//   .xlsx / .xlsm  读 bytes 里的某一列，不指定工作表时取第一张；
//   .csv           读 text 里的某一列，column 不是数字时按第 1 列；
//   其余后缀       当纯文本，每行一个。
// column 是从 1 开始的列号；表格文件里也可以写第一行的表头名。sheet 是工作表名，不填就是默认那张。
export async function readSourceNames({extension='',bytes,text=''},{column='1',sheet=''}={}){
  const type=extension.toLowerCase();
  if(type==='.xlsx'||type==='.xlsm'){
    const {names,rows}=await openWorkbook(bytes);
    const name=sheet||names[0];
    if(!names.includes(name))throw new Error(`工作表不存在: ${sheet}`);
    return namesFromRows(rows(name),column);
  }
  // CSV 开头可能带 BOM，读的时候去掉。
  if(type==='.csv')return namesFromRows(parseCsv(text.replace(/^\uFEFF/,'')),/^\d+$/.test(column)?column:'1');
  return namesFromText(text);
}
