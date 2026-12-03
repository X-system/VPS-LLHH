import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {EventEmitter} from 'node:events';
import {validProbeTarget,ipipCoverage,BROWSER_PROBE_SOCKET} from '../src/browser-probe-protocol.mjs';
import {createBrowserProbeService,browserLaunchOptions} from '../src/browser-probe-service.mjs';
import {createIpipProvider} from '../src/ipip-provider.mjs';
import {browserProbeUnits} from '../src/browser-probe-units.mjs';
import {createProbeRegistry} from '../src/external-probes.mjs';
const target={address:'11.0.0.2',port:18002};
const sample=(location,network)=>({country:'CN',location,network,ok:true,tcpState:'open'});
const coverage=[sample('江苏镇江','联通'),sample('广东东莞','电信'),sample('辽宁大连','联通')];
test('IPIP大陆可达证据解除其他来源本轮疑似并保留三来源摘要',async()=>{
 const ipip=createIpipProvider({requestImpl:fakeRequest({...target,provider:'boce.ipip.net',samples:coverage,complete:false},{})});
 const registry=createProbeRegistry([{id:'ping.pe',protocols:['tcp'],probe:async()=>({state:'unavailable'})},{id:'baota-tcp',protocols:['tcp'],probe:async()=>({state:'suspect'})},ipip]);
 const result=await registry.probe({...target,protocol:'tcp'});
 assert.equal(result.state,'normal');assert.equal(result.provider,'boce.ipip.net');assert.deepEqual(result.checks.map(x=>x.state),['unavailable','suspect','normal']);
});
test('target protocol rejects private, reserved, commands and secrets',()=>{
 assert.equal(validProbeTarget(target),true);
 for(const bad of [{...target,address:'127.0.0.1'},{...target,address:'192.0.2.1'},{...target,port:'80'},{...target,url:'https://example.com'},{...target,proxyPassword:'secret'},{...target,command:'id'}]) assert.equal(validProbeTarget(bad),false);
});
test('positive mainland evidence requires three provinces and two real carriers',()=>{
 assert.equal(ipipCoverage(coverage),true);
 assert.equal(ipipCoverage(coverage.slice(0,1)),false);
 assert.equal(ipipCoverage(coverage.map(s=>({...s,network:'联通'}))),false);
 assert.equal(ipipCoverage(coverage.map(s=>({...s,tcpState:'refused',ok:false}))),false);
});
function fakeRequest(result,capture){return (options,callback)=>{
 capture.options=options;const req=new EventEmitter();req.destroy=e=>req.emit('error',e);req.end=body=>{capture.body=JSON.parse(body);queueMicrotask(()=>{const res=new EventEmitter();res.statusCode=200;res.resume=()=>{};callback(res);res.emit('data',Buffer.from(JSON.stringify(result)));res.emit('end');req.emit('close');});};return req;
};}
test('provider uses fixed socket and sends only target, partial positive stays partial',async()=>{
 const capture={};const adapter=createIpipProvider({requestImpl:fakeRequest({...target,provider:'boce.ipip.net',samples:coverage,complete:false},capture)});
 const result=await adapter.probe({...target,protocol:'tcp',password:'must-not-leave-process'});
 assert.equal(capture.options.socketPath,BROWSER_PROBE_SOCKET);assert.deepEqual(capture.body,target);
 assert.equal(result.state,'normal');assert.equal(result.complete,false);
});
test('single success or all mainland failures never become normal/blocked',async()=>{
 for(const samples of [[coverage[0]],coverage.map(s=>({...s,ok:false,tcpState:'refused'})),[]]){
  const adapter=createIpipProvider({requestImpl:fakeRequest({...target,provider:'boce.ipip.net',samples,complete:true},{})});
  assert.equal((await adapter.probe({...target,protocol:'tcp'})).state,'unavailable');
 }
});
function request(port,body,path='/probe') {return new Promise((resolve,reject)=>{const req=http.request({host:'127.0.0.1',port,path,method:'POST'},res=>{res.resume();res.on('end',()=>resolve(res.statusCode));});req.on('error',reject);req.end(JSON.stringify(body));});}
test('service rejects invalid IPC before opening browser and refuses concurrent queue',async()=>{
 let launches=0,finish;const pending=new Promise(r=>{finish=r;});
 const service=createBrowserProbeService({chromium:{launch:async options=>{launches++;assert.equal(options.chromiumSandbox,true);return{close:async()=>{}};}},collect:async()=>{await pending;return{samples:[],complete:false};}});
 await new Promise(r=>service.server.listen(0,'127.0.0.1',r));const port=service.server.address().port;
 try{
  assert.equal(await request(port,{...target,proxy:'secret'}),400);assert.equal(launches,0);
  assert.equal(await request(port,target,'/cdp'),404);
  const first=request(port,target);while(!launches)await new Promise(r=>setTimeout(r,5));
  assert.equal(await request(port,target),429);finish();assert.equal(await first,200);
 }finally{finish();await service.stop();}
});
test('unit isolates secrets without granting browser panel group or capabilities',()=>{
 const units=browserProbeUnits(),service=units['llhh-browser-probe.service'];
 assert.match(service,/User=vps-panel-probe\nGroup=vps-panel-probe/);assert.doesNotMatch(service,/SupplementaryGroups|EnvironmentFile|LoadCredential/);
 for(const path of ['/etc/vps-panel','/etc/llhh-controller','/var/lib/vps-panel','/var/lib/llhh-controller','/run/vps-panel','/run/llhh-controller']) assert.ok(service.includes('-'+path));
 assert.match(units['llhh-browser-probe.socket'],/SocketGroup=vps-panel\nSocketMode=0660/);
 assert.equal(browserLaunchOptions.chromiumSandbox,true);assert.ok(!JSON.stringify(browserLaunchOptions).includes('no-sandbox'));
});
test('deadline aborts collection and closes browser',async()=>{
 let closed=0,aborted=false;
 const service=createBrowserProbeService({deadlineMs:20,chromium:{launch:async()=>({close:async()=>{closed++;}})},collect:async(_browser,_target,{signal})=>new Promise((_,reject)=>{signal.addEventListener('abort',()=>{aborted=true;reject(new Error('aborted'));},{once:true});})});
 await new Promise(r=>service.server.listen(0,'127.0.0.1',r));
 try{assert.equal(await request(service.server.address().port,target),503);assert.equal(aborted,true);assert.ok(closed>=1);}finally{await service.stop();}
});
test('installed three-file service loads independently and serves a real local IPC probe',async()=>{
 const {mkdtemp,readFile,writeFile,rm}=await import('node:fs/promises');
 const {tmpdir}=await import('node:os');
 const {join}=await import('node:path');
 const {pathToFileURL}=await import('node:url');
 const directory=await mkdtemp(join(tmpdir(),'llhh-probe-standalone-'));
 let service;
 try{
  // Mirror the installer's second copy loop: no node-health or repository tree.
  const installer=await readFile(new URL('../config/install-browser-probe.sh',import.meta.url),'utf8');
  const lists=[...installer.matchAll(/for BROWSER_PROBE_FILE in ([^;]+); do/g)];
  const files=lists.at(-1)[1].trim().split(/\s+/);
  assert.deepEqual(files,['browser-probe-protocol.mjs','browser-probe-service.mjs','ipip-probes.mjs']);
  for(const file of files)await writeFile(join(directory,file),await readFile(new URL('../src/'+file,import.meta.url)));
  const installed=await import(pathToFileURL(join(directory,'browser-probe-service.mjs')).href);
  let launches=0,closed=0;
  service=installed.createBrowserProbeService({chromium:{launch:async options=>{assert.equal(options.chromiumSandbox,true);launches++;return{close:async()=>{closed++;}};}},collect:async(_browser,received)=>{assert.deepEqual(received,target);return{provider:'boce.ipip.net',samples:coverage,complete:false};}});
  const ipc=process.platform==='win32'?'\\\\.\\pipe\\llhh-probe-test-'+process.pid+'-'+Date.now():join(directory,'probe.sock');
  await new Promise((resolve,reject)=>{service.server.once('error',reject);service.server.listen(ipc,resolve);});
  const response=await new Promise((resolve,reject)=>{
   const req=http.request({socketPath:ipc,path:'/probe',method:'POST'},res=>{const chunks=[];res.on('data',chunk=>chunks.push(chunk));res.on('end',()=>resolve({status:res.statusCode,body:JSON.parse(Buffer.concat(chunks))}));});req.on('error',reject);req.end(JSON.stringify(target));
  });
  assert.equal(response.status,200);assert.equal(response.body.address,target.address);assert.equal(response.body.samples.length,3);assert.equal(response.body.complete,false);assert.equal(launches,1);assert.equal(closed,1);
 }finally{if(service)await service.stop();await rm(directory,{recursive:true,force:true});}
});
test('browser requests allow only exact HTTPS measurement origin',async()=>{
 const {allowedIpipRequest}=await import('../src/ipip-probes.mjs');
 assert.equal(allowedIpipRequest('https://boce.ipip.net/ping.php?a=send'),true);
 for(const url of ['https://myip.ipip.net/json','https://hm.baidu.com/x','https://boce.ipip.net.evil.example','http://boce.ipip.net/','http://127.0.0.1/','http://192.168.1.1','http://localhost/','file:///etc/passwd','https://user:secret@boce.ipip.net/','https://boce.ipip.net:8443/'])assert.equal(allowedIpipRequest(url),false);
});
test('slow incomplete request body is terminated before browser launch',async()=>{
 let launches=0;const service=createBrowserProbeService({bodyTimeoutMs:25,chromium:{launch:async()=>{launches++;}}});
 await new Promise(r=>service.server.listen(0,'127.0.0.1',r));
 try{await new Promise((resolve,reject)=>{const req=http.request({host:'127.0.0.1',port:service.server.address().port,path:'/probe',method:'POST'},res=>{res.resume();reject(new Error('slow body unexpectedly accepted'));});req.on('error',resolve);req.write('{"address":');});assert.equal(launches,0);}finally{await service.stop();}
});
test('idle callback fires without keeping browser resident',async()=>{
 let finish;const idle=new Promise(r=>{finish=r;});const service=createBrowserProbeService({idleTimeoutMs:15,onIdle:finish});
 await new Promise(r=>service.server.listen(0,'127.0.0.1',r));try{await idle;}finally{await service.stop();}
});
test('complete mainland failures remain evidence without claiming blocked',async()=>{
 const samples=coverage.map(s=>({...s,ok:false,tcpState:'timeout'}));
 const adapter=createIpipProvider({requestImpl:fakeRequest({...target,provider:'boce.ipip.net',samples,complete:true},{})});
 const result=await adapter.probe({...target,protocol:'tcp'});assert.equal(result.state,'unavailable');assert.equal(result.mainlandEvidence.allFailed,true);
 const partial=createIpipProvider({requestImpl:fakeRequest({...target,provider:'boce.ipip.net',samples,complete:false},{})});
 assert.equal((await partial.probe({...target,protocol:'tcp'})).mainlandEvidence.allFailed,false);
});
test('failure logs expose only whitelisted stage and name',async()=>{
 const {safeBrowserProbeFailure}=await import('../src/browser-probe-service.mjs');
 assert.deepEqual(safeBrowserProbeFailure('launch',new TypeError('secret-cookie')), {stage:'launch',name:'TypeError'});
 assert.deepEqual(safeBrowserProbeFailure('secret-proxy',{name:'token-value',message:'secret'}),{stage:'collect',name:'Error'});
 for(const failedStage of ['launch','collect']){
  const failures=[];
  const service=createBrowserProbeService({onError:failure=>failures.push(failure),chromium:{launch:async()=>{if(failedStage==='launch')throw new Error('secret-launch-body');return{close:async()=>{}};}},collect:async()=>{throw Object.assign(new Error('secret-website-body'),{name:'TimeoutError'});}});
  await new Promise(r=>service.server.listen(0,'127.0.0.1',r));
  try{assert.equal(await request(service.server.address().port,target),503);assert.deepEqual(failures,[{stage:failedStage,name:failedStage==='launch'?'Error':'TimeoutError'}]);assert.ok(!JSON.stringify(failures).includes('secret'));}finally{await service.stop();}
 }
 assert.match(browserProbeUnits()['llhh-browser-probe.service'],/ConditionFileIsExecutable=\/usr\/bin\/chromium/);
});
test('browser footprint reduction preserves sandbox and blocks nonessential media',async()=>{
 const {allowedIpipRequest}=await import('../src/ipip-probes.mjs');
 assert.deepEqual(browserLaunchOptions.args,['--disable-gpu']);assert.equal(browserLaunchOptions.chromiumSandbox,true);
 for(const type of ['image','font','media'])assert.equal(allowedIpipRequest('https://boce.ipip.net/logo',type),false);
 for(const type of ['document','script','stylesheet','xhr','fetch'])assert.equal(allowedIpipRequest('https://boce.ipip.net/ping.php',type),true);
 const unit=browserProbeUnits()['llhh-browser-probe.service'];assert.match(unit,/MemoryMax=320M/);assert.match(unit,/CPUQuota=60%/);assert.match(unit,/OOMScoreAdjust=500/);
});
test('two sequential real IPC requests both succeed after slow browser cleanup',async()=>{
 const {mkdtemp,rm}=await import('node:fs/promises');const {tmpdir}=await import('node:os');const {join}=await import('node:path');
 const directory=await mkdtemp(join(tmpdir(),'llhh-probe-sequential-'));
 const ipc=process.platform==='win32'?'\\\\.\\pipe\\llhh-probe-sequential-'+process.pid+'-'+Date.now():join(directory,'probe.sock');
 let launches=0,closed=0;
 const service=createBrowserProbeService({chromium:{launch:async()=>{launches++;return{close:async()=>{await new Promise(r=>setTimeout(r,40));closed++;}};}},collect:async()=>({provider:'boce.ipip.net',samples:coverage,complete:false})});
 const post=()=>new Promise((resolve,reject)=>{const req=http.request({socketPath:ipc,path:'/probe',method:'POST'},res=>{res.resume();res.on('end',()=>resolve(res.statusCode));});req.on('error',reject);req.end(JSON.stringify(target));});
 try{
  await new Promise((resolve,reject)=>{service.server.once('error',reject);service.server.listen(ipc,resolve);});
  assert.equal(await post(),200);assert.equal(closed,1);
  assert.equal(await post(),200);assert.equal(closed,2);assert.equal(launches,2);
 }finally{await service.stop();await rm(directory,{recursive:true,force:true});}
});
