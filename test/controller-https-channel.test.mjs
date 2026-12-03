import test from 'node:test';
import assert from 'node:assert/strict';
import https from 'node:https';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createApp} from '../src/server.mjs';
import {openStore} from '../src/store.mjs';
import {createControllerService} from '../apps/controller/src/service.mjs';
import {controllerRequest,decodeControllerInvite,tlsFingerprint,controllerPath} from '../apps/controller/src/transport.mjs';
import {certificate} from './tls-fixture.mjs';

test('HTTP管理取得辅助HTTPS后可生成总控邀请并真实绑定，管理域名仍隔离且禁止明文重放',async t=>{
 const dirs=[],material={domain:'relay.example.com',...certificate('relay.example.com')};
 const directory=mkdtempSync(join(tmpdir(),'llhh-controller-aux-'));dirs.push(directory);
 // Select the port before creating the configured origin.
 const {default:net}=await import('node:net');const probe=net.createServer();await new Promise(r=>probe.listen(0,'127.0.0.1',r));const port=probe.address().port;await new Promise(r=>probe.close(r));
 const origin='http://127.0.0.1:'+port;
 const app=await createApp({directory,password:'fixture-only',origin,healthEnabled:false,pairingCertificateProvider:async()=>material,pairingResolveDomain:async()=>['127.0.0.1'],allowLocalPairing:true,systemRequest:async action=>action==='inspect'?{publicIPv4:'127.0.0.1'}:{}});
 await new Promise(r=>app.server.listen(port,'127.0.0.1',r));app.store.set('onboarded',true);
 const ownerDir=mkdtempSync(join(tmpdir(),'llhh-controller-aux-owner-'));dirs.push(ownerDir);const owner=await openStore({directory:ownerDir,password:'fixture-only'});
 const service=createControllerService({store:owner,origin:'https://controller.example.com',tls:certificate(),transport:(target,payload,options)=>controllerRequest(target,payload,{...options,allowLocal:true,resolve:async()=>[{address:'127.0.0.1',family:4}]})});
 t.after(async()=>{await service.wait();owner.close();await app.close();for(const dir of dirs)rmSync(dir,{recursive:true,force:true});});
 const invite=await app.controllerNode.invite(),target=decodeControllerInvite(invite.invite);
 assert.equal(new URL(target.url).protocol,'https:');assert.equal(new URL(target.url).pathname,controllerPath);assert.equal(target.fingerprint,tlsFingerprint(material.cert));
 const enrolled=await service.api('nodes','POST',{invite:invite.invite});assert.equal(enrolled.node.id,app.store.get('identity'));assert.equal(app.controllerNode.view().confirmed,true);
 const prefix='/'+app.store.get('entrance').value+'/';assert.equal((await fetch(origin+prefix+'api/meta')).status,200);
 const status=await new Promise((resolve,reject)=>https.get({hostname:'127.0.0.1',port,path:prefix,servername:material.domain,headers:{Host:material.domain+':'+port},ca:material.cert,agent:false},res=>{res.resume();res.on('end',()=>resolve(res.statusCode));}).on('error',reject));assert.equal(status,404);
 const replay=await fetch(origin+controllerPath,{method:'POST',headers:{authorization:'Bearer '+target.token,'content-type':'application/json'},body:JSON.stringify({action:'inspect'})});assert.equal(replay.status,404);
});

test('没有可用TLS证书的HTTP管理不能伪造总控HTTPS邀请',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'llhh-controller-no-aux-'));const app=await createApp({directory:dir,password:'fixture-only',origin:'http://127.0.0.1:18443',healthEnabled:false});
 await new Promise(r=>app.server.listen(0,'127.0.0.1',r));app.store.set('onboarded',true);t.after(async()=>{await app.close();rmSync(dir,{recursive:true,force:true});});
 await assert.rejects(app.controllerNode.invite(),/HTTPS/);assert.equal(app.store.get('controller-invite'),undefined);
});
