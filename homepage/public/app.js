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
document.querySelectorAll('[data-login]').forEach(form=>submit(form,async data=> { await api('/api/login','POST',data); location.href='/'; }));
document.querySelectorAll('[data-update]').forEach(form=>submit(form,async data=> { await api(form.dataset.update,'PATCH',data); toast('已保存'); }));
document.querySelectorAll('[data-create]').forEach(form=>submit(form,async data=> { await api(form.dataset.create,'POST',data); location.reload(); }));
document.querySelectorAll('[data-password]').forEach(form=>submit(form,async data=> { await api('/api/account/password','POST',data); location.href='/login'; }));
document.querySelector('[data-logout]')?.addEventListener('click',async()=>{try{await api('/api/logout','POST',{});location.href='/';}catch(error){toast(error.message);}});
document.querySelector('[data-refresh]')?.addEventListener('click',async()=>{try{const result=await api('/api/admin/sync','POST',{});if(!result.ok)throw new Error(result.error);location.reload();}catch(error){toast(error.message);}});
document.querySelector('[data-filter]')?.addEventListener('input',event=>{document.querySelectorAll('.article-row').forEach(row=>row.hidden=!row.querySelector('.row-info').textContent.toLocaleLowerCase().includes(event.target.value.toLocaleLowerCase()));});
document.querySelector('[data-text-tool]')?.addEventListener('input',event=> {
  const value=event.target.value;
  document.querySelector('[data-char-count]').textContent=[...value].length;
  document.querySelector('[data-word-count]').textContent=[...new Intl.Segmenter('zh-CN',{granularity:'word'}).segment(value)].filter(s=>s.isWordLike).length;
  document.querySelector('[data-line-count]').textContent=value ? value.split('\n').length : 0;
});
document.querySelector('[data-format-json]')?.addEventListener('click',()=> {
  const input=document.querySelector('[data-json-tool]'); const message=document.querySelector('[data-json-message]');
  try{input.value=JSON.stringify(JSON.parse(input.value),null,2);message.textContent='格式正确，已整理。';}catch{message.textContent='JSON 格式有误，请检查引号、逗号和括号。';}
});

document.querySelectorAll('[data-github-config]').forEach(form=>submit(form,async data=>{await api('/api/admin/github','POST',data);location.reload();}));
document.querySelector('[data-github-refresh]')?.addEventListener('click',async()=>{try{await api('/api/admin/github/refresh','POST',{});location.reload();}catch(error){toast(error.message);}});
