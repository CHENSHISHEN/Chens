import {test} from 'node:test';
import assert from 'node:assert/strict';
import {harness} from './helpers/github-vault.mjs';

const NOTE='---\ntitle: 内嵌附件\n---\n正文\n![[assets/images/ok.png|图片]]\n\n![[assets/pdf/guide.pdf]]\n\n![[assets/documents/spec.docx]]\n';
const MANIFEST={'数据库/Hive/ok.png':'assets/images/ok.png','数据库/Hive/guide.pdf':'assets/pdf/guide.pdf','数据库/spec.docx':'assets/documents/spec.docx'};
const vault=()=>new Map([
  ['Mybase/wiki/主题/文章.md',NOTE],
  ['Mybase/assets/images/ok.png','OK_IMAGE'],
  ['Mybase/assets/pdf/guide.pdf','%PDF-1.4 GUIDE'],
  ['Mybase/assets/documents/spec.docx','DOCX_BYTES'],
  ['Mybase/assets/attachment_manifest.json',JSON.stringify(MANIFEST)],
]);

test('图片内嵌显示为 img；PDF 内嵌显示为附件链接而不是坏图；Office 文件不可用',async t=>{
  const {store,send,sync,connect}=await harness(t,vault());
  const note=(await connect()).notes[0];
  assert.equal((await sync()).state,'succeeded');
  store.db.prepare("UPDATE articles SET published=1,access='public',kind='blog' WHERE id=?").run(note.id);
  const refs=store.article(note.id).refs;
  const pdf=Object.entries(refs).find(([k])=>k.endsWith('guide.pdf'))[1].id;
  const png=Object.entries(refs).find(([k])=>k.endsWith('ok.png'))[1].id;
  const html=await(await send('/notes/'+note.id)).text();
  assert(html.includes(`<img src="/media/${note.id}/${png}"`),'图片应渲染为 img');
  assert(!html.includes(`<img src="/media/${note.id}/${pdf}"`),'PDF 不能渲染为 img');
  assert(new RegExp(`<a [^>]*href="/media/${note.id}/${pdf}"[^>]*>[^<]*guide[^<]*</a>`).test(html),'PDF 应渲染为指向附件的链接');
  assert(!html.includes('spec.docx')&&!html.includes('引用未发布或无权访问'),'Office 内嵌直接隐藏，不留占位文字');
  const download=await send(`/media/${note.id}/${pdf}`);
  assert.equal(download.status,200);assert.equal(download.headers.get('content-type'),'application/pdf');
  assert(download.headers.get('content-disposition').startsWith('attachment'));
});
