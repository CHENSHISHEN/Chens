let session;
async function api(url, method='GET', body) {
  if (method !== 'GET' && url !== '/api/login' && !session) session = await api('/api/session');
  const response = await fetch(url, { method, headers:{ ...(body ? {'Content-Type':'application/json'} : {}), ...(session?.csrf ? {'X-CSRF-Token':session.csrf} : {}) }, body:body ? JSON.stringify(body) : undefined });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || '请求失败，请重试');
  return result;
}
function toast(message) { const node=document.querySelector('#toast'); node.textContent=message; node.hidden=false; clearTimeout(toast.timer); toast.timer=setTimeout(()=>node.hidden=true,4000); }
function fields(form) {
  const data=Object.fromEntries(new FormData(form));
  for (const key of ['visible','published']) if (form.elements[key]) data[key]=form.elements[key].type === 'checkbox' ? form.elements[key].checked : data[key] === 'true';
  if ('position' in data) data.position=Number(data.position);
  return data;
}
function submit(form, handler) {
  form.addEventListener('submit',async event => {
    event.preventDefault();
    const button=form.querySelector('button'); button.disabled=true;
    try { await handler(fields(form)); } catch (error) { toast(error.message); const message=form.querySelector('.form-message'); if (message) message.textContent=error.message; } finally {button.disabled=false;}
  });
}
document.querySelectorAll('[data-login]').forEach(form=>submit(form,async data=> { await api('/api/login','POST',data); location.href=form.dataset.login==='reload'?location.href:'/'; }));
document.querySelectorAll('[data-update]').forEach(form=>submit(form,async data=> { await api(form.dataset.update,'PATCH',data); toast('已保存'); }));
document.querySelectorAll('[data-create]').forEach(form=>submit(form,async data=> { await api(form.dataset.create,'POST',data); location.reload(); }));
document.querySelectorAll('[data-password]').forEach(form=>submit(form,async data=> { await api('/api/account/password','POST',data); location.href='/login'; }));
document.querySelectorAll('[data-logout]').forEach(button=>button.addEventListener('click',async()=>{
  if(window.chenSourceTreeDirty?.()&&!confirm('文章选择或编辑尚未保存，退出会放弃这些更改。仍要退出吗？'))return;
  try{await api('/api/logout','POST',{});window.chenSourceTreeDiscard?.();location.href='/';}catch(error){toast(error.message);}
}));


// 工具箱（文本统计、JSON 格式化及模型工具面板）的交互已移到 /assets/tools.js，只随工具箱页面加载。


let followingSync = false;
// 与服务端 views.syncStatus 同一套文案：更新了几篇、是哪几篇、何时完成；没有变化时直说。
function syncMessage(job) {
  const node = document.querySelector('[data-sync-status]');
  if (!node) return;
  const recorded = job.state === 'succeeded' && Array.isArray(job.updatedNotes);
  const notes = recorded ? job.updatedNotes.slice(0, 20) : [];
  const count = recorded ? job.updatedNotes.length : job.total || 0; // 旧任务没有记录篇目，只按篇数说明
  const done = count ? `已同步，更新 ${count} 篇` : '已检查，源文件没有变化';
  const labels = { queued: '同步任务已排队', running: '正在同步知识库', succeeded: done, failed: '本次同步失败' };
  const progress = job.state === 'succeeded' || !(job.total > 0) ? '' : ` · ${job.completed || 0} / ${job.total}`;
  const time = job.state === 'succeeded' && job.finishedAt ? ' · ' + new Date(job.finishedAt).toLocaleTimeString('zh-CN', { hour12:false, timeZone:'Asia/Shanghai' }) : '';
  node.textContent = (labels[job.state] || '正在读取同步进度') + progress + time + (job.error ? ` · ${job.error}` : '');
  if (notes.length) {
    const list=document.createElement('span');list.className='sync-notes';list.append('：');
    notes.forEach((note,index) => {
      if (index) list.append('、');
      const link=document.createElement('a');link.href='/notes/'+encodeURIComponent(note.id);link.target='_blank';link.rel='noopener';link.textContent=note.title;
      list.append(link);
    });
    node.append(list);
  }
  node.dataset.state = job.state || '';
  node.dataset.jobId = String(job.id || '');
  node.classList.toggle('sync-failed', job.state === 'failed');
}
async function followSync(result) {
  if (followingSync) return;
  if (!result.job) {
    if (result.ok === false) throw new Error(result.error || '同步失败，请重试');
    location.reload();
    return;
  }
  followingSync = true;
  const buttons = [...document.querySelectorAll('[data-refresh],[data-github-refresh]')];
  buttons.forEach(button => button.disabled = true);
  try {
    let job = result.job;
    for (;;) {
      syncMessage(job);
      if (job.state === 'succeeded') {
        if(window.chenSourceTreeDirty?.()){const node=document.querySelector('[data-sync-status]');if(node)node.append(' · 当前文章选择或编辑已保留；请完成操作后重新加载目录。');return;}
        location.reload();return;
      }
      if (job.state === 'failed') throw new Error(job.error || '同步失败，请重试');
      if (!['queued', 'running'].includes(job.state)) return;
      await new Promise(resolve => setTimeout(resolve, 1200));
      const status = await api('/api/admin/status');
      if (!status.job) throw new Error('暂时无法读取同步进度，请刷新页面查看');
      job = status.job;
    }
  } finally {
    followingSync = false;
    buttons.forEach(button => button.disabled = false);
  }
}
function refresh(button, endpoint) {
  button?.addEventListener('click', async () => {
    button.disabled = true;
    try { await followSync(await api(endpoint, 'POST', {})); }
    catch (error) { toast(error.message); }
    finally { button.disabled = false; }
  });
}
refresh(document.querySelector('[data-refresh]'), '/api/admin/sync');
refresh(document.querySelector('[data-github-refresh]'), '/api/admin/github/refresh');
document.querySelectorAll('[data-github-config]').forEach(form => submit(form, async data => {
  await followSync(await api('/api/admin/github', 'POST', data));
}));
const activeSync = document.querySelector('[data-sync-status]');
if (activeSync && ['queued', 'running'].includes(activeSync.dataset.state)) {
  followSync({ job: { id: activeSync.dataset.jobId, state: activeSync.dataset.state } }).catch(error => toast(error.message));
}

