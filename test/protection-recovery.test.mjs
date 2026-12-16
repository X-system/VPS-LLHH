import test from'node:test';import assert from'node:assert/strict';import{protectionRecovery}from'../src/protection-recovery.mjs';
function fixture(stream='vmess.att'){let at=1000,token=null,automation=null,state={autoRepair:true,desired:{[stream]:true}},active=true,protectedNow=false,starts=0;const helper=protectionRecovery({clock:()=>at,load:async()=>structuredClone(state),save:async s=>state=structuredClone(s),readToken:()=>token,readAutomation:()=>automation,emergency:()=>false,protectedCheck:async()=>protectedNow,status:async()=>({active}),stop:async()=>{active=false;token='owned';state.desired[stream]=false;return{stopToken:token};},start:async(_s,o)=>{assert.equal(token,o.expectedStopToken);token=null;active=true;starts++;state.desired[stream]=true;return{active:true};}});return{helper,get state(){return state;},get starts(){return starts;},protect:()=>protectedNow=true,manual:()=>{token='manual';automation='manual';},advance:()=>at+=60000};}
test('保护性停止保留恢复意图，保护未恢复不启动，保护确认恢复后只启动一次',async()=>{const f=fixture();await f.helper.halt('guard');assert.equal(f.state.protectiveStops['vmess.att'].reason,'guard');await f.helper.recover();assert.equal(f.starts,0);f.protect();await f.helper.recover();await f.helper.recover();assert.equal(f.starts,1);assert.deepEqual(f.state.protectiveStops,{});});
test('故障后用户手动停止优先，自动恢复不能拿走手动停止锁',async()=>{const f=fixture();await f.helper.halt('guard');f.manual();f.protect();await f.helper.recover();assert.equal(f.starts,0);assert.deepEqual(f.state.protectiveStops,{});});

test('保护恢复重试期间的新手动停止不能被继承为自动恢复凭据',async()=>{let token='owned',state={autoRepair:true,protectiveStops:{'vmess.att':{reason:'guard',at:1,token:'owned',automation:null}}};const helper=protectionRecovery({load:async()=>structuredClone(state),save:async s=>state=s,readToken:()=>token,readAutomation:()=>null,emergency:()=>false,protectedCheck:async()=>true,status:async()=>({active:false}),stop:async()=>{},start:async()=>{token='manual';throw Error('用户已停止');}});await helper.recover();assert.equal(token,'manual');assert.deepEqual(state.protectiveStops,{});});

test('启动失败按退避重试；急停时不启动，不能误报恢复',async()=>{let now=1000,token='owned',halted=false,attempts=0,state={autoRepair:true,protectiveStops:{'vmess.att':{reason:'guard',at:1,token:'owned',automation:null}}};const helper=protectionRecovery({clock:()=>now,load:async()=>structuredClone(state),save:async s=>state=s,readToken:()=>token,readAutomation:()=>null,emergency:()=>halted,protectedCheck:async()=>true,status:async()=>({active:false}),stop:async()=>{},start:async()=>{attempts++;token=null;throw Error('启动失败');}});await helper.recover();assert.equal(attempts,1);assert.equal(state.protectiveStops['vmess.att'].token,null);await helper.recover();assert.equal(attempts,1);now+=60000;halted=true;await helper.recover();assert.equal(attempts,1);halted=false;await helper.recover();assert.equal(attempts,2);assert.ok(state.protectiveStops['vmess.att']);});
test('权限同步故障只停止指定 HY2，等待安全检查与退避后恢复',async()=>{
 const f=fixture('hy2.att');
 await assert.rejects(f.helper.halt('access'));
 await f.helper.halt('access','hy2.att');
 assert.equal(f.state.protectiveStops['hy2.att'].reason,'access');
 f.protect();await f.helper.recover();assert.equal(f.starts,0);
 f.advance();await f.helper.recover();assert.equal(f.starts,1);
});
test('手动停止、可能残留旧授权的TCP配置、计量失败均不得直接拉起',async()=>{
 for(const [stream,reason,manual] of [['hy2.att','access',true],['vmess.att','access',false],['hy2.att','metering',false]]){
  const f=fixture(stream);await f.helper.halt(reason,stream);if(manual)f.manual();
  f.protect();f.advance();await f.helper.recover();assert.equal(f.starts,0);
 }
});

test('权限复核反复失败时跨启动退避，稳定两分钟后重置',async()=>{
 const f=fixture('hy2.att');f.protect();
 for(const delay of [5,10,20,40,60,60]){
  await f.helper.halt('access','hy2.att');
  const entry=f.state.protectiveStops['hy2.att'];
  assert.equal(entry.nextRetry-entry.at,delay*1000);
  f.advance();await f.helper.recover();
 }
 f.advance();f.advance();await f.helper.halt('access','hy2.att');
 const entry=f.state.protectiveStops['hy2.att'];
 assert.equal(entry.nextRetry-entry.at,5000);
});
test('旧版停线没有保护凭据，不可在升级后擅自启动',async()=>{
 const f=fixture('hy2.att');f.state.desired['hy2.att']=false;
 f.protect();f.advance();await f.helper.recover();assert.equal(f.starts,0);
});
