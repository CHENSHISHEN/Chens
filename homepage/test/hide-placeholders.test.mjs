import {test} from 'node:test';
import assert from 'node:assert/strict';
import {harness} from './helpers/github-vault.mjs';

const NOTE=[
  '---','title: 隐藏占位符','---','开头文字','',
  '## 图集','','![[assets/images/shot.png|截图]]','','*图：被隐藏的截图*','',
  '### 空小节','','![[assets/images/shot.png|截图二]]','','*图：另一张被隐藏的截图*','',
  '## 参考附件','','- [[assets/documents/spec.docx|规格文档]]','- [[assets/documents/table.xlsx|数据表格]]','',
  '### 简历','','![[assets/pdf/20230629_C00197005-邓俊-ETL工程师.pdf]]','',
  '## 保留的小节','','可见图片 ![[assets/images/ok.png|图片]] 和不存在的笔记 [[不存在的笔记]]。','',
  '*图：保留的图注*','',
  '## 作者留下的空标题','',
].join('\n');
const MANIFEST={
  '数据库/Hive/ok.png':'assets/images/ok.png',
  '项目经历/wfwg/UI/shot.png':'assets/images/shot.png',
  '数据库/spec.docx':'assets/documents/spec.docx',
  '数据库/table.xlsx':'assets/documents/table.xlsx',
  '面试/简历/C00197005-邓俊-ETL工程师.pdf':'assets/pdf/20230629_C00197005-邓俊-ETL工程师.pdf',
};
const vault=()=>new Map([
  ['Mybase/wiki/主题/文章.md',NOTE],
  ['Mybase/assets/images/ok.png','OK_IMAGE'],
  ['Mybase/assets/images/shot.png','SHOT_IMAGE'],
  ['Mybase/assets/documents/spec.docx','X'],['Mybase/assets/documents/table.xlsx','X'],
  ['Mybase/assets/pdf/20230629_C00197005-邓俊-ETL工程师.pdf','X'],
  ['Mybase/assets/attachment_manifest.json',JSON.stringify(MANIFEST)],
]);

test('被禁发或不存在的附件引用完全隐藏，连同图注、空列表和因此变空的小节标题',async t=>{
  const {store,send,sync,connect}=await harness(t,vault());
  const note=(await connect()).notes[0];assert.equal((await sync()).state,'succeeded');
  store.db.prepare("UPDATE articles SET published=1,access='public',kind='blog' WHERE id=?").run(note.id);
  const html=await(await send('/notes/'+note.id)).text();
  const body=html.slice(html.indexOf('<article'),html.indexOf('</article>'));
  for(const gone of ['被隐藏的截图','另一张被隐藏','图集','空小节','参考附件','简历','规格文档','数据表格','<ul></ul>','<li></li>'])
    assert(!body.includes(gone),`不应出现：${gone}`);
  assert(body.includes('开头文字'),'正文保留');
  assert(body.includes('保留的小节')&&body.includes('<img src="/media/'),'可见图片与其小节保留');
  assert(body.includes('保留的图注'),'可见内容的图注保留');
  assert.equal(body.split('引用未发布或无权访问').length-1,1,'指向未发布笔记的引用仍保留占位，只隐藏附件');
  assert(body.includes('作者留下的空标题'),'作者自己留下的空小节不被改动');
});

test('清理空小节不能误删相邻的正常小节：前后有正文的小节必须完整保留',async t=>{
  const note=['---','title: 相邻小节','---','','## 前面的小节','','正文甲','','### 前面的子小节','','子正文甲','',
    '## 被隐藏的小节','','![[assets/images/shot.png|截图]]','','*图：被隐藏的图注*','',
    '## 后面的小节','','正文乙','','### 后面的子小节','','子正文乙',''].join('\n');
  const files=vault();files.set('Mybase/wiki/主题/文章.md',note);
  const {store,send,sync,connect}=await harness(t,files);
  const id=(await connect()).notes[0].id;assert.equal((await sync()).state,'succeeded');
  store.db.prepare("UPDATE articles SET published=1,access='public',kind='blog' WHERE id=?").run(id);
  const html=await(await send('/notes/'+id)).text();
  const body=html.slice(html.indexOf('<article'),html.indexOf('</article>'));
  for(const kept of ['前面的小节','正文甲','前面的子小节','子正文甲','后面的小节','正文乙','后面的子小节','子正文乙'])assert(body.includes(kept),`被误删：${kept}`);
  for(const gone of ['被隐藏的小节','被隐藏的图注'])assert(!body.includes(gone),`应被清理：${gone}`);
});
