import path from 'node:path';
import { createApp } from './app.mjs';
import {startSyncService} from './sync-service.mjs';
import {defaultProjectsOwner,projectsOwner} from './github-projects.mjs';

process.umask(0o077);
const port = Number(process.env.PORT || 4310);
const config = {
  database:path.resolve(process.env.DATA_DIR || 'storage','workbench.sqlite'),
  contentDir:path.resolve(process.env.CONTENT_DIR || 'content'),
  publicUrl:process.env.PUBLIC_URL || `http://localhost:${port}`,
  adminUsername:process.env.ADMIN_USERNAME,
  adminPassword:process.env.ADMIN_PASSWORD,
  trustProxy:process.env.TRUST_PROXY === '1',
  githubToken:process.env.GITHUB_CONTENT_TOKEN || '',
  projectsOwner:projectsOwner(process.env.GITHUB_PROJECTS_OWNER||defaultProjectsOwner),
};
const {app,store} = await createApp(config);
const sync=startSyncService(config);
const server = app.listen(port,process.env.HOST || '127.0.0.1',() => console.log(`Homepage ready: ${config.publicUrl}`));
server.requestTimeout = 15000;
server.headersTimeout = 10000;
for (const signal of ['SIGINT','SIGTERM']) process.once(signal,() => server.close(async() => {await sync.close();store.close();process.exit(0);}));
