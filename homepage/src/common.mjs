import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';

export const hash = value => createHash('sha256').update(value).digest('hex');
export const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export function fail(message, status = 400) { throw Object.assign(new Error(message), { status }); }
export function text(value, max = 200, min = 0) {
  if (typeof value !== 'string' || value.length < min || value.length > max) fail('输入格式或长度不正确');
  return value;
}
export function choice(value, allowed) { if (!allowed.includes(value)) fail('无效选项'); return value; }
export function integer(value) { if (!Number.isInteger(value) || Math.abs(value) > 100000) fail('排序必须为整数'); return value; }
export function boolean(value) { if (typeof value !== 'boolean') fail('需要布尔值'); return value ? 1 : 0; }
export function safeFile(root, relative) {
  if (typeof relative !== 'string' || !relative || path.isAbsolute(relative) || relative.includes('\\')) fail('非法文件路径');
  const base = fs.realpathSync(root);
  const file = fs.realpathSync(path.resolve(base, relative));
  if (!file.startsWith(base + path.sep) || !fs.statSync(file).isFile()) fail('文件超出允许目录');
  return file;
}
export function walk(root, prefix = '') {
  return fs.readdirSync(path.join(root, prefix), { withFileTypes: true }).flatMap(entry => {
    if (entry.name.startsWith('.') || entry.isSymbolicLink()) return [];
    const relative = path.posix.join(prefix, entry.name);
    return entry.isDirectory() ? walk(root, relative) : entry.isFile() ? [relative] : [];
  }).sort();
}
export function frontmatter(markdown) {
  const match = markdown.match(/^\uFEFF?---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  if (!match) return { meta: {}, body: markdown };
  const body = markdown.slice(match[0].length);
  try {
    const document = YAML.parseDocument(match[1]);
    if (document.errors.length || document.warnings.length) throw new Error('Invalid metadata');
    const parsed = document.toJS({ maxAliasCount:0 });
    return { meta:parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}, body };
  } catch {
    // Existing vaults can contain imperfect YAML. Keep the catalog usable without editing notes.
    return { meta:{}, body, warning:'元数据格式需检查；暂用文件名作为标题，忽略其他元数据' };
  }
}
// 阅读时长估算：正文 350 字/分（中文阅读速率研究的快速区间，与原口径一致），表格 2 倍速扫读，代码/命令行 20 行/分（约 3 秒/行扫读）。
const HAN=/[㐀-䶿一-鿿豈-﫿]/g,WORD=/\p{Script=Latin}+|\d+(?:\.\d+)?/gu,FENCE_MARK=/^[ \t]{0,3}(`{3,}|~{3,})/;
const units=s=>(s.match(HAN)||[]).length+(s.match(WORD)||[]).length;
export function readingMinutes(body) {
  let prose=0,table=0,lines=0,inCode=false;
  for(const line of String(body||'').split('\n')){
    if(FENCE_MARK.test(line)){inCode=!inCode;continue;}
    if(inCode){if(line.trim())lines++;continue;}
    if(/^\s*\|/.test(line))table+=units(line);else prose+=units(line);
  }
  return Math.max(1,Math.ceil(prose/350+table/700+lines/20));
}
export function localConfig(filename) {
  const absolute = path.resolve(filename);
  const config = JSON.parse(fs.readFileSync(absolute, 'utf8'));
  return { ...config, vault: path.resolve(path.dirname(absolute), config.vault), output: path.resolve(path.dirname(absolute), config.output), state: path.resolve(path.dirname(absolute), config.state || '../.local/publisher-state.json') };
}
