// Exercise the real Node HTTP parser and Express stack without binding a network port.
import http from 'node:http';
import { Duplex } from 'node:stream';

function unchunk(buffer) {
  const chunks=[];let offset=0;
  while(offset<buffer.length){
    const end=buffer.indexOf('\r\n',offset);if(end<0)throw new Error('Invalid chunked response');
    const size=Number.parseInt(buffer.subarray(offset,end).toString().split(';')[0],16);
    if(!Number.isInteger(size)||size<0)throw new Error('Invalid response chunk');
    if(size===0)break;
    chunks.push(buffer.subarray(end+2,end+2+size));offset=end+2+size+2;
  }
  return Buffer.concat(chunks);
}

export async function request(app,target,options={}) {
  const url=new URL(target,'http://localhost:4310');
  const bytes=options.body == null ? Buffer.alloc(0) : Buffer.from(options.body);
  const headers=new Headers(options.headers);
  headers.set('host',url.host);headers.set('connection','close');
  if(bytes.length)headers.set('content-length',String(bytes.length));
  const chunks=[];
  const socket=new Duplex({read(){},write(chunk,encoding,callback){chunks.push(Buffer.from(chunk));callback();}});
  socket.remoteAddress='127.0.0.1';socket.setTimeout=()=>socket;socket.setNoDelay=()=>socket;socket.setKeepAlive=()=>socket;
  const server=http.createServer(app);
  const finished=new Promise((resolve,reject)=>{socket.once('finish',resolve);socket.once('error',reject);});
  const timeout=setTimeout(()=>socket.destroy(new Error('In-memory HTTP request timed out')),10000);timeout.unref();
  try{
    server.emit('connection',socket);
    socket.push(Buffer.from(`${options.method||'GET'} ${url.pathname+url.search} HTTP/1.1\r\n${[...headers].map(([k,v])=>`${k}: ${v}`).join('\r\n')}\r\n\r\n`));
    if(bytes.length)socket.push(bytes);
    await finished;
    const raw=Buffer.concat(chunks);const split=raw.indexOf('\r\n\r\n');
    if(split<0)throw new Error('Invalid HTTP response');
    const head=raw.subarray(0,split).toString().split('\r\n');const status=Number(head.shift().split(' ')[1]);
    const responseHeaders=new Headers();for(const line of head){const i=line.indexOf(':');responseHeaders.append(line.slice(0,i),line.slice(i+1).trim());}
    let body=raw.subarray(split+4);if(responseHeaders.get('transfer-encoding')==='chunked')body=unchunk(body);
    responseHeaders.delete('transfer-encoding');
    return new Response([204,205,304].includes(status) || options.method==='HEAD' ? null : body,{status,headers:responseHeaders});
  }finally{clearTimeout(timeout);socket.destroy();server.close();}
}
