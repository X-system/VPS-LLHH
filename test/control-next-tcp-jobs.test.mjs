import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openStore} from '../src/store.mjs';
import {createCoordinator} from '../apps/control-next/src/coordinator.mjs';
import {createWorker} from '../apps/control-next/src/worker.mjs';
import {checkedOperation} from '../apps/control-next/src/protocol.mjs';
import {tcpJobs} from '../apps/control-next/src/tcp-jobs.mjs';
import {configurationJobs} from '../apps/control-next/src/configuration.mjs';

for(const role of ['relay','exit'])test('TCP signed '+role+' jobs wait for real progress, preserve failures and recover interrupted acknowledgements',async t=>{
 const root=mkdtempSync(join(tmpdir(),'next-tcp-')),owner=await openStore({directory:join(root,'owner')}),local=await openStore({directory:join(root,'node')});
 t.after(()=>{local.close();owner.close();rmSync(root,{recursive:true,force:true});});
 const coordinator=createCoordinator(owner);let actual;
 const worker=createWorker(local,{execute:async(op,args,context)=>{assert.equal(op,'tcp.configure');actual={effective:'cubic',job:{id:context.taskId,state:'running',phase:'module',label:'编译算法模块',completed:['checking']}};return{ok:true,data:{jobId:context.taskId,status:actual}};}});
 worker.acceptEnrollment(coordinator.enroll(worker.beginEnrollment(coordinator.createInvite({name:role,role}),'1.1.1.1')));
 const id=worker.nodeId,tcp=tcpJobs({store:owner,coordinator}),exchange=async()=>worker.acceptResponse(coordinator.exchange(worker.request()));
 const job=tcp.start(id,'bbrx');assert.equal(job.state,'queued');assert.throws(()=>tcp.start(id,'bbr'),/等待/);await exchange();await exchange();tcp.tick();
 assert.equal(tcp.view(id).state,'running');assert.equal(tcp.view(id).phase,'module');assert.deepEqual(tcp.view(id).completed,['checking']);
 owner.set('next-info-'+id,{tcp:{...actual,job:{...actual.job,state:'done'} }});tcp.tick();assert.equal(tcp.view(id).state,'failed');assert.match(tcp.view(id).message,/实际算法/);
 tcp.start(id,'bbrx');await exchange();await exchange();owner.set('next-info-'+id,{tcp:{...actual,job:{...actual.job,state:'failed',message:'当前内核缺少编译头文件',reason:'KERNEL_HEADERS'}}});tcp.tick();assert.equal(tcp.view(id).reason,'KERNEL_HEADERS');assert.match(tcp.view(id).message,/编译头文件/);
 const last=tcp.start(id,'bbr');await exchange();await exchange();owner.db.prepare('UPDATE next_tasks SET status=?,result=? WHERE id=?').run('failed',owner.seal(JSON.stringify({status:'failed',code:'INTERRUPTED',message:'执行中重启'})),last.taskId);
 owner.set('next-info-'+id,{tcp:{effective:'bbr',job:{id:last.taskId,state:'done'}}});tcp.tick();assert.equal(tcp.view(id).state,'succeeded');assert.equal(tcp.view(id).effective,'bbr');
 if(role==='relay'){
  owner.set('next-job-'+id,{state:'succeeded',domain:'node.example.com',protocols:['hy2'],exitNodeId:null});
  const configuration=configurationJobs({store:owner,coordinator,tcp,fetch:()=>{throw Error('TCP-only must not access DNS');},issue:()=>{throw Error('TCP-only must not issue certificate');}});t.after(()=>configuration.close());
  const only=await configuration.start({nodeId:id,domain:'node.example.com',protocols:['hy2'],tcpMode:'off'});assert.equal(only.kind,'tcp');assert.equal(only.mode,'off');assert.equal(owner.get('next-job-'+id).state,'succeeded');
 }
});
test('TCP task accepts only fixed algorithm choices and no arbitrary commands',()=>{
 for(const mode of ['off','bbr','bbrx'])assert.deepEqual(checkedOperation('tcp.configure',{mode}),{mode});
 for(const args of [{mode:'bbr;reboot'},{mode:'bbr',command:'anything'},{mode:'keep'},{}])assert.throws(()=>checkedOperation('tcp.configure',args));
});

test('旧TCP失败只由更晚、同目标且已验证的成功结果解除，历史任务回执保持原样',()=>{
 let at=10000,online=true;const values=new Map(),store={clock:()=>at,get:k=>values.get(k),set:(k,v)=>values.set(k,v)},coordinator={nodes:()=>[{id:'node',online}],taskView:()=>{throw Error('历史回执不应被重写或重读');}},tcp=tcpJobs({store,coordinator});
 const failed={id:'old',nodeId:'node',mode:'bbrx',state:'failed',created:1000,finished:5000,message:'旧失败',taskId:'original'};values.set('next-tcp-job-node',failed);
 const report=(job,effective='bbrx')=>{values.set('next-info-node',{tcp:{effective,job}});tcp.tick();};
 for(const job of [{state:'running',target:'bbrx',started:6000},{state:'done',target:'bbrx',started:4000},{state:'done',target:'bbr',started:6000}]){report(job);assert.equal(tcp.view('node').state,'failed');}
 report({state:'done',target:'bbrx',started:6000},'bbr');assert.equal(tcp.view('node').state,'failed');online=false;report({state:'done',target:'bbrx',started:6000});assert.equal(tcp.view('node').state,'failed');online=true;report({id:'repair',state:'done',target:'bbrx',started:6000,finished:8000});assert.equal(tcp.view('node').state,'succeeded');assert.equal(tcp.view('node').taskId,'original');assert.equal(tcp.view('node').recoveredBy,'repair');assert.equal(tcp.view('node').message,null);
});