// Preserve native navigation and its permission checks; show feedback while the next response arrives.
let navigationDeadline;
const navigationStatus=document.createElement('div');navigationStatus.id='navigation-status';navigationStatus.hidden=true;navigationStatus.setAttribute('role','status');navigationStatus.setAttribute('aria-live','polite');navigationStatus.textContent='正在打开页面…';document.body.append(navigationStatus);
function clearNavigation(){clearTimeout(navigationDeadline);delete document.documentElement.dataset.navigating;navigationStatus.hidden=true;}
document.addEventListener('click',event=>{
  if(event.defaultPrevented||event.button!==0||event.ctrlKey||event.metaKey||event.shiftKey||event.altKey)return;
  const link=event.target.closest?.('a[href]');if(!link||link.hasAttribute('download')||(link.target&&link.target!=='_self'))return;
  const target=new URL(link.href,location.href);
  if(target.origin!==location.origin||!/^https?:$/.test(target.protocol)||(target.pathname===location.pathname&&target.search===location.search))return;
  if(window.chenSourceTreeDirty?.())return; // beforeunload owns confirmation for unsaved selections.
  clearNavigation();document.documentElement.dataset.navigating='true';
  navigationStatus.hidden=false;
  navigationDeadline=setTimeout(clearNavigation,15000);
});
addEventListener('pageshow',clearNavigation);

// ===== Astro 风格外壳：主题切换、手机菜单、光标光晕、站内搜索 =====
const root=document.documentElement;
document.querySelector('#theme-btn')?.addEventListener('click',()=>{
  const next=root.dataset.theme==='light'?'dark':'light';
  root.dataset.theme=next;
  // 主题只是显示偏好，由服务端读取 Cookie 渲染，避免首屏闪烁；不含任何身份信息。
  document.cookie=`theme=${next}; Path=/; Max-Age=31536000; SameSite=Lax${location.protocol==='https:'?'; Secure':''}`;
  document.querySelector('meta[name=color-scheme]')?.setAttribute('content',next);
  document.querySelector('#theme-btn').setAttribute('aria-label',next==='dark'?'切换到浅色主题':'切换到深色主题');
});

const mobileToggle=document.querySelector('.mobile-menu-toggle');
const mobileMenu=document.getElementById('space-mobile-nav');
function setMobileMenu(open){
  if(!mobileToggle||!mobileMenu)return;
  mobileMenu.hidden=!open;
  mobileToggle.setAttribute('aria-expanded',String(open));
  mobileToggle.setAttribute('aria-label',open?'收起导航':'展开导航');
}
mobileToggle?.addEventListener('click',()=>setMobileMenu(mobileMenu.hidden));
mobileMenu?.addEventListener('keydown',event=>{if(event.key==='Escape'){setMobileMenu(false);mobileToggle.focus();}});

