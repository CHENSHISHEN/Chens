import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {gunzipSync} from 'node:zlib';
import {createApp} from '../src/app.mjs';
import {request} from './http.mjs';
import {imageSize} from '../src/content.mjs';

test('公共资源版本缓存、gzip与私有动态页面缓存边界',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'chen-assets-'));
  const {app,store}=await createApp({database:path.join(dir,'db.sqlite'),contentDir:dir,publicUrl:'http://localhost:4310',adminUsername:'fixture',adminPassword:'fixture-admin-password'});
  t.after(()=>{store.close();fs.rmSync(dir,{recursive:true,force:true});});
  const page=await request(app,'/');assert.equal(page.headers.get('cache-control'),'no-store');const html=await page.text();
  const urls=[...html.matchAll(/(?:href|src)="([^"]+\?v=[^"]+)"/g)].map(m=>m[1]);assert.equal(urls.length,2);assert(!html.includes('href="/fonts/'));assert.match(page.headers.get('server-timing'),/^app;dur=\d+(\.\d+)?$/);
  for(const url of urls){
    const plain=await request(app,url);const compressed=await request(app,url,{headers:{'Accept-Encoding':'gzip'}});
    assert(plain.headers.get('cache-control').includes('immutable'));assert.equal(compressed.headers.get('content-encoding'),'gzip');
    assert.equal(gunzipSync(Buffer.from(await compressed.arrayBuffer())).toString(),await plain.text());
    const unversioned=await request(app,url.split('?')[0]);assert(!unversioned.headers.get('cache-control').includes('immutable'));
  }
  const fontCss=await(await request(app,'/fonts/noto-sans-sc.css')).text();assert(fontCss.includes('/fonts/files/'));assert(fontCss.includes('?v='));
  const css=await(await request(app,urls.find(url=>url.startsWith('/assets/app.css')))).text();assert(!css.includes('@import'));
  const zippedPage=await request(app,'/',{headers:{'Accept-Encoding':'gzip'}});assert.equal(zippedPage.headers.get('cache-control'),'no-store');assert.equal(gunzipSync(Buffer.from(await zippedPage.arrayBuffer())).toString(),html);
  const uncompressed=await request(app,urls[0],{headers:{'Accept-Encoding':'gzip;q=0, identity'}});assert.equal(uncompressed.headers.get('content-encoding'),null);
});

test('图片尺寸提取拒绝短数据，识别PNG和GIF',()=>{
  assert.deepEqual(imageSize(Buffer.from('bad')),{});
  const png=Buffer.alloc(24);Buffer.from([137,80,78,71,13,10,26,10]).copy(png);png.writeUInt32BE(800,16);png.writeUInt32BE(600,20);
  assert.deepEqual(imageSize(png),{width:800,height:600});
  const gif=Buffer.alloc(10);gif.write('GIF89a');gif.writeUInt16LE(320,6);gif.writeUInt16LE(200,8);assert.deepEqual(imageSize(gif),{width:320,height:200});
});
