import express from 'express';
import { rateLimit } from 'express-rate-limit';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { Store, verifyPassword, passwordHash } from './store.mjs';
import { fail, text, choice, integer, boolean } from './common.mjs';
import { readSourceIndex } from './source-index.mjs';
import {GitHubSource} from './github-source.mjs';
import * as views from './views.mjs';
import {SyncJobs} from './jobs.mjs';
import {publicAssets,compressText} from './assets.mjs';
import {GitHubProjects} from './github-projects.mjs';
import {SourceSelection} from './source-selection.mjs';
import {assetDenial} from './asset-policy.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const publicUser = user => user ? { id:user.id, username:user.username, role:user.role } : null;
function href(value) {
  text(value,1000,1);
  if (/[\s\\\u0000-\u001f]/.test(value) || (!/^\/(?!\/)/.test(value) && !/^https:\/\//.test(value))) fail('应用地址须为站内路径或 HTTPS 地址');
  return value;
}

export async function createApp(config) {
  const store = new Store(config.database);
  const github=new GitHubSource(store,{token:config.githubToken||'',fetchImpl:config.githubFetch||fetch,now:config.now||Date.now});
  const jobs=new SyncJobs(store,{now:config.now||Date.now});
  const projects=new GitHubProjects(store,{owner:config.projectsOwner,fetchImpl:config.projectsFetch||fetch,now:config.now||Date.now});
  const selection=new SourceSelection(store,github);
  try { await store.bootstrap(config.adminUsername,config.adminPassword); } catch (error) { store.close(); throw error; }
  const dummyPassword = await passwordHash('nonexistent-user-password');
  const origin = new URL(config.publicUrl).origin;
  if (!/^https?:\/\//.test(origin)) { store.close(); fail('PUBLIC_URL 必须为 HTTP 或 HTTPS 地址',500); }
  const secure = origin.startsWith('https://');
  const cookieOptions = { httpOnly:true, sameSite:'strict', secure, path:'/', maxAge:12*60*60*1000 };
  const app = express();
  app.disable('x-powered-by');
  if (config.trustProxy) app.set('trust proxy',1);
  app.use((req,res,next) => {
    res.set({ 'Content-Security-Policy':"default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self'; font-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'", 'X-Content-Type-Options':'nosniff', 'X-Frame-Options':'DENY', 'Referrer-Policy':'no-referrer', 'Permissions-Policy':'camera=(), microphone=(), geolocation=()', 'Cache-Control':'no-store' });
    if (secure) res.set('Strict-Transport-Security','max-age=31536000');
    next();
  });
  const assets=publicAssets(app,here);
  app.use((req,res,next)=>{
    const start=performance.now();const writeHead=res.writeHead;
    res.writeHead=function(...args){if(!res.headersSent)res.setHeader('Server-Timing',`app;dur=${(performance.now()-start).toFixed(1)}`);return writeHead.apply(this,args);};
    next();
  });
  app.use(compressText);
  app.use(['/api/admin/source/selection','/api/admin/source/permissions'],express.json({limit:'768kb'}));
  app.use(express.json({ limit:'64kb' }));
  app.use((req,res,next) => {
    req.token = /(?:^|;\s*)workbench_session=([a-f0-9]{64})(?:;|$)/.exec(req.headers.cookie || '')?.[1];
    req.user = store.session(req.token);
    req.ctx = { user:req.user,store,assets,theme:/(?:^|;\s*)theme=(light|dark)(?:;|$)/.exec(req.headers.cookie || '')?.[1] || 'dark',githubInfo:()=>{const info=github.info();return {...info,status:jobs.decorate(jobs.latest())||info.status};},sourceIndex:()=>github.enabled()?github.catalog():readSourceIndex(config.contentDir) };
    // The pointer is tiny; each request can observe a newly exported snapshot without a rebuild.
    store.importContent(config.contentDir);
    next();
  });
  const loggedIn = (req,res,next) => req.user ? next() : next(Object.assign(new Error('请先登录'),{status:401}));
  const admin = (req,res,next) => req.user?.role === 'admin' ? next() : next(Object.assign(new Error('需要管理员权限'),{status:req.user ? 403 : 401}));
  app.use((req,res,next) => {
    if (['GET','HEAD','OPTIONS'].includes(req.method)) return next();
    if (req.get('origin') !== origin || !req.is('application/json')) return next(Object.assign(new Error('请求来源或格式不正确'),{status:403}));
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) return next(Object.assign(new Error('请求正文须为 JSON 对象'),{status:400}));
    if (req.path !== '/api/login' && (!req.user || req.get('x-csrf-token') !== req.user.csrf)) return next(Object.assign(new Error('登录已失效或请求校验失败'),{status:403}));
    next();
  });
  app.get('/healthz',(req,res) => res.json({status:'ok'}));
  app.get('/api/session',(req,res) => res.json({ user:publicUser(req.user),csrf:req.user?.csrf || null }));
  app.post('/api/login',rateLimit({ windowMs:15*60*1000,limit:10,standardHeaders:'draft-8',legacyHeaders:false,message:{error:'登录尝试过多，请稍后重试'} }),async (req,res) => {
    const username = text(req.body.username,40,1);
    const password = text(req.body.password,256,1);
    const user = store.user(username);
    const valid = await verifyPassword(password,user?.password || dummyPassword);
    if (!valid || !user) fail('用户名或密码不正确',401);
    store.logout(req.token);
    const session = store.createSession(user.id);
    res.cookie('workbench_session',session.token,cookieOptions).json({ user:publicUser(user),csrf:session.csrf });
  });
  app.post('/api/logout',loggedIn,(req,res) => { store.logout(req.token); res.clearCookie('workbench_session',{...cookieOptions,maxAge:undefined}).json({ok:true}); });
  app.post('/api/account/password',loggedIn,async (req,res) => {
    const old = store.user(req.user.username);
    if (!await verifyPassword(req.body.currentPassword,old.password)) fail('当前密码不正确',400);
    const encoded = await passwordHash(req.body.newPassword);
    store.db.prepare('UPDATE users SET password=? WHERE id=?').run(encoded,req.user.id);
    store.db.prepare('DELETE FROM sessions WHERE user_id=?').run(req.user.id);
    res.clearCookie('workbench_session',{...cookieOptions,maxAge:undefined}).json({ok:true});
  });
  app.get('/api/articles',async (req,res) => {
    const query = req.query.q === undefined ? '' : text(req.query.q,200);
    const result=store.articlePage(req.user,{query,page:pageNumber(req.query.page)});
    res.set({'X-Total-Count':String(result.total),'X-Page':String(result.page),'X-Total-Pages':String(result.pages)});
    res.json(result.items.map(a => ({id:a.id,title:a.title,topic:a.topic,tags:a.tags,summary:a.summary,kind:a.kind,updated:a.updated})));
  });
  app.get('/api/admin/status',admin,(req,res) => res.json(github.enabled()?{ok:true,provider:'github',job:jobs.decorate(jobs.latest())}:store.syncStatus));
  app.get('/api/admin/source',admin,(req,res)=>{
    res.json(github.enabled()?github.catalog():readSourceIndex(config.contentDir));
  });
  app.get('/api/admin/github',admin,(req,res)=>res.json(github.info()));
  app.get('/api/admin/source/tree',admin,(req,res)=>res.json(selection.snapshot()));
  app.patch('/api/admin/source/selection',admin,(req,res)=>res.json(selection.save(req.body)));
  app.patch('/api/admin/source/permissions',admin,(req,res)=>res.json(selection.save(req.body,{permissions:true})));
  app.post('/api/admin/github',admin,async(req,res)=>{const index=await github.connect(req.body);res.json({...index,job:jobs.enqueue()});});
  app.post('/api/admin/github/refresh',admin,(req,res)=>res.status(202).json({ok:true,job:jobs.enqueue()}));
  app.post('/api/admin/sync',admin,(req,res) => {if(github.enabled())res.status(202).json({ok:true,job:jobs.enqueue()});else{store.importContent(config.contentDir);res.json(store.syncStatus);} });
  app.patch('/api/admin/articles/:id',admin,async(req,res) => {
    const article=store.article(req.params.id);if (!article) fail('文章不存在',404);
    const {published,access,kind,position} = req.body;
    boolean(published);choice(access,['public','members','admin']);choice(kind,['knowledge','blog']);integer(position);
    if(published&&article.provider==='github'&&!article.ready)fail('文章正在同步，准备完成后才能展示',409);
    store.db.prepare('UPDATE articles SET published=?,access=?,kind=?,position=? WHERE id=?').run(boolean(published),choice(access,['public','members','admin']),choice(kind,['knowledge','blog']),integer(position),req.params.id);
    res.json({ok:true});
  });
  app.patch('/api/admin/topics/:key',admin,(req,res) => {
    if (!store.db.prepare('SELECT 1 FROM topics WHERE key=?').get(req.params.key)) fail('主题不存在',404);
    store.db.prepare('UPDATE topics SET label=?,visible=?,position=? WHERE key=?').run(text(req.body.label,100,1),boolean(req.body.visible),integer(req.body.position),req.params.key);
    res.json({ok:true});
  });
  app.patch('/api/admin/apps/:id',admin,(req,res) => {
    if (!store.db.prepare('SELECT 1 FROM apps WHERE id=?').get(req.params.id)) fail('应用不存在',404);
    const a = req.body;
    if (['blog','knowledge','projects','tools','about'].includes(req.params.id)) fail('固定栏目不属于应用挂载点');
    store.db.prepare('UPDATE apps SET label=?,description=?,href=?,visible=?,position=?,audience=? WHERE id=?').run(text(a.label,50,1),text(a.description,150),href(a.href),boolean(a.visible),integer(a.position),choice(a.audience || 'admin',['public','admin']),req.params.id);
    res.json({ok:true});
  });
  app.post('/api/admin/apps',admin,(req,res) => {
    const a=req.body;
    store.db.prepare('INSERT INTO apps(id,label,description,href,visible,position,audience) VALUES (?,?,?,?,?,?,?)').run(randomUUID(),text(a.label,50,1),text(a.description,150),href(a.href),boolean(a.visible),integer(a.position),choice(a.audience || 'admin',['public','admin']));
    res.json({ok:true});
  });
  app.post('/api/admin/users',admin,async (req,res) => { await store.createUser(req.body.username,req.body.password,choice(req.body.role,['admin','member'])); res.json({ok:true}); });
  app.get('/',(req,res) => res.send(views.home(req.ctx)));
  // 知识库栏只有管理员可见：其他访客（含带筛选、分页参数）得到「无权访问」页。
  app.get('/knowledge',(req,res) => {
    if (req.user?.role !== 'admin') return res.status(403).send(views.forbidden(req.ctx));
    const options={kind:'',query:req.query.q===undefined?'':text(req.query.q,200),topic:req.query.topic===undefined?'':text(req.query.topic,200),page:pageNumber(req.query.page)};
    res.send(views.listing(req.ctx,options));
  });
  app.get('/blog',async(req,res) => {
    const options={kind:'blog',query:req.query.q===undefined?'':text(req.query.q,200),topic:req.query.topic===undefined?'':text(req.query.topic,200),page:pageNumber(req.query.page)};
    res.send(views.listing(req.ctx,options));
  });
  app.get('/notes/:id',async(req,res) => {
    let article = store.article(req.params.id);
    // 知识库文章对非管理员输出无权访问页；不存在的文章仍按 404 处理。
    if (article && article.kind === 'knowledge' && req.user?.role !== 'admin') return res.status(403).send(views.forbidden(req.ctx));
    if (!store.canRead(article,req.user)) fail('文章不存在或无权访问',404);
    if(!article.ready)fail('文章正在同步，请稍后再试',503);
    res.send(views.note(req.ctx,article));
  });
  app.get('/media/:articleId/:assetId',async(req,res) => {
    const article = store.article(req.params.articleId);
    if (!store.canRead(article,req.user)) fail('附件不存在或无权访问',404);
    const asset = article.provider==='github'?await github.media(article,req.params.assetId,req.user):store.db.prepare('SELECT a.* FROM assets a JOIN article_assets r ON r.asset_id=a.id WHERE a.id=? AND r.article_id=?').get(req.params.assetId,article.id);
    if (!asset) fail('附件不存在或无权访问',404);
    // GitHub 附件已在 github.media() 内按禁发名单判断；快照附件在这里按文件名判断。
    if (article.provider!=='github' && assetDenial({path:asset.name})) fail('附件不存在或无权访问',404);
    res.set('Content-Disposition',`${asset.mime.startsWith('image/') ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(asset.name)}`);
    res.type(asset.mime).send(Buffer.from(asset.bytes));
  });
  app.get('/login',(req,res) => req.user ? res.redirect(req.user.role === 'admin' ? '/admin' : '/') : res.send(views.login(req.ctx)));
  const adminOptions=req=>({page:pageNumber(req.query.page),query:req.query.q===undefined?'':text(req.query.q,200)});
  app.get('/admin',(req,res) => { if (!req.user) return res.redirect('/login'); if (req.user.role !== 'admin') fail('需要管理员权限',403); res.send(views.admin(req.ctx,adminOptions(req))); });
  app.get('/admin/source',admin,(req,res)=>res.send(views.source(req.ctx,adminOptions(req))));
  app.get('/workspace',(req,res)=>{
    if (req.user?.role !== 'admin') fail('页面不存在',404);
    res.send(views.workspace(req.ctx));
  });
  app.get('/projects',(req,res)=>res.send(views.projects(req.ctx,projects.page(pageNumber(req.query.page)))));
  for (const kind of ['tools','about']) app.get('/'+kind,(req,res) => res.send(views.simple(req.ctx,kind)));
  app.use((req,res) => res.status(404).send(views.errorPage(req.ctx,404,'页面不存在')));
  app.use((error,req,res,next) => {
    if (res.headersSent) return next(error);
    const status = Number.isInteger(error.status) && error.status >= 400 && error.status < 600 ? error.status : 500;
    const message = status === 500 ? '服务暂时不可用' : error.type === 'entity.parse.failed' ? 'JSON 格式不正确' : error.message;
    if (status === 500) console.error('Homepage 请求失败：',error.code || error.name);
    if (req.path.startsWith('/api/')) res.status(status).json({error:message});
    else res.status(status).send(views.errorPage(req.ctx || {store,user:null},status,message));
  });
  return { app,store,github,jobs,projects };
}

function pageNumber(value){if(value===undefined)return 1;if(typeof value!=='string'||!/^\d{1,8}$/.test(value)||Number(value)<1)fail('页码须为正整数');return Number(value);}
