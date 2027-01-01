import test from 'node:test';
import assert from 'node:assert/strict';
import {createLineWatch} from '../src/line-watch.mjs';

const line='hy2.direct',other='vmess.direct',minute=60_000,period=3*minute;
function fixture(lines=[line]){
 let clock=1_800_000_000_000,boot='original',watch,result='listener',repair=false;
 const values=new Map([['settings',{role:'relay'}]]),store={
  clock:()=>clock,get:k=>structuredClone(values.get(k)),set:(k,v)=>values.set(k,structuredClone(v))
 };
 const config={domain:'test.invalid',ports:{hy2:{direct:21001},vmess:{direct:21002}}};
 const system={autoRepair:true,guardPresent:true,desired:Object.fromEntries(lines.map(s=>[s,true])),profiles:Object.fromEntries(lines.map(s=>[s,{active:true}]))};
 const calls=[],probes=[];
 const request=async(name,data)=>{
  if(name==='status')return system;
  calls.push([name,data,clock]);
  if(repair&&name!=='watch-arm')result='ok';
  return {armed:true,accepted:true};
 };
 const probe=async({stream})=>{
  probes.push([stream,clock]);
  const reason=typeof result==='function'?await result(stream):result;
  return {ok:reason==='unknown'?null:reason==='ok',reason};
 };
 const restart=()=>{watch=createLineWatch({store,request,probe,readConfig:()=>config,readBootId:async()=>boot});};
 restart();
 const step=async(ms=0)=>{clock+=ms;await watch.tick(system);};
 const report=()=>watch.report(),current=(s=line)=>report().lines[s];
 const receipt=(approved=true,extra={})=>{
  const sent=report().events;
  watch.acknowledge(sent,{lineWatchAcks:sent.map(e=>e.id),lineWatchPermits:approved?sent.filter(e=>e.type==='rebooting').map(e=>e.id):[],...extra});
 };
 const events=()=>report().events.map(e=>e.type);
 const wait=async()=>{await step();await step(30000);await step(minute);};
 const schedule=async()=>{await wait();await step(10*minute);};
 const reboot=async()=>{await schedule();receipt();await step(3000);};
 return {step,wait,schedule,reboot,current,report,events,receipt,store,system,config,probes,calls,restart,
  healthyAfterRepair:()=>repair=true,answer:r=>result=r,boot:b=>boot=b,watch:()=>watch,actions:()=>calls.map(([name])=>name)};
}
test('3 分钟轮询，立即复检、30 秒、60 秒，单线修复后复测',async()=>{
 const f=fixture();f.answer('ok');await f.step();assert.equal(f.current().phase,'healthy');
 f.answer('listener');await f.step(period-1);assert.equal(f.probes.length,1);
 await f.step(1);assert.equal(f.current().attempt,2);assert.deepEqual(f.events(),['down']);
 assert.equal(f.probes[1][1],f.probes[2][1]);
 await f.step(29999);assert.equal(f.current().attempt,2);
 await f.step(1);assert.equal(f.current().attempt,3);
 await f.step(59999);assert.deepEqual(f.actions(),[]);
 f.healthyAfterRepair();await f.step(1);
 assert.equal(f.current().phase,'healthy');assert.deepEqual(f.actions(),['watch-restart']);
 assert.deepEqual(f.events(),['down','recovered']);
});
test('单次失败立即恢复，无修复或重启；探测并发互斥',async()=>{
 const f=fixture();let done;
 f.answer(()=>new Promise(resolve=>{done=resolve;}));
 const a=f.step(),b=f.step();assert.equal(f.probes.length,1);
 f.answer('ok');done('listener');await Promise.all([a,b]);
 assert.deepEqual(f.events(),['down','recovered']);assert.deepEqual(f.actions(),[]);
});
test('修复未果，10 分钟内复检，恢复则取消；倒计时和未确认事件可跨进程恢复',async()=>{
 const f=fixture();await f.wait();
 assert.deepEqual(f.actions(),['watch-restart','watch-arm']);
 assert.deepEqual(f.events(),['down','rebootPending']);
 assert.equal(f.current().nextAt-f.store.clock(),600000);
 const original=f.report();f.restart();assert.deepEqual(f.report(),original);
 await f.step(9*minute);assert.equal(f.current().phase,'waiting');
 f.answer('ok');await f.step(minute);assert.equal(f.current().phase,'healthy');
 assert.deepEqual(f.events(),['down','rebootPending','recovered']);
 assert.ok(!JSON.stringify(original).includes(f.calls[1][1].token));
});
test('未发出、过时、未批准的回执均不授权重启，未知状态禁止重启',async()=>{
 for(const which of ['none','late','denied','forged','unknown','boot','stop']){
  const f=fixture();await f.schedule();assert.equal(f.current().phase,'scheduled');
  const notice=f.report().events.at(-1);
  if(which==='forged')f.watch().acknowledge([],{lineWatchAcks:[notice.id],lineWatchPermits:[notice.id]});
  else if(which!=='none')f.receipt(which!=='denied');
  if(which==='unknown')f.answer('unknown');
  if(which==='boot')f.boot('manual');
  if(which==='stop')f.system.desired[line]=false;
  await f.step(['late','none','forged'].includes(which)?61000:3000);
  assert.equal(f.current().phase,which==='stop'?'paused':'manual',which);
  assert.ok(!f.actions().includes('watch-reboot'),which);
 }
});
test('真实 boot 变化才确认，重启失败锁定；活动恢复满 2 小时重新启用',async()=>{
 const f=fixture();await f.reboot();
 assert.equal(f.current().phase,'rebooting');assert.equal(f.calls.at(-1)[1].token,f.calls[1][1].token);
 f.restart();await f.step(10000);assert.equal(f.current().phase,'rebooting');
 f.boot('second');await f.step(5000);assert.deepEqual(f.events(),['rebooted']);
 await f.step(minute);assert.equal(f.current().phase,'manual');assert.equal(f.watch().blocked(line),true);
 await f.step(period);f.restart();await f.step(period);
 assert.deepEqual(f.events(),['rebooted','failed']);
 f.answer('ok');await f.step(period);assert.equal(f.current().phase,'stabilizing');
 const at=f.current().stableSince;
 await f.step(period+31000);assert.ok(f.current().stableSince>at);
 f.answer('unknown');await f.step(period);assert.equal(f.current().phase,'manual');
 f.answer('ok');await f.step(period);
 for(let i=0;i<39;i++)await f.step(period);
 assert.equal(f.current().phase,'stabilizing');
 await f.step(period);assert.equal(f.current().phase,'healthy');
 assert.equal(f.watch().blocked(line),false);assert.equal(f.events().at(-1),'rearmed');
 assert.deepEqual(f.actions(),['watch-restart','watch-arm','watch-reboot']);
});
test('重启后恢复及未发生系统重启超时',async()=>{
 const f=fixture();await f.reboot();f.boot('second');f.answer('ok');
 await f.step(5000);await f.step(minute);
 assert.deepEqual(f.events(),['rebooted','recovered']);
 const g=fixture();await g.reboot();await g.step(600000);
 assert.deepEqual(g.events(),['failed']);assert.equal(g.current().phase,'manual');
});
test('多条线路共用一次服务器重启，缺测、改配置和手动停用不会触发旧计划',async()=>{
 const f=fixture([line,other]);await f.reboot();
 assert.equal(f.actions().filter(a=>a==='watch-reboot').length,1);
 for(const s of [line,other])assert.equal(f.current(s).phase,'rebooting');
 for(const mode of ['maintenance','off','e-stop','disable','protected','port','unknown','exit']){
  const g=fixture();await g.wait();
  if(mode==='maintenance')g.store.set('runtime',{maintenance:true});
  if(mode==='off')g.system.desired[line]=false;
  if(mode==='e-stop')g.system.emergencyStop=true;
  if(mode==='disable')g.system.autoRepair=false;
  if(mode==='protected')g.system.protectiveStops=[{stream:line}];
  if(mode==='port')g.config.ports.hy2.direct++;
  if(mode==='unknown')g.answer('unknown');
  if(mode==='exit')g.store.set('settings',{role:'exit'});
  await g.step(600000);g.receipt();await g.step(3000);
  assert.ok(!g.actions().includes('watch-reboot'),mode);
 }
});
test('按故障选修复方案，证书与网关异常转人工，未知不作故障处理',async()=>{
 for(const [cause,action] of Object.entries({core:'repair-profile',tunnel:'repair-network',guard:'repair-guard',meter:'watch-restart',auth:'watch-auth',tls:null,gateway:null,unknown:null})){
  const f=fixture();f.answer(cause);f.healthyAfterRepair();await f.wait();
  assert.deepEqual(f.actions(),action?[action]:[],cause);
  assert.equal(f.current().phase,action?'healthy':cause==='unknown'?'unknown':'manual',cause);
 }
});
test('公网入口失败与本机故障分开计数，不使用旧公网样本推断恢复',async()=>{
 const f=fixture();f.answer('ok');
 const publish=(ok,attempt=0)=>f.receipt(true,{lineWatchPublic:{[line]:{ok,at:f.store.clock(),attempt}}});
 publish(false,2);await f.step();assert.equal(f.current().phase,'retry');
 publish(false,4);await f.step(5000);assert.equal(f.current().phase,'manual');
 await f.step(period*2);assert.equal(f.current().phase,'manual');
 publish(true);await f.step(period);assert.equal(f.current().phase,'stabilizing');
 assert.deepEqual(f.actions(),[]);
});
