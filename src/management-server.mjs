import net from'node:net';
import http from'node:http';
import https from'node:https';
import{createSecureContext}from'node:tls';

export function hardenHttpServer(server,handler){
 server.on('clientError',(_error,socket)=>socket.destroy());
 server.on('upgrade',(_request,socket)=>socket.destroy());
 server.on('connect',(_request,socket)=>socket.destroy());
 // Let admission decide before Node can emit an automatic 100 or 417 response.
 server.on('checkContinue',handler);server.on('checkExpectation',handler);
 return server;
}

// The multiplexer owns the TCP sockets, while HTTPS wraps them in different
// TLSSockets. Node's HTTP idle list alone misses TLS preconnects and handshakes.
export function drainOnClose(server,{channels=[server],drainTimeoutMs=15000,unclassified}={}){
 const raw=new Set(),sessions=new Map();
 let closing=false;
 server.on('connection',socket=>{
  raw.add(socket);
  socket.once('close',()=>raw.delete(socket));
  if(closing)socket.destroy();
 });
 function connected(socket){
  if(closing){socket.destroy();return;}
  sessions.set(socket,0);
  socket.once('close',()=>sessions.delete(socket));
 }
 function begin(req,res){
  const socket=req.socket;
  sessions.set(socket,(sessions.get(socket)||0)+1);
  res.once('finish',()=>{
   if(!sessions.has(socket))return;
   const left=sessions.get(socket)-1;
   sessions.set(socket,left);
   if(closing&&!left&&!socket.destroyed&&!socket.writableEnded)socket.end();
  });
 }
 for(const channel of channels){
  channel.prependListener(channel instanceof https.Server?'secureConnection':'connection',connected);
  for(const event of ['request','checkContinue','checkExpectation'])channel.prependListener(event,begin);
 }
 const close=server.close.bind(server);
 server.on('listening',()=>{closing=false;});
 server.close=callback=>{
  closing=true;
  const limit=setTimeout(()=>{for(const socket of raw)socket.destroy();},drainTimeoutMs);
  limit.unref();
  const result=close(error=>{clearTimeout(limit);callback?.(error);});
  if(unclassified)for(const socket of unclassified)socket.destroy();
  for(const [socket,inFlight] of sessions)if(!inFlight&&!socket.destroyed&&!socket.writableEnded)socket.end();
  return result;
 };
 if(unclassified)server.closeAllConnections=()=>{for(const socket of raw)socket.destroy();};
 return server;
}

// One existing port, with separate HTTP management and HTTPS machine channels.
// No listener, firewall rule, saved origin or proxy configuration is replaced.
export function createManagementServer({tls,handler,drainTimeoutMs}){
 const contexts=new Map(),primaryContext=tls?createSecureContext(tls):undefined;let fallback=primaryContext;
 const plain=http.createServer(handler),secure=https.createServer({...tls,SNICallback:(name,callback)=>callback(null,contexts.get(name.toLowerCase())||primaryContext||fallback)},handler);
 hardenHttpServer(plain,handler);hardenHttpServer(secure,handler);
 const unclassified=new Set();
 const server=net.createServer(socket=>{
  unclassified.add(socket);socket.once('close',()=>unclassified.delete(socket));socket.on('error',()=>{});
  socket.setTimeout(10000,()=>socket.destroy());
  socket.once('data',chunk=>{
   unclassified.delete(socket);socket.pause();socket.setTimeout(0);
   (chunk[0]===22?secure:plain).emit('connection',socket);socket.unshift(chunk);socket.resume();
  });
 });
 for(const key of ['requestTimeout','headersTimeout','keepAliveTimeout'])Object.defineProperty(server,key,{get:()=>plain[key],set:value=>{plain[key]=secure[key]=value;}});
 server.addPairingCertificate=({domain,cert,key,ip})=>{const context=createSecureContext({cert,key});if(domain)contexts.set(domain.toLowerCase(),context);if(ip)contexts.set(ip.toLowerCase(),context);if(ip||!fallback){fallback=context;secure.setSecureContext({cert,key});}};
 server.closeIdleConnections=()=>{plain.closeIdleConnections();secure.closeIdleConnections();};
 return drainOnClose(server,{channels:[plain,secure],drainTimeoutMs,unclassified});
}
