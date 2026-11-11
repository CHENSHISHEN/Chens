import fs from 'node:fs';
import { randomBytes } from 'node:crypto';

for(const directory of ['storage','content','.local']) fs.mkdirSync(directory,{recursive:true});
if(!fs.existsSync('.env')) {
  fs.writeFileSync('.env',`PUBLIC_URL=http://localhost:4310\nADMIN_USERNAME=chen\nADMIN_PASSWORD=${randomBytes(24).toString('base64url')}\nDATA_DIR=storage\nCONTENT_DIR=content\nPORT=4310\nBIND_ADDRESS=127.0.0.1\n`,{mode:0o600});
  console.log('已创建 .env（权限 600）。管理员为 chen；随机初始密码见 .env 中 ADMIN_PASSWORD。');
} else console.log('沿用现有 .env。');
if(!fs.existsSync('config/publish.json')) fs.copyFileSync('config/publish.example.json','config/publish.json');
console.log('发布设置：config/publish.json。首次使用未选择任何私人笔记。');

if(fs.existsSync('../astro.config.ts') && !fs.existsSync('../.env')) {fs.writeFileSync('../.env','BIND_ADDRESS=127.0.0.1\nPORT=4310\n',{mode:0o600});console.log('已创建项目根目录的 Docker 端口配置 .env。');}

console.log("首次启动容器前创建数据卷：docker volume create chen-homepage-data。");

if(!/^GITHUB_CONTENT_TOKEN=/m.test(fs.readFileSync('.env','utf8')))fs.appendFileSync('.env','\n# GitHub private content: repo-scoped Contents read-only token\nGITHUB_CONTENT_TOKEN=\n');
