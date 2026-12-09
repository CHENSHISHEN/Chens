import MarkdownIt from 'markdown-it';
import sanitize from 'sanitize-html';
import path from 'node:path';
import hljs from 'highlight.js/lib/core';
import bash from 'highlight.js/lib/languages/bash';
import python from 'highlight.js/lib/languages/python';
import sql from 'highlight.js/lib/languages/sql';
import json from 'highlight.js/lib/languages/json';
import yaml from 'highlight.js/lib/languages/yaml';
import javascript from 'highlight.js/lib/languages/javascript';
import typescript from 'highlight.js/lib/languages/typescript';
import css from 'highlight.js/lib/languages/css';
import xml from 'highlight.js/lib/languages/xml';
import markdownLang from 'highlight.js/lib/languages/markdown';
import dockerfile from 'highlight.js/lib/languages/dockerfile';
import nginx from 'highlight.js/lib/languages/nginx';
import ini from 'highlight.js/lib/languages/ini';
import diff from 'highlight.js/lib/languages/diff';
import java from 'highlight.js/lib/languages/java';
import scala from 'highlight.js/lib/languages/scala';
import go from 'highlight.js/lib/languages/go';
import c from 'highlight.js/lib/languages/c';
import { esc,hash } from './common.mjs';

// 常用语法的子集（含各自的别名如 sh/py/js/ts/yml/html）；其余语言回落为转义后的纯代码块。
const HIGHLIGHT_LANGUAGES={bash,python,sql,json,yaml,javascript,typescript,css,xml,markdown:markdownLang,dockerfile,nginx,ini,diff,java,scala,go,c};
for(const [name,definition] of Object.entries(HIGHLIGHT_LANGUAGES))hljs.registerLanguage(name,definition);

const tokenCache=new Map();let cachedBytes=0;
function tokensFor(article,md){
  const key=article.id+':'+hash(article.body);
  let entry=tokenCache.get(key);
  if(entry){tokenCache.delete(key);tokenCache.set(key,entry);return entry.tokens;}
  entry={tokens:md.parse(article.body,{}),bytes:Buffer.byteLength(article.body)};
  if(entry.bytes<=1024*1024){
    tokenCache.set(key,entry);cachedBytes+=entry.bytes;
    while(tokenCache.size>64||cachedBytes>4*1024*1024){const oldest=tokenCache.keys().next().value;cachedBytes-=tokenCache.get(oldest).bytes;tokenCache.delete(oldest);}
  }
  return entry.tokens;
}

