import test from 'node:test';
import assert from 'node:assert/strict';
import https from 'node:https';
import tls from 'node:tls';
import net from 'node:net';
import {once} from 'node:events';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createApp} from '../src/server.mjs';
import {createManagementServer} from '../src/management-server.mjs';
import {certificate} from './tls-fixture.mjs';

const listen=async server=>{
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 return {host:'127.0.0.1',port:server.address().port};
};
const closeServer=server=>new Promise((resolve,reject)=>server.close(error=>error?reject(error):resolve()));

test('管理端退出立即收回空闲预连接，并让已经接收的 HTTPS 保存请求正常完成',{timeout:8000},async t=>{
 const material=certificate(),started=Promise.withResolvers(),release=Promise.withResolvers();
 const server=createManagementServer({tls:material,handler:async(req,res)=>{
  started.resolve();await release.promise;res.end('saved');
 }});
 const options={...await listen(server),ca:material.cert};
 const idle=tls.connect(options),silent=net.connect(options);
 t.after(async()=>{release.resolve();idle.destroy();silent.destroy();server.closeAllConnections();if(server.listening)await closeServer(server);});
 await Promise.all([once(idle,'secureConnect'),once(silent,'connect')]);
 const request=new Promise((resolve,reject)=>{
  const r=https.request({...options,method:'POST',agent:false},res=>{
   let data='';res.on('data',b=>data+=b);res.on('end',()=>resolve(data));
  });r.on('error',reject);r.end('data');
 });
 await started.promise;
 const drained=Promise.all([once(idle,'close'),once(silent,'close')]);
 let closed=false;const done=closeServer(server).then(()=>{closed=true;});
 await drained;assert.equal(closed,false);assert.equal(server.listening,false);
 release.resolve();assert.equal(await request,'saved');await done;
});

test('管理端退出对没有结束的请求设置排空上限',{timeout:6000},async t=>{
 const started=Promise.withResolvers(),server=createManagementServer({handler:()=>started.resolve(),drainTimeoutMs:100});
 const socket=net.connect(await listen(server));
 t.after(()=>{socket.destroy();server.closeAllConnections();});
 socket.write('GET / HTTP/1.1\r\nHost: localhost\r\n\r\n');
 await started.promise;
 const at=performance.now();
 await Promise.all([closeServer(server),once(socket,'close')]);
 assert.ok(performance.now()-at>=70);
});

test('总控和机器通信端口同时排空预连接，重复关闭不重复释放数据库',{timeout:12000},async t=>{
 const dir=mkdtempSync(join(tmpdir(),'llhh-drain-')),probe=net.createServer();
 const aux=await listen(probe);await closeServer(probe);
 const material=certificate(),app=await createApp({directory:dir,tls:material,controller:true,controlNext:true,
  communicationPort:aux.port,healthEnabled:false,fetchImpl:async()=>{throw Error('offline');}});
 const main=await listen(app.server);
 const held=[main,aux].map(o=>tls.connect({...o,ca:material.cert}));
 t.after(async()=>{for(const socket of held)socket.destroy();await app.close();rmSync(dir,{recursive:true,force:true});});
 await Promise.all(held.map(socket=>once(socket,'secureConnect')));
 const drained=held.map(socket=>once(socket,'close'));
 const first=app.close();
 assert.equal(app.close(),first);
 await Promise.all([first,...drained]);
});

function request(server,{servername,ca}={}){
 return new Promise((resolve,reject)=>https.get({hostname:'127.0.0.1',port:server.address().port,servername,ca,agent:false},res=>{const fingerprint=res.socket.getPeerCertificate().fingerprint256;res.resume();res.on('end',()=>resolve({status:res.statusCode,fingerprint}));}).on('error',reject));
}
test('辅助IP证书不覆盖主域名SNI证书；不带SNI的IP连接仍使用IP证书',async t=>{
 const main=certificate('management.example.test'),ip=certificate(),server=createManagementServer({tls:main,handler:(_q,r)=>r.end('ok')});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(async()=>{server.closeAllConnections();await new Promise(r=>server.close(r));});
 server.addPairingCertificate({ip:'127.0.0.1',...ip});
 const {X509Certificate}=await import('node:crypto');
 const domain=await request(server,{servername:'management.example.test',ca:[main.cert,ip.cert]});assert.equal(domain.status,200);assert.equal(domain.fingerprint,new X509Certificate(main.cert).fingerprint256);
 const literal=await request(server,{servername:'',ca:[main.cert,ip.cert]});assert.equal(literal.status,200);assert.equal(literal.fingerprint,new X509Certificate(ip.cert).fingerprint256);
 const literalWithSni=await request(server,{servername:'127.0.0.1',ca:ip.cert});assert.equal(literalWithSni.status,200);assert.equal(literalWithSni.fingerprint,new X509Certificate(ip.cert).fingerprint256);
 const renewedDomain=certificate('management.example.test'),renewedIp=certificate();server.addPairingCertificate({domain:'management.example.test',...renewedDomain});server.addPairingCertificate({ip:'127.0.0.1',...renewedIp});
 for(const servername of ['', '127.0.0.1'])assert.equal((await request(server,{servername,ca:renewedIp.cert})).fingerprint,new X509Certificate(renewedIp.cert).fingerprint256);
 assert.equal((await request(server,{servername:'management.example.test',ca:renewedDomain.cert})).fingerprint,new X509Certificate(renewedDomain.cert).fingerprint256);
 await assert.rejects(request(server,{servername:'unrelated.example.test',ca:[main.cert,ip.cert]}),{code:'ERR_TLS_CERT_ALTNAME_INVALID'});
});

test('已注册的辅助机器通道域名保留自己的证书，初始HTTP安装也能启用辅助TLS',async t=>{
 const main=certificate('management.example.test'),aux=certificate('machine.example.test'),server=createManagementServer({handler:(_q,r)=>r.end('ok')});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(async()=>{server.closeAllConnections();await new Promise(r=>server.close(r));});
 server.addPairingCertificate({domain:'machine.example.test',...aux});assert.equal((await request(server,{servername:'machine.example.test',ca:aux.cert})).status,200);
 await assert.rejects(request(server,{servername:'management.example.test',ca:aux.cert}),{code:'ERR_TLS_CERT_ALTNAME_INVALID'});
});
