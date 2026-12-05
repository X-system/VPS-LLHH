import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,readFileSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {openStore} from '../src/store.mjs';
import {createControllerModel} from '../apps/controller/src/model.mjs';
import {createControlNextService} from '../apps/control-next/src/service.mjs';
import {createWorker} from '../apps/control-next/src/worker.mjs';
import {nodeExecutor} from '../apps/control-next/src/node-executor.mjs';
import {createHeadlessNode} from '../apps/control-next/src/node.mjs';
import {localMaintenance,downloadNodeUpdate} from '../apps/control-next/src/maintenance.mjs';
import {machinePath,enrollmentPath,signed} from '../apps/control-next/src/protocol.mjs';

async function fixture(t){
 const directory=mkdtempSync(join(tmpdir(),'next-disconnect-')),owner=await openStore({directory:join(directory,'owner')}),agent=await openStore({directory:join(directory,'agent')}),model=createControllerModel(owner),service=createControlNextService({store:owner,model,origin:'https://controller.example.com',tls:{cert:'fixture'}});
 const live={profiles:{'hy2.direct':{active:true}},desired:{'hy2.direct':true,'vmess.direct':false},network:{up:true},guardPresent:true};let fail=false,calls=[];
 const request=async(action,data={})=>{calls.push(action);if(action==='status')return structuredClone(live);if(action==='stop-all'){if(fail)throw new Error('测试停止失败');live.profiles['hy2.direct'].active=false;live.network.up=false;return{};}if(action==='policy')return{};if(action==='inspect')return{publicIPv4:'1.1.1.1'};if(action==='certificate-status')return{};if(action==='start'){live.profiles[data.stream]={active:true};return{active:true};}if(action==='network-up'){live.network.up=true;return{};}throw new Error('未模拟操作 '+action);};
 const execute=nodeExecutor({store:agent,request}),worker=createWorker(agent,{execute,onAcknowledged:execute.acknowledge}),invite=await service.api('invites','POST',{name:'断开测试',role:'relay'});worker.acceptEnrollment(service.machine(enrollmentPath,worker.beginEnrollment(invite,'1.1.1.1')));
 t.after(async()=>{await service.close();agent.close();owner.close();rmSync(directory,{recursive:true,force:true});});
 return{directory,owner,agent,model,service,request,live,worker,execute,calls,id:worker.nodeId,setFail:value=>fail=value};
}
test('断开闭环：停服前不移除，失败可重试；成功后撤销身份，丢失确认可重传但不接受新请求',async t=>{
 const f=await fixture(t),{service:s,worker:w,id}=f;
 await assert.rejects(s.api('nodes/'+id+'/disconnect','POST',{}),/确认/);
 f.setFail(true);let task=await s.api('nodes/'+id+'/disconnect','POST',{confirmed:true});assert.equal((await s.api('nodes/'+id+'/disconnect','POST',{confirmed:true})).id,task.id);
 await w.acceptResponse(s.machine(machinePath,w.request()));assert.equal(s.coordinator.nodes().length,1);await w.acceptResponse(s.machine(machinePath,w.request()));assert.equal(s.coordinator.taskView(task.id).status,'failed');assert.equal(s.coordinator.nodes().length,1);
 f.setFail(false);task=await s.api('nodes/'+id+'/disconnect','POST',{confirmed:true});await w.acceptResponse(s.machine(machinePath,w.request()));assert.equal(f.live.network.up,false);assert.equal(f.live.profiles['hy2.direct'].active,false);assert.equal(f.agent.get('next-disconnected'),undefined);
 const final=w.request(),ack=s.machine(machinePath,final);assert.equal(s.coordinator.nodes().length,0);assert.equal(f.model.nodes().length,0);assert.deepEqual(s.machine(machinePath,final),ack);
 await w.acceptResponse(ack);assert.equal(f.agent.get('next-disconnected'),true);assert.throws(()=>s.machine(machinePath,w.request()),/已断开/);
 const before=f.calls.length;const headless=await createHeadlessNode({store:f.agent,origin:'https://controller.example.com',request:f.request,transport:()=>{throw new Error('断开后不应连接');}});await headless.tick();await headless.close();assert.equal(f.calls.length,before);
 await assert.rejects(localMaintenance(f.agent,f.request)('start'),/断开/);
});
test('本机维护：主动停止持久化、重复停止不覆盖恢复列表，启动不拉起原先停用线路',async t=>{
 const f=await fixture(t),run=localMaintenance(f.agent,f.request);f.agent.set('network-config',f.agent.seal(JSON.stringify({configured:true})));f.agent.set('relay-config',f.agent.seal(JSON.stringify({configured:true})));
 await run('stop');await run('stop');assert.equal(f.agent.get('next-local-stopped'),true);assert.deepEqual(f.agent.get('next-local-resume').lines,['hy2.direct']);
 await run('start');assert.equal(f.agent.get('next-local-stopped'),false);assert.equal(f.live.network.up,true);assert.equal(f.live.profiles['hy2.direct'].active,true);assert.equal(f.live.profiles['vmess.direct'],undefined);
});
test('节点更新：校验总控签名与校验和；篡改或撤销的节点无法获得更新',async t=>{
 const f=await fixture(t),packagePath=join(f.directory,'package-source.tar.gz'),old=process.env.LLHH_NEXT_PACKAGE;writeFileSync(packagePath,'fixture-package');process.env.LLHH_NEXT_PACKAGE=packagePath;t.after(()=>{if(old===undefined)delete process.env.LLHH_NEXT_PACKAGE;else process.env.LLHH_NEXT_PACKAGE=old;});
 f.agent.set('next-origin','https://controller.example.com');
 await downloadNodeUpdate(f.agent,f.directory,async(path,input)=>f.service.machine(path,input));assert.equal(readFileSync(join(f.directory,'package.tar.gz'),'utf8'),'fixture-package');assert.equal(readFileSync(join(f.directory,'package.sha256'),'utf8').trim(),createHash('sha256').update('fixture-package').digest('hex'));
 await assert.rejects(downloadNodeUpdate(f.agent,f.directory,async(path,input)=>({...f.service.machine(path,input),archive:Buffer.from('tampered').toString('base64')})),/未能/);
 const self=f.agent.get('agent-identity'),request=signed('node-package-request',{nodeId:self.id,nonce:'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',at:f.agent.clock()-120000},f.agent.unseal(self.secret));assert.throws(()=>f.service.machine('/machine/v2/update',request),/失效/);
 f.service.coordinator.revoke(f.id);await assert.rejects(downloadNodeUpdate(f.agent,f.directory,async(path,input)=>f.service.machine(path,input)),/未能/);
});


test('缺失安装缓存时，未认证的更新请求仍静默拒绝，不能探测机器接口',async t=>{
 const f=await fixture(t),old=process.env.LLHH_NEXT_PACKAGE;process.env.LLHH_NEXT_PACKAGE=join(f.directory,'missing-package');t.after(()=>{if(old===undefined)delete process.env.LLHH_NEXT_PACKAGE;else process.env.LLHH_NEXT_PACKAGE=old;});
 assert.throws(()=>f.service.machine('/machine/v2/update',{value:{}}),e=>e.status===401&&e.silent===true);
});
