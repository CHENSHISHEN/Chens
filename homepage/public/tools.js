// 工具箱页面脚本：图标墙的就地打开、hash 地址、四个工具面板的交互。
// 分类与工具的结构由服务端渲染（src/views.mjs 的 TOOL_CATEGORIES/TOOL_ITEMS 是唯一数据源），这里只读 DOM 驱动行为；
// 词库、建表、PDManer 的计算逻辑在 /assets/model-tools/*.mjs，只在真正用到时才加载（1MB 的表格解析库在选中文件后才会进入）。
(() => {
  const root = document.querySelector('[data-tools-root]');
  if (!root) return;

  const wall = root.querySelector('[data-tools-wall]');
  const stage = root.querySelector('[data-tools-stage]');
  const chips = [...root.querySelectorAll('[data-cat-chip]')];
  const groups = [...root.querySelectorAll('[data-cat-group]')];
  const tiles = [...root.querySelectorAll('[data-tool-tile]')];
  const panels = [...root.querySelectorAll('[data-tool-panel]')];
  const stageIcon = stage.querySelector('[data-stage-icon]');
  const stageTitle = stage.querySelector('[data-stage-title]');
  const stageDesc = stage.querySelector('[data-stage-desc]');
  const stageCat = stage.querySelector('[data-stage-cat]');
  const backBtn = stage.querySelector('[data-tools-back]');

  // 工具与分类的展示信息全部来自服务端渲染的 DOM（瓦片和分组标题），不在脚本里再维护一份。
  const catNames = Object.fromEntries(groups.map(group => [group.dataset.catGroup, group.querySelector('h2').textContent]));
  const tools = Object.fromEntries(tiles.map(tile => [tile.dataset.toolTile, {
    name: tile.querySelector('strong').textContent,
    desc: tile.querySelector('small').textContent,
    color: tile.dataset.color,
    cat: tile.closest('[data-cat-group]').dataset.catGroup,
    icon: tile.querySelector('.tools-tile-icon').innerHTML,
  }]));

  let current = { tool: '', cat: '' };
  // 本次页面加载的标识：history.state 里带同一个标识的记录，才认作「这次从图标墙点开的」。
  // 刷新或从别处用 #tool=… 进来时标识对不上，返回按钮就走「补一条墙记录」的老路。
  const session = Math.random().toString(36).slice(2);
  let pendingTile = null; // history.back() 回墙后要聚焦的瓦片（popstate 是异步的，先记下）
  let backBusy = false; // history.back() 已发出、还没回到墙：这期间忽略返回按钮的点击，否则会多退一步

  // 地址方案：/tools 本体是图标墙；#cat=模型 分类筛选；#tool=xxx 打开工具（保持 no-JS 也能看到全部面板）。
  // hash 从不发给服务端，所以任何深链接拿到的 HTML 都完整包含墙和四个面板；刷新、前进、后退都由 hashchange/popstate 恢复。
  function parseHash() {
    const params = new URLSearchParams(location.hash.startsWith('#') ? location.hash.slice(1) : '');
    const tool = params.get('tool');
    const cat = params.get('cat');
    return {
      tool: panels.some(panel => panel.dataset.toolPanel === tool) ? tool : '',
      cat: chips.some(chip => chip.dataset.catChip === cat) ? cat : '',
    };
  }
  function hrefFor(state) {
    const params = new URLSearchParams();
    if (state.cat) params.set('cat', state.cat);
    if (state.tool) params.set('tool', state.tool);
    const query = params.toString();
    return query ? '#' + query : '';
  }
  function apply(state, focus) {
    backBusy = false; // 已经回到图标墙或重新进入工具，返回按钮恢复可点
    const cat = state.cat || 'all';
    for (const chip of chips) chip.setAttribute('aria-pressed', String(chip.dataset.catChip === cat));
    for (const group of groups) group.hidden = cat !== 'all' && group.dataset.catGroup !== cat;
    if (state.tool) {
      const tool = tools[state.tool];
      wall.hidden = true;
      stage.hidden = false;
      for (const panel of panels) panel.hidden = panel.dataset.toolPanel !== state.tool;
      stageIcon.innerHTML = tool.icon;
      stageIcon.className = 'tools-tile-icon tools-icon-sm tint-' + tool.color;
      stageTitle.textContent = tool.name;
      stageDesc.textContent = tool.desc;
      stageCat.textContent = catNames[tool.cat];
      if (focus === 'title') stageTitle.focus();
    } else {
      stage.hidden = true;
      wall.hidden = false;
    }
  }
  function navigate(state, focus) {
    current = state;
    apply(state, focus); // 立即生效（pushState 不触发 hashchange，不能等事件）
    const target = hrefFor(state);
    if ((location.hash || '') === target) return;
    if (target) history.pushState({ toolsFrom: session, tile: state.tool || null }, '', target);
    else history.pushState(null, '', location.pathname + location.search);
  }
  function syncFromLocation() {
    current = parseHash();
    apply(current);
    if (!current.tool && pendingTile) { pendingTile.focus(); pendingTile = null; }
  }
  addEventListener('hashchange', syncFromLocation);
  addEventListener('popstate', syncFromLocation);
  for (const chip of chips) chip.addEventListener('click', () => navigate({ tool: '', cat: chip.dataset.catChip }));
  for (const tile of tiles) tile.addEventListener('click', () => {
    navigate({ tool: tile.dataset.toolTile, cat: current.cat }, 'title');
  });
  backBtn.addEventListener('click', () => {
    if (backBusy) return;
    if (history.state?.toolsFrom === session) {
      // 这条工具记录是本页从墙里点开的：直接退回墙上那条记录（不新增历史），浏览器后退就能离开工具箱页。
      pendingTile = tiles.find(tile => tile.dataset.toolTile === history.state.tile) || null;
      backBusy = true;
      history.back();
    } else {
      // 深链接或刷新后的工具页没有可退回的墙，补一条墙记录（浏览器后退仍回到工具）；焦点放到这个工具的图标上。
      const tool = current.tool;
      navigate({ tool: '', cat: current.cat });
      tiles.find(tile => tile.dataset.toolTile === tool)?.focus();
    }
  });
  current = parseHash();
  apply(current, current.tool ? 'title' : undefined);

  // ===== 文本统计 =====
  const textTool = root.querySelector('[data-text-tool]');
  textTool?.addEventListener('input', event => {
    const value = event.target.value;
    root.querySelector('[data-char-count]').textContent = [...value].length;
    root.querySelector('[data-word-count]').textContent = [...new Intl.Segmenter('zh-CN', { granularity: 'word' }).segment(value)].filter(s => s.isWordLike).length;
    root.querySelector('[data-line-count]').textContent = value ? value.split('\n').length : 0;
  });

  // ===== JSON 格式化 =====
  root.querySelector('[data-format-json]')?.addEventListener('click', () => {
    const input = root.querySelector('[data-json-tool]');
    const message = root.querySelector('[data-json-message]');
    try { input.value = JSON.stringify(JSON.parse(input.value), null, 2); message.textContent = '格式正确，已整理。'; }
    catch { message.textContent = 'JSON 格式有误，请检查引号、逗号和括号。'; }
  });

  function setMessage(node, text, ok = false) {
    node.textContent = text;
    node.toggleAttribute('data-error', Boolean(text) && !ok);
  }
  async function copyText(text) {
    try { await navigator.clipboard.writeText(text); toast('已复制'); }
    catch { toast('复制失败，请手动选中内容后复制'); }
  }
  function downloadBlob(blob, fileName) {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = fileName;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }

  // ===== 字段标准化：词库文件 → 生成器；字段清单 → 结果表 =====
  const fieldDictInput = root.querySelector('[data-field-dict]');
  const fieldPick = root.querySelector('[data-field-pick]');
  const fieldMeta = root.querySelector('[data-field-meta]');
  const fieldMessage = root.querySelector('[data-field-message]');
  const fieldNames = root.querySelector('[data-field-names]');
  const fieldGenerate = root.querySelector('[data-field-generate]');
  const fieldClear = root.querySelector('[data-field-clear]');
  const fieldCopy = root.querySelector('[data-field-copy]');
  const fieldDownload = root.querySelector('[data-field-download]');
  const fieldCount = root.querySelector('[data-field-count]');
  const fieldBody = root.querySelector('[data-field-table] tbody');
  let generator = null;
  let fieldResults = [];
  // 表格的每一列先用字符串算好再渲染，复制用的也是同一份 —— 表格显示什么，复制的就是什么。
  const fieldRowsTexts = results => results.map(result => [
    result.sourceName,
    result.matchType === '常用词整词命中' ? '✓ 命中' : '✗ 未命中',
    result.matchType === '词根拆分' ? result.segments.map(segment => segment.english).join(' · ') : result.matchType === '常用词整词命中' ? '—（整词）' : '—',
    result.recommendedEn,
    result.recommendedUpper,
  ]);
  function renderFieldRows(results) {
    const rows = fieldRowsTexts(results);
    fieldBody.replaceChildren(...rows.map(cells => {
      const tr = document.createElement('tr');
      cells.forEach((cell, index) => {
        const td = document.createElement('td');
        td.textContent = cell;
        td.className = index === 1 ? (cell.startsWith('✓') ? 'hit' : 'miss') : index >= 2 ? 'mono' : '';
        tr.append(td);
      });
      return tr;
    }));
    return rows;
  }
  fieldPick.addEventListener('click', () => fieldDictInput.click());
  fieldDictInput.addEventListener('change', async () => {
    const file = fieldDictInput.files?.[0];
    fieldDictInput.value = '';
    if (!file) return;
    fieldPick.disabled = true;
    fieldPick.textContent = '正在读取词库…';
    setMessage(fieldMessage, '');
    try {
      const { generatorFromWorkbook } = await import('/assets/model-tools/workbook.mjs');
      generator = await generatorFromWorkbook(await file.arrayBuffer());
      fieldMeta.textContent = `${file.name} · ${generator.common.size.toLocaleString('zh-CN')} 词条`;
    } catch (error) {
      generator = null;
      fieldMeta.textContent = '未选择文件';
      setMessage(fieldMessage, error.message || '词库文件读取失败，请换一个文件试试。');
    } finally {
      fieldPick.disabled = false;
      fieldPick.textContent = '选择词库文件';
    }
  });
  fieldGenerate.addEventListener('click', async () => {
    setMessage(fieldMessage, '');
    if (!generator) { setMessage(fieldMessage, '请先选择词库文件，再生成字段名。'); return; }
    const names = (await import('/assets/model-tools/field-names.mjs')).namesFromText(fieldNames.value);
    if (!names.length) { setMessage(fieldMessage, '请输入至少一个字段名，每行一个。'); return; }
    fieldResults = generator.generateMany(names);
    renderFieldRows(fieldResults);
    fieldCount.textContent = String(fieldResults.length);
    fieldCopy.disabled = false;
    fieldDownload.disabled = false;
  });
  fieldClear.addEventListener('click', () => {
    fieldNames.value = '';
    fieldResults = [];
    fieldBody.replaceChildren();
    fieldCount.textContent = '0';
    fieldCopy.disabled = true;
    fieldDownload.disabled = true;
    setMessage(fieldMessage, '');
  });
  fieldCopy.addEventListener('click', async () => {
    const rows = fieldRowsTexts(fieldResults);
    const head = [...root.querySelectorAll('[data-field-table] th')].map(node => node.textContent);
    const lines = [head, ...rows].map(line => line.join('\t'));
    await copyText(lines.join('\n'));
  });
  fieldDownload.addEventListener('click', async () => {
    const { resultsToCsv } = await import('/assets/model-tools/field-names.mjs');
    downloadBlob(new Blob(['\uFEFF' + resultsToCsv(fieldResults)], { type: 'text/csv;charset=utf-8' }), '字段名标准化结果.csv');
  });

  // ===== 模型字典：建表语句 → 字段清单 → PDManer =====
  const dictSql = root.querySelector('[data-dict-sql]');
  const dictConvert = root.querySelector('[data-dict-convert]');
  const dictClear = root.querySelector('[data-dict-clear]');
  const dictMessage = root.querySelector('[data-dict-message]');
  const dictCount = root.querySelector('[data-dict-count]');
  const dictBody = root.querySelector('[data-dict-table] tbody');
  const dictCopy = root.querySelector('[data-dict-copy]');
  const pdmaInput = root.querySelector('[data-dict-pdma]');
  const pdmaPick = root.querySelector('[data-dict-pdma-pick]');
  const pdmaMeta = root.querySelector('[data-dict-pdma-meta]');
  const pdmaReplace = root.querySelector('[data-dict-replace]');
  const pdmaGenerate = root.querySelector('[data-dict-pdma-generate]');
  const pdmaMessage = root.querySelector('[data-dict-pdma-message]');
  let dictFields = [];
  function renderDictRows(fields) {
    dictBody.replaceChildren(...fields.map((field, index) => {
      const cells = [String(index + 1), field.fieldNameEn, field.dataType, field.precision || '—', field.scale || '—', field.isPk === 'TRUE' ? '✓' : '', field.isSk === 'TRUE' ? '✓' : '', field.fieldNameCn, field.extraDesc];
      const tr = document.createElement('tr');
      cells.forEach((cell, cellIndex) => {
        const td = document.createElement('td');
        td.textContent = cell;
        if (cellIndex === 1 || cellIndex === 2) td.className = 'mono';
        if (cellIndex === 5 && cell) td.className = 'yes';
        if (cellIndex === 6 && cell) td.className = 'yes';
        tr.append(td);
      });
      return tr;
    }));
  }
  function resetDictResult() {
    dictFields = [];
    dictBody.replaceChildren();
    dictCount.textContent = '0';
    dictCopy.disabled = true;
  }
  dictConvert.addEventListener('click', async () => {
    setMessage(dictMessage, '');
    const { parseHiveCreateTable } = await import('/assets/model-tools/hive-table.mjs');
    let parsed;
    try { parsed = parseHiveCreateTable(dictSql.value); }
    catch (error) { resetDictResult(); setMessage(dictMessage, error.message); return; }
    dictFields = parsed.fields;
    if (!dictFields.length) {
      resetDictResult();
      setMessage(dictMessage, '没有从语句里认出字段，请检查建表语句。');
      return;
    }
    dictCount.textContent = String(dictFields.length);
    renderDictRows(dictFields);
    dictCopy.disabled = false;
  });
  dictClear.addEventListener('click', () => {
    dictSql.value = '';
    resetDictResult();
    setMessage(dictMessage, '');
  });
  dictCopy.addEventListener('click', async () => {
    const { fieldsToTsv } = await import('/assets/model-tools/hive-table.mjs');
    await copyText(fieldsToTsv(dictFields));
  });
  let pdmaFile = null;
  pdmaPick.addEventListener('click', () => pdmaInput.click());
  pdmaInput.addEventListener('change', () => {
    const file = pdmaInput.files?.[0];
    pdmaInput.value = '';
    if (!file) return;
    pdmaFile = file;
    pdmaMeta.textContent = file.name;
    setMessage(pdmaMessage, '');
  });
  pdmaGenerate.addEventListener('click', async () => {
    setMessage(pdmaMessage, '');
    if (!pdmaFile) { setMessage(pdmaMessage, '请先选择 .pdma.json 项目文件。'); return; }
    const { parseHiveCreateTable } = await import('/assets/model-tools/hive-table.mjs');
    const { appendTableToProject } = await import('/assets/model-tools/pdmaner.mjs');
    let parsed;
    try { parsed = parseHiveCreateTable(dictSql.value); }
    catch (error) { setMessage(pdmaMessage, error.message); return; }
    if (!parsed.fields.length) { setMessage(pdmaMessage, '没有从建表语句里认出字段，请先检查语句。'); return; }
    let projectText;
    try { projectText = await pdmaFile.text(); }
    catch { setMessage(pdmaMessage, '读取项目文件失败，请重新选择。'); return; }
    let result;
    try { result = appendTableToProject(projectText, parsed, { replaceExisting: pdmaReplace.checked, fileName: pdmaFile.name }); }
    catch (error) { setMessage(pdmaMessage, error.message); return; }
    downloadBlob(new Blob([result.projectText], { type: 'application/json' }), pdmaFile.name);
    setMessage(pdmaMessage, `已${result.replaced ? '替换' : '写入'}表 ${result.tableName}（${result.fieldCount} 个字段），开始下载。`, true);
  });
})();