const glow=document.querySelector('.site-cursor-glow');
if(glow&&matchMedia('(hover:hover)').matches&&!matchMedia('(prefers-reduced-motion:reduce)').matches){
  let frame=0,x=0,y=0;
  addEventListener('pointermove',event=>{
    x=event.clientX;y=event.clientY;glow.classList.add('active');
    if(frame)return;
    frame=requestAnimationFrame(()=>{frame=0;glow.style.setProperty('--site-cx',x+'px');glow.style.setProperty('--site-cy',y+'px');});
  },{passive:true});
  document.addEventListener('pointerleave',()=>glow.classList.remove('active'));
}

const searchModal=document.querySelector('[data-search-modal]');
if(searchModal){
  const input=searchModal.querySelector('[data-search-input]');
  const list=searchModal.querySelector('[data-search-results]');
  const status=searchModal.querySelector('[data-search-status]');
  let timer,controller,opener,selected=-1;
  const links=()=>[...list.querySelectorAll('a')];
  function select(index){
    const all=links();
    all.forEach((link,i)=>link.setAttribute('aria-selected',String(i===index)));
    selected=all.length?(index+all.length)%all.length:-1;
    if(selected>=0){all[selected].setAttribute('aria-selected','true');all[selected].scrollIntoView({block:'nearest'});}
  }
  function openSearch(){
    if(!searchModal.hidden)return;
    opener=document.activeElement;searchModal.hidden=false;document.body.style.overflow='hidden';
    input.value='';list.replaceChildren();status.textContent='输入关键词开始搜索';selected=-1;input.focus();
  }
  function closeSearch(){
    if(searchModal.hidden)return;
    clearTimeout(timer);controller?.abort();searchModal.hidden=true;document.body.style.overflow='';
    opener?.focus?.();
  }
  async function run(query){
    controller?.abort();controller=new AbortController();
    try{
      status.textContent='搜索中…';
      const response=await fetch('/api/articles?q='+encodeURIComponent(query),{signal:controller.signal});
      if(!response.ok)throw new Error('搜索暂时不可用');
      const items=(await response.json()).slice(0,8);
      list.replaceChildren(...items.map(item=>{
        const li=document.createElement('li'),a=document.createElement('a'),title=document.createElement('strong'),meta=document.createElement('small'),topic=document.createElement('span');
        a.href='/notes/'+encodeURIComponent(item.id);title.textContent=item.title;
        topic.className='search-topic';topic.textContent=item.topic;
        meta.append(topic,document.createTextNode(item.summary||''));
        a.append(title,meta);li.append(a);return li;
      }));
      status.textContent=items.length?`找到 ${items.length} 篇相关文章`:'没有找到相关文章，换个关键词试试';
      select(items.length?0:-1);
    }catch(error){if(error.name!=='AbortError')status.textContent=error.message||'搜索失败，请重试';}
  }
  document.querySelectorAll('[data-search-trigger]').forEach(button=>button.addEventListener('click',openSearch));
  searchModal.addEventListener('click',event=>{if(event.target===searchModal)closeSearch();});
  input.addEventListener('input',()=>{
    clearTimeout(timer);const query=input.value.trim();
    if(!query){controller?.abort();list.replaceChildren();status.textContent='输入关键词开始搜索';return;}
    timer=setTimeout(()=>run(query),180);
  });
  document.addEventListener('keydown',event=>{
    const typing=/^(INPUT|TEXTAREA|SELECT)$/.test(event.target?.tagName)||event.target?.isContentEditable;
    if((event.metaKey||event.ctrlKey)&&event.key.toLowerCase()==='k'){event.preventDefault();searchModal.hidden?openSearch():closeSearch();return;}
    if(event.key==='/'&&!typing&&searchModal.hidden){event.preventDefault();openSearch();return;}
    if(searchModal.hidden)return;
    if(event.key==='Escape'){event.preventDefault();closeSearch();}
    else if(event.key==='ArrowDown'){event.preventDefault();select(selected+1);}
    else if(event.key==='ArrowUp'){event.preventDefault();select(selected-1);}
    else if(event.key==='Enter'&&event.target===input){
      event.preventDefault();
      const target=links()[selected]||links()[0];
      if(target)location.href=target.href;
    }
  });
}

