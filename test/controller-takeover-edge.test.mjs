import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {openStore} from '../src/store.mjs';
import {token} from '../src/security.mjs';
import {controllerManaged,controllerAuthorizationValid} from '../src/controller-mode.mjs';
import {createControllerNode} from '../apps/controller/src/node.mjs';
import {certificate} from './tls-fixture.mjs';

async function fixture(t){
 const dir=mkdtempSync(join(tmpdir(),'takeover-edge-'));let store=await openStore({directory:dir,password:'fixture-only'});
 store.set('settings',{...store.get('settings'),role:'exit'});store.set('onboarded',true);
 const make=(extra={})=>createControllerNode({store,origin:'https://node.example.com',tls:certificate(),...extra});
 t.after(()=>{store.close();rmSync(dir,{recursive:true,force:true});});
 const add=()=>{const id=randomUUID();store.db.prepare('INSERT INTO users VALUES(?,?,?,?,?,?,?,?,?)').run(id,'Independent',1,'["hy2"]','["direct"]',null,null,store.seal(JSON.stringify({vmess:randomUUID(),hy2:token(),subscription:token()})),Date.now());return id;};
 const input=()=>({action:'bind',controllerId:randomUUID(),reportTarget:{url:'https://controller.example.com/node-report/controller',fingerprint:'a'.repeat(64),token:token()}});
 return {store,make,add,input,reopen:async()=>{store.close();store=await openStore({directory:dir,password:'fixture-only'});return store;}};
}

test('bind等待管理地址时新增独立用户，必须拒绝绑定并保持独立鉴权',async t=>{
 const f=await fixture(t),node=f.make(),invite=node.invite().invite,secret=JSON.parse(Buffer.from(invite.slice(6),'base64url')).token;
 const pending=node.machine(secret,f.input());f.add();
 await assert.rejects(pending,/用户|确认|变化/);
 assert.equal(controllerManaged(f.store),false);assert.equal(controllerAuthorizationValid(f.store),true);
});

test('bind等待管理地址时取消邀请，必须不能恢复已取消的接入',async t=>{
 const f=await fixture(t);f.add();const node=f.make(),invite=node.invite({confirmedLocalUserRemoval:true}).invite,secret=JSON.parse(Buffer.from(invite.slice(6),'base64url')).token;
 const pending=node.machine(secret,f.input());node.cancelEnrollment();
 await assert.rejects(pending,/取消|变化|无效|过期/);
 assert.equal(f.store.get('controller-binding'),null);
});

test('待确认绑定重启后仍保留用户，验证失败不能清空',async t=>{
 const f=await fixture(t);f.add();let node=f.make(),invite=node.invite({confirmedLocalUserRemoval:true}).invite,secret=JSON.parse(Buffer.from(invite.slice(6),'base64url')).token,input=f.input();
 const bound=await node.machine(secret,input);const reopened=await f.reopen();node=f.make({transport:async()=>{throw Error('offline');}});
 assert.equal(node.view().pendingTakeover,true);assert.equal(controllerManaged(reopened),false);assert.equal(controllerAuthorizationValid(reopened),true);
 await assert.rejects(node.machine(bound.target.token,{action:'confirm',controllerId:input.controllerId}),/offline/);
 assert.equal(reopened.db.prepare('SELECT COUNT(*) n FROM users').get().n,1);
 node.cancelEnrollment();assert.equal(node.view().mode,'standalone');
});


test('待确认期间原用户流量不能污染总控上报队列',async t=>{
 const f=await fixture(t),id=f.add(),node=f.make({transport:async(_target,payload)=>({ok:true,controllerId:payload.controllerId})});
 const invite=node.invite({confirmedLocalUserRemoval:true}).invite,secret=JSON.parse(Buffer.from(invite.slice(6),'base64url')).token,input=f.input();
 const bound=await node.machine(secret,input);
 f.store.applyTraffic({userId:id,stream:'hy2.direct',epoch:'fixture-epoch',up:100,down:200});
 await node.machine(bound.target.token,{action:'confirm',controllerId:input.controllerId});
 assert.equal(f.store.db.prepare('SELECT COUNT(*) n FROM controller_usage_days').get().n,0);
 assert.equal(f.store.db.prepare('SELECT COUNT(*) n FROM controller_usage').get().n,0);
});
