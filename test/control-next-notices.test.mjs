import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openStore} from '../src/store.mjs';
import {enqueueEvent,configureBark,dispatchEvents} from '../src/bark.mjs';
import {setNotificationEnabled} from '../src/alert-settings.mjs';
import {observeIncident} from '../src/incidents.mjs';
import {createControllerModel} from '../apps/controller/src/model.mjs';
import {createControlNextService} from '../apps/control-next/src/service.mjs';
import {createHeadlessNode} from '../apps/control-next/src/node.mjs';
import {createWorker} from '../apps/control-next/src/worker.mjs';
import {createNodeNotices,readNoticeHistory} from '../apps/control-next/src/node-notices.mjs';
import {machinePath} from '../apps/control-next/src/protocol.mjs';
import {serverHealthGroup} from '../apps/control-next/src/health-groups.mjs';

async function fixture(t,role='relay'){
 let now=1800000000000;
 const root=mkdtempSync(join(tmpdir(),'node-notices-')),clock=()=>now;
 const create=directory=>openStore({directory:join(root,directory),clock,password:'local-only'});
 const owner=await create('owner'),node=await create('node');
 owner.set('settings',{...owner.get('settings'),role:'controller'});
 for(const s of [owner,node])s.set('notification-ready-at',0);
 const model=createControllerModel(owner),service=createControlNextService({store:owner,model,origin:'https://controller.invalid'});
 const worker=createWorker(node),invite=service.coordinator.createInvite({name:'测试机',role});
 worker.acceptEnrollment(service.coordinator.enroll(worker.beginEnrollment(invite,'192.0.2.20')));
 const sent=[],outbox=createNodeNotices(node);
 t.after(async()=>{await service.close();owner.close();node.close();rmSync(root,{recursive:true,force:true});});
 const send=async(fetchImpl=async(_,o)=>{sent.push(JSON.parse(o.body));return {ok:true,json:async()=>({code:200})};})=>
  dispatchEvents(owner,{fetchImpl,delegate:async()=>({accepted:false})});
 const configure=events=>configureBark(owner,{pushUrl:'https://bark.invalid/fixtureOnly',events});
 const history=async()=> (await service.api('nodes/'+worker.nodeId+'/notifications','GET')).events;
 const state=id=>node.db.prepare('SELECT status FROM events WHERE id=?').get(id)?.status;
 let sequence=0;
 const pack=({fault=false,state='available',items=outbox.collect(),sampleSequence}={})=>{
  const stream='hy2.direct';
  const snapshot={nodeId:worker.nodeId,role,serverName:'测试机',lines:role==='relay'?[{id:stream,name:'测试直出',host:'node.invalid',port:40000,state}]:[]};
  return worker.request({sequence:sampleSequence??++sequence,sampledAt:now,appliedRevision:model.command(worker.nodeId).revision,
   snapshot,counters:[],presence:[],next:{protectiveStops:fault?[{stream,at:now,reason:'guard'}]:[]},nodeEvents:items});
 };
 const complete=async req=>{
  const reply=service.machine(machinePath,req);
  await worker.acceptResponse(reply);
  outbox.acknowledge(req.value.report?.nodeEvents,reply.value.report.eventAcks);
  return reply.value.report;
 };
 return {node,owner,service,worker,history,state,send,sent,configure,outbox,pack,complete,tick:options=>complete(pack(options)),advance:ms=>now+=ms};
}

test('新通信中携带的旧采样不能覆盖保护状态或提前确认事件',async t=>{
 const f=await fixture(t);
 await f.tick();await f.tick();
 const key='next-info-'+f.worker.nodeId,prior=f.owner.get(key);
 assert.ok(prior);
 const stale=await f.tick({sampleSequence:1,fault:true,state:'unavailable'});
 assert.equal(stale.ack,2);
 assert.deepEqual(f.owner.get(key),prior);
 assert.equal(stale.eventAcks,undefined);
});

