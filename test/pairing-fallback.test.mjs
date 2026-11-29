import test from'node:test';import assert from'node:assert/strict';
import net from'node:net';import https from'node:https';
import{mkdtempSync,rmSync}from'node:fs';import{tmpdir}from'node:os';import{join}from'node:path';
import{createApp}from'../src/server.mjs';import{setupDriver}from'./setup-fixture.mjs';import{certificate}from'./tls-fixture.mjs';
import{decodeInvite,pairingRequest,pairingPath}from'../src/pairing-transport.mjs';
async function port(){const server=net.createServer();await new Promise(r=>server.listen(0,'127.0.0.1',r));const n=server.address().port;await new Promise(r=>server.close(r));return n;}
async function node(t,role,{domain=false,mainTls=false}={}){
 const directory=mkdtempSync(join(tmpdir(),'llhh-pair-fallback-')),p=await port(),driver=setupDriver({role,publicIPv4:role==='relay'?'11.0.0.1':'11.0.0.2'}),material=domain?{domain:role+'.example.com',...certificate(role+'.example.com')}:null;
 const tls=mainTls?certificate():undefined,origin=(mainTls?'https':'http')+'://127.0.0.1:'+p;
 const app=await createApp({directory,password:'fixture-only',origin,tls,systemRequest:driver.request,healthEnabled:false,pairingCertificateProvider:async()=>material,pairingResolveDomain:async()=>['127.0.0.1'],allowLocalPairing:true,pairingTransport:(target,payload,options)=>pairingRequest(target,payload,{...options,resolve:async()=>[{address:'127.0.0.1',family:4}]})});app.store.set('settings',{...app.store.get('settings'),role,serverName:role+'测试'});
 await new Promise(r=>app.server.listen(p,'127.0.0.1',r));t.after(async()=>{await app.close();rmSync(directory,{recursive:true,force:true});});return{app,driver,origin,p,material,tls};
}
test('HTTP必须双方主动确认，未确认不生成密钥或发送请求；确认后可完成真实跨面板通信',async t=>{
 const relay=await node(t,'relay'),exit=await node(t,'exit');
 assert.equal((await relay.app.pairing.action({action:'transport'})).needsConfirmation,true);
 await assert.rejects(relay.app.pairing.action({action:'invite'}),/确认HTTP/);assert.equal(relay.app.pairing.view().invitation,null);
 const invitation=await relay.app.pairing.action({action:'invite',allowInsecure:true}),target=decodeInvite(invitation.key);assert.equal(target.insecure,true);
 assert.throws(()=>decodeInvite('ATT1.'+Buffer.from(JSON.stringify({...target,insecure:false})).toString('base64url')));
 await assert.rejects(exit.app.pairing.action({action:'connect',key:invitation.key}),/确认HTTP/);assert.equal(relay.app.pairing.view().pending,null);
 await exit.app.pairing.action({action:'connect',key:invitation.key,allowInsecure:true});const pending=relay.app.pairing.view().pending;assert.ok(pending);
 await relay.app.pairing.action({action:'approve',id:pending.id,confirmed:true});await exit.app.pairing.action({action:'poll'});assert.equal(exit.app.pairing.view().outgoing.state,'bound');
});
test('已有域名证书时仅为配对提供HTTPS，同端口HTTP管理仍可访问，不修改管理和线路设置',async t=>{
 const relay=await node(t,'relay',{domain:true}),exit=await node(t,'exit',{domain:true});const before=structuredClone(relay.app.store.get('settings'));
 const policy=await relay.app.pairing.action({action:'transport'});assert.equal(policy.needsConfirmation,false);assert.match(policy.endpoint.url,/https:\/\/relay.example.com:/);
 const invitation=await relay.app.pairing.action({action:'invite'});await exit.app.pairing.action({action:'connect',key:invitation.key});assert.ok(relay.app.pairing.view().pending);
 const prefix='/'+relay.app.store.get('entrance').value+'/';assert.equal((await fetch(relay.origin+prefix+'api/meta')).status,200);
 const result=await new Promise((resolve,reject)=>{https.get({hostname:'127.0.0.1',port:relay.p,path:prefix+'api/meta',servername:relay.material.domain,headers:{Host:relay.material.domain+':'+relay.p},ca:relay.material.cert,agent:false},res=>{res.resume();res.on('end',()=>resolve(res.statusCode));}).on('error',reject);});assert.equal(result,404);
 assert.deepEqual(relay.app.store.get('settings'),before);assert.equal(relay.driver.calls.filter(c=>['panel-configure','configure-relay','configure-network'].includes(c.action)).length,0);
});
test('HTTPS生成的密钥不能在HTTP重放，新增TLS能力也不开放明文管理入口',async t=>{
 const relay=await node(t,'relay',{mainTls:true}),invitation=await relay.app.pairing.action({action:'invite'}),target=decodeInvite(invitation.key);
 const response=await fetch('http://127.0.0.1:'+relay.p+pairingPath,{method:'POST',headers:{authorization:'Bearer '+target.token,'content-type':'application/json'},body:JSON.stringify({action:'request'})});assert.equal(response.status,404);
 assert.equal((await fetch('http://127.0.0.1:'+relay.p+'/'+relay.app.store.get('entrance').value+'/api/meta')).status,404);
});
