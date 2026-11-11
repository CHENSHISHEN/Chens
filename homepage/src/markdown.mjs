import MarkdownIt from 'markdown-it';
import sanitize from 'sanitize-html';
import { esc } from './common.mjs';

export function parser() {
  const md = new MarkdownIt({ html: false, linkify: true, breaks: false });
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

export function renderMarkdown(article, user, store, trail = []) {
  const md = parser();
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
    if (!ref) return '<span class="unavailable">[引用未发布或无权访问]</span>';
    if (embed && ref.article) {
      if (trail.includes(ref.article.id) || trail.length >= 4) return '<span class="unavailable">[嵌入循环或超过层级]</span>';
      return `<section class="embed"><a href="${esc(ref.href)}">${esc(ref.article.title)}</a>${renderMarkdown(ref.article, user, store, [...trail, article.id])}</section>`;
    }
    if (embed && ref.asset) return `<img src="${esc(ref.href)}" alt="${esc(label || '附件')}" loading="lazy">`;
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
    return `<img src="${esc(ref.href)}" alt="${esc(tokens[i].content)}" loading="lazy">`;
  };
  return sanitize(md.render(article.body), {
    allowedTags: [...sanitize.defaults.allowedTags, 'img', 'section'],
    allowedAttributes: { a: ['href', 'rel', 'class', 'aria-disabled'], img: ['src', 'alt', 'loading'], '*': ['class', 'id'] },
    allowedSchemes: ['http', 'https', 'mailto'],
    allowProtocolRelative: false,
  });
}