test('无面板节点签名上报、重传、两阶段确认、一次故障一次恢复，不透传日志或私密数据',async t=>{
 const f=await fixture(t,'exit');f.configure(['service.failed']);
 const key='peer:sensitivePeerKey',data={line:'sensitive-peer-name',body:'raw-log-private',user:'sensitive-user',url:'https://private.invalid'};
 const event=observeIncident(f.node,key,{failed:true,type:'upstream.disconnected',...data});
 const req=f.pack();
 assert.doesNotMatch(JSON.stringify(req),/sensitive|private/);
 const initial=f.service.machine(machinePath,req);
 assert.equal(initial.value.report.eventAcks[0].status,'received');
 assert.deepEqual(f.worker.request({}),req,'丢失回执后重发签名请求');
 await f.complete(req);assert.equal(f.state(event),'received');
 await f.tick();assert.equal((await f.history()).length,1);
 await f.send();await f.tick();assert.equal(f.state(event),'accepted');
 const recovery=observeIncident(f.node,key,{failed:false,recoveryType:'upstream.connected'});
 await f.tick();await f.send();await f.tick();await f.send();
 assert.equal(f.state(recovery),'accepted');
 assert.equal(f.sent.length,2);assert.match(f.sent[0].body,/测试机.*上游中转.*断开/);assert.match(f.sent[1].body,/恢复/);
 assert.doesNotMatch(JSON.stringify([f.sent,await f.history()]),/sensitive|private/);
 assert.deepEqual((await f.history()).map(r=>r.status),['accepted','accepted']);
 const details=serverHealthGroup(f.owner,{id:f.worker.nodeId,online:true,role:'exit',lines:[]}).children.at(-1).facts;
 assert.equal(details.filter(r=>r.value.includes('Bark 已受理')).length,2);
 assert.doesNotMatch(JSON.stringify(details),/sensitive|private|已送达/);
 assert.equal(f.owner.db.prepare('SELECT COUNT(*) n FROM events').get().n,2);
});

test('与已有保护停线共用通知，不再多推一组故障和恢复',async t=>{
 const f=await fixture(t);f.configure();
 const open=observeIncident(f.node,'line:hy2.direct',{failed:true,type:'service.failed'});
 await f.tick({state:'unavailable',fault:true});await f.send();
 await f.tick({state:'unavailable',fault:true});assert.equal(f.state(open),'accepted');
 const close=observeIncident(f.node,'line:hy2.direct',{failed:false,recoveryType:'service.recovered'});
 await f.tick();await f.send();await f.tick();
 assert.equal(f.sent.length,2);assert.match(f.sent[0].body,/保护性停止/);assert.match(f.sent[1].body,/恢复运行/);
 assert.equal(f.state(close),'accepted');
});

test('新节点无 Bark 或总控过滤时回执明确，恢复不补发，旧总控没有回执时保留未确认',async t=>{
 const f=await fixture(t);
 const before=observeIncident(f.node,'guard',{failed:true,type:'service.failed'});
 f.outbox.acknowledge(f.outbox.collect(),undefined);
 assert.equal(f.state(before),'pending');
 await f.tick();assert.equal(f.state(before),'unconfigured');
 f.configure(['service.failed']);
 const oldRecovery=observeIncident(f.node,'guard',{failed:false});
 const filtered=observeIncident(f.node,'metric:host.memory',{failed:true,type:'host.memory'});
 await f.tick();assert.equal(f.state(oldRecovery),'superseded');assert.equal(f.state(filtered),'disabled');
 setNotificationEnabled(f.owner,{enabled:false});
 const off=observeIncident(f.node,'wg',{failed:true,type:'tunnel.failed'});
 await f.tick();assert.equal(f.state(off),'disabled');
 setNotificationEnabled(f.owner,{enabled:true});await f.send();
 assert.equal(f.sent.length,0);
});

test('历史积压只留档，延迟的签名故障不会在恢复通信时补推',async t=>{
 const f=await fixture(t);
 const stale=enqueueEvent(f.owner,'service.failed',{body:'old'});
 const item=observeIncident(f.node,'wg',{failed:true,type:'tunnel.failed'}),req=f.pack();
 f.advance(15*60000);
 f.configure();await f.complete(req);
 assert.equal(f.state(item),'expired');await f.send();
 assert.equal(f.owner.db.prepare('SELECT status FROM events WHERE id=?').get(stale).status,'expired');
 assert.equal(f.sent.length,0);
 f.node.set('next-notices-initialized',false);
 const fresh=enqueueEvent(f.node,'service.failed',{body:'legacy'});
 f.advance(15*86400000);
 const restart=createNodeNotices(f.node);
 assert.deepEqual(restart.collect(),[]);assert.equal(f.state(fresh),'expired');
});

