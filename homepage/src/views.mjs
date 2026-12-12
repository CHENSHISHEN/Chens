import { esc, readingMinutes } from './common.mjs';
import { renderMarkdown, outlineOf } from './markdown.mjs';

const selected = (a,b) => a === b ? ' selected' : '';
const checked = value => value ? ' checked' : '';
const select = (name,values,current) => `<select name="${name}">${values.map(([value,label]) => `<option value="${value}"${selected(value,current)}>${label}</option>`).join('')}</select>`;
export const summary = (body = '') => body.replace(/```[\s\S]*?```/g,'').replace(/!?(?:\[\[)[\s\S]*?\]\]/g,'').replace(/[#>*_`\[\]]/g,'').trim().slice(0,140);
const date = value => new Date(value).toLocaleDateString('zh-CN');
const stateLabel = a => a.ready === 0 ? '同步中' : !a.published ? (a.provider === 'github' ? '未展示' : '草稿') : ({public:'公开',members:'登录可见',admin:'仅管理员'}[a.access]);

function pageHref(base, { query = '', topic = '', page = 1 } = {}) {
  const params = new URLSearchParams();
  if (query) params.set('q', query);
  if (topic) params.set('topic', topic);
  if (page > 1) params.set('page', String(page));
  return base + (params.size ? '?' + params : '');
}

function pagination(result, base, filters = {}, unit='篇', label='文章分页') {
  if (result.pages <= 1) return '';
  return `<nav class="pagination" aria-label="${esc(label)}">${result.page > 1 ? `<a class="ghost" rel="prev" href="${esc(pageHref(base, { ...filters, page: result.page - 1 }))}">← 上一页</a>` : '<span></span>'}<span>第 ${result.page} / ${result.pages} 页 · 共 ${result.total} ${esc(unit)}</span>${result.page < result.pages ? `<a class="ghost" rel="next" href="${esc(pageHref(base, { ...filters, page: result.page + 1 }))}">下一页 →</a>` : '<span></span>'}</nav>`;
}

function adminSearch(base, query) {
  return `<form class="admin-search" method="get" action="${base}"><label class="sr-only" for="admin-q">筛选文章</label><input id="admin-q" class="admin-filter" name="q" value="${esc(query)}" placeholder="筛选标题或来源路径…"><button class="ghost">筛选</button>${query ? `<a href="${base}" class="muted">清除</a>` : ''}</form>`;
}

const syncLabels = { queued: '同步任务已排队', running: '正在同步知识库', failed: '本次同步失败' };
const syncTime = value => new Date(value).toLocaleTimeString('zh-CN', { hour12:false, timeZone:'Asia/Shanghai' });
// 状态如实说明结果：更新了几篇、是哪几篇、何时完成；一无所获时直说“已检查，源文件没有变化”。
function syncStatus(info) {
  const job = info.status?.job || info.status || {};
  const recorded = job.state === 'succeeded' && Array.isArray(job.updatedNotes);
  const notes = recorded ? job.updatedNotes.slice(0, 20) : [];
  const count = recorded ? job.updatedNotes.length : job.total || 0; // 旧任务没有记录篇目，只按篇数说明
  const done = count ? `已同步，更新 ${count} 篇` : '已检查，源文件没有变化';
  const progress = job.state === 'succeeded' || !(job.total > 0) ? '' : ` · ${job.completed || 0} / ${job.total}`;
  const message = job.state === 'succeeded' ? done + (job.finishedAt ? ` · ${syncTime(job.finishedAt)}` : '') : syncLabels[job.state] || (info.status?.ok === false ? '本次同步失败' : '后台每 5 分钟检查更新，也可以手动刷新。');
  const links = notes.map(n => `<a href="/notes/${esc(n.id)}" target="_blank" rel="noopener">${esc(n.title)}</a>`).join('、');
  return `<div class="sync-status${job.state === 'failed' || info.status?.ok === false ? ' sync-failed' : ''}" data-sync-status data-state="${esc(job.state || '')}" data-job-id="${esc(String(job.id || ''))}" role="status" aria-live="polite">${esc(message + progress)}${links ? `：<span class="sync-notes">${links}</span>` : ''}${job.error ? ` · ${esc(job.error)}` : ''}</div>`;
}

// ===== Astro Devosfera 风格外壳：图标、卡片、布局、首页、列表与文章页 =====
const ICONS={
  home:'m3 10 9-7 9 7v10a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1Z',
  book:'M12 5v16M3 4h5a4 4 0 0 1 4 3 4 4 0 0 1 4-3h5v15h-5a4 4 0 0 0-4 2 4 4 0 0 0-4-2H3Z',
  code:'m8 7-5 5 5 5m8-10 5 5-5 5m-3-14-2 18',
  layers:'m12 3 10 6-10 6L2 9Zm-9 5 9 6 9-6M3 18l9 5 9-5',
  tool:'M14 6a5 5 0 0 0-6 6L3 17a3 3 0 0 0 4 4l5-5a5 5 0 0 0 6-6l-3 3-4-4Z',
  user:'M20 21v-2a6 6 0 0 0-6-6h-4a6 6 0 0 0-6 6v2M16 6a4 4 0 1 1-8 0 4 4 0 0 1 8 0',
  database:'M21 5c0 2-4 3-9 3S3 7 3 5s4-3 9-3 9 1 9 3Zm0 0v14c0 2-4 3-9 3s-9-1-9-3V5m0 7c0 2 4 3 9 3s9-1 9-3',
  spark:'m12 3 2.4 6.6L21 12l-6.6 2.4L12 21l-2.4-6.6L3 12l6.6-2.4ZM20 2v4m-2-2h4',
  terminal:'m6 8 4 4-4 4m7 0h5M4 3h16a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1',
  pen:'m16 3 5 5-12 12-6 1 1-6Zm-3 3 5 5',
  search:'m21 21-5-5M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0',
  arrow:'M4 12h16m-6-6 6 6-6 6',
  external:'M14 3h7v7m0-7L10 14M10 3H4a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h16a1 1 0 0 0 1-1v-6',
  star:'m12 3 3 6 7 1-5 5 1 7-6-3-6 3 1-7-5-5 7-1Z',
  clock:'M12 8v5l3 2m7-3a10 10 0 1 1-20 0 10 10 0 0 1 20 0',
  calendar:'M8 2v4m8-4v4M3 8h18M5 4h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1Z',
  sun:'M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1 1m12 12 1 1M5 19l1-1M18 6l1-1m-2 7a5 5 0 1 1-10 0 5 5 0 0 1 10 0',
  moon:'M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8Z',
  menu:'M4 6h16M4 12h16M4 18h16',
  settings:'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Zm7.4-3a7.4 7.4 0 0 0-.1-1.3l2-1.5-2-3.4-2.3 1a7 7 0 0 0-2.2-1.3L14.4 3h-4l-.4 2.5a7 7 0 0 0-2.2 1.3l-2.3-1-2 3.4 2 1.5a7.4 7.4 0 0 0 0 2.6l-2 1.5 2 3.4 2.3-1a7 7 0 0 0 2.2 1.3l.4 2.5h4l.4-2.5a7 7 0 0 0 2.2-1.3l2.3 1 2-3.4-2-1.5c.1-.4.1-.9.1-1.3Z',
};
const icon=(name,size=16,cls='')=>`<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"${cls?` class="${cls}"`:''} aria-hidden="true"><path d="${ICONS[name]||ICONS.book}"/></svg>`;
const NAV_ICON={blog:'book',knowledge:'layers',projects:'code',tools:'tool',about:'user'};
const COLORS=['purple','amber','green','blue'];
const TOPIC_ICON={purple:'database',amber:'spark',green:'terminal',blue:'pen'};
const topicColor=key=>COLORS[[...String(key)].reduce((n,c)=>n+c.codePointAt(0),0)%COLORS.length];
const spaceDate=value=>new Date(value).toLocaleDateString('zh-CN',{year:'numeric',month:'2-digit',day:'2-digit',timeZone:'Asia/Shanghai'}).replaceAll('/','.');
// 标题开头几个词做橙色渐变（参考 Devosfera 的 post-title）：优先在冒号/竖线/破折号等自然断点切开，
// 英文按空格取前三词；没有合适断点时整段作为渐变段（退化为整个标题的橙→白过渡）。
function splitTitle(title){
  const match=/^([\s\S]{2,40}?)([:：|｜—–])(?!\/)/.exec(title);
  if(match&&match[1].length<=Math.max(8,Math.floor(title.length*0.6)))return [title.slice(0,match[1].length),title.slice(match[1].length)];
  const words=title.split(' ');
  if(words.length===2&&words[0])return [words[0],' '+words[1]];
  if(words.length>=4&&words.slice(0,3).join(' ').length<=title.length*0.6)return [words.slice(0,3).join(' '),' '+words.slice(3).join(' ')];
  return [title,''];
}

export function postCard(a,{labels=new Map(),featured=false}={}){
  const color=topicColor(a.topic);
  const state=a.published&&a.ready!==0?'':`<span class="example-label">${esc(stateLabel(a))}</span>`;
  const tags=(a.tags||[]).slice(0,2).map(t=>`<span>#${esc(t)}</span>`).join('');
  return `<article class="space-post${featured?' featured-post':''} ${color}" data-topic="${esc(a.topic)}"><a class="post-main-link" href="/notes/${esc(a.id)}"><div class="post-eyebrow"><span class="content-category ${color}">${icon(TOPIC_ICON[color],13)}${esc(labels.get(a.topic)||a.topic)}</span>${state}${featured?icon('arrow',17):''}</div><h3>${esc(a.title)}</h3><p>${esc(a.summary??summary(a.body))||'打开笔记，继续探索。'}</p><div class="post-meta"><span>${spaceDate(a.updated)}</span><span>·</span><span>${icon('clock',12)}${a.minutes??readingMinutes(a.body)} 分钟阅读</span><span class="post-inline-tags">${tags}</span></div></a></article>`;
}

export function cards(articles,store,options={}){
  const labels=new Map((store?.topics()||[]).map(t=>[t.key,t.label]));
  return articles.length?`<div class="posts-list">${articles.map(a=>postCard(a,{labels,...options})).join('')}</div>`:`<div class="empty"><span class="empty-icon">▱</span><h3>这里还没有可读的文章</h3><p>文章同步并启用展示后会出现在这里。</p></div>`;
}

export function layout(title, content, { user, store, assets = {}, active = '', privateView = false, pageScripts = [], theme = 'dark' }) {
  theme=theme==='light'?'light':'dark';
  const navigation=store.navigation();
  const admin=user?.role==='admin';
  const counts=store.kindCounts(user);
  const topics=privateView?[]:store.topicCounts(user).filter(t=>t.visible&&t.count>0).sort((a,b)=>b.count-a.count||a.key.localeCompare(b.key)).slice(0,6);
  const pad=n=>String(n).padStart(2,'0');
  const link=(a,extra='')=>`<a href="${esc(a.href)}" class="${active===a.id?'active':''}"${active===a.id?' aria-current="page"':''}>${icon(NAV_ICON[a.id]||'book',17)}<span>${esc(a.label)}</span>${extra}</a>`;
  const header=`<a class="skip-link" href="#main">跳转到正文</a><header class="space-header"><div class="space-header-inner"><a class="space-brand" href="/" aria-label="chen space 首页"><span class="brand-mark"><svg viewBox="0 0 32 32" width="26" height="26" fill="none" stroke="currentColor" stroke-linecap="round" aria-hidden="true"><path d="M16.1 11.14 A6 6 0 1 0 16.1 18.86" stroke-width="4.5"/><path d="M19.6 23.5 H26.3" stroke-width="4"/></svg></span><span>chen<span class="brand-slash"> / </span>space<span class="brand-dot">.</span></span></a><nav class="desktop-nav" aria-label="主导航">${navigation.map(a=>`<a href="${esc(a.href)}" class="${active===a.id?'selected':''}"${active===a.id?' aria-current="page"':''}>${esc(a.label)}<span class="nav-active-dot"></span></a>`).join('')}</nav><div class="header-actions"><button type="button" class="space-search" data-search-trigger aria-label="搜索全站">${icon('search',16)}<span>搜索</span><kbd>⌘ K</kbd></button><span class="header-divider"></span><button type="button" id="theme-btn" class="icon-button" title="切换明暗主题" aria-label="${theme==='dark'?'切换到浅色主题':'切换到深色主题'}">${icon('sun',18,'icon-sun')}${icon('moon',18,'icon-moon')}</button>${user?`<span class="header-user"><strong>${esc(user.username)}</strong><small>${admin?'管理员':'成员'}</small><button type="button" class="ghost" data-logout>退出</button></span>`:'<button type="button" class="header-login" data-login-trigger>登录 ↗</button>'}<button type="button" class="icon-button mobile-menu-toggle" aria-label="展开导航" aria-expanded="false" aria-controls="space-mobile-nav">${icon('menu')}</button></div></div><nav id="space-mobile-nav" class="space-mobile-nav" aria-label="手机导航" hidden><a href="/">首页</a>${navigation.map(a=>`<a href="${esc(a.href)}">${esc(a.label)}</a>`).join('')}${admin?'<a href="/admin">内容管理</a><a href="/workspace">工作台</a>':''}${user?'<button type="button" class="ghost mobile-auth" data-logout>退出登录</button>':'<button type="button" class="mobile-auth" data-login-trigger>登录</button>'}</nav></header>`;
  const sidebar=`<aside class="space-sidebar" aria-label="内容导航"><div class="sidebar-profile"><div class="profile-avatar">c<span>_</span><i></i></div><div><strong>chen</strong><span>学习 · 构建 · 分享</span></div></div><div class="sidebar-heading">探索空间 <span>EXPLORE</span></div><nav class="sidebar-links" aria-label="空间模块"><a href="/" class="${active==='home'?'active':''}"${active==='home'?' aria-current="page"':''}>${icon('home',17)}<span>空间首页</span><span class="sidebar-key">⌂</span></a>${navigation.map(a=>link(a,a.id==='blog'&&counts.blog?`<span class="sidebar-count">${pad(counts.blog)}</span>`:a.id==='knowledge'&&counts.knowledge?`<span class="sidebar-count">${pad(counts.knowledge)}</span>`:'')).join('')}</nav>${topics.length?`<div class="sidebar-heading category-heading">按主题阅读 <span>TOPICS</span></div><nav class="sidebar-links topic-links" aria-label="知识主题">${topics.map(t=>`<a href="/${admin?'knowledge':'blog'}?topic=${encodeURIComponent(t.key)}"><span class="topic-dot ${topicColor(t.key)}"></span><span>${esc(t.label)}</span><span class="sidebar-count">${pad(t.count)}</span></a>`).join('')}</nav>`:''}<div class="sidebar-heading category-heading">${admin?'管理':'更多'} <span>${admin?'ADMIN':'MORE'}</span></div><nav class="sidebar-links" aria-label="更多链接">${admin?`<a href="/admin" class="${active==='admin'?'active':''}">${icon('settings',17)}<span>内容管理</span></a><a href="/workspace" class="${active==='private'?'active':''}">${icon('terminal',17)}<span>私人工作台</span></a>`:''}<a href="/about">${icon('user',17)}<span>关于我</span></a></nav><div class="sidebar-note"><span class="note-star">✳</span><p>把零散的思考连接起来，<br>让知识慢慢长成一片花园。</p><span class="mono">A DIGITAL GARDEN</span></div><div class="sidebar-status"><span class="status-dot"></span>${privateView?'私人空间 · 仅自己可见':user?'已登录 · 持续生长中':'这个空间，持续生长中'}<span>v0.4</span></div></aside>`;
  const topline=content.startsWith('<div class="page-topline"')?'':`<div class="page-topline"><a href="/">个人空间</a><span class="mono">${privateView?'OWNER ONLY':esc(title)}</span></div>`;
  const search=`<div class="search-modal" data-search-modal hidden><div class="search-box" role="dialog" aria-modal="true" aria-label="站内搜索"><div class="search-field">${icon('search',16)}<input type="search" data-search-input placeholder="搜索标题、正文或标签…" autocomplete="off" maxlength="200" aria-controls="search-results"><kbd>ESC</kbd></div><div class="search-status" data-search-status role="status" aria-live="polite">输入关键词开始搜索</div><ul class="search-results" id="search-results" data-search-results></ul><div class="search-foot"><span>↑↓ 选择</span><span>↵ 打开</span><span>ESC 关闭</span></div></div></div>`;
  // 登录浮窗：只在游客能看到的页面输出；成功后刷新当前页，失败提示留在浮窗（交互见 app.js）。
  const loginModal=user?'':`<div class="login-modal" data-login-modal hidden><div class="login-box" role="dialog" aria-modal="true" aria-labelledby="login-modal-title"><button type="button" class="icon-button login-close" data-login-close aria-label="关闭登录浮窗">✕</button><div class="eyebrow">WELCOME BACK</div><h1 id="login-modal-title">登录数字花园<span class="accent">.</span></h1><p class="login-sub">登录后可阅读向你开放的文章。</p><form data-login="reload"><label>用户名<input name="username" autocomplete="username" required maxlength="40"></label><label>密码<input name="password" type="password" autocomplete="current-password" required maxlength="256"></label><button class="button">登录 →</button><p class="form-message" role="alert"></p></form><button type="button" class="login-guest" data-login-close>继续以游客身份浏览 →</button></div></div>`;
  return `<!doctype html><html lang="zh-CN" data-theme="${theme}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="${theme}">${privateView ? '<meta name="robots" content="noindex,nofollow">' : ''}<title>${esc(title)} · chen / space</title><meta name="description" content="chen 的个人主页与数字花园，分享知识、文章、项目和持续生长的思考。"><link rel="icon" href="/assets/favicon.svg" type="image/svg+xml"><link rel="icon" href="/assets/favicon-32.png" type="image/png" sizes="32x32"><link rel="stylesheet" href="${esc(assets.css || '/assets/app.css')}"><script src="${esc(assets.js || '/assets/app.js')}" defer></script>${pageScripts.map(src=>`<script src="${esc(src)}" defer></script>`).join('')}</head><body>
<div class="site-backdrop" aria-hidden="true"><div class="site-grid"></div><div class="site-cursor-glow"></div><div class="site-grain"></div></div>
${header}
<div class="space-shell">${sidebar}<div class="space-main-wrap"><main id="main">${topline}${content}</main><footer class="space-footer"><span>© ${new Date().getFullYear()} chen / space<span class="footer-dot">·</span>保持好奇，持续生长。</span><span>设计基于 <a href="https://github.com/0xdres/astro-devosfera" target="_blank" rel="noopener noreferrer">Astro Devosfera ↗</a></span></footer></div></div>
${search}${loginModal}<div role="status" aria-live="polite" id="toast" hidden></div></body></html>`;
}

export function home(ctx) {
  const labels=new Map(ctx.store.topics().map(t=>[t.key,t.label]));
  const result=ctx.store.articlePage(ctx.user,{pageSize:6});
  const featured=result.items.slice(0,2),recent=result.items.slice(2,6);
  const navigation=ctx.store.navigation().filter(a=>a.id!=='about').slice(0,4);
  const mounts=ctx.store.apps();
  const tint=['purple','green','blue','amber'];
  return layout('首页',`<div class="page-topline"><span>个人空间 <span class="topline-slash">/</span> 首页</span><span class="mono">HELLO, WORLD <span class="tiny-star">✳</span></span></div>
<section class="space-hero" aria-labelledby="hero-title"><div class="hero-copy"><div class="terminal-prompt"><span class="status-dot"></span><span class="mono">~/chen/space <span class="prompt-dollar">$</span></span></div><h1 id="hero-title">把好奇心，<br><span>写成自己的世界<span class="hero-period">.</span></span></h1><p class="hero-description">你好，我是 chen。这里收藏技术探索、项目实践，<br class="desktop-break">也记录每一次从「知道」到「做到」的小小进步。</p><div class="hero-buttons"><a class="button-primary" href="/knowledge">开始阅读${icon('arrow',16)}</a><a class="button-secondary" href="/projects">${icon('code',16)}看看我的项目</a></div><div class="hero-footnote"><span></span>数据工程<span class="footnote-dot">/</span>AI 实践<span class="footnote-dot">/</span>终身学习</div></div>
<div class="hero-terminal" aria-label="个人空间内容结构"><div class="terminal-top"><div class="terminal-dots"><i></i><i></i><i></i></div><span class="mono">workspace.md</span>${icon('code',13)}</div><div class="terminal-body mono"><p class="terminal-comment">// a little space, a growing mind.</p><p><span class="code-purple">const</span> <span class="code-white">chen</span> = {</p><p class="code-indent">focus: <span class="code-amber">"Data &amp; AI"</span>,</p><p class="code-indent">mode: <span class="code-green">"always learning"</span>,</p><p class="code-indent">ideas: <span class="code-white">Infinity</span></p><p>};</p><div class="terminal-line"></div><p class="terminal-command"><span>❯</span> build something meaningful<span class="terminal-caret"></span></p></div><div class="terminal-bottom mono"><span class="status-dot"></span>curiosity is running<span>UTF-8</span></div></div><span class="hero-orbit" aria-hidden="true"></span></section>
<section class="module-grid" aria-label="空间模块">${navigation.map((a,i)=>`<a href="${esc(a.href)}" class="module-tile ${tint[i%4]}"><span class="module-icon">${icon(NAV_ICON[a.id]||'book',19)}</span><span><strong>${esc(a.label)}</strong><small>${esc(a.description)}</small></span><span class="module-arrow">↗</span></a>`).join('')}</section>
${featured.length?`<section class="featured-section"><div class="section-heading"><h2>${icon('star',16)}<span>精选内容</span><small>FEATURED</small></h2><span class="heading-line"></span><span class="section-note">值得停下来读一读</span></div><div class="featured-grid">${featured.map(a=>postCard(a,{labels,featured:true})).join('')}</div></section>`:''}
<div class="home-lower"><section><div class="section-heading"><h2><span class="heading-square"></span><span>最近更新</span><small>LATEST</small></h2><span class="heading-line"></span><a href="/knowledge">全部文章 <span>↗</span></a></div>${recent.length||featured.length?`<div class="recent-posts">${recent.map(a=>postCard(a,{labels})).join('')}</div>`:'<div class="empty"><span class="empty-icon">▱</span><h3>这里还没有可读的文章</h3><p>文章同步并启用展示后会出现在这里。</p></div>'}</section>
<aside class="now-panel"><div class="now-heading"><span class="status-dot"></span>此刻在探索<span class="mono">/ NOW</span></div><h3>让想法落地，<br>也给思考留白。</h3><p>这里会慢慢长出技术笔记、独立项目，以及值得反复阅读的内容。</p><a href="/about">认识一下我${icon('arrow',15)}</a><div class="now-divider"></div><div class="seed-label mono">SEED → NOTE → IDEA</div><div class="growth-art" aria-hidden="true"><span>✳</span><i></i><b>+</b><small>+</small></div></aside></div>
${mounts.length?`<div class="section-heading other-paths"><h2><span class="heading-square"></span><span>其他小径</span><small>MORE TO EXPLORE</small></h2><span class="heading-line"></span></div><div class="app-grid">${mounts.map(app=>`<a href="${esc(app.href)}" class="app-card"><span class="app-symbol">↗</span><div><strong>${esc(app.label)}</strong><small>${esc(app.description)}</small></div></a>`).join('')}</div>`:''}`,{...ctx,active:'home'});
}

export function listing(ctx, { kind='', query='', topic='', page=1 } = {}) {
  const blog = kind === 'blog';
  const base = blog ? '/blog' : '/knowledge';
  const topics = ctx.store.topicCounts(ctx.user, { kind }).filter(t => t.visible && t.count > 0);
  const result = ctx.store.articlePage(ctx.user, { kind, query, topic, page, pageSize: 24 });
  const title = blog ? '博客' : '知识库';
  return layout(title, `<div class="page-topline"><a href="/">个人空间</a><span class="mono">${blog?'THE BLOG':'KNOWLEDGE GARDEN'}</span></div>
<section class="inner-hero"><div class="inner-eyebrow">${blog ? 'THINK. BUILD. WRITE.' : 'A GARDEN OF CONNECTED IDEAS'}</div><h1>${blog ? '边做，边记录。' : '一片相互连接的知识花园。'}</h1><p>${blog ? '把实践中遇到的问题、学到的知识，写成下一次出发时的路标。' : '从一个问题出发，沿着知识的连接继续探索。'}</p></section>
<form class="search" method="get" action="${base}"><label class="sr-only" for="q">搜索文章</label><span>⌕</span><input id="q" name="q" placeholder="搜索标题、正文或标签…" value="${esc(query)}">${topic ? `<input type="hidden" name="topic" value="${esc(topic)}">` : ''}<button>搜索 ↵</button></form>
<div class="filter-bar" aria-label="筛选文章主题"><a class="filter-button" href="${esc(pageHref(base, { query }))}"${!topic?' aria-current="true"':''}>全部</a>${topics.map(t => `<a class="filter-button" href="${esc(pageHref(base, { topic: t.key, query }))}"${topic === t.key?' aria-current="true"':''}>${esc(t.label)}</a>`).join('')}<span class="filter-count">共 ${result.total} 篇文章</span></div>
${cards(result.items,ctx.store)}${pagination(result, base, { query, topic })}`, {...ctx,active:blog?'blog':'knowledge'});
}

export function note(ctx, article) {
  const label=ctx.store.topics().find(t=>t.key === article.topic)?.label || article.topic;
  const color=topicColor(article.topic);
  const [accentText,restText]=splitTitle(article.title);
  const html=renderMarkdown(article,ctx.user,ctx.store);
  const outline=outlineOf(article,html);
  // 大纲：宽屏为文章左上角的细线目录（192px 窄列），窄屏为文章顶部可折叠块（样式见 app.css，高亮与收起见 app.js）。
  const tocNav=outline.length?`<details class="reading-toc" data-reading-toc open><summary>大纲<span class="mono">OUTLINE</span><span class="toc-count">${outline.length}</span></summary><ol class="toc-list">${outline.map(t=>`<li class="toc-l${t.level}"><a href="#${encodeURIComponent(t.id)}" title="${esc(t.text)}">${esc(t.text)}</a></li>`).join('')}</ol></details>`:'';
  const articleHtml=`<article class="reading"><a class="back" href="/${article.kind === 'blog' ? 'blog' : 'knowledge'}">← 返回${article.kind === 'blog' ? '博客' : '知识库'}</a><header class="reading-header ${color}"><div class="post-eyebrow reading-eyebrow"><span class="content-category ${color}">${icon(TOPIC_ICON[color],13)}${esc(label)}</span>${article.published&&article.ready!==0?'':`<span class="example-label">${esc(stateLabel(article))}</span>`}</div>
<h1 class="reading-title"><span class="reading-title-accent">${esc(accentText)}</span>${esc(restText)}</h1>${article.tags.length?`<div class="reading-tags">${article.tags.map(t => `<span class="reading-tag">${esc(t)}</span>`).join('')}</div>`:''}<div class="reading-meta"><span class="reading-chip">${icon('calendar',12)}<time>${spaceDate(article.updated)}</time></span><span class="reading-chip">${icon('clock',12)}<span>${readingMinutes(article.body)} 分钟阅读</span></span></div></header>
<div class="prose">${html}</div>
</article>`;
  return layout(article.title, `<div class="page-topline"><a href="/${article.kind === 'blog' ? 'blog' : 'knowledge'}">${article.kind === 'blog' ? '博客' : '知识库'}</a><span class="mono">${esc(label)}</span></div>
${outline.length?`<div class="reading-layout">${tocNav}${articleHtml}</div>`:articleHtml}`, {...ctx,active:article.kind === 'blog'?'blog':'knowledge'});
}

export function login(ctx) {
  return layout('登录', `<div class="auth panel"><div class="eyebrow">WELCOME BACK</div><h1>登录数字花园<span class="accent">.</span></h1><p class="muted">登录后可阅读向你开放的文章。</p><form data-login><label>用户名<input name="username" autocomplete="username" required maxlength="40"></label><label>密码<input name="password" type="password" autocomplete="current-password" required maxlength="256"></label><button class="button">登录 →</button><p class="form-message" role="alert"></p></form><a class="back" href="/">继续以游客身份浏览 →</a></div>`,ctx);
}

function permissionTree(query) {
  return `<div data-source-tree data-permission-tree data-query="${esc(query)}" aria-busy="true">
    <form class="permission-bulk" data-tree-bulk>
      <label>访问范围<select name="access"><option value="">保持原访问范围</option><option value="admin">仅管理员</option><option value="members">登录可见</option><option value="public">所有人</option></select></label>
      <label>展示状态<select name="published"><option value="">保持原展示状态</option><option value="true">展示</option><option value="false">不展示</option></select></label>
      <label>栏目<select name="kind"><option value="">保持原栏目</option><option value="knowledge">知识库</option><option value="blog">博客</option></select></label>
      <button class="button" data-tree-save disabled>应用到所选文章</button>
    </form>
    <div class="source-tree-toolbar"><span data-tree-pending>正在读取目录</span><button type="button" class="ghost" data-tree-revert disabled>撤销选择与编辑</button><button type="button" class="ghost" data-tree-reload>重新加载目录</button></div>
    <p class="source-tree-status" data-tree-status role="status" aria-live="polite">正在加载目录…</p>
    <ul class="source-tree-list" data-tree-nodes aria-label="文章权限目录"></ul>
    <noscript><p>请启用 JavaScript 展开目录并设置文章权限。</p></noscript>
  </div>`;
}

export function admin(ctx, options = {}) {
  const { store } = ctx;
  const { query = '', page = 1 } = { ...ctx.listOptions, ...options };
  const info = ctx.githubInfo?.() || { connected: false };
  const result = info.connected ? null : store.articlePage(ctx.user, { query, page, pageSize: 50, adminFilter: true });
  const articles = result?.items || [];
  const stats = store.articleStats(ctx.user);
  return layout('内容管理', `<section class="page-heading"><div class="eyebrow">GARDEN MANAGEMENT</div><h1>管理主页与内容<span class="accent">.</span></h1><p>决定内容如何呈现，让合适的人看到合适的内容。</p></section><div class="stats"><div><strong>${stats.total}</strong><span>文章目录</span></div><div><strong>${stats.published}</strong><span>展示中</span></div><div><strong>${stats.drafts}</strong><span>未展示</span></div><div><strong>${stats.topics}</strong><span>知识主题</span></div></div>
    <section class="panel"><div class="section-title"><h2>GitHub 内容来源</h2><a class="ghost" href="/admin/source">配置 GitHub 来源 →</a></div><p class="muted">${info.connected ? `已连接 ${esc(info.config.repository)}，目录中有 ${stats.total} 篇文章。已同步内容从本地读取，更新由后台完成。` : '尚未连接 GitHub 内容源。配置仓库、分支、目录和后端读取权限后，即可直接管理文章展示，无需导出。'}</p></section><section class="panel"><div class="section-title"><h2>内容更新</h2><button class="ghost" data-refresh>同步知识库 ↻</button></div><p class="muted">${info.connected ? '后台每 5 分钟检查来源变化。手动同步会在后台处理，期间可继续阅读已有内容。' : '当前保留旧本地内容作为兼容数据，连接 GitHub 后将使用远程文章目录。'}</p>${info.connected ? syncStatus(info) : ''}</section>
    <div class="admin-tabs"><a href="#articles">文章</a><a href="#topics">主题</a><a href="#apps">应用挂载点</a><a href="#users">用户与账户</a><a href="/admin/source">GitHub 来源</a></div>
    <section id="articles" class="admin-section"><div class="section-title"><h2>文章与权限 <small>CONTENT</small></h2>${adminSearch('/admin', query)}</div><p class="muted">勾选文章或目录，批量设置访问范围和展示状态。未展示的文章仅管理员可预览；目录操作只作用于本次所选文章，新文章不会自动继承。知识库栏只有管理员可见，要对外展示请把文章栏目设为博客。</p>${info.connected ? permissionTree(query) : `<div class="admin-rows">${articles.map(a => `<form class="article-row" data-update="/api/admin/articles/${a.id}"><div class="row-info"><a href="/notes/${a.id}" target="_blank" rel="noopener">${esc(a.title)} ↗</a><small>${esc(a.topic)}${a.ready === 0 ? ' · 正文同步中' : ''}</small></div><label class="check"><input type="checkbox" name="published"${checked(a.published)}>展示</label><label><span class="sr-only">访问范围</span>${select('access',[['admin','仅管理员'],['members','登录可见'],['public','所有人']],a.access)}</label><label><span class="sr-only">栏目</span>${select('kind',[['knowledge','知识库'],['blog','博客']],a.kind)}</label><label><span class="sr-only">排序</span><input name="position" type="number" value="${a.position}" class="order" aria-label="文章排序"></label><button class="ghost">保存</button></form>`).join('') || '<div class="empty">连接 GitHub 内容源后，在这里直接配置展示与权限。</div>'}</div>${pagination(result, '/admin', { query })}`}</section>
    <section id="topics" class="admin-section"><div class="section-title"><h2>主题与顺序 <small>TOPICS</small></h2></div><p class="muted">主题隐藏仅影响导航，不会更改文章权限。排序值越小越靠前。</p>${store.topics().map(t => `<form class="topic-row" data-update="/api/admin/topics/${encodeURIComponent(t.key)}"><span class="row-info">${esc(t.key)}</span><label><span class="sr-only">展示名称</span><input name="label" value="${esc(t.label)}" required maxlength="100"></label><label class="check"><input name="visible" type="checkbox"${checked(t.visible)}>展示</label><input class="order" name="position" type="number" value="${t.position}" aria-label="主题排序"><button class="ghost">保存</button></form>`).join('')}</section>
    <section id="apps" class="admin-section"><div class="section-title"><h2>应用挂载点 <small>MOUNT POINTS</small></h2></div><p class="muted">公开挂载点显示在首页的其他小径；私人挂载点只出现在管理员的私人工作台。</p>${store.apps(true).map(a => `<form class="app-row" data-update="/api/admin/apps/${a.id}"><label>名称<input name="label" value="${esc(a.label)}" maxlength="50" required></label><label>说明<input name="description" value="${esc(a.description)}" maxlength="150"></label><label>地址<input name="href" value="${esc(a.href)}" maxlength="1000" required></label><label>可见范围${select('audience',[['admin','私人工作台'],['public','公开首页']],a.audience)}</label><label class="check"><input name="visible" type="checkbox"${checked(a.visible)}>启用</label><input class="order" name="position" type="number" value="${a.position}" aria-label="应用排序"><button class="ghost">保存</button></form>`).join('')}<form class="app-row new-app" data-create="/api/admin/apps"><label>新挂载点名称<input name="label" required maxlength="50"></label><label>说明<input name="description" maxlength="150"></label><label>地址<input name="href" placeholder="/tools 或 https://…" required></label><label>可见范围${select('audience',[['admin','私人工作台'],['public','公开首页']],'admin')}</label><input type="hidden" name="visible" value="true"><input type="hidden" name="position" value="10"><button class="button">添加挂载点 ＋</button></form></section>
    <section id="users" class="admin-section"><div class="section-title"><h2>用户与账户 <small>ACCESS</small></h2></div><div class="account-grid"><div class="panel"><h3>创建账户</h3><p class="muted">成员可查看已发布且设为“登录可见”的文章。</p><form data-create="/api/admin/users"><label>用户名<input name="username" required pattern="[a-zA-Z0-9_.-]{3,40}" autocomplete="off"></label><label>初始密码<input type="password" name="password" required minlength="12" maxlength="256" autocomplete="new-password"></label><label>角色${select('role',[['member','普通成员'],['admin','管理员']],'member')}</label><button class="button">创建账户</button></form><ul class="user-list">${store.db.prepare('SELECT username,role FROM users ORDER BY id').all().map(u=>`<li>${esc(u.username)} <span class="badge">${u.role === 'admin' ? '管理员' : '成员'}</span></li>`).join('')}</ul></div><div class="panel"><h3>修改我的密码</h3><form data-password><label>当前密码<input type="password" name="currentPassword" required autocomplete="current-password"></label><label>新密码<input type="password" name="newPassword" required minlength="12" maxlength="256" autocomplete="new-password"></label><button class="ghost">修改并重新登录</button></form></div></div></section>`,{...ctx,privateView:true,active:'admin',pageScripts:info.connected?[ctx.assets?.sourceTree || '/assets/source-tree.js']:[]});
}

export function projects(ctx,result){
  const profile=`https://github.com/${encodeURIComponent(result.owner)}?tab=repositories`;
  const content=result.items.length?`<div class="note-grid project-grid">${result.items.map(repo=>`<a class="note-card project-card" href="https://github.com/${encodeURIComponent(result.owner)}/${encodeURIComponent(repo.name)}" target="_blank" rel="noopener noreferrer"><div class="eyebrow">GitHub <span>${repo.archived?'已归档':repo.fork?'Fork 项目':'公开项目'} ↗</span></div><h3>${esc(repo.name)}</h3><p>${esc(repo.description)||'尚未填写项目简介。'}</p><div class="project-meta"><span>${esc(repo.language)||'未标注语言'}</span><span>Stars ${repo.stars}</span><span>Forks ${repo.forks}</span></div><div class="card-bottom"><time datetime="${esc(repo.pushed_at)}">更新于 ${date(repo.pushed_at)}</time><span>查看仓库 ↗</span></div></a>`).join('')}</div>${pagination(result,'/projects',{},'个项目','项目分页')}`:`<div class="empty"><span class="empty-icon">▱</span><h3>${result.status?.state==='succeeded'?'暂无公开项目':result.status?.state==='failed'?'暂时无法更新公开项目':'公开项目正在准备'}</h3><p>${result.status?.state==='succeeded'?'该账号目前没有可展示的公开仓库。':'你可以先前往 GitHub 浏览公开仓库。'}</p><a class="button secondary" href="${esc(profile)}" target="_blank" rel="noopener noreferrer">前往 GitHub ↗</a></div>`;
  return layout('项目',`<section class="page-heading"><div class="eyebrow">BUILDING IN THE OPEN</div><h1>项目<span class="accent">.</span></h1><p>在实践中打磨想法，分享持续构建的公开项目。</p><div class="actions"><a class="button secondary" href="${esc(profile)}" target="_blank" rel="noopener noreferrer">${esc(result.owner)} / GitHub ↗</a></div></section><div class="section-title"><h2>公开仓库 <small>${result.total} PROJECTS</small></h2>${result.status?.syncedAt?`<span class="muted project-sync">更新于 ${date(result.status.syncedAt)}</span>`:''}</div>${result.items.length&&result.status?.state==='failed'?'<p class="project-sync muted">本次更新暂未完成，以下为上次同步的公开项目。</p>':''}${content}`,{...ctx,active:'projects'});
}

// ===== 工具箱：分类与工具的唯一数据源（含分组配色、图标、说明），图标墙与面板都从这里渲染；
// 页面行为见 public/tools.js，计算逻辑按需加载（模块清单见 tools.js） =====
const TOOL_CATEGORIES=[
  {id:'basic',name:'基础工具',en:'BASIC',color:'green'},
  {id:'model',name:'模型工具',en:'MODEL',color:'purple'},
];
const TOOL_ITEMS=[
  {id:'text',cat:'basic',name:'文本统计',icon:'pen',desc:'字数、字符、行数一眼看清'},
  {id:'json',cat:'basic',name:'JSON 格式化',icon:'code',desc:'整理 JSON，检查格式'},
  {id:'field',cat:'model',name:'字段标准化',icon:'layers',desc:'中文字段转标准英文名'},
  {id:'dict',cat:'model',name:'模型字典',icon:'database',desc:'建表语句转模型字典'},
];
function toolbox(){
  const pad=n=>String(n).padStart(2,'0');
  const tile=(t,color)=>`<button type="button" class="tools-tile tint-${color}" data-tool-tile="${t.id}" data-color="${color}" aria-label="打开 ${t.name}"><span class="tools-tile-icon" aria-hidden="true">${icon(t.icon,22)}</span><strong>${t.name}</strong><small>${t.desc}</small><span class="tools-arrow" aria-hidden="true">→</span></button>`;
  const groups=TOOL_CATEGORIES.map(cat=>{
    const items=TOOL_ITEMS.filter(t=>t.cat===cat.id);
    return `<section class="tools-group" data-cat-group="${cat.id}"><div class="tools-group-head"><span class="tools-mark mark-${cat.color}" aria-hidden="true"></span><h2>${cat.name}</h2><small>${cat.en}</small><span class="tools-line" aria-hidden="true"></span><span class="tools-count">${pad(items.length)}</span></div><div class="tools-grid">${items.map(t=>tile(t,cat.color)).join('')}</div></section>`;
  }).join('');
  const chips=`<div class="tools-cats" role="group" aria-label="按分类筛选工具"><button type="button" class="tools-chip" data-cat-chip="all" aria-pressed="true">全部<span class="tools-chip-count">${pad(TOOL_ITEMS.length)}</span></button>${TOOL_CATEGORIES.map(cat=>`<button type="button" class="tools-chip" data-cat-chip="${cat.id}" aria-pressed="false"><span class="tools-dot dot-${cat.color}" aria-hidden="true"></span>${cat.name}<span class="tools-chip-count">${pad(TOOL_ITEMS.filter(t=>t.cat===cat.id).length)}</span></button>`).join('')}</div>`;
  const panels=`
    <section class="panel tool-panel" data-tool-panel="text" hidden><label class="tool-label" for="text-tool">放入一段文字，实时查看统计。</label><textarea id="text-tool" data-text-tool rows="10" placeholder="在这里输入文字…"></textarea><div class="text-stats"><span><strong data-char-count>0</strong> 字符</span><span><strong data-word-count>0</strong> 词语</span><span><strong data-line-count>0</strong> 行</span></div></section>
    <section class="panel tool-panel" data-tool-panel="json" hidden><label class="tool-label" for="json-tool">粘贴 JSON，整理缩进并检查格式。</label><textarea id="json-tool" data-json-tool rows="10" spellcheck="false" placeholder='{"hello":"world"}'></textarea><div class="tool-actions"><button type="button" class="button-primary" data-format-json>格式化</button><p class="form-message" data-json-message role="status"></p></div></section>
    <section class="panel tool-panel" data-tool-panel="field" hidden><div class="tool-grid"><div class="tool-side"><span class="tool-label">词库文件 <span class="tool-hint">.xlsx / .xlsm，读取在本机完成</span></span><div class="file-pick"><input type="file" id="field-dict-input" data-field-dict accept=".xlsx,.xlsm" hidden><button type="button" class="ghost" data-field-pick>选择词库文件</button><span class="dict-meta" data-field-meta>未选择文件</span></div><label class="tool-label" for="field-names">中文字段名 <span class="tool-hint">每行一个</span></label><textarea id="field-names" data-field-names rows="10" placeholder="客户&#10;订单金额"></textarea><div class="tool-actions"><button type="button" class="button-primary" data-field-generate>生成字段名</button><button type="button" class="ghost" data-field-clear>清空</button></div><p class="form-message" data-field-message role="status"></p></div><div class="tool-result"><div class="result-head"><span class="result-title">RESULT · <span data-field-count>0</span></span><div class="result-actions"><button type="button" class="ghost" data-field-copy disabled>复制结果</button><button type="button" class="ghost" data-field-download disabled>下载 CSV</button></div></div><div class="table-scroll"><table class="result-table" data-field-table><thead><tr><th>中文名</th><th>常用词库<br>整词命中</th><th>词根拆分</th><th>推荐英文名</th><th>全大写</th></tr></thead><tbody></tbody></table></div><p class="tool-note muted">复制结果与表格一致（制表符分隔）；下载的 CSV 含全部九列（含匹配方式、中英文词根、参考缩写），可直接带进建模流程。</p></div></div></section>
    <section class="panel tool-panel" data-tool-panel="dict" hidden><div class="tool-grid tool-grid-wide"><div class="tool-side"><label class="tool-label" for="dict-sql">Hive CREATE TABLE</label><textarea id="dict-sql" data-dict-sql rows="12" spellcheck="false" placeholder="CREATE TABLE ods.demo_order_detail (&#10;  pk_order_detail_id STRING COMMENT '订单明细ID,主键'&#10;)"></textarea><div class="rules-strip" aria-label="命名规则提示"><span>pk_ → 主键 + 代理键</span><span>sk_ → 代理键</span><span>DECIMAL(m,n) → 精度 / 小数位</span><span>注释按逗号拆列，补进第 10 列</span></div><div class="tool-actions"><button type="button" class="button-primary" data-dict-convert>转换</button><button type="button" class="ghost" data-dict-clear>清空</button></div><p class="form-message" data-dict-message role="status"></p></div><div class="tool-result"><div class="result-head"><span class="result-title">TSV · <span data-dict-count>0</span> 字段</span><div class="result-actions"><button type="button" class="ghost" data-dict-copy disabled>复制结果</button></div></div><div class="table-scroll"><table class="result-table dict-table" data-dict-table><thead><tr><th>#</th><th>字段代码</th><th>类型</th><th>长度</th><th>小数</th><th>主键</th><th>代理</th><th>说明</th><th>补充</th></tr></thead><tbody></tbody></table></div><p class="tool-note muted">复制结果是制表符分隔的 10 列文本，可直接粘贴进 PDManer 的字段列表。</p></div></div><div class="pdma-row"><div class="pdma-intro"><h3>更新 PDManer 文件</h3><p class="muted">把转换结果写回 .pdma.json 模型文件，下载后在 PDManer 里打开继续设计。</p></div><div class="pdma-ops"><div class="file-pick"><input type="file" id="dict-pdma-input" data-dict-pdma accept=".json,application/json" hidden><button type="button" class="ghost" data-dict-pdma-pick>选择 .pdma.json</button><span class="dict-meta" data-dict-pdma-meta>未选择文件</span></div><label class="check"><input type="checkbox" data-dict-replace>同名表存在时替换</label><button type="button" class="button-primary" data-dict-pdma-generate>生成并下载</button></div><p class="form-message" data-dict-pdma-message role="status"></p></div></section>`;
  const stage=`<div class="tools-stage" data-tools-stage hidden><div class="tools-bar"><button type="button" class="tools-back" data-tools-back>← 返回工具箱</button><span class="tools-sep" aria-hidden="true"></span><span class="tools-tile-icon tools-icon-sm" data-stage-icon aria-hidden="true"></span><div class="tools-stage-heading"><h2 data-stage-title tabindex="-1"></h2><small data-stage-desc></small></div><span class="tools-where" data-stage-cat></span></div>${panels}</div>`;
  return `<div class="tools-root" data-tools-root><div class="tools-wall" data-tools-wall>${chips}${groups}</div>${stage}</div>`;
}

export function simple(ctx, kind) {
  const heading = (label,kicker,description) => `<section class="page-heading"><div class="eyebrow">${kicker}</div><h1>${label}<span class="accent">.</span></h1><p>${description}</p></section>`;
  const content = kind === 'tools' ? `${heading('工具箱','SMALL TOOLS, EVERYDAY USE','让日常的小事，再顺手一点。')}${toolbox()}` : kind === 'projects' ? `${heading('项目','BUILDING IN THE OPEN','把想法变成可以使用的东西。')}<div class="panel project-feature"><div class="eyebrow">IN PROGRESS</div><h2>个人主页与数字花园</h2><p class="muted">整理知识，记录实践，让文章与笔记形成可以漫游的连接。</p><div class="tags"><span>知识库</span><span>动态内容</span><span>持续构建</span></div><a class="button secondary" href="/knowledge">探索知识库 →</a></div>` : `${heading('关于','A SPACE TO THINK & BUILD','保持好奇，把学习变成实践。')}<section class="panel about-panel"><div class="avatar large">C</div><div><h2>你好，我是 Chen。</h2><p class="muted">这里是我的个人主页，也是一片持续生长的数字花园。<br>用知识库连接经验，用博客记录思考，用项目验证想法。</p><a class="button secondary" href="/knowledge">从知识库开始 →</a></div></section><section class="panel account-panel"><h3>账户密码</h3>${ctx.user ? '<form data-password><label>当前密码<input type="password" name="currentPassword" autocomplete="current-password" required></label><label>新密码<input type="password" name="newPassword" minlength="12" maxlength="256" autocomplete="new-password" required></label><button class="ghost">修改并重新登录</button></form>' : '<p class="muted">当前以游客身份浏览。</p>'}</section>`;
  return layout({tools:'工具箱',projects:'项目',about:'关于'}[kind],content,{...ctx,active:kind,pageScripts:kind==='tools'?['/assets/tools.js']:[]});
}

export function errorPage(ctx, status, message) { return layout(String(status), `<section class="empty error-page"><div class="eyebrow">${status}</div><h1>${esc(message)}</h1><a class="button secondary" href="/">返回主页 →</a></section>`,ctx); }

// 知识库是私人数据底座：非管理员访问知识库栏或知识库文章时看到的「无权访问」页——
// 守门的小花园（挂锁轻摆、栅栏后嫩芽呼吸、星星眨眼），样式见 app.css 的 forbidden 区块。
export function forbidden(ctx) {
  const guest=!ctx.user;
  const sparkle=(cx,cy,r)=>{const w=Number((r*.22).toFixed(1));return `M${cx} ${cy-r}C${cx+w} ${cy-w} ${cx+w} ${cy-w} ${cx+r} ${cy}C${cx+w} ${cy+w} ${cx+w} ${cy+w} ${cx} ${cy+r}C${cx-w} ${cy+w} ${cx-w} ${cy+w} ${cx-r} ${cy}C${cx-w} ${cy-w} ${cx-w} ${cy-w} ${cx} ${cy-r}Z`;};
  const picket=(x,top,base,w)=>{const h=w/2;return `M${x-h} ${base}V${top+h}L${x} ${top}L${x+h} ${top+h}V${base}Z`;};
  return layout('无权访问',`<div class="page-topline"><a href="/">个人空间</a><span class="mono">PRIVATE · KNOWLEDGE BASE</span></div>
<section class="forbidden-page" aria-labelledby="forbidden-title"><div class="forbidden-art" aria-hidden="true"><div class="forbidden-scene"><svg viewBox="0 0 260 200" width="240" height="185" focusable="false"><ellipse class="forbidden-ground" cx="130" cy="164" rx="92" ry="9"/><g class="forbidden-sprout"><path class="forbidden-stem" d="M106 162V82"/><path class="forbidden-leaf" d="M106 86C106 74 114 68 124 68 124 78 116 84 106 86Z"/><path class="forbidden-leaf forbidden-leaf-b" d="M106 90C106 80 98 75 89 75 89 83 97 89 106 90Z"/></g><g class="forbidden-sprout forbidden-sprout-b"><path class="forbidden-stem forbidden-stem-b" d="M156 162V98"/><path class="forbidden-leaf" d="M156 100C156 92 162 88 169 88 169 95 163 99 156 100Z"/></g><path class="forbidden-spark forbidden-spark-c" d="${sparkle(130,44,6.5)}"/><g class="forbidden-fence"><rect class="forbidden-post" x="52.5" y="92" width="11" height="72" rx="4"/><rect class="forbidden-post" x="196.5" y="92" width="11" height="72" rx="4"/><rect class="forbidden-rail" x="48" y="106" width="164" height="6" rx="3"/><rect class="forbidden-rail" x="48" y="134" width="164" height="6" rx="3"/><path d="${picket(70,94,164,9)}"/><path d="${picket(94,94,164,9)}"/><path d="${picket(118,94,164,9)}"/><path d="${picket(142,94,164,9)}"/><path d="${picket(166,94,164,9)}"/><path d="${picket(190,94,164,9)}"/></g><g class="forbidden-lock"><path class="forbidden-shackle" d="M121 102v-9a9 9 0 0 1 18 0v9"/><rect x="112" y="102" width="36" height="30" rx="10"/><circle class="forbidden-eye" cx="124.5" cy="114.5" r="2.4"/><circle class="forbidden-eye" cx="135.5" cy="114.5" r="2.4"/><path class="forbidden-smile" d="M125 120Q130 123.5 135 120"/></g><path class="forbidden-spark forbidden-spark-a" d="${sparkle(46,58,10)}"/><path class="forbidden-spark forbidden-spark-b" d="${sparkle(212,66,8)}"/><circle class="forbidden-mote forbidden-mote-a" cx="36" cy="120" r="2.5"/><circle class="forbidden-mote forbidden-mote-b" cx="226" cy="116" r="2"/></svg></div></div>
<div class="eyebrow">403 · PRIVATE GARDEN</div>
<h1 id="forbidden-title">这一片小花园，<span class="reading-title-accent">只对主人开放</span><span class="accent">.</span></h1>
<p class="forbidden-text">知识库是 chen 的私人数据底座，只对主人开放。${guest?'想继续阅读，可以先登录，或回到公开的花园小径。':'博客与项目依然向你开放，欢迎继续逛逛。'}</p>
<div class="forbidden-actions">${guest?'<button type="button" class="button-primary" data-login-trigger>登录 ↗</button>':''}<a class="button-secondary" href="/">回到首页 →</a>${guest?'':'<a class="button-secondary" href="/blog">去逛博客 →</a>'}</div>
</section>`,{...ctx,active:'knowledge'});
}

export function workspace(ctx) {
  const mounts=ctx.store.apps(true).filter(a=>a.visible);
  return layout('私人工作台',`<section class="page-heading"><div class="eyebrow">PRIVATE · OWNER ONLY</div><h1>我的工作台<span class="accent">.</span></h1><p>仅管理员可访问。这些入口与公开数字花园分开。</p></section><div class="actions"><a class="button secondary" href="/admin#apps">管理挂载点 →</a><a class="button secondary" href="/admin#articles">文章与权限 →</a></div>${mounts.length ? `<div class="section-title"><h2>我的应用</h2></div><div class="app-grid">${mounts.map(a=>`<a class="app-card" href="${esc(a.href)}"><span class="app-symbol">↗</span><div><strong>${esc(a.label)}</strong><small>${esc(a.description)}</small><small>${a.audience === 'public' ? '同时对外展示' : '仅自己可见'}</small></div></a>`).join('')}</div>` : '<div class="empty"><h3>添加自己的应用挂载点</h3><p>在内容管理中添加，并将可见范围设为私人工作台。</p></div>'}`,{...ctx,privateView:true,active:'private'});
}

export function source(ctx) {
  const info = ctx.githubInfo?.() || { connected: false, config: { repository: '', ref: 'main', root: '', assetRoots: [], cacheSeconds: 30 } };
  const config = info.config;
  const original = `https://github.com/${config.repository}/tree/${encodeURIComponent(config.ref)}/${config.root.split('/').map(encodeURIComponent).join('/')}`;
  return layout('GitHub 内容源', `<section class="page-heading"><div class="eyebrow">GITHUB CONTENT SOURCE</div><h1>内容从 GitHub 生长<span class="accent">.</span></h1><p>按知识库目录整理展示内容，让合适的人看到合适的文章。</p></section><section class="panel"><h2>仓库与目录</h2><form data-github-config class="source-config"><label>仓库地址或 owner/repository<input name="repository" value="${esc(config.repository)}" required maxlength="300" placeholder="CHENSHISHEN/Obsidian-Knowledge"></label><label>分支或版本<input name="ref" value="${esc(config.ref)}" required maxlength="200"></label><label>知识库目录<input name="root" value="${esc(config.root)}" maxlength="1000" placeholder="Mybase/wiki"></label><label>附件目录（多个用逗号分隔）<input name="assetRoots" value="${esc(config.assetRoots.join(', '))}" placeholder="Mybase/assets"></label><label>附件缓存（秒）<input name="cacheSeconds" type="number" min="5" max="600" value="${config.cacheSeconds}" required></label><div><button class="button">${info.connected ? '保存内容源配置' : '连接并读取目录'} →</button></div></form><p class="muted">后端只读令牌：${info.tokenConfigured ? '已配置' : '未配置（公开仓库可以直接读取）'}。私有仓库需在服务器 <code>homepage/.env</code> 设置 <code>GITHUB_CONTENT_TOKEN</code> 后重建容器；令牌只需对该仓库授予 Contents 读取权限，不会发送给浏览器。</p>${syncStatus(info)}</section>
  <section class="panel"><h2>文章目录与权限</h2><p class="muted">在内容管理的“文章与权限”区域逐层展开知识库目录，选择文章或目录批量赋权。</p><a class="button secondary" href="/admin#articles">前往文章与权限 →</a>${info.connected ? `<a class="ghost" href="${esc(original)}" target="_blank" rel="noopener noreferrer">GitHub 原文 ↗</a>` : ''}${info.connected ? '<button class="ghost" data-github-refresh>同步知识库 ↻</button>' : ''}</section>`, { ...ctx, privateView: true, active: 'admin' });
}
