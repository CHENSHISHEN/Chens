import path from 'node:path';
import { createApp } from './app.mjs';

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
};
const {app,store} = await createApp(config);
const server = app.listen(port,process.env.HOST || '127.0.0.1',() => console.log(`Homepage ready: ${config.publicUrl}`));
server.requestTimeout = 15000;
server.headersTimeout = 10000;
for (const signal of ['SIGINT','SIGTERM']) process.on(signal,() => server.close(() => { store.close(); process.exit(0); }));
