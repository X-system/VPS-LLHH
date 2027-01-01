import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openStore} from '../src/store.mjs';
import {configureBark,dispatchEvents} from '../src/bark.mjs';
import {setNotificationEnabled} from '../src/alert-settings.mjs';
import {createControllerModel} from '../apps/controller/src/model.mjs';
import {createControlNextService} from '../apps/control-next/src/service.mjs';
import {createWorker} from '../apps/control-next/src/worker.mjs';
import {machinePath} from '../apps/control-next/src/protocol.mjs';
import {createLineWatch} from '../src/line-watch.mjs';
import {serverHealthGroup} from '../apps/control-next/src/health-groups.mjs';

const stream='hy2.att';
async function fixture(t){
 let now=1800000000000,sequence=0;
 const root=mkdtempSync(join(tmpdir(),'watch-receipts-')),clock=()=>now;
 const open=name=>openStore({directory:join(root,name),clock,password:'fixture-only'});
 let store=await open('owner'),model,service;
 const agent=await open('agent'),worker=createWorker(agent),id=worker.nodeId;
 const start=()=>{
  model=createControllerModel(store);
  service=createControlNextService({store,model,origin:'https://controller.invalid',fetch:()=>assert.fail('禁止外部请求')});
 };
 const restart=async()=>{await service.close();store.close();store=await open('owner');start();};
 store.set('settings',{...store.get('settings'),role:'controller'});
 store.set('notification-ready-at',0);start();
 t.after(async()=>{await service.close();store.close();agent.close();rmSync(root,{force:true,recursive:true});});
 const invite=service.coordinator.createInvite({name:'模拟中转',role:'relay'});
 worker.acceptEnrollment(service.coordinator.enroll(worker.beginEnrollment(invite,'192.0.2.31')));
 store.set('cc-line-names',{[id+':'+stream]:'测试家宽'});
 const event=(type,fields={})=>({id:randomUUID(),type,at:now,stream,...fields});
 const push=async({phase='retry',state='available',events=[],sample,legacy=false,fields={},nodeEvents=[]}={})=>{
  const snapshot={nodeId:id,role:'relay',serverName:'模拟中转',lines:[{id:stream,host:'node.invalid',name:'原线路',state,port:40000}]};
  const watch={lines:{[stream]:{phase,checkedAt:now,nextAt:now+180000,...fields}},events};
  const packet=worker.request({sequence:sample??++sequence,sampledAt:now,appliedRevision:model.command(id).revision,
   snapshot,counters:[],presence:[],nodeEvents,next:{protectiveStops:[],...(!legacy?{lineWatch:watch}:{})}});
  const reply=service.machine(machinePath,packet);
  await worker.acceptResponse(reply);
  return reply.value.report;
 };
 const sent=[];
 const dispatch=async()=>dispatchEvents(store,{max:16,delegate:async()=>({accepted:false}),fetchImpl:async(_,req)=>{
  sent.push(JSON.parse(req.body));return {ok:true,json:async()=>({code:200})};
 }});
 return {push,event,restart,dispatch,sent,advance:ms=>now+=ms,clock,store:()=>store,view:()=>model.nodes()[0],tick:()=>service.tick(),
  configure:()=>configureBark(store,{pushUrl:'https://bark.invalid/fixtureOnly',events:['service.failed']}),
  api:path=>service.api(path,'GET'),history:async()=>(await service.api('nodes/'+id+'/notifications','GET')).events};
}

test('签名巡检报告持久去重，七种通知按总控线路名发送，重启后重传只确认',async t=>{
 const f=await fixture(t);f.configure();
 const events=['down','rebootPending','rebooting','rebooted','failed','recovered','rearmed'].map(type=>f.event(type,{reason:'listener',action:'restart',message:'private-message',line:'fake-name'}));
 const ids=events.map(e=>e.id);
 assert.deepEqual((await f.push({events:[...events,events[0]]})).lineWatchAcks,ids);
 await f.restart();
 assert.deepEqual((await f.push({events})).lineWatchAcks,ids);
 await f.dispatch();
 assert.equal(f.sent.length,7);
 const patterns=[/检测到“测试家宽”服务不通，正在自动处理/,/10 分钟后.*重启服务器/,/正在重启服务器/,/已重启完成/,/需要人工修复.*恢复前自动程序不会再尝试/,/服务已恢复/,/持续在线满 2 小时.*重新启用/];
 patterns.forEach((pattern,i)=>assert.match(f.sent[i].body,pattern));
 const history=await f.history();
 assert.equal(history.length,7);
 assert.ok(history.every(item=>item.scope==='watch'&&item.status==='accepted'));
 assert.doesNotMatch(JSON.stringify([history,f.sent]),/private-message|fake-name|原线路/);
});

