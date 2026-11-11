const token=document.querySelector('meta[name=csrf-token]').content;
const chosen=new Set();
let notes=[];
const count=()=>document.querySelector('[data-count]').textContent=`已选择 ${chosen.size} / ${notes.length} 篇`;
function element(tag,props={}){const node=document.createElement(tag);Object.assign(node,props);return node;}
async function load(){
  const response=await fetch('/api/catalog');const result=await response.json();if(!response.ok)throw new Error(result.error);
  notes=result.notes;result.selected.forEach(p=>chosen.add(p));
  const catalog=document.querySelector('[data-catalog]');
  for(const topic of [...new Set(notes.map(n=>n.topic))]){
    const group=element('section',{className:'publisher-group'});const label=element('label',{className:'check'});const all=element('input',{type:'checkbox'});label.append(all,document.createTextNode(topic));group.append(label);
    const groupNotes=notes.filter(n=>n.topic === topic);
    const updateGroup=()=>{all.checked=groupNotes.every(n=>chosen.has(n.source));all.indeterminate=!all.checked && groupNotes.some(n=>chosen.has(n.source));};
    for(const note of groupNotes){
      const row=element('div',{className:'publisher-file'});row.dataset.search=`${topic} ${note.title} ${note.source}`.toLocaleLowerCase();
      const item=element('label',{className:'check'});const check=element('input',{type:'checkbox',checked:chosen.has(note.source)});check.dataset.source=note.source;item.append(check,document.createTextNode(note.title+(note.warning ? ' ⚠' : '')));if(note.warning)item.title=note.warning;
      const preview=element('button',{className:'ghost',textContent:'预览'});preview.addEventListener('click',async()=>{try{const r=await fetch(`/api/preview?source=${encodeURIComponent(note.source)}`);const data=await r.json();if(!r.ok)throw new Error(data.error);document.querySelector('[data-preview]').textContent=`${note.source}\n\n${data.body}`;}catch(error){document.querySelector('[data-preview]').textContent=error.message;}});
      check.addEventListener('change',()=>{check.checked?chosen.add(note.source):chosen.delete(note.source);count();updateGroup();});row.append(item,preview);group.append(row);
    }
    all.addEventListener('change',()=>{for(const check of group.querySelectorAll('[data-source]')){check.checked=all.checked;all.checked?chosen.add(check.dataset.source):chosen.delete(check.dataset.source);}count();updateGroup();});
    updateGroup();catalog.append(group);
  }
  count();
}
load().catch(error=>document.querySelector('[data-count]').textContent=error.message);
document.querySelector('[data-catalog-filter]').addEventListener('input',event=>{const q=event.target.value.toLocaleLowerCase();document.querySelectorAll('.publisher-file').forEach(row=>row.hidden=!row.dataset.search.includes(q));});
document.querySelector('[data-clear]').addEventListener('click',()=>{chosen.clear();document.querySelectorAll('[data-catalog] input').forEach(input=>{input.checked=false;input.indeterminate=false;});count();});
document.querySelector('[data-export]').addEventListener('click',async event=>{
  const button=event.target;button.disabled=true;const log=document.querySelector('[data-log]');
  try{const response=await fetch('/api/export',{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':token},body:JSON.stringify({include:[...chosen]})});const result=await response.json();if(!response.ok)throw new Error(result.error);log.textContent=`已导出 ${result.articles} 篇文章、${result.assets} 个附件。\n版本：${result.version}\n${result.warnings.length ? '\n引用检查：\n'+result.warnings.map(w=>`${w.source} → ${w.target}：${w.reason}`).join('\n') : '\n引用检查通过。'}\n\n工作台会自动导入；新增文章请到管理后台设置发布与权限。`;}catch(error){log.textContent=error.message;}finally{button.disabled=false;}
});
