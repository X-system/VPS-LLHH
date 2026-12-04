import test from 'node:test';
import assert from 'node:assert/strict';
import https from 'node:https';
import {createManagementServer} from '../src/management-server.mjs';
import {certificate} from './tls-fixture.mjs';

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
