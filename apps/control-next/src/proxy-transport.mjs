import{randomUUID}from'node:crypto';
import net from'node:net';
import http from'node:http';
import https from'node:https';
import tlsSocket from'node:tls';
import{usesTLS}from'./proxy-types.mjs';
import{proxyAuth}from'./proxy-settings.mjs';

export function proxyTarget(host,port){
 if(typeof host!=='string'||!host||host.length>253||!Number.isInteger(port)||port<1||port>65535||/[\s\x00-\x1f]/.test(host)||host.includes(':'))throw Error('代理目标不正确');
 if(net.isIP(host)===4){const[a,b]=host.split('.').map(Number);if(a===0||a===10||a===127||a>=224||a===169&&b===254||a===172&&b>=16&&b<=31||a===192&&b===168||a===100&&b>=64&&b<=127||a===198&&[18,19].includes(b))throw Error('不允许访问本机或内网地址');}
 else if(!/^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/i.test(host)||!host.includes('.')||/(?:^|\.)(?:localhost|local|internal|test|invalid)$/i.test(host)||host.includes('..'))throw Error('不允许访问本机或内网地址');
 return{host,port};
}
export function socketReader(socket,{limit=65536,timeout=7000}={}){
 let buffer=Buffer.alloc(0),waiter,error,done=false;
 const wake=()=>{waiter?.();waiter=null;};
 const data=chunk=>{buffer=Buffer.concat([buffer,chunk]);if(buffer.length>limit){error=Error('代理握手数据过大');socket.destroy();}wake();};
 const close=()=>{error??=Error('代理连接已关闭');wake();};const fail=e=>{error=e;wake();};
 const timer=setTimeout(()=>{error=Error('代理握手超时');socket.destroy();wake();},timeout);timer.unref?.();socket.on('data',data).on('error',fail).on('close',close).on('end',close);socket.resume();
 return{async read(size){while(buffer.length<size){if(error)throw error;await new Promise(r=>waiter=r);}const value=buffer.subarray(0,size);buffer=buffer.subarray(size);return value;},release(){if(done)return Buffer.alloc(0);done=true;clearTimeout(timer);socket.pause();socket.off('data',data).off('error',fail).off('close',close).off('end',close);return buffer;}};
}
export async function connectSocks({host='127.0.0.1',port,credentials,tls,onAuthenticated},target){
 const socket=tls?tlsSocket.connect({host,port,...tls}):net.connect({host,port});const reader=socketReader(socket);
 try{
  await new Promise((ok,no)=>{socket.once(tls?'secureConnect':'connect',ok);socket.once('error',no);});socket.write(Buffer.from([5,1,credentials?2:0]));const hello=await reader.read(2);if(hello[0]!==5||hello[1]!== (credentials?2:0))throw Error('线路连接失败');if(credentials){const u=Buffer.from(credentials.username),p=Buffer.from(credentials.password);socket.write(Buffer.concat([Buffer.from([1,u.length]),u,Buffer.from([p.length]),p]));const auth=await reader.read(2);if(auth[0]!==1||auth[1]!==0)throw Error('线路认证失败');}onAuthenticated?.();const name=Buffer.from(target.host);socket.write(Buffer.concat([Buffer.from([5,1,0,3,name.length]),name,Buffer.from([target.port>>8,target.port&255])]));const response=await reader.read(4);if(response[0]!==5||response[1]!==0)throw Error('所选线路无法连接目标');const size=response[3]===1?4:response[3]===4?16:response[3]===3?(await reader.read(1))[0]:-1;if(size<0)throw Error('线路响应格式不正确');await reader.read(size+2);const rest=reader.release();if(rest.length)socket.unshift(rest);return socket;
 }catch(error){reader.release();socket.destroy();throw error;}
}
export async function createProxyListener({config,connect,authorize=()=>true,tls,host='0.0.0.0',maxConnections=128,onError=()=>{},admit=async()=>({allowed:true}),onConnection=()=>()=>{}}){
 const admissions=new WeakSet(),sockets=new Set(),active=new Set(),attempts=new Map();let closed=false;
 const allowed=socket=>{const ip=socket.remoteAddress||'',now=Date.now();for(const[k,v]of attempts)if(now-v.at>60000)attempts.delete(k);return(!attempts.has(ip)&&attempts.size>=4096)?false:(attempts.get(ip)?.count||0)<30;};
 const failed=socket=>{const ip=socket.remoteAddress||'';if(!attempts.has(ip)&&attempts.size>=4096)return;const v=attempts.get(ip)||{at:Date.now(),count:0};v.count++;attempts.set(ip,v);};
 const permit=()=>!closed&&authorize();
 const track=socket=>{if(sockets.size>=maxConnections*2){socket.destroy();return;}sockets.add(socket);socket.on('error',()=>{});socket.once('close',()=>sockets.delete(socket));};
 const bridge=(front,back,head=Buffer.alloc(0))=>{if(!permit()||front.destroyed||back.destroyed){front.destroy();back.destroy();return;}track(back);active.add(front);front.once('close',()=>{active.delete(front);back.destroy();});back.once('close',()=>front.destroy());if(head.length)back.write(head);front.pipe(back);back.pipe(front);front.resume();back.resume();};
 const admitSocket=async socket=>{if(admissions.has(socket))return true;const connection=randomUUID(),value={ip:socket.remoteAddress,connection};let result;try{result=await admit(value);}catch{result={allowed:true};}if(!result?.allowed)return false;if(socket.destroyed){void Promise.resolve(admit({...value,release:true})).catch(()=>{});return false;}admissions.add(socket);let release;try{release=onConnection(value,()=>socket.destroy());}catch{}socket.once('close',()=>{try{release?.();}catch{}});return true;};
 const authenticate=async(req,socket)=>{if(!allowed(socket)||!permit())return false;const header=req.headers['proxy-authorization'];if(typeof header!=='string'||header.length>512||!/^Basic [A-Za-z0-9+/=]+$/i.test(header)){failed(socket);return false;}const text=Buffer.from(header.slice(6),'base64').toString(),at=text.indexOf(':'),ok=at>0&&proxyAuth(config.credentials,text.slice(0,at),text.slice(at+1));if(ok)attempts.delete(socket.remoteAddress||'');else failed(socket);return ok&&await admitSocket(socket);};
 let server;
 if(config.type==='socks5'||config.type==='socks5-tls'){if(usesTLS(config.type)&&!tls)throw Error('TLS代理缺少有效证书');server=(usesTLS(config.type)?callback=>tlsSocket.createServer({...tls,handshakeTimeout:7000},callback):callback=>net.createServer(callback))(async socket=>{
  track(socket);const reader=socketReader(socket);let back,authenticated=false;
  try{if(!allowed(socket)||!permit())throw Error('代理不可用');const hello=await reader.read(2);if(hello[0]!==5||!hello[1])throw Error('代理握手错误');const methods=await reader.read(hello[1]);if(!methods.includes(2)){failed(socket);socket.end(Buffer.from([5,255]),()=>socket.destroy());return;}socket.write(Buffer.from([5,2]));const a=await reader.read(2);if(a[0]!==1)throw Error('代理认证失败');const username=(await reader.read(a[1])).toString();const length=(await reader.read(1))[0],password=(await reader.read(length)).toString();if(!proxyAuth(config.credentials,username,password)||!permit()||!await admitSocket(socket)){failed(socket);socket.end(Buffer.from([1,1]),()=>socket.destroy());return;}authenticated=true;attempts.delete(socket.remoteAddress||'');socket.write(Buffer.from([1,0]));const request=await reader.read(4);if(request[0]!==5||request[1]!==1||request[2]!==0)throw Error('仅支持TCP连接');let targetHost;if(request[3]===1)targetHost=[...await reader.read(4)].join('.');else if(request[3]===3)targetHost=(await reader.read((await reader.read(1))[0])).toString();else throw Error('目标地址不受支持');const bytes=await reader.read(2),target=proxyTarget(targetHost,bytes.readUInt16BE());back=await connect(target);if(!permit())throw Error('代理权限已关闭');socket.write(Buffer.from([5,0,0,1,0,0,0,0,0,0]));bridge(socket,back,reader.release());back=null;
  }catch{if(!authenticated)failed(socket);reader.release();back?.destroy();if(!socket.destroyed)socket.end(Buffer.from([5,1,0,1,0,0,0,0,0,0]),()=>socket.destroy());}finally{reader.release();}
 });}
 else{
  const handler=async(req,res)=>{
   if(!await authenticate(req,req.socket)){res.writeHead(407,{'Proxy-Authenticate':'Basic realm="LLHH"','Connection':'close'});res.end();return;}
   let back,agent;
   try{const url=new URL(req.url);if(url.protocol!=='http:'||url.username||url.password)throw Error('代理目标不正确');const target=proxyTarget(url.hostname,Number(url.port||80));back=await connect(target);if(!permit()||req.destroyed||res.destroyed)throw Error('代理权限已关闭');track(back);active.add(req.socket);req.socket.once('close',()=>{active.delete(req.socket);back.destroy();});agent=new http.Agent({keepAlive:false});agent.createConnection=()=>back;const headers={...req.headers,host:url.host,connection:'close'};delete headers['proxy-authorization'];delete headers['proxy-connection'];for(const key of String(req.headers.connection||'').split(',').map(s=>s.trim().toLowerCase()))if(key&&key!=='host')delete headers[key];const outgoing=http.request({hostname:target.host,port:target.port,path:url.pathname+url.search,method:req.method,headers,agent},response=>{res.writeHead(response.statusCode,{...response.headers,connection:'close'});response.pipe(res);});outgoing.on('error',()=>res.destroy());req.on('aborted',()=>outgoing.destroy());res.on('close',()=>{outgoing.destroy();agent.destroy();});req.pipe(outgoing);back.resume();
   }catch{back?.destroy();agent?.destroy();if(!res.headersSent)res.writeHead(502,{'Connection':'close'});res.end();}
  };
  if(config.type==='https'){if(!tls)throw Error('HTTPS代理缺少有效证书');server=https.createServer({...tls,handshakeTimeout:7000,maxHeaderSize:16384},handler);}else server=http.createServer({maxHeaderSize:16384},handler);
  server.on('connection',track);server.on('clientError',(_error,socket)=>socket.destroy());server.requestTimeout=30000;server.headersTimeout=10000;
  server.on('connect',async(req,socket,head)=>{let back;try{if(!await authenticate(req,socket)){socket.end('HTTP/1.1 407 Proxy Authentication Required\r\nProxy-Authenticate: Basic realm="LLHH"\r\nConnection: close\r\n\r\n');return;}if(!/^[a-z0-9.-]+:\d{1,5}$/i.test(req.url)||head.length>65536)throw Error();const at=req.url.lastIndexOf(':'),target=proxyTarget(req.url.slice(0,at),Number(req.url.slice(at+1)));back=await connect(target);if(!permit())throw Error();socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');bridge(socket,back,head);back=null;}catch{back?.destroy();socket.destroy();}});
 }
 server.on('connection',track);server.on('tlsClientError',()=>{});server.on('error',onError);server.maxConnections=maxConnections;await new Promise((ok,no)=>{server.once('error',no);server.listen(config.port,host,()=>{server.off('error',no);ok();});});
 return{port:server.address().port,connections:()=>active.size,updateTLS(material){if(!usesTLS(config.type))throw Error('当前入口没有启用TLS');server.setSecureContext(material);},revoke(){for(const socket of sockets)socket.destroy();},async close(){closed=true;for(const socket of sockets)socket.destroy();await new Promise(ok=>server.close(()=>ok()));}};
}