test('总控状态、监控详情只展示允许字段，旧采样、断线和过期巡检不能伪装正常',async t=>{
 const f=await fixture(t);
 await f.push({legacy:true});
 assert.equal(f.view().lineWatch,undefined);
 const fields={reason:'listener',action:'restart',attempt:2,message:'private-message',raw:'private-payload'};
 await f.push({phase:'manual',fields});
 const state=(await f.api('state')).nodes[0],list=(await f.api('nodes')).nodes[0];
 assert.deepEqual(state.lineWatch,list.lineWatch);
 assert.deepEqual(state.lineWatch,f.view().lineWatch);
 assert.equal(state.info.lineWatch,undefined);
 assert.equal(state.lineWatch[stream].reason,'线路监听异常');
 assert.equal(state.lineWatch[stream].action,'重新启动线路服务');
 const item=serverHealthGroup(f.store(),f.view()).children[0];
 assert.equal(item.state,'red');assert.match(item.status,/人工/);
 assert.ok(item.facts.some(r=>r.label==='最近检测'));
 assert.doesNotMatch(JSON.stringify([state,list,item]),/private/);
 const stale=await f.push({sample:1,phase:'healthy',events:[f.event('down')]});
 assert.equal(stale.ack,2);assert.equal(stale.lineWatchAcks,undefined);
 assert.equal(f.view().lineWatch[stream].phase,'manual');
 await f.push({phase:'healthy'});assert.equal(f.view().lineWatch[stream].phase,'healthy');
 f.advance(120001);
 assert.equal(f.view().lineWatch[stream].phase,'unknown');
 await f.push({phase:'healthy',fields:{checkedAt:f.clock()-240001}});
 assert.equal(f.view().lineWatch[stream].phase,'unknown');
 assert.equal(serverHealthGroup(f.store(),f.view()).children[0].state,'grey');
 await f.push({phase:'healthy',state:'stopped'});assert.equal(f.view().lineWatch[stream].phase,'paused');
 await f.push({legacy:true});assert.equal(f.view().lineWatch,undefined);
});

test('无效项单独跳过，未配置、关闭 Bark、已过期、线路停止均可确认且不补推',async t=>{
 const f=await fixture(t);
 const item=f.event('rebooting');
 const bad=[null,{},f.event('constructor'),f.event('down',{id:'not-an-id'}),f.event('down',{stream:'bad.stream'})];
 const first=await f.push({events:[...bad,item],phase:'constructor'});
 assert.deepEqual(first.lineWatchAcks,[item.id]);assert.equal(f.view().lineWatch[stream].phase,'unknown');
 assert.equal((await f.history())[0].status,'unconfigured');
 f.configure();setNotificationEnabled(f.store(),{enabled:false});
 const confirmation=f.event('rebooted');
 assert.deepEqual((await f.push({events:[confirmation]})).lineWatchAcks,[confirmation.id]);
 setNotificationEnabled(f.store(),{enabled:true});
 const late=f.event('down',{at:f.clock()-15*60000}),stopped=f.event('failed');
 assert.deepEqual((await f.push({events:[late,stopped],state:'stopped'})).lineWatchAcks,[late.id,stopped.id]);
 const oversized=await f.push({events:Array.from({length:17},()=>f.event('down'))});
 assert.deepEqual(oversized.lineWatchAcks,[]);assert.equal(oversized.ack,4);
 await f.push({events:[item,confirmation,late,stopped]});await f.dispatch();
 assert.equal(f.sent.length,0);
 assert.deepEqual((await f.history()).map(x=>x.status).sort(),['disabled','expired','superseded','unconfigured']);
});

test('重启后彻底失联 10 分钟，总控即使重启也只提醒一次，已确认的重启不再触发',async t=>{
 const f=await fixture(t);f.configure();
 await f.push({phase:'scheduled',events:[f.event('rebooting')]});
 await f.restart();
 f.advance(599999);f.tick();await f.dispatch();
 assert.equal(f.sent.length,1);
 f.advance(1);f.tick();f.tick();await f.restart();f.tick();await f.dispatch();
 assert.equal(f.sent.length,2);assert.match(f.sent[1].body,/失联 10 分钟.*人工检查/);
 assert.equal((await f.history()).filter(row=>row.type==='bootTimeout').length,1);
 await f.push({phase:'scheduled',events:[f.event('rebooting')]});
 f.advance(10000);
 await f.push({phase:'verifying',events:[f.event('rebooted')]});
 f.advance(610000);f.tick();await f.dispatch();
 assert.equal(f.sent.length,4);assert.equal((await f.history()).filter(row=>row.type==='bootTimeout').length,1);
});

