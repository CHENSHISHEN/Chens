import fs from 'node:fs';

const base=process.env.PUBLIC_URL || 'http://localhost:4310';
const response=await fetch(base+'/api/login',{method:'POST',headers:{Origin:base,'Content-Type':'application/json'},body:JSON.stringify({username:process.env.ADMIN_USERNAME,password:process.env.ADMIN_PASSWORD})});
if(!response.ok)throw new Error('无法登录本机主页，请检查 .env 和运行状态');
const {csrf}=await response.json();
const cookie=response.headers.get('set-cookie').split(';')[0];
const headers={Origin:base,'Content-Type':'application/json',Cookie:cookie,'X-CSRF-Token':csrf};
try {
  const state=JSON.parse(fs.readFileSync('.local/demo-state.json','utf8'));const demoIds=new Set(Object.values(state));
  const articles=await (await fetch(base+'/api/articles',{headers})).json();
  if(!Array.isArray(articles) || articles.length !== 3 || articles.some(a=>!demoIds.has(a.id) || !a.title.startsWith('示例｜')))throw new Error('当前内容不完全属于合成演示集，拒绝自动发布');
  for(const article of articles){const result=await fetch(base+'/api/admin/articles/'+article.id,{method:'PATCH',headers,body:JSON.stringify({published:true,access:'public',kind:article.title.includes('直接生效')?'blog':'knowledge',position:0})});if(!result.ok)throw new Error('演示内容发布失败');}
  console.log('已在运行中的主页公开 3 篇合成演示文章；未操作私人内容。');
} finally {await fetch(base+'/api/logout',{method:'POST',headers,body:'{}'});}
