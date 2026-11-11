import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { catalog, exportContent } from './publisher.mjs';
import { localConfig, safeFile, frontmatter, esc, fail } from './common.mjs';

export function createPublisherApp({filename,origin}) {
const port=Number(new URL(origin).port);
const config = () => localConfig(filename);
const csrf = randomBytes(32).toString('hex');
const app=express();
app.disable('x-powered-by');
app.use((req,res,next)=>{
  res.set({'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'self'; script-src 'self'; style-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'"});
  if(req.get('host') !== `127.0.0.1:${port}`) return res.status(403).send('请使用终端打印的本地地址访问');
  if(req.method !== 'GET' && (req.get('origin') !== origin || req.get('x-csrf-token') !== csrf || !req.is('application/json'))) return res.status(403).json({error:'请求来源不正确'});
  next();
});
app.use(express.json({limit:'1mb'}));
const publicDir=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../public');
const fonts=path.resolve(publicDir,'../node_modules/@fontsource-variable/noto-sans-sc');
app.get('/fonts/noto-sans-sc.css',(req,res)=>res.sendFile(path.join(fonts,'index.css')));
app.use('/fonts/files',express.static(path.join(fonts,'files'),{dotfiles:'deny',index:false}));
app.get('/assets/app.css',(req,res)=>res.sendFile(path.join(publicDir,'app.css')));
app.get('/assets/publisher.js',(req,res)=>res.sendFile(path.join(publicDir,'publisher.js')));
app.get('/',(req,res)=>res.send(`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="csrf-token" content="${csrf}"><title>本地内容发布 · Chen's Digital Garden</title><link rel="stylesheet" href="/assets/app.css"><script src="/assets/publisher.js" defer></script></head><body><div class="publisher-shell"><section class="page-heading"><div class="eyebrow">LOCAL CONTENT PUBLISHER</div><h1>选择值得分享的内容<span class="accent">.</span></h1><p>在本地选择和预览。只有勾选的笔记及其允许的附件会进入发布目录。</p></section><div class="panel"><div class="publisher-actions"><input data-catalog-filter placeholder="筛选主题或文章…" aria-label="筛选笔记"><span class="muted" data-count>正在读取目录…</span><button class="ghost" data-clear>清空选择</button><button class="button" data-export>保存选择并导出 →</button></div><p class="muted">正文中的私人信息也会随所选文章导出，请先预览。目录全选仅选择当前文章，未来新增文章需另行勾选。</p></div><div class="publisher-layout"><section class="panel publisher-catalog" data-catalog></section><section class="panel"><div class="section-title"><h2>正文预览</h2><span class="badge">仅本机显示</span></div><pre class="publisher-preview" data-preview>点击文章旁的“预览”，检查正文和引用。</pre></section></div><section class="panel"><h2>导出结果</h2><pre class="publisher-log" data-log>尚未执行导出。完整知识库继续保留本地。</pre></section><footer><span>本地发布端 · ${esc(origin)}</span><span>选中的内容 → 数字花园</span></footer></div></body></html>`));
app.get('/api/catalog',(req,res)=>{const c=config();res.json({notes:catalog(c),selected:c.include || []});});
app.get('/api/preview',(req,res)=>{
  const c=config();
  const source=req.query.source;
  if(!catalog(c).some(n=>n.source === source)) fail('笔记不存在',404);
  const {body}=frontmatter(fs.readFileSync(safeFile(c.vault,source),'utf8'));
  res.json({body});
});
app.post('/api/export',(req,res)=>{
  if(!Array.isArray(req.body.include) || req.body.include.length>5000 || req.body.include.some(p=>typeof p !== 'string')) fail('选择清单不正确');
  const saved=JSON.parse(fs.readFileSync(filename,'utf8'));
  const result=exportContent({...config(),include:req.body.include,directories:[]});
  fs.writeFileSync(filename,JSON.stringify({...saved,include:req.body.include,directories:[]},null,2)+'\n',{mode:0o600});
  res.json(result);
});
app.use((error,req,res,next)=>res.status(error.status || 400).json({error:error.message}));
return app;
}
