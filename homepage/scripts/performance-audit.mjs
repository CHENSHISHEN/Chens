// Isolated architecture benchmark. No network, real credentials, or persistent data.
// Run from homepage/: node scripts/performance-audit.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { createApp } from '../src/app.mjs';
import { defaultGitHubSource } from '../src/github-source.mjs';
import { request } from '../test/http.mjs';
import { hash } from '../src/common.mjs';
import assert from 'node:assert/strict';
import {summary} from '../src/content.mjs';

const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'chen-performance-'));
const results = { node: process.version, bodyBytes: 8192, topicCount: 16, synthetic: true, scaling: [] };
const body = 'Architecture benchmark: content and searchable text.\n'.repeat(170).slice(0, 8192);
const source = { ...defaultGitHubSource, repository: 'fixture/knowledge', root: 'wiki', assetRoots: [] };
let clock = 1_000_000;
let upstreamCalls = 0;
let latency = 0;
let upstreamFails = false;
const instance = await createApp({
  database: path.join(temporary, 'audit.sqlite'), contentDir: path.join(temporary, 'content'),
  publicUrl: 'http://localhost:4310', adminUsername: 'fixture', adminPassword: 'isolated-audit-password',
  now: () => clock,
  githubFetch: async (_url, options) => {
    upstreamCalls++;
    if (latency) await new Promise(resolve => setTimeout(resolve, latency));
    if (upstreamFails) throw new Error('Synthetic outage');
    return options.headers['If-None-Match']
      ? new Response(null, { status: 304 })
      : new Response(body, { headers: { etag: '"fixture"' } });
  },
});
const { app, store, github } = instance;
const originalPrepare = store.db.prepare.bind(store.db);
let preparations = 0;
store.db.prepare = (...args) => { preparations++; return originalPrepare(...args); };

function seed(count, { warm = true } = {}) {
  store.db.exec('DELETE FROM articles; DELETE FROM github_files; DELETE FROM github_aliases; DELETE FROM topics;');
  const key = hash(JSON.stringify([source.repository.toLowerCase(), source.ref, source.root, source.assetRoots]));
  const notes = Array.from({ length: count }, (_, i) => ({
    id: `fixture-${String(i).padStart(5, '0')}`, title: `Synthetic note ${i}`,
    topic: `topic-${i % 16}`, path: `wiki/note-${i}.md`, sha: 'a'.repeat(40),
  }));
  github.apply(source, { key, notes, assets: [] });
  store.db.prepare("UPDATE articles SET published=1,access='public',body=?,summary=?,ready=1,content_sha=source_sha").run(body,summary(body));
  if (warm) {
    const insert = store.db.prepare('INSERT INTO github_files VALUES (?,?,?,?)');
    store.db.exec('BEGIN');
    try {
      for (const note of notes) insert.run(`${key}:${note.path}`, '"fixture"', Buffer.from(body), clock);
      store.db.exec('COMMIT');
    } catch (error) { store.db.exec('ROLLBACK'); throw error; }
  }
  return notes;
}

async function measure(target, options) {
  preparations = 0;
  const previousCalls = upstreamCalls;
  const start = performance.now();
  const response = await request(app, target, options);
  const html = await response.text();
  return {
    ms: Math.round((performance.now() - start) * 10) / 10,
    status: response.status, preparedStatements: preparations,
    upstreamCalls: upstreamCalls - previousCalls, htmlBytes: Buffer.byteLength(html),
    htmlElements: (html.match(/<[a-zA-Z][a-zA-Z0-9-]*(?=[\s/>])/g) || []).length,
    // 列表卡片自模块改版起使用 space-post 标记；admin 在 GitHub 驱动模式下渲染权限树外壳（目录懒展开），不再输出 article-row 表单。
    cards: (html.match(/class="space-post/g) || []).length,
    adminTree: (html.match(/data-permission-tree/g) || []).length,
    cacheControl: response.headers.get('cache-control'),
  };
}

try {
  for (const count of [403, 1000, 5000]) {
    console.error(`Measuring ${count} synthetic notes...`);
    seed(count);
    await measure('/knowledge'); // Warm runtime code paths before recording.
    const samples = [];
    for (let i = 0; i < 20; i++) samples.push(await measure('/knowledge'));
    samples.sort((a, b) => a.ms - b.ms);
    const admin = store.user('fixture');
    const session = store.createSession(admin.id);
    const listingMedian=samples[Math.floor(samples.length/2)];
    const adminResult=await measure('/admin', { headers: { cookie: `workbench_session=${session.token}` } });
    assert.equal(listingMedian.status,200);assert.equal(listingMedian.cards,24);assert.equal(adminResult.status,200);assert.equal(adminResult.adminTree,1);assert.equal(listingMedian.upstreamCalls,0);assert(listingMedian.preparedStatements<=25);
    results.scaling.push({ count, listingMedian, listingP95Ms:samples[Math.ceil(samples.length*.95)-1].ms, admin:adminResult });
  }
  latency = 10;
  seed(403, { warm: false });
  results.coldHome = await measure('/');
  seed(403, { warm: false });
  results.coldListing = await measure('/knowledge');
  seed(403, { warm: false });
  results.coldSearch = await measure('/knowledge?q=searchable');
  results.warmSearch = await measure('/knowledge?q=searchable');
  clock += 31_000;
  results.expiredSearch = await measure('/knowledge?q=searchable');
  upstreamFails = true;
  clock += 31_000;
  results.expiredHomeDuringOutage = await measure('/');
  for(const key of ['coldHome','coldListing','coldSearch','warmSearch','expiredSearch','expiredHomeDuringOutage']){assert.equal(results[key].status,200);assert.equal(results[key].upstreamCalls,0);}
  results.staticAssets = {};
  const home=await (await request(app,'/')).text();
  const versioned=[...home.matchAll(/(?:href|src)="([^"]+\?v=[^"]+)"/g)].map(match=>match[1]);
  for (const target of ['/assets/app.css', '/assets/app.js', '/fonts/noto-sans-sc.css',...versioned]) {
    const response = await request(app, target);
    results.staticAssets[target] = { status: response.status, cacheControl: response.headers.get('cache-control'), contentEncoding: response.headers.get('content-encoding') };
  }
  console.log(JSON.stringify(results, null, 2));
} finally {
  store.close();
  fs.rmSync(temporary, { recursive: true, force: true });
}
