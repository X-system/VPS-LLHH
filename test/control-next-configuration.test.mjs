import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openStore} from '../src/store.mjs';
import {createCoordinator} from '../apps/control-next/src/coordinator.mjs';
import {createWorker} from '../apps/control-next/src/worker.mjs';
import {configurationJobs} from '../apps/control-next/src/configuration.mjs';
import {wgKeys} from '../src/network.mjs';

for(const failure of[false,true])test('新总控配置流水线：'+(failure?'失败阻止后续开通，不假报成功':'证书、出口、中转按回执顺序开通，CF令牌不下发'),async t=>{
 const root=mkdtempSync(join(tmpdir(),'llhh-next-flow-')),owner=await openStore({directory:join(root,'owner')}),relay=await openStore({directory:join(root,'relay')}),exit=await openStore({directory:join(root,'exit')});
 owner.set('settings',{...owner.get('settings'),role:'controller'});owner.set('next-cf-token',owner.seal('fixture-cloudflare-token-not-real'));
 const coordinator=createCoordinator(owner),calls=[],workers=[];
 for(const[store,role,ip]of[[relay,'relay','1.1.1.1'],[exit,'exit','2.2.2.2']]){
  const worker=createWorker(store,{execute:async(op,args)=>{calls.push({role,op,args});if(failure&&op==='certificate.install')throw new Error('证书安装测试失败');return{ok:true,...(op==='certificate.prepare'?{data:{csr:'fixture-public-csr'}}:{})};}});
  const invite=coordinator.createInvite({name:role,role});worker.acceptEnrollment(coordinator.enroll(worker.beginEnrollment(invite,ip)));workers.push(worker);
  owner.set('next-info-'+worker.nodeId,{publicKey:wgKeys().publicKey,publicIPv4:ip});
 }
 const fetch=async url=>({ok:true,status:200,json:async()=>({success:true,result:url.pathname.endsWith('/zones')?[{id:'a'.repeat(32)}]:[{id:'r',type:'A',name:'relay.example.com',content:'1.1.1.1',proxied:false}]})});
 let issued=0;const jobs=configurationJobs({store:owner,coordinator,fetch,issue:async input=>{assert.equal(input.csr,'fixture-public-csr');issued++;return'fixture-certificate-chain';}});
 t.after(async()=>{await jobs.close();for(const s of[relay,exit,owner])s.close();rmSync(root,{recursive:true,force:true});});
 await jobs.start({nodeId:workers[0].nodeId,domain:'relay.example.com',protocols:['hy2','vmess'],exitNodeId:workers[1].nodeId});
 for(let i=0;i<22;i++){jobs.tick();await new Promise(r=>setImmediate(r));for(const worker of workers)await worker.acceptResponse(coordinator.exchange(worker.request()));}
 const job=owner.get('next-job-'+workers[0].nodeId);
 assert.equal(issued,1);assert.equal(job.state,failure?'failed':'succeeded');
 assert.equal(JSON.stringify(calls).includes('fixture-cloudflare-token-not-real'),false);
 if(failure){assert.equal(calls.length,2);assert.match(job.message,/证书安装测试失败/);}
 else assert.deepEqual(calls.map(c=>c.role+':'+c.op),['relay:certificate.prepare','relay:certificate.install','exit:network.configure','relay:network.configure','relay:relay.configure']);
});
