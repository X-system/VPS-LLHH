import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openStore} from '../src/store.mjs';
import {createControllerService} from '../apps/controller/src/service.mjs';
import {createControlNextService} from '../apps/control-next/src/service.mjs';
import {createCoordinator} from '../apps/control-next/src/coordinator.mjs';
import {createWorker} from '../apps/control-next/src/worker.mjs';
import {createControllerNode} from '../apps/controller/src/node.mjs';
import {machinePath,enrollmentPath} from '../apps/control-next/src/protocol.mjs';

test('5000 用户分片、重放、单用户变更、撤权、分页与跨月恢复',{timeout:90000},async t=>{
 const dir=mkdtempSync(join(tmpdir(),'cap-test-'));
 let now=Date.UTC(2026,10,29,4);
 const store=await openStore({directory:join(dir,'c'),clock:()=>now});
 const agent=await openStore({directory:join(dir,'n'),clock:()=>now});
 store.set('settings',{...store.get('settings'),role:'controller'});
 const options={store,origin:'https://controller.invalid',tls:{cert:'fixture'}};
 const controller=createControllerService(options),model=controller.model;
 const service=createControlNextService({...options,model});
 t.after(async()=>{await service.close();await controller.wait();store.close();agent.close();rmSync(dir,{recursive:true,force:true})});
 const send=(path,env)=>service.machine(path,env);
 const worker=createWorker(agent),node=createControllerNode({store:agent});
 const invite=service.coordinator.createInvite({name:'lab',role:'relay'});
 worker.acceptEnrollment(send(enrollmentPath,worker.beginEnrollment(invite,'192.0.2.10')));
 const id=worker.nodeId,stream='hy2.direct';
 const snapshot={nodeId:id,serverName:'lab',role:'relay',lines:[{id:stream,name:'line',host:'lab.invalid',state:'available',port:43000}]};
 let sequence=0;
 const request=(counters=[],configCompression)=>{
  const b=agent.get('controller-binding');
  return worker.request({sequence:++sequence,snapshot,counters,presence:[],appliedRevision:0,configSync:1,configCompression,receivedRevision:b.receivedRevision,baseHash:b.baseHash});
 };
 async function receive(req,check=()=>{}){
  const res=send(machinePath,req);
  check(res.value.report.command);
  await worker.acceptResponse(res,send);
  node.stage(res.value.report.command);node.applyPending();
  return res.value.report.command;
 }
 await receive(request());
 const userId=randomUUID(),insert=store.db.prepare('INSERT INTO cc_users VALUES(?,?,?,?,?,?,?,?,?)');
 const grant=store.db.prepare('INSERT INTO cc_grants VALUES(?,?,?,1)');
 store.transaction(()=>{
  for(let i=0;i<5000;i++){
   const uid=i?randomUUID():userId;
   insert.run(uid,'User'+i,1,10000,null,store.seal(JSON.stringify({vmess:randomUUID(),hy2:randomUUID(),trojan:randomUUID()})),randomUUID(),null,now+i);
   grant.run(uid,id,stream);
  }
  store.db.exec('UPDATE cc_nodes SET revision=revision+1');
 });
 const req=request(),first=send(machinePath,req);
 assert.ok(first.value.report.command.transfer.parts>=2);
 const previous=agent.get('controller-binding').receivedRevision;
 await assert.rejects(worker.acceptResponse(structuredClone(first),async(path,env)=>{
  const page=send(path,env);page.value.part='invalid';return page;
 }));
 assert.equal(agent.get('controller-binding').receivedRevision,previous);
 assert.deepEqual(first,send(machinePath,req));
 const pageCount=()=>store.db.prepare('SELECT COUNT(*) n FROM next_config_pages WHERE node_id=?').get(id).n;
 assert.equal(pageCount(),first.value.report.command.transfer.parts);
 const full=await receive(req);
 assert.equal(full.users.length,5000);
 assert.deepEqual(full,model.command(id));
 const other=full.users.find(u=>u.id!==userId).id;
 const unchanged=()=>agent.db.prepare('SELECT credentials FROM users WHERE id=?').get(other).credentials;
 const prior=unchanged();
 assert.equal((await receive(request())).unchanged,true);
 assert.equal(pageCount(),0);
 const isolated=model.command(id,0);
 isolated.users[0].credentials.hy2='mutated';
 assert.notEqual(model.command(id,0).users[0].credentials.hy2,'mutated');
 model.saveUser({name:'Changed',grants:[{nodeId:id,stream}],quota:10000},userId);
 const one=c=>assert.equal(c.transfer.body.users.length,1);
 const changed=await receive(request(),one);
 assert.deepEqual(changed,model.command(id));assert.equal(unchanged(),prior);
 const spent=await receive(request([{userId,stream,epoch:'e1',up:10000,down:0}]),one);
 assert.equal(spent.users.find(u=>u.id===userId).enabled,false);
 const page=async query=>controller.api('overview','GET',null,null,new URLSearchParams(query));
 const data=await page('page=2');
 assert.equal(data.users.length,20);assert.equal(data.totals.users,5000);
 const light=await page('page=2&rows=1&focus='+userId);
 assert.equal(light.users.length,20);assert.equal(light.focusUser.id,userId);
 assert.equal('nodes' in light,false);assert.equal('totals' in light,false);
 assert.deepEqual(light.pagination,data.pagination);
 assert.equal((await page('page=1&rows=1&status=quota')).users[0].id,userId);
 assert.equal((await page('page=1&search=changed&status=quota')).users[0].id,userId);
 now+=4*86400000;
 const reset=await receive(request(),one);
 assert.equal(reset.users.find(u=>u.id===userId).enabled,true);
 model.deleteUser(userId);
 const removal=request([{userId,stream,epoch:'after-delete',up:7,down:13}]);
 const firstRemoval=send(machinePath,removal);
 assert.deepEqual(firstRemoval,send(machinePath,removal));
 const deleted=await receive(removal,c=>{
  assert.deepEqual(c.transfer.body.removed,[userId]);
  assert.deepEqual(c.transfer.body.users,[]);
 });
 assert.equal(deleted.users.some(u=>u.id===userId),false);
 assert.equal(model.command(id).users.find(u=>u.id===userId).enabled,false);
 assert.equal(agent.db.prepare('SELECT enabled FROM users WHERE id=?').get(userId).enabled,0);
 assert.equal(agent.db.prepare('SELECT lines FROM user_lines WHERE user_id=?').get(userId).lines,'[]');
 assert.deepEqual({...model.deletedUsage()},{up:13,down:7});
 // Simulate an old installation whose historical accounts outnumber live ones.
 const oldRevision=deleted.revision;
 store.transaction(()=>{
  const ciphertext=store.db.prepare('SELECT credentials FROM cc_users WHERE id=?').get(userId).credentials;
  const retired=store.db.prepare('INSERT INTO cc_grants VALUES(?,?,?,0)');
  for(let i=0;i<10001;i++){
   const uid=randomUUID();
   insert.run(uid,'retired-'+i,0,null,null,ciphertext,randomUUID(),now,now-i);
   retired.run(uid,id,stream);
  }
  store.db.prepare("UPDATE cc_config_base SET scope='legacy' WHERE node=?").run(id);
 });
 const migration=request([],'deflate');
 const live=await receive(migration,c=>{
  assert.equal(c.transfer.encoding,'deflate');
  assert.ok(c.transfer.parts>0&&c.transfer.parts<first.value.report.command.transfer.parts);
 });
 assert.ok(live.revision>oldRevision);
 assert.equal(live.users.length,4999);
 assert.equal(live.users.some(u=>u.name.startsWith('retired-')),false);
 assert.equal((await receive(request())).unchanged,true);
 const db=store.db;
 db.prepare('INSERT INTO next_config_pages VALUES(?,?,0,?)').run(id,999,store.seal('fixture'));
 db.prepare('INSERT OR IGNORE INTO cc_config_changes VALUES(?,?)').run(id,other);
 model.removeNode(id);
 db.prepare('UPDATE cc_users SET enabled=0 WHERE id=?').run(other);
 for(const table of ['cc_config_changes','cc_config_base','next_config_pages']){
  assert.equal(db.prepare('SELECT COUNT(*) n FROM '+table).get().n,0);
 }
 assert.deepEqual({...model.deletedUsage()},{up:13,down:7});

});


