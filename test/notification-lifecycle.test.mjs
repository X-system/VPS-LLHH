import test from'node:test';import assert from'node:assert/strict';import{mkdtempSync,rmSync}from'node:fs';import{tmpdir}from'node:os';import{join}from'node:path';
import{openStore}from'../src/store.mjs';import{observeIncident,repairNotice}from'../src/incidents.mjs';import{enqueueEvent,configureBark,dispatchEvents}from'../src/bark.mjs';import{notificationProfiles}from'../src/alert-settings.mjs';import{createApp}from'../src/server.mjs';import{catalog}from'../src/line-catalog.mjs';
import{createLoginProtection}from'../src/login-protection.mjs';
async function fixture(t){let now=1800000000000;const directory=mkdtempSync(join(tmpdir(),'llhh-lifecycle-')),store=await openStore({directory,password:'fixture-only',clock:()=>now});store.set('notification-ready-at',0);t.after(()=>{store.close();rmSync(directory,{recursive:true,force:true});});return{store,advance:ms=>now+=ms,now:()=>now};}
test('异常只首次提醒，修复阶段只各提醒一次；跨小时提醒、恢复和短时抖动均有闭环',async t=>{
 const f=await fixture(t),observe=failed=>observeIncident(f.store,'line:vmess.direct',{failed,type:'service.failed',line:'一号线路',body:'一号线路不可用',recoveryType:'service.recovered'});
 assert.ok(observe(true));assert.equal(observe(true),null);assert.ok(repairNotice(f.store,'line:vmess.direct','repair.started',{body:'修复一号线路'}));assert.equal(repairNotice(f.store,'line:vmess.direct','repair.started',{body:'重复'}),null);
 f.advance(3599999);assert.equal(observe(true),null);f.advance(1);assert.ok(observe(true));assert.equal(f.store.db.prepare("SELECT COUNT(*) AS n FROM events WHERE type='monitor.unresolved'").get().n,1);assert.equal(observe(true),null);
 f.advance(3600000);assert.ok(observe(true));assert.ok(observe(false));assert.equal(observe(false),null);assert.equal(f.store.db.prepare("SELECT COUNT(*) AS n FROM events WHERE type='service.recovered'").get().n,1);
 f.advance(5000);assert.equal(observe(true),null,'刚恢复后短暂抖动不重复通知');assert.equal(repairNotice(f.store,'line:vmess.direct','repair.started',{body:'短暂抖动'}),null);observe(false);
});
test('发送标题区分启动、停止、异常、修复、恢复；正文与模板使用自定义线路名称',async t=>{
 const{store}=await fixture(t);configureBark(store,{pushUrl:'https://api.day.app/testLifecycleOnly'});store.set('subscription-settings',{names:{'hy2.att':'一号线路'}});
 for(const type of['service.started','service.stopped','service.failed','repair.started','repair.succeeded','service.recovered'])enqueueEvent(store,type,{line:'hy2.att',body:'线路 hy2.att 状态已变化'},{cooldown:0});
 const sent=[];await dispatchEvents(store,{max:20,fetchImpl:async(_url,o)=>{sent.push(JSON.parse(o.body));return{ok:true,json:async()=>({code:200})};}});
 assert.deepEqual(sent.map(m=>m.title.replace(/^【.*?】/,'')),['线路启动提醒','线路停止提醒','异常提醒','修复提醒','修复完成提醒','恢复提醒']);assert.ok(sent.every(m=>m.body.includes('一号线路')&&!m.body.includes('hy2.att')));
 const profiles=notificationProfiles(store);assert.match(profiles.system.templates['service.recovered'].title,/恢复提醒/);
});
test('登录8次失败封禁5分钟，解封后再次失败自动轮换入口；正常登录不轮换',async t=>{
 let now=1800000000000;const directory=mkdtempSync(join(tmpdir(),'llhh-login-protection-')),app=await createApp({directory,password:'correct-fixture-password',clock:()=>now});app.store.set('notification-ready-at',0);await new Promise(r=>app.server.listen(0,'127.0.0.1',r));t.after(async()=>{await app.close();rmSync(directory,{recursive:true,force:true});});
 const base='http://127.0.0.1:'+app.server.address().port,entrance=app.store.get('entrance').value,login=password=>fetch(base+'/'+entrance+'/api/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:'admin',password})});
 for(let i=0;i<7;i++)assert.equal((await login('wrong')).status,401);const blocked=await login('wrong');assert.equal(blocked.status,429);assert.equal(blocked.headers.get('retry-after'),'300');assert.equal((await login('correct-fixture-password')).status,429);assert.equal(app.store.db.prepare("SELECT COUNT(*) AS n FROM events WHERE type='login.failures'").get().n,1);
 now+=300000;app.maintenance();await assert.rejects(login('wrong'),{name:'TypeError'});assert.notEqual(app.store.get('entrance').value,entrance);await assert.rejects(fetch(base+'/'+entrance+'/api/meta'),{name:'TypeError'});const event=app.store.db.prepare("SELECT payload FROM events WHERE type='entrance.rotated'").get();assert.equal(JSON.parse(app.store.unseal(event.payload)).reason,'repeated-login-failures');
});
test('线路配置与激活状态区分正常、正在配置中和未开通，不把停用伪装成配置中',async t=>{
 const{store,now}=await fixture(t);store.set('runtime',{maintenance:false,emergencyStop:false});store.set('relay-config',store.seal(JSON.stringify({enabledProtocols:['vmess'],attEnabled:false})));store.set('service-status',{at:now(),profiles:{'vmess.direct':{active:false,state:'activating'}}});
 assert.equal(catalog(store).find(x=>x.id==='vmess.direct').state,'configuring');assert.equal(catalog(store).find(x=>x.id==='hy2.direct').reason,'未启用');store.set('service-status',{at:now(),profiles:{'vmess.direct':{active:true,state:'active'}}});assert.equal(catalog(store).find(x=>x.id==='vmess.direct').state,'available');store.set('runtime',{emergencyStop:true});assert.equal(catalog(store).find(x=>x.id==='vmess.direct').reason,'已急停');
});
test('登录封禁跨防护实例持久保留，解封后正确登录清除失败记录，不误换入口',async t=>{
 const f=await fixture(t),before=f.store.get('entrance').value;let protection=createLoginProtection(f.store);for(let n=0;n<8;n++)protection.failure('192.0.2.1');protection=createLoginProtection(f.store);assert.equal(protection.check('192.0.2.1').blocked,true);f.advance(300000);assert.equal(protection.check('192.0.2.1').blocked,false);protection.success('192.0.2.1');assert.equal(protection.failure('192.0.2.1').rotated,undefined);assert.equal(f.store.get('entrance').value,before);
});
test('已启用异常项目自动包含恢复及一小时提醒，不要求旧配置新增事件复选框',async t=>{
 const f=await fixture(t);configureBark(f.store,{pushUrl:'https://api.day.app/testFollowupOnly',events:['host.cpu']});const sample=failed=>observeIncident(f.store,'metric:cpu',{failed,type:'host.cpu',line:'CPU占用',body:'CPU占用过高'});sample(true);f.advance(3600000);sample(true);sample(false);assert.deepEqual(f.store.db.prepare('SELECT type FROM events ORDER BY rowid').all().map(x=>x.type),['host.cpu','monitor.unresolved','monitor.recovered']);
});
