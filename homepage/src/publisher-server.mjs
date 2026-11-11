import path from 'node:path';
import {createPublisherApp} from './publisher-app.mjs';
const port=Number(process.env.PUBLISHER_PORT || 4311);
const origin=`http://127.0.0.1:${port}`;
const app=createPublisherApp({filename:path.resolve(process.env.PUBLISH_CONFIG || 'config/publish.json'),origin});
app.listen(port,'127.0.0.1',()=>console.log(`Local publisher ready: ${origin}`));