test('节点基准丢失后同版本补全，再次撤权正常且拒绝同版本篡改',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'cap-base-')),store=await openStore({directory:join(dir,'c')}),agent=await openStore({directory:join(dir,'n')});
 store.set('settings',{...store.get('settings'),role:'controller'});
 const options={store,origin:'https://controller.invalid',tls:{cert:'fixture'}},controller=createControllerService(options),model=controller.model,service=createControlNextService({...options,model});
 t.after(async()=>{await service.close();await controller.wait();store.close();agent.close();rmSync(dir,{recursive:true,force:true});});
 const send=(path,env)=>service.machine(path,env),worker=createWorker(agent);
 worker.acceptEnrollment(send(enrollmentPath,worker.beginEnrollment(service.coordinator.createInvite({name:'lab',role:'relay'}),'192.0.2.10')));
 const sent=[];
 const node=createControllerNode({store:agent,transport:async(_target,report)=>{
  sent.push(report);const response=send(machinePath,worker.request(report));await worker.acceptResponse(response,send);return response.value.report;
 }});
 await node.sync();node.applyPending();
 const id=worker.nodeId,stream='hy2.direct',snapshot={nodeId:id,serverName:'lab',role:'relay',lines:[{id:stream,name:'line',host:'lab.invalid',state:'available',port:43000}]};
 // Register the line before assigning a user, through the production signed exchange.
 const b=agent.get('controller-binding'),response=send(machinePath,worker.request({...sent.at(-1),sequence:sent.at(-1).sequence+1,snapshot,receivedRevision:b.receivedRevision,baseHash:b.baseHash}));
 await worker.acceptResponse(response,send);node.stage(response.value.report.command);node.applyPending();agent.set('controller-report-sequence',response.value.sequence);
 const u=model.saveUser({name:'test',grants:[{nodeId:id,stream}]});
 await node.sync();node.applyPending();assert.ok(agent.get('controller-config-base'));
 const revision=agent.get('controller-binding').receivedRevision,command=JSON.parse(agent.unseal(agent.get('controller-config-base')));
 agent.set('controller-config-base',null);
 assert.throws(()=>node.stage({...command,users:[]}),/同一版本/);
 await node.sync();
 assert.equal(sent.at(-1).receivedRevision,0);assert.equal(sent.at(-1).baseHash,null);
 assert.equal(agent.get('controller-binding').receivedRevision,revision);assert.ok(agent.get('controller-config-base'));
 model.deleteUser(u.id);await node.sync();node.applyPending();
 assert.equal(agent.db.prepare('SELECT enabled FROM users WHERE id=?').get(u.id).enabled,0);
});


