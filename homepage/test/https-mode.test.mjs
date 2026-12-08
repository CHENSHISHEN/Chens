import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createApp} from '../src/app.mjs';
import {request} from './http.mjs';

const ORIGIN='https://pages.chencc.cc';
async function site(t,{publicUrl=ORIGIN,trustProxy=true}={}){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'https-mode-'));
  const {app,store}=await createApp({database:path.join(dir,'db.sqlite'),contentDir:dir,publicUrl,trustProxy,adminUsername:'owner',adminPassword:'https-mode-password'});
  t.after(()=>{store.close();fs.rmSync(dir,{recursive:true,force:true});});
  const login=(password,{origin=publicUrl,ip}={})=>request(app,'/api/login',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json',...(ip?{'X-Forwarded-For':ip}:{})},body:JSON.stringify({username:'owner',password})});
  return {app,login};
}

test('HTTPS 站点：返回 HSTS；HTTP 站点不返回',async t=>{
  const https=await site(t);const http=await site(t,{publicUrl:'http://127.0.0.1:4310'});
  assert.match((await request(https.app,'/')).headers.get('strict-transport-security')||'',/max-age=\d+/);
  assert.equal((await request(http.app,'/')).headers.get('strict-transport-security'),null);
});

test('HTTPS 站点：会话 Cookie 带 Secure、HttpOnly、SameSite=Strict',async t=>{
  const {login}=await site(t);
  const response=await login('https-mode-password');assert.equal(response.status,200);
  const cookie=response.headers.get('set-cookie');
  assert.match(cookie,/workbench_session=/);assert.match(cookie,/;\s*Secure/i);assert.match(cookie,/;\s*HttpOnly/i);assert.match(cookie,/SameSite=Strict/i);
});

test('HTTPS 站点：只接受本站 https 来源，旧的 IP 地址和 http 来源被拒绝',async t=>{
  const {login}=await site(t);
  assert.equal((await login('https-mode-password',{origin:'http://72.18.214.117:4310'})).status,403);
  assert.equal((await login('https-mode-password',{origin:'http://pages.chencc.cc'})).status,403);
  assert.equal((await login('https-mode-password',{origin:ORIGIN})).status,200);
});

test('反向代理后：登录限流按 X-Forwarded-For 的真实客户端区分，一个人被限流不连累其他人',async t=>{
  const {login}=await site(t);
  for(let i=0;i<10;i++)assert.equal((await login('wrong-password-value',{ip:'203.0.113.9'})).status,401);
  assert.equal((await login('wrong-password-value',{ip:'203.0.113.9'})).status,429,'同一 IP 第 11 次应被限流');
  assert.equal((await login('https-mode-password',{ip:'203.0.113.10'})).status,200,'另一个 IP 不受影响');
});
