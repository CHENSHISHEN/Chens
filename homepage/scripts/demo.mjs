import fs from 'node:fs';
import path from 'node:path';
import { exportContent, catalog } from '../src/publisher.mjs';
import { Store } from '../src/store.mjs';
import {localConfig} from '../src/common.mjs';
import {writeSourceIndex} from '../src/source-index.mjs';

const output=path.resolve(process.env.CONTENT_DIR || 'content');
const marker='.local/demo-version.json';
const pointer=path.join(output,'current.json');
if(fs.existsSync(pointer) && (!fs.existsSync(marker) || JSON.parse(fs.readFileSync(marker)).version !== JSON.parse(fs.readFileSync(pointer)).version)) throw new Error('发布目录已有其他内容。演示模式不会替换你的发布快照。');
const config={vault:path.resolve('example'),root:'wiki',output,state:path.resolve('.local/demo-state.json'),attachmentRoots:['assets']};
config.include=catalog(config).map(n=>n.source);
const result=exportContent(config);
fs.writeFileSync(marker,JSON.stringify({version:result.version}));
const store=new Store(path.resolve(process.env.DATA_DIR || 'storage','workbench.sqlite'));
await store.bootstrap(process.env.ADMIN_USERNAME,process.env.ADMIN_PASSWORD);
store.importContent(output);
if(!store.syncStatus.ok) throw store.lastImportError;
// Only this explicit synthetic demo command publishes sample notes automatically.
store.db.prepare("UPDATE articles SET published=1,access='public',kind=CASE WHEN title LIKE '%直接生效' THEN 'blog' ELSE 'knowledge' END WHERE active=1").run();
store.close();
console.log(`演示内容就绪：${result.articles} 篇合成文章、${result.assets} 个演示附件。演示正文来自合成内容，未导出私人笔记。`);

if(fs.existsSync('config/publish.json')){const source=localConfig('config/publish.json');if(fs.existsSync(source.vault))writeSourceIndex(source,catalog(source));}