test('增量回复丢失且基准消失时重放原请求，确认流量后取全量执行撤权',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'cap-replay-')),store=await openStore({directory:join(dir,'c')}),agent=await openStore({directory:join(dir,'n')});
 store.set('settings',{...store.get('settings'),role:'controller'});
 const options={store,origin:'https://controller.invalid',tls:{cert:'fixture'}},controller=createControllerService(options),model=controller.model,service=createControlNextService({...options,model});
 t.after(async()=>{await service.close();await controller.wait();store.close();agent.close();rmSync(dir,{recursive:true,force:true});});
 const send=(path,env)=>service.machine(path,env),worker=createWorker(agent);
 worker.acceptEnrollment(send(enrollmentPath,worker.beginEnrollment(service.coordinator.createInvite({name:'lab',role:'relay'}),'192.0.2.10')));
 const stream='hy2.direct',id=worker.nodeId,snapshot={nodeId:id,serverName:'lab',role:'relay',lines:[{id:stream,name:'line',host:'lab.invalid',state:'available',port:43000}]};
 agent.set('relay-config',agent.seal(JSON.stringify({domain:'lab.invalid',ports:{hy2:{direct:43000}}})));
 let lose=false,tamper=false,requests=[],deltas=0;
 const node=createControllerNode({store:agent,transport:async(_target,report)=>{
  const request=worker.request({...report,snapshot});requests.push(JSON.stringify(request));
  const response=send(machinePath,request);if(response.value.report?.command?.transfer?.body?.base)deltas++;
  if(lose){lose=false;throw Error('lost reply');}
  if(tamper){tamper=false;response.value.report.command.transfer.target='invalid';}
  await worker.acceptResponse(response,send);return response.value.report;
 }});
 await node.sync();node.applyPending();const u=model.saveUser({name:'test',grants:[{nodeId:id,stream}]});await node.sync();node.applyPending();
 // HY2 raw counters use the core perspective. The controller presents user up/down.
 agent.applyTraffic({userId:u.id,stream,epoch:'lab',up:20,down:10});
 model.saveUser({name:'changed',enabled:false,grants:[{nodeId:id,stream}]},u.id);
 const revision=agent.get('controller-binding').receivedRevision;lose=true;await node.sync();
 assert.equal(model.usage(u.id).month.up,10);assert.equal(model.usage(u.id).month.down,20);
 agent.set('controller-config-base',null);const out=agent.get('controller-outbox'),pending=agent.get('agent-pending-request');
 tamper=true;await node.sync();assert.equal(agent.get('controller-outbox'),out);assert.equal(agent.get('agent-pending-request'),pending);
 await node.sync();
 assert.equal(requests.at(-1),requests.at(-2));assert.equal(requests.at(-1),requests.at(-3));assert.ok(deltas>=3);
 assert.equal(agent.get('controller-outbox'),null);assert.equal(agent.get('agent-pending-request'),null);
 assert.equal(agent.get('controller-binding').receivedRevision,revision);assert.equal(agent.get('controller-sync-health').ok,false);
 assert.equal(agent.db.prepare('SELECT name FROM users WHERE id=?').get(u.id).name,'test');
 assert.equal(agent.get('controller-pending'),null);
 const replay=JSON.parse(requests.at(-1)).value;
 await node.sync();node.applyPending();
 const fresh=JSON.parse(requests.at(-1)).value;
 assert.equal(fresh.sequence,replay.sequence+1);assert.equal(fresh.report.sequence,replay.report.sequence+1);
 assert.equal(fresh.report.receivedRevision,0);assert.equal(fresh.report.baseHash,null);assert.deepEqual(fresh.report.counters,[]);
 assert.equal(agent.get('controller-sync-health').ok,true);assert.ok(agent.get('controller-config-base'));
 assert.equal(agent.db.prepare('SELECT enabled FROM users WHERE id=?').get(u.id).enabled,0);
 assert.equal(model.usage(u.id).month.up,10);assert.equal(model.usage(u.id).month.down,20);
 await node.sync();assert.equal(model.usage(u.id).month.up,10);assert.equal(model.usage(u.id).month.down,20);
});

test('独立协调器撤销后清理分片，拒绝重放正常回复，重启回收旧残留',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'cap-revoke-'));
 const store=await openStore({directory:join(dir,'c')}),agent=await openStore({directory:join(dir,'n')});
 t.after(()=>{store.close();agent.close();rmSync(dir,{recursive:true,force:true});});
 const c=createCoordinator(store),worker=createWorker(agent);
 const invite=c.createInvite({name:'lab',role:'relay'});
 worker.acceptEnrollment(c.enroll(worker.beginEnrollment(invite,'192.0.2.10')));
 const req=worker.request(),id=worker.nodeId;
 c.exchange(req);
 const stale=()=>store.db.prepare('INSERT INTO next_config_pages VALUES(?,?,0,?)').run(id,1,store.seal('fixture'));
 const count=()=>store.db.prepare('SELECT COUNT(*) n FROM next_config_pages').get().n;
 stale();
 c.revoke(id);
 assert.equal(count(),0);
 assert.throws(()=>c.exchange(req),e=>e.status===401);
 stale();
 createCoordinator(store);
 assert.equal(count(),0);
});
