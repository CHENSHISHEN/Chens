(() => {
  const host=document.querySelector('[data-permission-tree]');
  if(!host)return;
  const list=host.querySelector('[data-tree-nodes]'),bulk=host.querySelector('[data-tree-bulk]');
  const save=host.querySelector('[data-tree-save]'),revert=host.querySelector('[data-tree-revert]'),reload=host.querySelector('[data-tree-reload]');
  const status=host.querySelector('[data-tree-status]'),counter=host.querySelector('[data-tree-pending]');
  const search=document.querySelector('#articles .admin-search');
  let snapshot,busy=false,serial=0,guard=false,query=host.dataset.query||'';
  let notes=new Map(),selected=new Set(),dirty=new Set(),directories=new Map(),files=new Map(),visibleIds=new Set();
  const labels={admin:'仅管理员',members:'登录可见',public:'所有人'};
  const node=(tag,className,text)=>{
    const el=document.createElement(tag);if(className)el.className=className;if(text!==undefined)el.textContent=text;return el;
  };
  const message=(text,error=false)=>{status.textContent=text;status.classList.toggle('source-tree-error',error);};
  const warn=event=>{event.preventDefault();event.returnValue='';};
  window.chenSourceTreeDirty=()=>selected.size>0||dirty.size>0;
  window.chenSourceTreeDiscard=()=>{selected.clear();dirty.clear();update();};
  function update(){
    for(const [dir,view] of directories){
      const count=dir.ids.reduce((n,id)=>n+Number(selected.has(id)),0);
      view.checkbox.checked=dir.ids.length>0&&count===dir.ids.length;
      view.checkbox.indeterminate=count>0&&count<dir.ids.length;
      view.checkbox.disabled=busy||!dir.ids.length;
      view.count.textContent='已选 '+count+' / '+dir.ids.length+' 篇';
    }
    for(const [id,view] of files){
      view.checkbox.checked=selected.has(id);view.checkbox.disabled=busy;
      for(const field of view.form.elements)field.disabled=busy||(field.name==='published'&&!notes.get(id).ready);
      view.form.dataset.dirty=String(dirty.has(id));
    }
    for(const field of bulk.elements)field.disabled=busy;
    save.disabled=busy||!selected.size;
    revert.disabled=busy||(!selected.size&&!dirty.size);reload.disabled=busy;
    reload.textContent=selected.size||dirty.size?'放弃选择与编辑并重新加载':'重新加载目录';
    const hidden=[...selected].filter(id=>!visibleIds.has(id)).length;
    counter.textContent='已选 '+selected.size+' 篇 / 共 '+notes.size+' 篇'+(hidden?' · '+hidden+' 篇不在当前筛选内':'')+(dirty.size?' · '+dirty.size+' 篇有未保存编辑':'');
    host.setAttribute('aria-busy',String(busy));
    const unsaved=window.chenSourceTreeDirty();host.dataset.dirty=String(unsaved);
    if(unsaved&&!guard){addEventListener('beforeunload',warn);guard=true;}
    else if(!unsaved&&guard){removeEventListener('beforeunload',warn);guard=false;}
  }
  function optionSelect(name,values,value){
    const el=node('select');el.name=name;
    for(const [key,label] of values){const option=node('option','',label);option.value=key;el.append(option);}
    el.value=value;return el;
  }
  function fieldLabel(text,field){const label=node('label');label.append(node('span','sr-only',text),field);return label;}
  function refreshFields(id){
    const view=files.get(id);if(!view)return;
    const note=notes.get(id);
    for(const key of ['published','access','kind','position']){const field=view.form.elements.namedItem(key);if(key==='published')field.checked=Boolean(note[key]);else field.value=String(note[key]);}
  }
  function renderFile(note){
    const row=node('li','source-file permission-file');row.dataset.fileId=note.id;
    const line=node('div','permission-file-heading'),label=node('label','source-file-label');
    const checkbox=node('input');checkbox.type='checkbox';checkbox.dataset.fileSelect=note.id;checkbox.setAttribute('aria-label','选择文章 '+note.title);
    checkbox.addEventListener('change',()=>{if(checkbox.checked)selected.add(note.id);else selected.delete(note.id);update();});
    const copy=node('span','source-file-copy');copy.append(node('span','source-file-name',note.path.split('/').at(-1)));
    if(note.title!==note.path.split('/').at(-1)?.replace(/\.md$/i,''))copy.append(node('small','',note.title));
    label.append(checkbox,copy);line.append(label);
    const preview=node('a','permission-preview','预览 ↗');preview.href='/notes/'+encodeURIComponent(note.id);preview.target='_blank';preview.rel='noopener noreferrer';line.append(preview);const original=node('a','permission-preview','原文 ↗');original.href='https://github.com/'+snapshot.repository+'/blob/'+encodeURIComponent(snapshot.ref)+'/'+note.path.split('/').map(encodeURIComponent).join('/');original.target='_blank';original.rel='noopener noreferrer';line.append(original);row.append(line);
    const form=node('form','permission-file-form');form.dataset.permissionId=note.id;form.setAttribute('aria-label',note.title+'的设置');
    const published=node('input');published.type='checkbox';published.name='published';published.checked=Boolean(note.published);
    const publishedLabel=node('label','check');publishedLabel.append(published,document.createTextNode('展示'));
    const access=optionSelect('access',[['admin',labels.admin],['members',labels.members],['public',labels.public]],note.access);
    const kind=optionSelect('kind',[['knowledge','知识库'],['blog','博客']],note.kind);
    const position=node('input','order');position.name='position';position.type='number';position.value=note.position;position.required=true;
    const button=node('button','ghost','保存此篇');button.type='submit';
    form.append(publishedLabel,fieldLabel('访问范围',access),fieldLabel('栏目',kind),fieldLabel('排序',position),button);
    const markDirty=()=>{dirty.add(note.id);update();};
    form.addEventListener('input',markDirty);form.addEventListener('change',markDirty);
    form.addEventListener('submit',event=>{
      event.preventDefault();
      const change={id:note.id,published:published.checked,access:access.value,kind:kind.value,position:Number(position.value)};
      void persist([change],false);
    });
    if(!note.ready)row.append(node('small','muted','正文同步中：可设置访问范围，完成同步后才能展示。'));
    row.append(form);files.set(note.id,{checkbox,form});return row;
  }
  function renderDirectory(dir,expanded=false){
    const row=node('li','source-directory');row.dataset.directoryPath=dir.path;
    const heading=node('div','source-branch-heading'),label=node('label','source-directory-select-label');
    const checkbox=node('input');checkbox.type='checkbox';checkbox.dataset.directorySelect=dir.path;checkbox.setAttribute('aria-label','选择目录 '+dir.name+' 的全部文章');
    checkbox.addEventListener('change',()=>{for(const id of dir.ids){if(checkbox.checked)selected.add(id);else selected.delete(id);}update();});
    label.append(checkbox);
    const toggle=node('button','source-directory-toggle');toggle.type='button';toggle.dataset.directoryToggle=dir.path;
    const indicator=node('span','source-directory-indicator','▸');indicator.setAttribute('aria-hidden','true');toggle.append(indicator,node('span','',dir.name));
    const count=node('span','source-directory-count'),children=node('ul','source-tree-list source-tree-children');children.id='permission-children-'+(++serial);children.hidden=true;
    toggle.setAttribute('aria-controls',children.id);toggle.setAttribute('aria-expanded','false');
    heading.append(label,toggle,count);row.append(heading,children);directories.set(dir,{checkbox,count});
    let entries,rendered=0;
    function next(){
      children.querySelector(':scope > [data-tree-more]')?.remove();
      entries||=[...dir.children.values()].sort((a,b)=>a.name.localeCompare(b.name,'zh-CN')).map(value=>({dir:value})).concat(dir.notes.map(value=>({note:value})));
      const end=Math.min(rendered+50,entries.length);
      for(;rendered<end;rendered++){const entry=entries[rendered];children.append(entry.dir?renderDirectory(entry.dir):renderFile(entry.note));}
      if(rendered<entries.length){const more=node('li','source-tree-more');more.dataset.treeMore='';const button=node('button','ghost','继续显示（剩余 '+(entries.length-rendered)+' 项）');button.type='button';button.addEventListener('click',next);more.append(button);children.append(more);}
      update();
    }
    function expand(value){if(value&&!entries)next();children.hidden=!value;toggle.setAttribute('aria-expanded',String(value));indicator.textContent=value?'▾':'▸';}
    toggle.addEventListener('click',()=>expand(children.hidden));if(expanded)expand(true);return row;
  }
  function render(){
    const directory=(path,name)=>({path,name,children:new Map(),notes:[],ids:[]});
    const root=directory(snapshot.root,snapshot.root.split('/').filter(Boolean).at(-1)||'仓库根目录');
    visibleIds=new Set();const needle=query.toLocaleLowerCase();
    for(const note of notes.values()){
      if(needle&&!(note.title+'\n'+note.path).toLocaleLowerCase().includes(needle))continue;
      visibleIds.add(note.id);
      const relative=snapshot.root?note.path.slice(snapshot.root.length+1):note.path;
      const parts=relative.split('/');parts.pop();let current=root;const ancestors=[root];
      for(const part of parts){if(!current.children.has(part))current.children.set(part,directory((current.path?current.path+'/':'')+part,part));current=current.children.get(part);ancestors.push(current);}
      current.notes.push(note);for(const parent of ancestors)parent.ids.push(note.id);
    }
    directories=new Map();files=new Map();list.replaceChildren(renderDirectory(root,true));update();
    if(!visibleIds.size)message(query?'没有匹配的文章，请更换筛选条件。':'当前知识库没有文章。');
  }
  async function load(){
    busy=true;update();message('正在加载文章目录…');
    try{snapshot=await api('/api/admin/source/tree');notes=new Map(snapshot.notes.map(note=>[note.id,note]));selected.clear();dirty.clear();render();message('勾选文章或目录后，在上方设置访问范围并应用；也可逐篇编辑。筛选后的目录勾选仅选择匹配文章。');}
    catch(error){message(error.message||'目录加载失败，请重试。',true);}
    finally{busy=false;update();}
  }
  async function persist(changes,isBulk){
    if(busy||!snapshot||!changes.length)return;
    if(changes.some(change=>change.published&&!notes.get(change.id).ready)){message('所选文章包含尚未同步完成的正文，请保持原展示状态或等待同步后再展示。',true);return;}
    busy=true;update();message('正在保存文章设置…');
    try{
      const result=await api('/api/admin/source/permissions','PATCH',{sourceKey:snapshot.sourceKey,version:snapshot.version,changes});
      snapshot.version=result.version;
      for(const change of changes){
        const {id,...values}=change;Object.assign(notes.get(id),values);if('published' in values)notes.get(id).published=Number(values.published);
        dirty.delete(id);selected.delete(id);refreshFields(id);
      }
      if(isBulk)bulk.reset();
      message('已保存 '+result.changed+' 篇文章设置。');toast('文章权限已保存');
    }catch(error){message((error.message||'保存失败')+'。当前选择和编辑已保留；如目录或权限已变化，请重新加载后再保存。',true);}
    finally{busy=false;update();}
  }
  bulk.addEventListener('submit',event=>{
    event.preventDefault();if(!selected.size||busy)return;
    if(dirty.size){message('请先保存或撤销单篇编辑，再批量应用设置。',true);return;}
    const values={};for(const key of ['access','kind'])if(bulk.elements.namedItem(key).value)values[key]=bulk.elements.namedItem(key).value;
    if(bulk.elements.namedItem('published').value)values.published=bulk.elements.namedItem('published').value==='true';
    if(!Object.keys(values).length){message('请先选择要更改的访问范围、展示状态或栏目。',true);return;}
    void persist([...selected].map(id=>({id,...values})),true);
  });
  revert.addEventListener('click',()=>{selected.clear();dirty.clear();for(const id of files.keys())refreshFields(id);bulk.reset();update();message('已撤销选择和未保存的文章编辑。');});
  reload.addEventListener('click',load);
  search?.addEventListener('submit',event=>{
    event.preventDefault();
    if(dirty.size){message('请先保存或撤销单篇编辑，再筛选目录。',true);return;}
    query=search.elements.namedItem('q').value.trim();if(!snapshot)return;
    const url=new URL(location.href);url.searchParams.delete('page');if(query)url.searchParams.set('q',query);else url.searchParams.delete('q');url.hash='articles';history.replaceState(null,'',url);render();
    if(visibleIds.size)message('找到 '+visibleIds.size+' 篇文章。目录复选框仅选择当前匹配文章；已有选择会保留。');
  });
  void load();
})();