export function parser() {
  const md = new MarkdownIt({
    html: false, linkify: true, breaks: false,
    // 高亮在 parse 阶段完成并随 token 缓存复用；输出只含 span+class（经 sanitize 保留，CSP 无内联样式）。
    // 返回空串时 fence 渲染器回落为转义后的纯代码，未知语言与空语言一致。
    highlight: (value, lang) => {
      const name = String(lang || '').toLowerCase().split(/[\s{]/)[0];
      return name && hljs.getLanguage(name) ? hljs.highlight(value, { language: name, ignoreIllegals: true }).value : '';
    },
  });
  md.inline.ruler.before('link', 'wiki', (state, silent) => {
    const start = state.pos;
    const embed = state.src.startsWith('![[', start);
    if (!embed && !state.src.startsWith('[[', start)) return false;
    const end = state.src.indexOf(']]', start + (embed ? 3 : 2));
    if (end < 0 || state.src.slice(start, end).includes('\n')) return false;
    if (!silent) {
      const token = state.push('wiki', '', 0);
      const [target, ...label] = state.src.slice(start + (embed ? 3 : 2), end).split('|');
      token.meta = { target: target.trim(), label: label.join('|'), embed };
    }
    state.pos = end + 2;
    return true;
  });
  md.core.ruler.after('inline', 'obsidian_anchors', state => {
    const used = new Map();
    for (let i=0;i<state.tokens.length;i++) {
      const block = state.tokens[i];
      const inline = state.tokens[i+1];
      if (block.type === 'heading_open' && inline?.type === 'inline') {
        const heading = (inline.children || []).map(t=>t.content).join('').trim();
        const count = (used.get(heading) || 0) + 1; used.set(heading,count);
        block.attrSet('id',heading + (count > 1 ? `-${count}` : ''));
      }
      if (block.type === 'paragraph_open' && inline?.type === 'inline') {
        const marker = inline.content.match(/\s+\^([a-zA-Z0-9-]+)\s*$/);
        if (marker) {
          block.attrSet('id','^'+marker[1]);
          const last = inline.children?.at(-1);
          if (last?.type === 'text') last.content = last.content.replace(/\s+\^[a-zA-Z0-9-]+\s*$/,'');
        }
      }
    }
  });
  return md;
}

export function references(body) {
  const md = parser();
  const targets = new Set();
  for (const block of md.parse(body, {})) for (const token of block.children || []) {
    if (token.type === 'wiki') targets.add(token.meta.target);
    if (token.type === 'image') targets.add(token.attrGet('src'));
    if (token.type === 'link_open') targets.add(token.attrGet('href'));
  }
  return [...targets].filter(x => x && !/^(https?:|mailto:|#)/i.test(x));
}

// 附件（有非 md 扩展名的目标）被禁发、未同步或不存在时不显示任何占位文字。
const HIDDEN='<span class="hidden-ref"></span>';
const SENTINEL='<!--hidden-->';
const isAttachmentTarget=target=>/^\.[a-z0-9]{2,5}$/i.test(path.posix.extname(String(target).split('#')[0]))&&!/\.md$/i.test(String(target).split('#')[0]);

// 清掉隐藏标记所在的段落、图注（紧随其后的“图：…”斜体段）、列表项和空列表，再删除因此变空的小节标题。
// 只删除“含隐藏内容”的空小节，作者自己留下的空标题保持原样。
export function pruneHidden(html){
  if(!html.includes(HIDDEN))return html;
  const mark=`(?:\\s*${HIDDEN.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')}\\s*)+`;
  let out=html
    .replace(new RegExp(`<p>${mark}</p>\\n?(?:<p><em>图：[\\s\\S]*?</em></p>\\n?)?`,'g'),SENTINEL)
    .replace(new RegExp(`<li>${mark}</li>\\n?`,'g'),SENTINEL)
    .replace(/<ul>(?:\s|<!--hidden-->)*<\/ul>\n?/g,SENTINEL)
    .replace(new RegExp(HIDDEN.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'),'g'),SENTINEL);
  for(let changed=true;changed;){
    changed=false;
    out=out.replace(new RegExp(`(<h([1-6])\\b[^>]*>(?:(?!</h\\2>|<h[1-6]\\b)[\\s\\S])*</h\\2>\\n?)((?:\\s|${SENTINEL})*)(?=<h([1-6])\\b|$)`,'g'),(all,head,level,gap,next)=>{
      if(!gap.includes(SENTINEL)||(next&&Number(next)>Number(level)))return all;
      changed=true;return SENTINEL;
    });
  }
  return out.replace(/<!--hidden-->\n?/g,'');
}

// 文章大纲：正文自己的二、三级标题，id 与 obsidian_anchors 生成的一致（同一段 token 缓存）。
// 以渲染后的 HTML 为准过滤：文内嵌入（.embed）里的标题不算；附件被隐藏时连带删掉的空小节也不算，
// 保证每个大纲项都能跳到真实存在的锚点。
export function outlineOf(article, html) {
  const md = parser();
  const tokens = tokensFor(article,md);
  const outline = [];const used = new Map();
  for (let i=0;i<tokens.length;i++) {
    const block = tokens[i];const inline = tokens[i+1];
    if (block.type !== 'heading_open' || inline?.type !== 'inline') continue;
    const level = Number(String(block.tag).slice(1));
    if (level < 2 || level > 3) continue;
    const text = (inline.children||[]).map(t=>t.content).join('').trim();
    if (!text) continue;
    const count = (used.get(text)||0)+1;used.set(text,count);
    outline.push({level,text,id:text+(count>1?`-${count}`:'')});
  }
  if (!outline.length) return [];
  const present = new Set();let depth = 0;
  // 净化后的 id 属性按 & < > " 顺序转义；顶层标题之外，.embed 里的标题同 id 也不进入大纲。
  for (const match of html.matchAll(/<section class="embed">|<\/section>|<h[23] id="([^"]*)">/g)) {
    if (match[0] === '<section class="embed">') depth++;
    else if (match[0] === '</section>') depth--;
    else if (!depth) present.add(match[1].replace(/&quot;/g,'"').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&amp;/g,'&'));
  }
  return outline.filter(item => present.has(item.id));
}

export function renderMarkdown(article, user, store, trail = []) {
  const md = parser();
  const image=(href,label)=>{
    const assetId=href.split('/').at(-1);
    const table=article.provider==='github'?'github_assets':'assets';
    const asset=store.db.prepare(`SELECT width,height,mime FROM ${table} WHERE id=?`).get(assetId);
    // 非图片附件（如 PDF）不能用 img 显示，改为指向附件的链接。
    if(asset?.mime&&!asset.mime.startsWith('image/'))return `<a class="attachment" href="${esc(href)}">${esc(label)}</a>`;
    const measured=asset?.width>0&&asset?.height>0&&asset.width<=100000&&asset.height<=100000;
    return `<img src="${esc(href)}" alt="${esc(label)}" loading="lazy" decoding="async"${measured?` width="${asset.width}" height="${asset.height}"`:' class="unmeasured-image"'}>`;
  };
  const resolve = target => {
    if (target.startsWith('#')) return { href: target };
    if (/^(https?:|mailto:)/i.test(target)) return { href: target, external: true };
    const ref = Object.hasOwn(article.refs,target) ? article.refs[target] : null;
    if (!ref) return null;
    if (ref.kind === 'article') {
      const linked = store.article(ref.id);
      return linked && store.canRead(linked, user) ? { href: `/notes/${ref.id}${ref.anchor ? '#' + encodeURIComponent(ref.anchor) : ''}`, article: linked } : null;
    }
    return { href: `/media/${article.id}/${ref.id}`, asset: true };
  };
  md.renderer.rules.wiki = (tokens, i) => {
    const { target, label, embed } = tokens[i].meta;
    const ref = resolve(target);
    if (!ref) return isAttachmentTarget(target) ? HIDDEN : '<span class="unavailable">[引用未发布或无权访问]</span>';
    if (embed && ref.article) {
      if (trail.includes(ref.article.id) || trail.length >= 4) return '<span class="unavailable">[嵌入循环或超过层级]</span>';
      return `<section class="embed"><a href="${esc(ref.href)}">${esc(ref.article.title)}</a>${renderMarkdown(ref.article, user, store, [...trail, article.id])}</section>`;
    }
    if (embed && ref.asset) return image(ref.href,label||path.basename(target)||'附件');
    return `<a href="${esc(ref.href)}">${esc(label || ref.article?.title || '附件')}</a>`;
  };
  md.renderer.rules.link_open = (tokens, i) => {
    const ref = resolve(tokens[i].attrGet('href') || '');
    return ref ? `<a href="${esc(ref.href)}"${ref.external ? ' rel="noreferrer noopener"' : ''}>` : '<a class="unavailable" aria-disabled="true">';
  };
  md.renderer.rules.image = (tokens, i) => {
    const ref = resolve(tokens[i].attrGet('src') || '');
    // External images are links, so reading a note never contacts an unreviewed third party.
    if (!ref || ref.external) return '<span class="unavailable">[图片未导入]</span>';
    return image(ref.href,tokens[i].content);
  };
  return sanitize(pruneHidden(md.renderer.render(tokensFor(article,md),md.options,{})), {
    allowedTags: [...sanitize.defaults.allowedTags, 'img', 'section'],
    allowedAttributes: { a: ['href', 'rel', 'class', 'aria-disabled'], img: ['src', 'alt', 'loading','decoding','width','height'], '*': ['class', 'id'] },
    allowedSchemes: ['http', 'https', 'mailto'],
    allowProtocolRelative: false,
  });
}
