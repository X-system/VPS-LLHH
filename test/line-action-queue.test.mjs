import test from'node:test';import assert from'node:assert/strict';
import{createLineActionQueue}from'../src/line-action-queue.mjs';
import{serviceAction}from'../src/deployment.mjs';
function fixture(){const data=new Map([['relay-config',JSON.stringify({})],['network-config',JSON.stringify({})]]);return{get:key=>structuredClone(data.get(key)),set:(key,value)=>data.set(key,structuredClone(value)),unseal:value=>value,clock:Date.now,audit:()=>{}};}
const tick=()=>new Promise(r=>setTimeout(r,0));
test('四线路立即入队、顺序执行；重复提交不重复执行，失败后继续其他线路',async()=>{
 const store=fixture(),calls=[];let release,inFlight=0,max=0;
 const queue=createLineActionQueue({store,request:async(action,{stream})=>{calls.push(stream);max=Math.max(max,++inFlight);try{if(calls.length===1)await new Promise(r=>release=r);if(stream==='hy2.att')throw Error('fixture');return{};}finally{inFlight--;}}});
 const streams=['vmess.direct','vmess.att','hy2.att','hy2.direct'];
 const jobs=streams.map(stream=>queue.enqueue({action:'start',stream}));assert.equal(queue.enqueue({action:'start',stream:streams[0]}).id,jobs[0].id);
 assert.throws(()=>queue.enqueue({action:'stop',stream:streams[0]}),/已有/);await tick();assert.equal(calls.length,1);assert.equal(queue.snapshot().filter(j=>j.state==='queued').length,3);
 release();while(queue.snapshot().some(j=>['running','queued'].includes(j.state)))await tick();
 assert.deepEqual(calls,streams);assert.equal(max,1);assert.deepEqual(queue.snapshot().map(j=>j.state),['complete','complete','failed','complete']);await queue.close();
});
test('全停和急停使剩余排队启动失效，不能在停止操作后重新启动',async()=>{
 for(const action of['stop-all','emergency-stop']){
  const store=fixture(),calls=[];let release;
  const request=async(action,{stream}={})=>{calls.push([action,stream]);if(stream==='vmess.direct')await new Promise(r=>release=r);return{};};
  const queue=createLineActionQueue({store,request});queue.enqueue({action:'start',stream:'vmess.direct'});queue.enqueue({action:'start',stream:'vmess.att'});await tick();
  await serviceAction(store,{action},request);release();while(queue.snapshot().some(j=>['running','queued'].includes(j.state)))await tick();
  assert.equal(queue.snapshot()[1].state,'cancelled');assert.equal(calls.filter(([a,s])=>a==='start'&&s==='vmess.att').length,0);await queue.close();
 }
});
test('重启不重放不确定任务，非法操作不入队；关闭时取消未执行任务',async()=>{
 const store=fixture();store.set('line-action-queue',[{id:'old',state:'running',stream:'vmess.att',action:'start'}]);let calls=0;
 const queue=createLineActionQueue({store,request:async()=>{calls++;return{};}});
 assert.equal(queue.snapshot()[0].state,'cancelled');assert.throws(()=>queue.enqueue({action:'start',stream:'arbitrary'}),/不正确/);
 queue.enqueue({action:'start',stream:'vmess.direct'});await queue.close();assert.equal(calls,0);assert.equal(queue.snapshot()[1].state,'cancelled');
});
test('四条停止顺序完成；单线路手动停止只取消该线路旧启动，其他线路继续',async()=>{
 const store=fixture(),calls=[];let release;
 const request=async(action,{stream}={})=>{calls.push([action,stream]);if(stream==='vmess.direct'&&action==='start')await new Promise(r=>release=r);return{};};
 const queue=createLineActionQueue({store,request});queue.enqueue({action:'start',stream:'vmess.direct'});queue.enqueue({action:'start',stream:'vmess.att'});queue.enqueue({action:'start',stream:'hy2.att'});await tick();
 await serviceAction(store,{action:'stop',stream:'vmess.att'},request);release();while(queue.snapshot().some(j=>['queued','running'].includes(j.state)))await tick();
 assert.equal(queue.snapshot().find(j=>j.stream==='vmess.att').state,'cancelled');assert.equal(queue.snapshot().find(j=>j.stream==='hy2.att').state,'complete');
 for(const stream of['vmess.direct','vmess.att','hy2.direct','hy2.att'])queue.enqueue({action:'stop',stream});
 while(queue.snapshot().some(j=>['queued','running'].includes(j.state)))await tick();assert.ok(queue.snapshot().every(j=>j.state==='complete'));await queue.close();
});
test('系统管理器短暂占用时有界等待，其他错误不盲目重试',async()=>{
 const store=fixture();let attempts=0;const queue=createLineActionQueue({store,request:async()=>{if(++attempts===1)throw Object.assign(Error('busy'),{code:'AGENT_ERROR',statusCode:409});return{};}});
 queue.enqueue({action:'start',stream:'vmess.direct'});while(queue.snapshot().some(j=>['queued','running'].includes(j.state)))await tick();assert.equal(attempts,2);assert.equal(queue.snapshot()[0].state,'complete');await queue.close();
});
