import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import {gzipSync} from 'node:zlib';
import {hash} from './common.mjs';

export function publicAssets(app,root){
  const directory=path.join(root,'../public');
  const fonts=path.join(root,'../node_modules/@fontsource-variable/noto-sans-sc');
  const fontSource=fs.readFileSync(path.join(fonts,'index.css'),'utf8');
  const fontVersion=hash(fontSource+fs.readFileSync(path.join(fonts,'package.json'),'utf8')).slice(0,16);
  const fontCss=fontSource.replace(/url\(['"]?\.\/files\/([^)'"\s]+)['"]?\)/g,(_,file)=>`url('/fonts/files/${file}?v=${fontVersion}')`);
  const resources=[['/assets/app.css',fs.readFileSync(path.join(directory,'app.css')),'text/css'],['/assets/app.js',fs.readFileSync(path.join(directory,'app.js')),'text/javascript'],['/fonts/noto-sans-sc.css',Buffer.from(fontCss),'text/css'],['/assets/source-tree.js',fs.readFileSync(path.join(directory,'source-tree.js')),'text/javascript']];
  const urls=[];
  for(const [url,bytes,type] of resources){
    const version=hash(bytes).slice(0,16);const compressed=gzipSync(bytes);
    urls.push(`${url}?v=${version}`);
    app.get(url,(req,res)=>{
      res.set('Cache-Control',req.query.v===version?'public, max-age=31536000, immutable':'public, max-age=0, must-revalidate');
      res.vary('Accept-Encoding');res.type(type);
      if(req.get('Accept-Encoding')&&req.acceptsEncodings('gzip'))res.set('Content-Encoding','gzip').send(compressed);
      else res.send(bytes);
    });
  }
  app.use('/fonts/files',express.static(path.join(fonts,'files'),{dotfiles:'deny',index:false,setHeaders:(res)=>res.setHeader('Cache-Control',new URL(res.req.url,'http://localhost').searchParams.get('v')===fontVersion?'public, max-age=31536000, immutable':'public, max-age=0, must-revalidate')}));
  app.use('/assets',express.static(directory,{dotfiles:'deny',index:false,setHeaders:res=>res.setHeader('Cache-Control','public, max-age=0, must-revalidate')}));
  return {css:urls[0],js:urls[1],fontCss:urls[2],sourceTree:urls[3]};
}

export function compressText(req,res,next){
  const send=res.send;
  res.send=function(body){
    const type=String(res.getHeader('Content-Type')||'');
    const textual=typeof body==='string'||/^(text\/|application\/json)/.test(type);
    if(textual&&!res.getHeader('Content-Encoding')){
      res.vary('Accept-Encoding');
      if(body!=null&&Buffer.byteLength(body)>=1024&&req.get('Accept-Encoding')&&req.acceptsEncodings('gzip')){
        if(!type)res.type('html');
        res.set('Content-Encoding','gzip');return send.call(this,gzipSync(body));
      }
    }
    return send.call(this,body);
  };
  next();
}
