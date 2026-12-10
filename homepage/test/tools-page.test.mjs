import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createApp} from '../src/app.mjs';
import {request} from './http.mjs';

// 工具箱页面（/tools）：图标墙的服务端标记、四个工具面板、游客可见性与页面约束。
// 分类与工具的数据源在 src/views.mjs 的 TOOL_CATEGORIES/TOOL_ITEMS，这里验证渲染结果。
test('/tools 图标墙：两个分类、四个工具，映射与顺序正确，每个瓦片都有对应面板',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'tools-wall-'));
  const {app,store}=await createApp({database:path.join(dir,'db.sqlite'),contentDir:dir,publicUrl:'http://localhost:4310',adminUsername:'owner',adminPassword:'tools-page-password'});
  t.after(()=>{store.close();fs.rmSync(dir,{recursive:true,force:true});});
  const html=await(await request(app,'/tools')).text();
  const attr=(name,htmlText)=>[...htmlText.matchAll(new RegExp(`data-${name}="([^"]+)"`,'g'))].map(match=>match[1]);
  assert.deepEqual(attr('cat-chip',html),['all','basic','model'],'分类栏顺序：全部、基础工具、模型工具');
  assert.deepEqual(attr('tool-tile',html),['text','json','field','dict'],'工具瓦片顺序：文本统计、JSON 格式化、字段标准化、模型字典');
  assert.deepEqual(attr('cat-group',html),['basic','model'],'分组顺序与分类一致');
  assert.deepEqual(attr('tool-panel',html),['text','json','field','dict'],'四个面板都在页面里（就地打开，不重载）');
  // 瓦片 → 分类归属 + 面板一一对应
  const tileIds=attr('tool-tile',html);
  for(const id of tileIds){
    assert.ok(html.includes(`data-tool-panel="${id}"`),`瓦片 ${id} 的面板存在`);
    assert.ok(new RegExp(`data-tool-tile="${id}"[^>]*aria-label="打开 `).test(html),`瓦片 ${id} 可访问命名`);
  }
  assert.ok(html.includes('data-tool-tile="field" data-color="purple"'),'模型工具是紫色系');
  assert.ok(html.includes('data-tool-tile="text" data-color="green"'),'基础工具是绿色系');
  // 分组标题：名称 + 小号英文 + 计数
  assert.ok(html.includes('data-cat-group="basic"')&&html.includes('BASIC')&&html.includes('MODEL'));
  for(const count of ['data-cat-chip="all"','>02</span>'])assert.ok(html.includes(count),'分类计数齐全');
});

test('/tools 游客可见性：模型工具对未登录访客开放',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'tools-guest-'));
  const {app,store}=await createApp({database:path.join(dir,'db.sqlite'),contentDir:dir,publicUrl:'http://localhost:4310',adminUsername:'owner',adminPassword:'tools-page-password'});
  t.after(()=>{store.close();fs.rmSync(dir,{recursive:true,force:true});});
  const html=await(await request(app,'/tools')).text();
  assert.ok(html.includes('模型工具'),'游客能看到模型工具分类');
  for(const name of ['文本统计','JSON 格式化','字段标准化','模型字典'])assert.ok(html.includes(`aria-label="打开 ${name}"`),`游客能看到工具入口：${name}`);
});

test('/tools 页面约束：无内联脚本/样式/事件属性，不预载 SheetJS，hash 不影响服务端输出',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'tools-csp-'));
  const {app,store}=await createApp({database:path.join(dir,'db.sqlite'),contentDir:dir,publicUrl:'http://localhost:4310',adminUsername:'owner',adminPassword:'tools-page-password'});
  t.after(()=>{store.close();fs.rmSync(dir,{recursive:true,force:true});});
  const html=await(await request(app,'/tools')).text();
  assert.ok(!/<script(?![^>]*\bsrc=)/.test(html),'没有内联 <script>');
  assert.ok(!/\son[a-z]+\s*=/i.test(html),'没有内联事件属性');
  assert.ok(!html.includes('style='),'没有内联 style 属性');
  assert.ok(!html.includes('vendor/xlsx')&&!html.includes('xlsx.mjs'),'页面不预载表格解析库');
  assert.ok(html.includes('/assets/tools.js'),'工具箱行为由独立页面脚本提供');
  // tools.js 只用动态 import 引模型工具模块，且完全不提 SheetJS
  const toolsJs=fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)),'..','public','tools.js'),'utf8');
  assert.ok(!/^import\s/m.test(toolsJs),'tools.js 没有 ESM 静态 import');
  assert.ok(!toolsJs.includes('xlsx'),'tools.js 不引用表格解析库');
  for(const name of ['workbook','field-names','hive-table','pdmaner'])assert.ok(toolsJs.includes(`import('/assets/model-tools/${name}.mjs')`),`按需加载 ${name}.mjs`);
  // URL 方案里服务端可验证的部分：hash 从不发给服务端，深链接拿到的 HTML 同样完整包含墙和全部面板
  for(const target of ['/tools','/tools#tool=dict','/tools#cat=model&tool=field']){
    const page=await(await request(app,target)).text();
    for(const id of ['text','json','field','dict'])assert.ok(page.includes(`data-tool-panel="${id}"`),`${target} 也包含面板 ${id}`);
    assert.ok(page.includes('data-tools-wall'),`${target} 也包含图标墙`);
  }
});

test('工具箱页面脚本按静态资源直出：/assets/tools.js 可访问且为 JS 类型',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'tools-asset-'));
  const {app,store}=await createApp({database:path.join(dir,'db.sqlite'),contentDir:dir,publicUrl:'http://localhost:4310',adminUsername:'owner',adminPassword:'tools-page-password'});
  t.after(()=>{store.close();fs.rmSync(dir,{recursive:true,force:true});});
  const res=await request(app,'/assets/tools.js');
  assert.equal(res.status,200);
  assert.match(res.headers.get('content-type')||'',/^text\/javascript/,'tools.js 按 JS 直出');
});
