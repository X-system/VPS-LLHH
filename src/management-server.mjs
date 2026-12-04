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

// One existing port, with separate HTTP management and HTTPS machine channels.
// No listener, firewall rule, saved origin or proxy configuration is replaced.
export function createManagementServer({tls,handler}){
 const contexts=new Map(),primaryContext=tls?createSecureContext(tls):undefined;let fallback=primaryContext;
 const plain=http.createServer(handler),secure=https.createServer({...tls,SNICallback:(name,callback)=>callback(null,contexts.get(name.toLowerCase())||primaryContext||fallback)},handler);
 hardenHttpServer(plain,handler);hardenHttpServer(secure,handler);
 const sockets=new Set();
 const server=net.createServer(socket=>{
  sockets.add(socket);socket.once('close',()=>sockets.delete(socket));socket.on('error',()=>{});
  socket.setTimeout(10000,()=>socket.destroy());
  socket.once('data',chunk=>{
   socket.pause();socket.setTimeout(0);
   (chunk[0]===22?secure:plain).emit('connection',socket);socket.unshift(chunk);socket.resume();
  });
 });
 for(const key of ['requestTimeout','headersTimeout','keepAliveTimeout'])Object.defineProperty(server,key,{get:()=>plain[key],set:value=>{plain[key]=secure[key]=value;}});
 server.addPairingCertificate=({domain,cert,key,ip})=>{const context=createSecureContext({cert,key});if(domain)contexts.set(domain.toLowerCase(),context);if(ip)contexts.set(ip.toLowerCase(),context);if(ip||!fallback){fallback=context;secure.setSecureContext({cert,key});}};
 server.closeIdleConnections=()=>{plain.closeIdleConnections();secure.closeIdleConnections();};
 server.closeAllConnections=()=>{for(const socket of sockets)socket.destroy();};
 const close=server.close.bind(server);server.close=callback=>{const result=close(callback);server.closeIdleConnections();return result;};
 return server;
}
