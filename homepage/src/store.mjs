import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { randomBytes, scrypt as derive, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { hash, safeFile, fail, text, readingMinutes } from './common.mjs';
import {migrate} from './migrations.mjs';
import {summary,imageSize} from './content.mjs';
import {articleFilter} from './search.mjs';

const scrypt = promisify(derive);
const validId = value => typeof value === 'string' && /^[a-zA-Z0-9-]{1,80}$/.test(value);
export async function passwordHash(password) {
  text(password, 256, 12);
  const salt = randomBytes(16).toString('hex');
  return `${salt}:${(await scrypt(password, salt, 64)).toString('hex')}`;
}
export async function verifyPassword(password, encoded) {
  if (typeof password !== 'string' || password.length > 256) return false;
  const [salt, digest] = encoded.split(':');
  const candidate = await scrypt(password, salt, 64);
  return timingSafeEqual(candidate, Buffer.from(digest, 'hex'));
}

export class Store {
  constructor(filename) {
    fs.mkdirSync(path.dirname(filename), { recursive:true });
    this.db = new DatabaseSync(filename);
    this.db.exec(`
      PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS users (id INTEGER PRIMARY KEY, username TEXT UNIQUE NOT NULL, password TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN ('admin','member')));
      CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, user_id INTEGER REFERENCES users(id) ON DELETE CASCADE, csrf TEXT NOT NULL, expires INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS topics (key TEXT PRIMARY KEY, label TEXT NOT NULL, visible INTEGER NOT NULL DEFAULT 1, position INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS articles (id TEXT PRIMARY KEY, title TEXT NOT NULL, topic TEXT NOT NULL, body TEXT NOT NULL, tags TEXT NOT NULL, refs TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1, published INTEGER NOT NULL DEFAULT 0, access TEXT NOT NULL DEFAULT 'admin', kind TEXT NOT NULL DEFAULT 'knowledge', position INTEGER NOT NULL DEFAULT 0, updated TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS assets (id TEXT PRIMARY KEY, name TEXT NOT NULL, mime TEXT NOT NULL, bytes BLOB NOT NULL);
      CREATE TABLE IF NOT EXISTS article_assets (article_id TEXT REFERENCES articles(id), asset_id TEXT REFERENCES assets(id), PRIMARY KEY(article_id,asset_id));
      CREATE TABLE IF NOT EXISTS apps (id TEXT PRIMARY KEY, label TEXT NOT NULL, description TEXT NOT NULL, href TEXT NOT NULL, visible INTEGER NOT NULL DEFAULT 1, position INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    `);
    if (!this.db.prepare('PRAGMA table_info(apps)').all().some(c=>c.name === 'audience')) this.db.exec("ALTER TABLE apps ADD COLUMN audience TEXT NOT NULL DEFAULT 'admin'");
    const articleColumns=this.db.prepare('PRAGMA table_info(articles)').all().map(c=>c.name);
    for(const [name,definition] of [['provider',"TEXT NOT NULL DEFAULT 'snapshot'"],['source_key',"TEXT NOT NULL DEFAULT ''"],['source_path',"TEXT NOT NULL DEFAULT ''"],['source_sha',"TEXT NOT NULL DEFAULT ''"]])if(!articleColumns.includes(name))this.db.exec(`ALTER TABLE articles ADD COLUMN ${name} ${definition}`);
    this.db.exec(`CREATE TABLE IF NOT EXISTS github_files (cache_key TEXT PRIMARY KEY, etag TEXT, bytes BLOB NOT NULL, checked INTEGER NOT NULL); CREATE TABLE IF NOT EXISTS github_assets(id TEXT PRIMARY KEY,source_key TEXT NOT NULL,path TEXT NOT NULL,mime TEXT NOT NULL); CREATE TABLE IF NOT EXISTS github_aliases(article_id TEXT NOT NULL,source_key TEXT NOT NULL,alias TEXT NOT NULL,PRIMARY KEY(article_id,alias));`);
    migrate(this.db);
    if (!this.db.prepare('SELECT 1 FROM settings WHERE key=?').get('initialized')) {
      const insert = this.db.prepare('INSERT OR IGNORE INTO apps(id,label,description,href,visible,position,audience) VALUES (?,?,?,?,1,?,?)');
      [['blog','博客','记录实践与思考','/blog'],['knowledge','知识库','连接知识与经验','/knowledge'],['projects','项目','正在构建的事物','/projects'],['tools','工具箱','触手可及的小工具','/tools'],['about','关于','关于这片数字花园','/about']].forEach((a,i) => insert.run(...a,i,'public'));
      this.db.prepare('INSERT INTO settings VALUES (?,?)').run('initialized','1');
    }
    this.syncStatus = { ok:true, version:this.db.prepare('SELECT value FROM settings WHERE key=?').get('content_version')?.value || null };
  }
  async bootstrap(username, password) {
    if (this.db.prepare('SELECT 1 FROM users WHERE role=?').get('admin')) return;
    if (!username || !password) fail('请先运行 npm run setup，或设置 ADMIN_USERNAME 和 ADMIN_PASSWORD', 500);
    await this.createUser(username, password, 'admin');
  }
  async createUser(username, password, role = 'member') {
    if (typeof username !== 'string' || !/^[a-zA-Z0-9_.-]{3,40}$/.test(username)) fail('用户名须为 3–40 位字母、数字、点、横线或下划线');
    const encoded = await passwordHash(password);
    try { this.db.prepare('INSERT INTO users(username,password,role) VALUES (?,?,?)').run(username, encoded, role); }
    catch (err) { if (err.code === 'ERR_SQLITE_ERROR' || /UNIQUE/.test(err.message)) fail('用户名已存在'); throw err; }
  }
  user(username) { return this.db.prepare('SELECT * FROM users WHERE username=?').get(username); }
  createSession(userId) {
    const token = randomBytes(32).toString('hex');
    const csrf = randomBytes(32).toString('hex');
    this.db.prepare('DELETE FROM sessions WHERE expires<?').run(Date.now());
    this.db.prepare('INSERT INTO sessions VALUES (?,?,?,?)').run(hash(token),userId,csrf,Date.now() + 12*60*60*1000);
    return { token, csrf };
  }
  session(token) { return token ? this.db.prepare('SELECT u.id,u.username,u.role,s.csrf FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=? AND s.expires>?').get(hash(token),Date.now()) : null; }
  logout(token) { if (token) this.db.prepare('DELETE FROM sessions WHERE token=?').run(hash(token)); }
  article(id) {
    const row = this.db.prepare('SELECT * FROM articles WHERE id=? AND active=1').get(id);
    return row ? { ...row, tags:JSON.parse(row.tags), refs:JSON.parse(row.refs),ref_targets:JSON.parse(row.ref_targets) } : null;
  }
  // 知识库文章（kind='knowledge'）只对管理员可读：附件、嵌入引用与文章页共用此判定。
  canRead(article, user) { return Boolean(article?.active && (user?.role === 'admin' || (article.kind !== 'knowledge' && article.ready && article.published && (article.access === 'public' || (article.access === 'members' && user))))); }
  articles(user, { query='', topic='', kind='' } = {}) {
    const {where,params}=articleFilter(user,{query,topic,kind});
    return this.db.prepare(`SELECT a.* FROM articles a WHERE ${where} ORDER BY position,updated DESC,id`).all(...params).map(a=>({...a,tags:JSON.parse(a.tags),refs:JSON.parse(a.refs)}));
  }
  articlePage(user,{page=1,pageSize=24,...options}={}) {
    pageSize=Math.min(100,Math.max(1,Number.isSafeInteger(pageSize)?pageSize:24));
    const {where,params}=articleFilter(user,options);
    const total=this.db.prepare(`SELECT count(*) AS n FROM articles a WHERE ${where}`).get(...params).n;
    const pages=Math.max(1,Math.ceil(total/pageSize));page=Math.min(pages,Math.max(1,Number.isSafeInteger(page)?page:1));
    const items=this.db.prepare(`SELECT a.id,a.title,a.topic,a.tags,a.summary,a.kind,a.updated,a.published,a.access,a.provider,a.ready,a.position,a.source_path,a.body FROM articles a WHERE ${where} ORDER BY position,updated DESC,id LIMIT ? OFFSET ?`).all(...params,pageSize,(page-1)*pageSize).map(a=>{const {body,...rest}={...a,tags:JSON.parse(a.tags)};return {...rest,minutes:readingMinutes(body)};});
    return {items,total,page,pages,pageSize};
  }
  // 各栏目当前读者可读的篇数，供侧栏显示。
  kindCounts(user) {
    const {where,params}=articleFilter(user);
    const counts={blog:0,knowledge:0};
    for(const row of this.db.prepare(`SELECT a.kind,count(*) AS n FROM articles a WHERE ${where} GROUP BY a.kind`).all(...params))counts[row.kind]=row.n;
    return counts;
  }
  topicCounts(user,options={}) {
    const {where,params}=articleFilter(user,options);
    return this.db.prepare(`SELECT t.*,count(a.id) AS count FROM topics t JOIN articles a ON a.topic=t.key WHERE ${where} GROUP BY t.key ORDER BY t.position,t.key`).all(...params);
  }
  articleStats(user) {
    const {where,params}=articleFilter(user);
    const row=this.db.prepare(`SELECT count(*) AS total,coalesce(sum(a.published),0) AS published,count(DISTINCT topic) AS topics FROM articles a WHERE ${where}`).get(...params);
    return {...row,drafts:row.total-row.published};
  }
  topics() { return this.db.prepare('SELECT * FROM topics ORDER BY position,key').all(); }
  navigation() { return this.db.prepare("SELECT * FROM apps WHERE id IN ('blog','knowledge','projects','tools','about') AND visible=1 ORDER BY position,id").all(); }
  apps(admin = false) {
    return this.db.prepare("SELECT * FROM apps WHERE id NOT IN ('blog','knowledge','projects','tools','about') ORDER BY position,id").all().filter(a=>admin || (a.visible && a.audience === 'public'));
  }
  importContent(contentDir) {
    if(this.db.prepare('SELECT value FROM settings WHERE key=?').get('content_provider')?.value==='github')return;
    try {
      const pointerFile = path.join(contentDir, 'current.json');
      if (!fs.existsSync(pointerFile)) return;
      const pointer = JSON.parse(fs.readFileSync(safeFile(contentDir, 'current.json'),'utf8'));
      if (!validId(pointer.version)) fail('内容版本无效');
      if (this.syncStatus.version === pointer.version && this.syncStatus.ok) return;
      const filename = safeFile(contentDir, pointer.manifest);
      if (fs.statSync(filename).size > 40*1024*1024) fail('内容清单过大');
      const raw = fs.readFileSync(filename);
      if (hash(raw) !== pointer.hash) fail('内容清单校验失败');
      const manifest = JSON.parse(raw);
      if (manifest.schema !== 1 || manifest.version !== pointer.version || !Array.isArray(manifest.articles) || !Array.isArray(manifest.assets) || manifest.articles.length > 5000) fail('不支持的内容清单');
      const ids = new Set();
      for (const article of manifest.articles) {
        if (!validId(article.id) || ids.has(article.id)) fail('文章 ID 无效或重复');
        ids.add(article.id);
        text(article.title,500,1); text(article.topic,200,1); text(article.body,2*1024*1024);
        if (!Array.isArray(article.tags) || article.tags.length > 30 || article.tags.some(t => typeof t !== 'string' || t.length > 200)) fail('文章标签无效');
        if (!article.refs || typeof article.refs !== 'object' || Array.isArray(article.refs)) fail('文章引用无效');
        for (const [key,ref] of Object.entries(article.refs)) if (key.length > 2000 || !ref || !['article','asset'].includes(ref.kind) || !validId(ref.id) || (ref.anchor !== undefined && (typeof ref.anchor !== 'string' || ref.anchor.length > 500))) fail('引用映射无效');
      }
      let total = 0;
      const assetIds = new Set();
      const assets = manifest.assets.map(asset => {
        if (!validId(asset.id) || assetIds.has(asset.id) || !Number.isInteger(asset.size) || asset.size < 0 || asset.size > 20*1024*1024) fail('附件无效');
        assetIds.add(asset.id);
        text(asset.name,500,1);
        if (!['image/png','image/jpeg','image/gif','image/webp','image/avif','application/pdf','text/plain','text/csv','application/vnd.openxmlformats-officedocument.wordprocessingml.document'].includes(asset.mime)) fail('附件类型不支持');
        const location = safeFile(path.dirname(filename),asset.file);
        if (fs.statSync(location).size !== asset.size) fail('附件大小不匹配');
        total += asset.size;
        if (total > 200*1024*1024) fail('快照附件总量超过 200 MiB');
        const bytes = fs.readFileSync(location);
        if (hash(bytes) !== asset.hash || asset.id !== asset.hash) fail('附件校验失败');
        return { ...asset, bytes };
      });
      for (const article of manifest.articles) for (const ref of Object.values(article.refs)) if (!(ref.kind === 'article' ? ids : assetIds).has(ref.id)) fail('引用目标不在快照内');
      this.db.exec('BEGIN IMMEDIATE');
      try {
        const previousArticles = new Map(this.db.prepare('SELECT id,body,title,updated FROM articles WHERE active=1').all().map(a => [a.id,a]));
        this.db.exec('DELETE FROM article_assets; DELETE FROM assets; UPDATE articles SET active=0;');
        const insert = this.db.prepare(`INSERT INTO articles(id,title,topic,body,tags,refs,active,updated,summary,ready) VALUES (?,?,?,?,?,?,1,?,?,1) ON CONFLICT(id) DO UPDATE SET title=excluded.title,topic=excluded.topic,body=excluded.body,tags=excluded.tags,refs=excluded.refs,summary=excluded.summary,ready=1,active=1,updated=excluded.updated`);
        for (const asset of assets) {const dimensions=imageSize(asset.bytes);this.db.prepare('INSERT INTO assets(id,name,mime,bytes,width,height) VALUES (?,?,?,?,?,?)').run(asset.id,asset.name,asset.mime,asset.bytes,dimensions.width||null,dimensions.height||null);}
        for (const article of manifest.articles) {
          this.db.prepare('INSERT OR IGNORE INTO topics(key,label) VALUES (?,?)').run(article.topic,article.topic);
          const previous = previousArticles.get(article.id);
          const updated = previous?.body === article.body && previous?.title === article.title ? previous.updated : new Date().toISOString();
          insert.run(article.id,article.title,article.topic,article.body,JSON.stringify(article.tags),JSON.stringify(article.refs),updated,summary(article.body));
          for (const ref of Object.values(article.refs)) if (ref.kind === 'asset') this.db.prepare('INSERT OR IGNORE INTO article_assets VALUES (?,?)').run(article.id,ref.id);
        }
        // Revocation removes stored content too. Re-importing a revoked ID starts as a draft.
        this.db.exec('DELETE FROM articles WHERE active=0');
        this.db.prepare('INSERT OR REPLACE INTO settings VALUES (?,?)').run('content_version',manifest.version);
        this.db.exec('COMMIT');
      } catch (error) { this.db.exec('ROLLBACK'); throw error; }
      this.syncStatus = { ok:true, version:manifest.version, checkedAt:new Date().toISOString() };
    } catch (error) {
      this.syncStatus = { ...this.syncStatus, ok:false, error:'内容导入失败；保留上一完整版本。请检查发布目录与校验信息。' };
      // Keep details out of public responses and private note names out of routine logs.
      this.lastImportError = error;
    }
  }
  close() { this.db.close(); }
}
