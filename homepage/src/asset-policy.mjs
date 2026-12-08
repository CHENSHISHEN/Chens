// 附件禁发名单。命中的附件不会被索引、不会渲染成链接或图片，也不能下载；
// 对所有读者一视同仁，管理员也不例外（需要查看请直接打开 GitHub 原文件）。
// 调整名单只需改下面的常量。

// 原始目录（来自知识库 attachment_manifest.json）或仓库路径中出现这些目录名（整段相同）的附件。
export const DENIED_DIRECTORIES=['公司产品','售前','项目经历','交付文档'];

// Office 文件：Word、Excel、PowerPoint 及其模板、宏文件，另含 WPS 与 OpenDocument、RTF。
export const OFFICE_EXTENSIONS=new Set([
  'doc','docx','docm','dot','dotx','dotm',
  'xls','xlsx','xlsm','xlsb','xlt','xltx','xltm',
  'ppt','pptx','pptm','pps','ppsx','ppsm','pot','potx','potm',
  'wps','et','dps','odt','ods','odp','rtf',
]);

const RESUME_WORD=/简历|(^|[^a-z])resume([^a-z]|$)/i;
// 候选人简历文件名形如 20230629_C00197005-姓名-岗位.pdf。
const CANDIDATE_ID=/(^|[\s_-])C\d{6,}-/;

const parts=value=>String(value).normalize('NFC').replace(/\\/g,'/').split('/').filter(Boolean);

/**
 * 返回禁发原因，放行则返回 null。
 * path：附件在仓库中的路径或文件名。
 * origin：附件原始位置，多个位置用换行分隔。
 *   - 空字符串：已核验，但清单里没有记录来源，只按 path 判断。
 *   - null：尚未核验（升级前的旧记录或刚发现的新文件），一律拒绝，直到下一次同步核验。
 */
export function assetDenial({path='',origin=''}={}){
  const locations=[path,...(origin===null?[]:String(origin).split('\n'))].map(parts).filter(p=>p.length);
  for(const location of locations){
    const name=location.at(-1).toLowerCase();
    const dot=name.lastIndexOf('.');
    if(dot>=0&&OFFICE_EXTENSIONS.has(name.slice(dot+1)))return 'office';
  }
  for(const location of locations)if(location.slice(0,-1).some(segment=>DENIED_DIRECTORIES.includes(segment)))return 'directory';
  for(const location of locations)if(location.some(segment=>RESUME_WORD.test(segment)||CANDIDATE_ID.test(segment)))return 'resume';
  return origin===null?'unverified':null;
}
