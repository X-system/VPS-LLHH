import test from'node:test';
import assert from'node:assert/strict';
import{mkdtempSync,rmSync,writeFileSync}from'node:fs';
import{tmpdir}from'node:os';
import{join}from'node:path';
import{createSystemDriver}from'../src/system-driver.mjs';
import{createAgent}from'../src/agent.mjs';
import{readFuse,tripFuse,clearFuse,tripped}from'../src/safety-fuses.mjs';

const deferred=()=>{let resolve;const promise=new Promise(done=>resolve=done);return{promise,resolve};};
const inactive='ActiveState=inactive\nSubState=dead\nMainPID=0\n';
function directory(t){const path=mkdtempSync(join(tmpdir(),'vps-stop-priority-'));t.after(()=>rmSync(path,{recursive:true,force:true}));return path;}

test('停止锁跨管理器重建持久保存，旧启动票据不能解除新的停止锁',t=>{
 const path=directory(t),first=tripFuse(path,'vmess.direct'),second=tripFuse(path,'vmess.direct');
 assert.notEqual(first,second);assert.equal(clearFuse(path,'vmess.direct',first),false);
 assert.equal(readFuse(path,'vmess.direct'),second);assert.ok(tripped(path,'vmess.direct'));
 assert.equal(clearFuse(path,'vmess.direct',second),true);assert.equal(readFuse(path,'vmess.direct'),null);
 assert.throws(()=>tripFuse(path,'../other'));
});

test('Hy2权限刷新不解除已有手动停止锁，也不启动已停止的线路',async t=>{
 const path=directory(t),calls=[];writeFileSync(join(path,'system.json'),JSON.stringify({desired:{'hy2.direct':true}}));tripFuse(path,'hy2.direct');
 const driver=createSystemDriver({directory:path,runner:async(binary,args)=>{calls.push(args);return{stdout:inactive};}});
 assert.equal((await driver.action('reload-hy2-access',{stream:'hy2.direct'})).skipped,true);
 assert.ok(readFuse(path,'hy2.direct'));assert.ok(!calls.some(args=>['start','restart'].includes(args[0])));
});

test('启动在防火墙操作期间收到手动停止，不再执行核心启动；重建后自修复仍跳过',async t=>{
 const path=directory(t),entered=deferred(),resume=deferred(),calls=[];let paused=false;
 writeFileSync(join(path,'system.json'),JSON.stringify({relay:{ports:{vmess:{direct:18002}}},autoRepair:true,desired:{'vmess.direct':true}}));
 const runner=async(binary,args)=>{
  calls.push([binary,args]);
  if(binary.endsWith('ufw')&&args[0]==='status'){
   if(!paused){paused=true;entered.resolve();await resume.promise;}
   return{stdout:'Status: inactive\n'};
  }
  return{stdout:inactive};
 };
 const driver=createSystemDriver({directory:path,runner});
 const starting=driver.action('start',{stream:'vmess.direct'});
 const rejection=assert.rejects(starting,/停止/);
 await entered.promise;await driver.action('stop',{stream:'vmess.direct'});resume.resolve();await rejection;
 assert.ok(!calls.some(([,args])=>args[0]==='start'&&args[1]==='vps-panel-vmess-direct.service'));
 const rebuilt=createSystemDriver({directory:path,runner});
 assert.equal((await rebuilt.action('repair-profile',{stream:'vmess.direct'})).skipped,true);
});

test('管理器慢操作不阻塞状态查询和急停，其他写操作仍被串行限制',async t=>{
 const entered=deferred(),resume=deferred(),calls=[];
 const agent=createAgent({driver:{action:async action=>{calls.push(action);if(action==='certificate-issue'){entered.resolve();await resume.promise;}return{ok:true};}}});
 await new Promise(resolve=>agent.server.listen(0,'127.0.0.1',resolve));t.after(()=>agent.close());
 const url='http://127.0.0.1:'+agent.server.address().port;
 const request=action=>fetch(url,{method:'POST',body:JSON.stringify({action,data:{}}),signal:AbortSignal.timeout(5000)});
 const slow=request('certificate-issue');await entered.promise;
 try{
  const status=await request('status');assert.equal(status.status,200);await status.json();
  const blocked=await request('start');assert.equal(blocked.status,409);await blocked.json();
  const stopped=await request('emergency-stop');assert.equal(stopped.status,200);await stopped.json();
  assert.ok(calls.includes('emergency-stop'));assert.ok(!calls.includes('start'));
 }finally{resume.resolve();await(await slow).json();}
});

test('自动配置只能使用当前停止代次，手动停止后旧代次不能开启或更改策略',async t=>{
 const path=directory(t),calls=[];writeFileSync(join(path,'system.json'),JSON.stringify({autoStart:false,autoRepair:false,desired:{}}));
 const driver=createSystemDriver({directory:path,unitDirectory:join(path,'unit-files'),runner:async(binary,args)=>{calls.push([binary,args]);return{stdout:inactive};}});
 await driver.action('policy',{autoStart:true,autoRepair:true,expectedAutomationToken:null});await driver.action('stop-all');assert.ok(readFuse(path,'automation'));
 const before=calls.length;await assert.rejects(driver.action('policy',{autoStart:true,autoRepair:true,expectedAutomationToken:null}),/手动停止/);await assert.rejects(driver.action('start',{stream:'vmess.direct',expectedAutomationToken:null}),/手动停止/);assert.equal(calls.length,before);
 const rebuilt=createSystemDriver({directory:path,unitDirectory:join(path,'unit-files'),runner:async()=>({stdout:inactive})});await assert.rejects(rebuilt.action('network-up',{expectedAutomationToken:null}),/手动停止/);
});
