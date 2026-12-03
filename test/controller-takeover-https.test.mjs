import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createServer} from 'node:net';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createApp} from '../src/server.mjs';
import {HttpError} from '../src/validation.mjs';
import {token} from '../src/security.mjs';
import {certificate} from './tls-fixture.mjs';
import {controllerRequest} from '../apps/controller/src/transport.mjs';

async function port(){const s=createServer();await new Promise(r=>s.listen(0,'127.0.0.1',r));const value=s.address().port;await new Promise(r=>s.close(r));return value;}
test('真实双向HTTPS校验失败不清空；节点重启后保留用户与待确认状态，同一邀请重试成功',async t=>{
 const dirs=[mkdtempSync(join(tmpdir(),'takeover-https-node-')),mkdtempSync(join(tmpdir(),'takeover-https-controller-'))],apps=new Set(),ports=[await port(),await port()];
 const certs=[certificate(),certificate()];
 const options=i=>({directory:dirs[i],password:'fixture-only',origin:'https://127.0.0.1:'+ports[i],tls:certs[i],controller:i===1,allowLocalController:true,healthEnabled:false});
 const make=async i=>{const app=await createApp(options(i));apps.add(app);app.store.set('onboarded',true);await new Promise(r=>app.server.listen(ports[i],'127.0.0.1',r));return app;};
 let n=await make(0),c=await make(1);t.after(async()=>{for(const a of apps)await a.close();for(const d of dirs)rmSync(d,{recursive:true,force:true});});
 const id=randomUUID();n.store.db.prepare('INSERT INTO users VALUES(?,?,?,?,?,?,?,?,?)').run(id,'Existing independent user',1,'["hy2"]','["direct"]',null,null,n.store.seal(JSON.stringify({vmess:randomUUID(),hy2:token(),subscription:token()})),Date.now());
 const valid=c.controller.model.enrollmentReady;c.controller.model.enrollmentReady=()=>{throw new HttpError(503,'暂不可用');};
 const invite=(await n.controllerNode.invite({confirmedLocalUserRemoval:true})).invite;
 const first=await c.controller.api('nodes','POST',{invite});assert.equal(first.confirmationPending,true);assert.equal(n.store.db.prepare('SELECT COUNT(*) n FROM users').get().n,1);assert.equal(n.controllerNode.view().mode,'standalone');
 await n.close();apps.delete(n);n=await make(0);assert.equal(n.controllerNode.view().pendingTakeover,true);assert.equal(n.store.db.prepare('SELECT COUNT(*) n FROM users').get().n,1);
 c.controller.model.enrollmentReady=valid;
 const second=await c.controller.api('nodes','POST',{invite});if(second.confirmationPending)await controllerRequest(c.controller.model.nodeTarget(n.store.get('identity')),{action:'confirm',controllerId:c.store.get('identity')},{allowLocal:true});assert.equal(second.confirmationPending,undefined);assert.equal(n.controllerNode.view().confirmed,true);assert.equal(n.store.db.prepare('SELECT COUNT(*) n FROM users').get().n,0);
 assert.equal(c.controller.model.nodes().length,1);assert.equal(c.controller.model.nodes()[0].id,n.store.get('identity'));
});
