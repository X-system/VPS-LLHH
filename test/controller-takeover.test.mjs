import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {openStore} from '../src/store.mjs';
import {token} from '../src/security.mjs';
import {controllerManaged,controllerAuthorizationValid} from '../src/controller-mode.mjs';
import {createAuthService} from '../src/auth-service.mjs';
import {createControllerNode} from '../apps/controller/src/node.mjs';
import {createControllerService} from '../apps/controller/src/service.mjs';
import {certificate} from './tls-fixture.mjs';

async function fixture(t){
 let now=Date.now(),rejectProof=false,stops=0;
 const dirs=[mkdtempSync(join(tmpdir(),'takeover-node-')),mkdtempSync(join(tmpdir(),'takeover-owner-'))];
 const n=await openStore({directory:dirs[0],password:'fixture-only',clock:()=>now}),c=await openStore({directory:dirs[1],password:'fixture-only',clock:()=>now});
 n.set('settings',{...n.get('settings'),role:'relay',serverName:'Existing relay'});n.set('onboarded',true);n.set('runtime',{maintenance:false,emergencyStop:false});
 const config={domain:'node.example.com',publicIPv4:'11.0.0.2',ports:{hy2:{direct:8443,att:443},vmess:{direct:18002,att:18001}}};
 n.set('relay-config',n.seal(JSON.stringify(config)));n.set('network-config',n.seal(JSON.stringify({marker:'existing-att-pairing'})));n.set('certificate-settings',n.seal(JSON.stringify({domain:config.domain,marker:'existing-certificate'})));n.set('att-binding',{name:'Existing exit'});
 const keep=Object.fromEntries(['settings','relay-config','network-config','certificate-settings','att-binding'].map(k=>[k,n.get(k)]));
 const old={id:randomUUID(),secret:token(),subscription:token()};
 n.db.prepare('INSERT INTO users VALUES(?,?,?,?,?,?,?,?,?)').run(old.id,'Independent',1,'["hy2"]','["direct"]',null,null,n.seal(JSON.stringify({vmess:randomUUID(),hy2:old.secret,subscription:old.subscription})),now);
 n.db.prepare('INSERT INTO subscriptions VALUES(?,?)').run(old.subscription,old.id);n.db.prepare('INSERT INTO user_lines VALUES(?,?)').run(old.id,'["hy2.direct"]');
 const authKey=token();n.set('auth-services',n.seal(JSON.stringify({'hy2.direct':authKey})));const auth=createAuthService({directory:dirs[0],clock:()=>now});await new Promise(r=>auth.server.listen(0,'127.0.0.1',r));
 let node,service;
 const transport=async(target,payload)=>{
  if(payload.action==='enrollment-check'){if(rejectProof)throw Error('offline');return service.model.enrollmentReady(payload.nodeId,target.token,payload.controllerId);}
  if(target.url.includes('node-report'))return service.model.report(payload.nodeId,target.token,payload);
  return node.machine(target.token,payload);
 };
 node=createControllerNode({store:n,origin:'https://node.example.com',tls:certificate(),transport,stop:async()=>{stops++;}});
 service=createControllerService({store:c,origin:'https://controller.example.com',tls:certificate(),transport});
 t.after(async()=>{await node.wait();await service.wait();await auth.close();n.close();c.close();for(const d of dirs)rmSync(d,{recursive:true,force:true});});
 const oldAuth=async()=>{const r=await fetch('http://127.0.0.1:'+auth.server.address().port+'/hy2/direct/'+authKey,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({auth:old.id+':'+old.secret})});return(await r.json()).ok;};
 return{n,c,node,service,old,keep,oldAuth,reject:value=>rejectProof=value,advance:ms=>now+=ms,stops:()=>stops,kept:()=>{for(const[k,v]of Object.entries(keep))assert.deepEqual(n.get(k),v);}};
}

test('独立用户切总控须明确确认；验证中断保留用户、订阅与旧鉴权，重试成功才原子清除',async t=>{
 const f=await fixture(t);assert.throws(()=>f.node.invite(),/确认/);assert.equal(await f.oldAuth(),true);assert.equal(f.n.get('controller-binding'),undefined);
 const invite=f.node.invite({confirmedLocalUserRemoval:true}).invite;assert.equal(await f.oldAuth(),true);f.reject(true);
 const pending=await f.service.api('nodes','POST',{invite});assert.equal(pending.confirmationPending,true);assert.equal(f.node.view().pendingTakeover,true);assert.equal(controllerManaged(f.n),false);assert.equal(controllerAuthorizationValid(f.n),true);
 assert.equal(await f.oldAuth(),true);assert.equal(f.n.db.prepare('SELECT COUNT(*) n FROM subscriptions').get().n,1);f.kept();
 f.reject(false);const done=await f.service.api('nodes','POST',{invite});assert.equal(done.confirmationPending,undefined);assert.equal(f.node.view().confirmed,true);assert.equal(f.n.db.prepare('SELECT COUNT(*) n FROM users').get().n,0);assert.equal(f.n.db.prepare('SELECT COUNT(*) n FROM subscriptions').get().n,0);assert.equal(await f.oldAuth(),false);f.kept();
 const target=f.service.model.nodeTarget(done.node.id);await f.node.machine(target.token,{action:'confirm',controllerId:f.c.get('identity')});assert.equal(f.n.db.prepare("SELECT COUNT(*) n FROM audit WHERE event='经确认清除独立用户及订阅，切换总控管理'").get().n,1);
 await f.node.detach();assert.equal(f.stops(),1);assert.equal(f.n.db.prepare('SELECT COUNT(*) n FROM users').get().n,0);assert.equal(f.n.db.prepare('SELECT COUNT(*) n FROM subscriptions').get().n,0);f.kept();
});

test('确认期间修改用户或确认过期均不能清空，取消后重新确认可继续接入，无需重装',async t=>{
 for(const change of ['edit','expire']){
  const f=await fixture(t);f.reject(true);let invite=f.node.invite({confirmedLocalUserRemoval:true}).invite;await f.service.api('nodes','POST',{invite});f.reject(false);
  if(change==='edit')f.n.db.prepare('UPDATE users SET name=? WHERE id=?').run('Changed user',f.old.id);else f.advance(16*60000);
  const target=f.service.model.nodeTarget(f.n.get('identity'));await assert.rejects(f.node.machine(target.token,{action:'confirm',controllerId:f.c.get('identity')}),/已变化|过期/);assert.equal(await f.oldAuth(),true);f.kept();
  f.node.cancelEnrollment();assert.equal(f.node.view().pendingTakeover,false);assert.equal(await f.oldAuth(),true);
  invite=f.node.invite({confirmedLocalUserRemoval:true}).invite;const result=await f.service.api('nodes','POST',{invite});assert.equal(result.confirmationPending,undefined);assert.equal(await f.oldAuth(),false);f.kept();
 }
});

test('未完成确认不能下发用户配置，取消和待确认解除均保留独立用户',async t=>{
 const f=await fixture(t);f.reject(true);const invite=f.node.invite({confirmedLocalUserRemoval:true}).invite;await f.service.api('nodes','POST',{invite});assert.throws(()=>f.node.stage({controllerId:f.c.get('identity'),nodeId:f.n.get('identity'),revision:1,offlinePolicy:'keep-last',users:[]}),/校验/);
 await f.node.detach();assert.equal(f.stops(),0);assert.equal(await f.oldAuth(),true);assert.equal(f.node.view().mode,'standalone');f.kept();
});