test('节点真实队列通过签名总控授权整机重启，与锁定、恢复和七个推送阶段联动',async t=>{
 const f=await fixture(t);f.configure();
 const cache=new Map([['settings',{role:'relay'}]]);
 const store={clock:f.clock,get:k=>structuredClone(cache.get(k)),set:(k,v)=>cache.set(k,structuredClone(v))};
 const system={autoRepair:true,networkDesired:true,desired:{[stream]:true},profiles:{[stream]:{active:true}}};
 const calls=[];let bootId='before',ok=false;
 const watch=createLineWatch({store,readBootId:async()=>bootId,readConfig:()=>({domain:'node.invalid'}),
  probe:async()=>({ok,reason:ok?'ok':'listener'}),request:async(name,data)=>{
   if(name==='status')return system;
   calls.push(name);return {armed:true,accepted:true};
  }});
 async function step(ms){
  f.advance(ms);await watch.tick(system);
  const {events,lines}=watch.report(),line=lines[stream];
  const ack=await f.push({phase:line.phase,fields:line,events});
  if(line.phase==='scheduled')assert.deepEqual(ack.lineWatchPermits,[events.find(e=>e.type==='rebooting').id]);
  watch.acknowledge(events,ack);
  await f.dispatch();
  return line.phase;
 }
 assert.equal(await step(0),'retry');await step(30_000);assert.equal(await step(60_000),'waiting');
 assert.equal(await step(600_000),'scheduled');assert.equal(await step(3000),'rebooting');
 bootId='after';
 assert.equal(await step(5000),'verifying');assert.equal(await step(60_000),'manual');
 ok=true;assert.equal(await step(180_000),'stabilizing');
 for(let n=0;n<40;n++)await step(180_000);
 assert.equal(f.view().lineWatch[stream].phase,'healthy');
 assert.deepEqual(calls,['watch-restart','watch-arm','watch-reboot']);
 assert.equal(f.sent.length,7);
 assert.deepEqual((await f.history()).reverse().map(e=>e.type),['down','rebootPending','rebooting','rebooted','failed','recovered','rearmed']);
});
test('总控仅为当前有效重启计划签回许可，旧消息和手动停线只签收',async t=>{
 const f=await fixture(t);
 for(const values of [{state:'stopped',phase:'scheduled'},{phase:'healthy'},{phase:'scheduled',age:61_000}]){
  const msg=f.event('rebooting',{at:f.clock()-(values.age||0)});
  const r=await f.push({...values,events:[msg]});
  assert.deepEqual(r.lineWatchAcks,[msg.id]);assert.equal(r.lineWatchPermits,undefined);
 }
});

test('同一断线由主动探测和运行状态同时报告时只发一次，恢复也只发一次',async t=>{
 const f=await fixture(t);f.configure();f.advance(330_000);
 const incident=randomUUID(),notice={id:randomUUID(),incident,type:'service.failed',source:'service.failed',scope:'line',stream,at:f.clock()};
 await f.push({state:'unavailable',fields:{incidentAt:f.clock()},events:[f.event('down')],nodeEvents:[notice]});
 f.tick();f.advance(20_000);f.tick();await f.dispatch();
 assert.equal(f.sent.length,1);
 await f.push({phase:'healthy',events:[f.event('recovered')],nodeEvents:[{...notice,id:randomUUID(),at:f.clock(),type:'service.recovered'}]});
 f.tick();await f.dispatch();assert.equal(f.sent.length,2);
});

test('两端采样相位错开时直接显示总控最新检查，缺样时不保留旧结果',async()=>{
 const {saveWatch,readWatch}=await import('../apps/control-next/src/line-watch-inbox.mjs');
 const at=1800000000000,cache=new Map(),store={get:k=>cache.get(k),set:(k,v)=>cache.set(k,v),clock:()=>at};
 const lines=[{id:stream,state:'available'}];
 const watch={lines:{[stream]:{phase:'healthy',checkedAt:at-170000,publicAt:at-300000,publicOk:false}}};
 const read=()=>readWatch(store,'a',lines,true).lineWatch[stream];
 saveWatch(store,'a',lines,watch,{[stream]:{at:at-12000,ok:true}});
 assert.equal(read().publicOk,true);assert.equal(read().publicAt,at-12000);
 saveWatch(store,'a',lines,watch,{});assert.equal(read().publicOk,undefined);
});
