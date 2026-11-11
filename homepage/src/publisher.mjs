import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { hash, safeFile, walk, frontmatter, fail } from './common.mjs';
import { references } from './markdown.mjs';
import { writeSourceIndex } from './source-index.mjs';

const mimeTypes = { '.png':'image/png', '.jpg':'image/jpeg', '.jpeg':'image/jpeg', '.gif':'image/gif', '.webp':'image/webp', '.avif':'image/avif', '.pdf':'application/pdf', '.txt':'text/plain', '.csv':'text/csv', '.docx':'application/vnd.openxmlformats-officedocument.wordprocessingml.document' };
export function catalog(config) {
  const root = config.root || 'wiki';
  const absolute = fs.realpathSync(path.resolve(config.vault, root));
  const vault = fs.realpathSync(config.vault);
  if (!absolute.startsWith(vault + path.sep)) fail('输入根目录必须位于 vault 内');
  return walk(absolute).filter(p => p.toLowerCase().endsWith('.md')).map(relative => {
    const source = path.posix.join(root, relative);
    const { meta,warning } = frontmatter(fs.readFileSync(safeFile(vault, source), 'utf8'));
    return { source, title: typeof meta.title === 'string' && meta.title.trim() ? meta.title : path.basename(relative, '.md'), topic: path.dirname(relative) === '.' ? '未分类' : relative.split('/')[0], ...(warning ? {warning} : {}), aliases: Array.isArray(meta.aliases) ? meta.aliases.filter(x => typeof x === 'string') : typeof meta.aliases === 'string' ? [meta.aliases] : [] };
  });
}

export function exportContent(config) {
  const all = catalog(config);
  const wanted = new Set(config.include || []);
  for (const directory of config.directories || []) {
    const prefix = directory.replace(/\/$/, '') + '/';
    if (!all.some(p => p.source.startsWith(prefix))) fail(`目录不存在或不含笔记：${directory}`);
    all.filter(p => p.source.startsWith(prefix)).forEach(p => wanted.add(p.source));
  }
  for (const source of wanted) if (!all.some(p => p.source === source)) fail(`选择的笔记不存在：${source}`);
  const state = fs.existsSync(config.state) ? JSON.parse(fs.readFileSync(config.state, 'utf8')) : {};
  const selected = all.filter(p => wanted.has(p.source)).map(p => ({ ...p, id: state[p.source] ||= randomUUID() }));
  const assets = new Map();
  const attachmentFiles = [];
  for (const directory of config.attachmentRoots || ['assets']) {
    const root = path.resolve(config.vault, directory);
    if (!fs.existsSync(root)) continue;
    if (!fs.realpathSync(root).startsWith(fs.realpathSync(config.vault) + path.sep)) fail('附件根目录越界');
    for (const file of walk(root)) attachmentFiles.push(path.posix.join(directory, file));
  }
  // Attachments physically within wiki are also eligible, but are never exported unless referenced.
  const wikiRoot = config.root || 'wiki';
  for (const file of walk(path.join(config.vault, wikiRoot))) if (!file.endsWith('.md')) attachmentFiles.push(path.posix.join(wikiRoot, file));
  const warnings = [];
  const articles = selected.map(note => {
    const { body, meta,warning } = frontmatter(fs.readFileSync(safeFile(config.vault, note.source), 'utf8'));
    if (warning) warnings.push({source:note.source,target:'frontmatter',reason:warning});
    if (Buffer.byteLength(body) > 2 * 1024 * 1024) fail('单篇笔记超过 2 MiB');
    const refs = Object.create(null);
    for (const target of references(body)) {
      let decoded;
      try { decoded = decodeURIComponent(target); } catch { decoded = target; }
      const [raw, anchor = ''] = decoded.split('#');
      if (!raw) continue;
      const normalized = raw.replace(/\.md$/i, '');
      const relative = path.posix.normalize(path.posix.join(path.posix.dirname(note.source), normalized));
      const candidates = all.filter(n => n.source.replace(/\.md$/, '') === relative || n.source.replace(/\.md$/, '') === normalized || n.source.replace(/\.md$/, '') === `${wikiRoot}/${normalized}`);
      const fuzzy = candidates.length ? candidates : all.filter(n => path.posix.basename(n.source, '.md') === normalized || n.aliases.includes(normalized));
      if (fuzzy.length === 1) {
        const match = selected.find(n => n.source === fuzzy[0].source);
        if (match) refs[target] = { kind:'article', id:match.id, anchor };
        else warnings.push({ source:note.source, target, reason:'引用笔记未被选择，不会自动导出' });
        continue;
      }
      if (fuzzy.length > 1) { warnings.push({ source:note.source, target, reason:'笔记名称有歧义，请改用路径' }); continue; }
      const relativeAsset = path.posix.normalize(path.posix.join(path.posix.dirname(note.source), raw));
      const exact = attachmentFiles.filter(p => p === raw || p === relativeAsset);
      const matches = [...new Set(exact.length ? exact : attachmentFiles.filter(p => path.posix.basename(p) === raw))];
      if (matches.length !== 1) { warnings.push({ source:note.source, target, reason:'引用不存在、存在歧义或不在允许目录' }); continue; }
      const source = matches[0];
      const mime = mimeTypes[path.extname(source).toLowerCase()];
      if (!mime) { warnings.push({ source:note.source, target, reason:'首版未启用此附件类型' }); continue; }
      const bytes = fs.readFileSync(safeFile(config.vault, source));
      if (bytes.length > 20 * 1024 * 1024) fail('单个附件超过 20 MiB');
      const id = hash(bytes);
      assets.set(id, { id, name:path.basename(source), mime, bytes });
      refs[target] = { kind:'asset', id };
    }
    return { id:note.id, title:note.title, topic:note.topic, body, tags:Array.isArray(meta.tags) ? meta.tags.filter(x => typeof x === 'string').slice(0, 30) : [], refs };
  });
  const version = randomUUID();
  if (articles.length > 5000 || [...assets.values()].reduce((n,a)=>n+a.bytes.length,0) > 200*1024*1024) fail('发布快照超过首版容量限制');
  const output = path.resolve(config.output);
  const vault = fs.realpathSync(config.vault);
  if (output === vault || output.startsWith(vault + path.sep)) fail('发布目录必须位于私人 vault 之外');
  const release = path.join(output, 'releases', version);
  fs.mkdirSync(path.join(release, 'assets'), { recursive:true });
  const assetList = [...assets.values()].map(({bytes, ...asset}) => {
    const file = `assets/${asset.id}`;
    fs.writeFileSync(path.join(release, file), bytes, { mode:0o600 });
    return { ...asset, file, hash:hash(bytes), size:bytes.length };
  });
  const manifest = { schema:1, version, articles, assets:assetList };
  const serialized = JSON.stringify(manifest);
  if (Buffer.byteLength(serialized) > 40*1024*1024) fail('内容清单超过 40 MiB');
  fs.writeFileSync(path.join(release, 'manifest.json'), serialized, { mode:0o600 });
  fs.mkdirSync(path.dirname(config.state), { recursive:true });
  fs.writeFileSync(config.state, JSON.stringify(state, null, 2), { mode:0o600 });
  const pointer = { version, manifest:`releases/${version}/manifest.json`, hash:hash(serialized) };
  fs.writeFileSync(path.join(output, `current.${version}.tmp`), JSON.stringify(pointer), { mode:0o600 });
  fs.renameSync(path.join(output, `current.${version}.tmp`), path.join(output, 'current.json'));
  writeSourceIndex(config,all);
  return { version, articles:articles.length, assets:assetList.length, warnings };
}
