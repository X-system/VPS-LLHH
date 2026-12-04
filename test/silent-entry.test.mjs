import test from'node:test';import assert from'node:assert/strict';import net from'node:net';import tls from'node:tls';
import{mkdtempSync,rmSync}from'node:fs';import{tmpdir}from'node:os';import{join}from'node:path';
import{createApp}from'../src/server.mjs';import{certificate}from'./tls-fixture.mjs';

function wire(port,message,material){return new Promise((resolve,reject)=>{
 let connected=false,parts=[];const socket=material?tls.connect({host:'127.0.0.1',port,ca:material.cert},send):net.connect({host:'127.0.0.1',port},send);
 function send(){connected=true;socket.write(message);}socket.on('data',c=>parts.push(c));socket.on('error',e=>{if(!connected||e.code!=='ECONNRESET')reject(e);});socket.on('close',()=>connected?resolve(Buffer.concat(parts).toString()):reject(Error('ConnectionNotEstablished')));socket.setTimeout(3000,()=>{socket.destroy();reject(Error('ServerDidNotClose'));});
});}
const request=(path,{method='GET',headers='',body=''}={})=>`${method} ${path} HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n${headers}${body?'Content-Length: '+Buffer.byteLength(body)+'\r\n':''}\r\n${body}`;
for(const role of['relay','exit','controller'])for(const transport of['http','https','mux'])test(`${role} ${transport}：错误入口零响应；正确入口、登录和订阅可用；解析错误及协议升级不泄露页面`,async t=>{
 const directory=mkdtempSync(join(tmpdir(),'llhh-silent-entry-')),material=transport==='http'?null:certificate(),app=await createApp({directory,password:'local-only',controller:role==='controller',tls:material||undefined,healthEnabled:false,...(transport==='mux'?{origin:'https://127.0.0.1',allowedOrigins:['http://127.0.0.1'],pairingCertificateProvider:async()=>null,...(role==='controller'?{production:true,systemRequest:async()=>({})}:{})}:{})});
 if(role!=='controller')app.store.set('settings',{...app.store.get('settings'),role});await new Promise(r=>app.server.listen(0,'127.0.0.1',r));t.after(async()=>{app.server.closeAllConnections?.();await app.close();rmSync(directory,{recursive:true,force:true});});const port=app.server.address().port,prefix='/'+app.store.get('entrance').value+'/';
 for(const encrypted of transport==='mux'?[false,true]:[transport==='https']){
  const cert=encrypted?material:undefined,probe=message=>wire(port,message,cert);
  for(const path of['/','/favicon.ico','/robots.txt','/login','/api/meta','/app.js','/wrong/','/sub/wrong','/sub/'+'x'.repeat(43),prefix.slice(0,-1),prefix+'%2e%2e/secret',prefix+'../secret'])assert.equal(await probe(request(path)),'',path);
  for(const method of['HEAD','POST','OPTIONS','TRACE'])assert.equal(await probe(request('/',{method})),'',method);
  for(const expect of['100-continue','unknown'])assert.equal(await probe(request('/',{method:'POST',headers:'Expect: '+expect+'\r\n'})),'');
  assert.equal(await probe(request('/',{headers:'X-Original-URL: '+prefix+'\r\nX-Forwarded-Host: localhost\r\nCookie: vps_session=not-a-session\r\n'})),'');
  assert.equal(await probe(request('/',{headers:'Connection: keep-alive\r\n'})+request(prefix)),'');
  for(const path of['/node-link/att','/node-link/att-identity','/node-link/controller','/node-report/controller']){
   assert.equal(await probe(request(path)),'');
   for(const body of['{}','null','[1]','{broken'])assert.equal(await probe(request(path,{method:'POST',headers:'Authorization: Bearer '+'x'.repeat(43)+'\r\n',body})),'',path+body);
  }
  assert.equal(await probe(request('/',{headers:'Connection: Upgrade\r\nUpgrade: websocket\r\n'})),'');assert.equal(await probe(request('example.com:443',{method:'CONNECT'})),'');
  assert.equal(await probe('GET / HTTP/1.1\r\nHost: localhost\r\nBad Header: x\r\n\r\n'),'');
  assert.match(await probe(request(prefix)),/^HTTP\/1\.1 200/);assert.match(await probe(request(prefix+'app.js')),/^HTTP\/1\.1 200/);assert.match(await probe(request(prefix+'api/settings')),/^HTTP\/1\.1 401/);
  const loginBody=JSON.stringify({username:'admin',password:'local-only'});assert.match(await probe(request(prefix+'api/login',{method:'POST',headers:'Content-Type: application/json\r\nExpect: 100-continue\r\n',body:loginBody})),/^HTTP\/1\.1 100 Continue[\s\S]*HTTP\/1\.1 200/);
  if(role==='controller'){const user=app.controller.model.saveUser({name:'订阅验收',grants:[]}),sub=app.controller.model.subscription(user.id);assert.match(await probe(request('/sub/'+sub.token)),/^HTTP\/1\.1 200/);app.controller.model.deleteUser(user.id);assert.equal(await probe(request('/sub/'+sub.token)),'');}
 }
 app.store.rotateEntrance();assert.equal(await wire(port,request(prefix),material||undefined),'');assert.match(await wire(port,request('/'+app.store.get('entrance').value+'/'),material||undefined),/^HTTP\/1\.1 200/);
});
