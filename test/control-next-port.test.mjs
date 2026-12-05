import test from 'node:test';
import assert from 'node:assert/strict';
import{mkdtempSync,rmSync}from'node:fs';
import{tmpdir}from'node:os';import{join}from'node:path';
import{openStore}from'../src/store.mjs';
import{createCoordinator}from'../apps/control-next/src/coordinator.mjs';
import{createWorker}from'../apps/control-next/src/worker.mjs';
import{nodeExecutor,recoverNodePort}from'../apps/control-next/src/node-executor.mjs';

for(const fail of[false,true])test('新总控端口事务：'+(fail?'应用失败回退443，不保留错误订阅端口':'总控收到成功回执后才结束本机事务'),async t=>{
 const root=mkdtempSync(join(tmpdir(),'llhh-next-port-')),controller=await openStore({directory:join(root,'owner')}),agent=await openStore({directory:join(root,'agent')});
 const coordinator=createCoordinator(controller),phases=[];let port=443,prepared;
 const request=async(action,data)=>{assert.equal(action,'line-port-change');phases.push(data.phase);
  if(data.phase==='prepare')prepared={...data};
  if(data.phase==='commit'){port=data.port;if(fail)throw new Error('端口监听验证测试失败');}
  if(data.phase==='abort'){port=prepared.oldPort;prepared=null;}
  if(data.phase==='finalize')prepared=null;
  return{state:data.phase};
 };
 const execute=nodeExecutor({store:agent,request}),worker=createWorker(agent,{execute,onAcknowledged:execute.acknowledge}),invite=coordinator.createInvite({name:'relay',role:'relay'});
 worker.acceptEnrollment(coordinator.enroll(worker.beginEnrollment(invite,'1.1.1.1')));
 agent.set('relay-config',agent.seal(JSON.stringify({ports:{hy2:{att:443,direct:8443},vmess:{att:18001,direct:18002}}})));
 t.after(()=>{agent.close();controller.close();rmSync(root,{recursive:true,force:true});});
 const task=coordinator.queue(worker.nodeId,'line.reset-port',{line:'hy2.att',port:24001});
 await worker.acceptResponse(coordinator.exchange(worker.request()));
 assert.deepEqual(phases,fail?['prepare','commit','abort']:['prepare','commit']);
 assert.equal(port,fail?443:24001);
 await worker.acceptResponse(coordinator.exchange(worker.request()));
 assert.equal(coordinator.taskView(task.id).status,fail?'failed':'succeeded');
 assert.equal(JSON.parse(agent.unseal(agent.get('relay-config'))).ports.hy2.att,fail?443:24001);
 assert.equal(agent.get('next-port-recovery'),null);
 if(!fail)assert.deepEqual(phases,['prepare','commit','finalize']);
});

test('新总控端口事务：执行中断后用未结束事务恢复原端口和本机配置',async t=>{
 const root=mkdtempSync(join(tmpdir(),'llhh-next-port-crash-')),store=await openStore({directory:root});
 t.after(()=>{store.close();rmSync(root,{recursive:true,force:true});});
 createWorker(store);const previous={ports:{hy2:{att:443}}},change={id:'12345678-1234-1234-1234-123456789abc',stream:'hy2.att',oldPort:443,port:23001};
 store.set('next-port-recovery',store.seal(JSON.stringify({taskId:'crashed-task',change,config:previous})));
 store.db.prepare("INSERT INTO next_receipts VALUES(?,?,'running',NULL,0)").run('crashed-task','hash');
 createWorker(store);
 const calls=[];await recoverNodePort({store,request:async(action,data)=>{calls.push({action,data});}});
 assert.equal(calls[0].data.phase,'abort');assert.equal(calls[0].data.oldPort,443);
 assert.deepEqual(JSON.parse(store.unseal(store.get('relay-config'))),previous);
 assert.equal(store.get('next-port-recovery'),null);
});