// ===== 登录浮窗：在当前页弹出，不跳转；点浮窗外的区域或按 ESC 收起，继续以游客身份浏览 =====
const loginModal=document.querySelector('[data-login-modal]');
if(loginModal){
  const loginForm=loginModal.querySelector('[data-login]');
  const loginInput=loginModal.querySelector('input[name=username]');
  let loginOpener;
  function openLogin(){
    if(!loginModal.hidden)return;
    if(mobileMenu&&!mobileMenu.hidden)setMobileMenu(false); // 手机菜单里点登录：先收起菜单再开浮窗
    loginOpener=document.activeElement;
    loginModal.hidden=false;document.body.style.overflow='hidden';
    loginForm.querySelector('.form-message').textContent='';
    loginInput.focus();
  }
  function closeLogin(){
    if(loginModal.hidden)return;
    loginModal.hidden=true;document.body.style.overflow='';
    loginOpener?.focus?.();
  }
  document.querySelectorAll('[data-login-trigger]').forEach(button=>button.addEventListener('click',openLogin));
  loginModal.addEventListener('click',event=>{if(event.target===loginModal)closeLogin();});
  loginModal.querySelectorAll('[data-login-close]').forEach(button=>button.addEventListener('click',closeLogin));
  document.addEventListener('keydown',event=>{
    if(loginModal.hidden)return;
    if(event.key==='Escape'){event.preventDefault();closeLogin();}
  });
}

// ===== 文章大纲：滚动时高亮当前小节（锚点 id 由服务端渲染，与正文标题一致） =====
const readingToc=document.querySelector('[data-reading-toc]');
if(readingToc){
  // 窄屏默认收起顶部折叠块，宽屏常开（粘性侧栏）；宽屏的表头只是一行小字，点击与键盘都不当开关用
  const tocMedia=matchMedia('(min-width:1360px)');
  const syncTocOpen=()=>{readingToc.open=tocMedia.matches;readingToc.querySelector('summary').tabIndex=tocMedia.matches?-1:0;};
  syncTocOpen();
  tocMedia.addEventListener?.('change',syncTocOpen);
  const tocLinks=new Map();
  for(const link of readingToc.querySelectorAll('.toc-list a[href^="#"]')){
    const raw=link.getAttribute('href').slice(1);
    let id=raw;try{id=decodeURIComponent(raw);}catch{}
    tocLinks.set(id,link);
    // 手机上点某一节：先收起再跳，落点按收起后的布局计算，正文不会被展开的目录顶下去
    link.addEventListener('click',()=>{
      if(tocMedia.matches)return;
      const target=id?document.getElementById(id):null;
      readingToc.open=false;
      if(target)target.scrollIntoView();
    });
  }
  // 只认文章自己的标题：文内嵌入（.embed）里的标题不参与高亮
  const headings=[...document.querySelectorAll('.prose > h2[id], .prose > h3[id]')].filter(heading=>tocLinks.has(heading.id));
  if(headings.length){
    let current,pending=false;
    const setCurrent=id=>{
      if(current===id)return;current=id;
      for(const [headingId,link] of tocLinks)link.classList.toggle('toc-current',headingId===id);
      // 粘性侧栏里让当前项保持可见；顶部折叠块不因此滚动页面
      if(id&&tocMedia.matches)tocLinks.get(id)?.scrollIntoView({block:'nearest'});
    };
    const update=()=>{
      pending=false;
      // 读到文章末尾时最后一节就是当前小节（短文章里末尾标题到不了视口上部）
      if(innerHeight+scrollY>=document.documentElement.scrollHeight-2)return setCurrent(headings.at(-1).id);
      // 否则取顶线（固定页头之下）最近的小节；文章顶部不高亮
      let last='';
      for(const heading of headings){if(heading.getBoundingClientRect().top<=110)last=heading.id;else break;}
      setCurrent(last);
    };
    const schedule=()=>{if(!pending){pending=true;requestAnimationFrame(update);}};
    addEventListener('scroll',schedule,{passive:true});
    addEventListener('resize',schedule);
    update();
  }
}

// ===== 文章代码块复制按钮：由前端注入（服务端输出与 CSP 保持不变） =====
const prose=document.querySelector('.prose');
if(prose)for(const pre of prose.querySelectorAll('pre')){
  const box=document.createElement('div');box.className='code-block';
  pre.before(box);box.append(pre);
  const copy=document.createElement('button');copy.type='button';copy.className='code-copy';copy.setAttribute('aria-label','复制代码');copy.textContent='复制';
  box.append(copy);
}
document.addEventListener('click',async event=>{
  const button=event.target.closest?.('.code-copy');if(!button)return;
  const code=button.parentElement.querySelector('code');
  try{
    await navigator.clipboard.writeText(code.textContent);
    button.textContent='已复制';button.dataset.copied='';toast('已复制');
    clearTimeout(button.copiedTimer);
    button.copiedTimer=setTimeout(()=>{button.textContent='复制';delete button.dataset.copied;},1600);
  }catch{toast('复制失败，请手动选中代码后复制');}
});