test('传输告警只认可当前节点的固定线路和枚举，第三方失败不会变成已受理',async t=>{
 const f=await fixture(t);f.configure();
 const event=observeIncident(f.node,'transport:hy2.direct',{failed:true,type:'service.failed',body:'sensitive'});
 const [valid]=f.outbox.collect();
 const invalid=[{...valid,id:randomUUID(),type:'user.quota'},{...valid,id:randomUUID(),scope:'unknown'},
  {...valid,id:randomUUID(),stream:'trojan.att',incident:randomUUID()}];
 const a=await f.tick({items:[...invalid,{...valid,body:'private',url:'https://private.invalid'}]});
 assert.equal(a.ack,1);assert.equal(a.eventAcks.length,2);
 await f.send(async()=>({ok:false}));
 await f.tick();assert.equal(f.state(event),'failed');
 assert.equal(f.owner.db.prepare('SELECT count(*) n FROM events').get().n,1);
 assert.doesNotMatch(JSON.stringify(await f.history()),/sensitive|private/);
 const b=await f.tick({items:Array(17).fill(valid)});
 assert.deepEqual(b.eventAcks,[]);assert.equal(b.ack,3);
});

test('通知超出签名上限时优先发送权限报告，通知仍待上报，主报告自身过大仍报错',async t=>{
 const f=await fixture(t);
 const event=observeIncident(f.node,'guard',{failed:true,type:'service.failed'});
 const report={padding:'x'.repeat(1024*1024-190)};
 assert.throws(()=>f.outbox.request(f.worker,{padding:'x'.repeat(1024*1024)}),{status:413});
 const envelope=f.outbox.request(f.worker,report);
 assert.deepEqual(envelope.value.report,report);
 assert.equal(f.state(event),'pending');
});

test('两次心跳间短暂断线并恢复只推送一次，两个回执指向同一条通知',async t=>{
 const f=await fixture(t);f.configure();
 const key='line:hy2.direct';
 const open=observeIncident(f.node,key,{failed:true,type:'service.failed'});
 f.advance(5000);
 const close=observeIncident(f.node,key,{failed:false,recoveryType:'service.recovered'});
 await f.tick();await f.send();await f.tick();await f.send();
 assert.equal(f.sent.length,1);assert.match(f.sent[0].body,/短暂异常.*恢复/);
 assert.equal(f.state(open),'accepted');assert.equal(f.state(close),'accepted');
 const rows=await f.history();assert.equal(rows.length,2);assert.equal(rows[0].delivery,rows[1].delivery);
 assert.deepEqual(readNoticeHistory(f.owner,f.worker.nodeId,1),rows.slice(0,1));
 assert.deepEqual(readNoticeHistory(f.owner,'other',1),[]);
 assert.deepEqual(readNoticeHistory(f.node,f.worker.nodeId),[]);
});

test('真实无面板节点主循环通过已有通道转送内存告警并接收受理状态',async t=>{
 const f=await fixture(t);f.configure(['host.memory']);
 const status={profiles:{},desired:{},network:{configured:false},guardPresent:true,certificate:{}};
 const request=async action=>{
  if(action==='inspect')return {publicIPv4:'192.0.2.20',physicalInterface:'eth0'};
  if(action==='status')return status;
  if(action==='certificate-status')return {};
  if(action==='stop-all')return {};
  throw Error('unsupported fixture operation');
 };
 const node=await createHeadlessNode({store:f.node,origin:'https://controller.invalid',request,transport:async(path,envelope)=>f.service.machine(path,envelope)});
 try{
  const event=observeIncident(f.node,'metric:host.memory',{failed:true,type:'host.memory',body:'sensitive'});
  await node.tick();assert.equal(f.state(event),'received');
  await f.send();await node.tick();
  assert.equal(f.state(event),'accepted');assert.equal(f.sent.length,1);assert.match(f.sent[0].body,/内存/);
 }finally{await node.close();}
});
