import test from'node:test';
import assert from'node:assert/strict';
import{mkdtempSync,rmSync}from'node:fs';
import{tmpdir}from'node:os';
import{join}from'node:path';
import{openStore}from'../src/store.mjs';
import{notificationProfiles,notificationSettingsView,saveNotificationProfile,setNotificationEnabled,notificationTestMessage}from'../src/alert-settings.mjs';
import{configureBark,dispatchEvents,enqueueEvent}from'../src/bark.mjs';
import{evaluateRules}from'../src/metrics.mjs';
import{connectionStates,evaluateConnectionAlerts}from'../src/line-state.mjs';
import{exportBackup,importBackup}from'../src/backup.mjs';
async function fixture(t){let now=1800000000000;const directory=mkdtempSync(join(tmpdir(),'vps-alert-profiles-')),store=await openStore({directory,password:'test-alert-password',clock:()=>now});store.set('notification-ready-at',0);t.after(()=>{store.close();rmSync(directory,{recursive:true,force:true});});return{store,advance:n=>{now+=n;},clock:()=>now};}
test('报警状态区分无Bark、等待采样、监控中、后台异常与未选择事件，不用保存成功伪装运行',async t=>{
 const f=await fixture(t);assert.equal(notificationSettingsView(f.store).monitoring.state,'unconfigured');configureBark(f.store,{pushUrl:'https://api.day.app/localStatusTestKey'});assert.equal(notificationSettingsView(f.store).monitoring.state,'waiting');f.store.set('worker-health',{at:f.clock(),ok:true});assert.equal(notificationSettingsView(f.store).monitoring.state,'running');f.advance(25001);assert.equal(notificationSettingsView(f.store).monitoring.state,'unavailable');f.store.set('worker-health',{at:f.clock(),ok:false});assert.equal(notificationSettingsView(f.store).monitoring.state,'unavailable');const profile=notificationProfiles(f.store).system;profile.events=[];saveNotificationProfile(f.store,{mode:'system',profile});assert.equal(notificationSettingsView(f.store).monitoring.state,'disabled');
});
test('关闭报警保留模板和阈值、取消排队并阻止后续自动发送；关闭状态进入备份，重新开启不补发旧消息',async t=>{
 const{store}=await fixture(t);configureBark(store,{pushUrl:'https://api.day.app/pauseFixtureOnlyKey'});const profile=notificationProfiles(store).custom;profile.templates['host.cpu']={title:'我的标题 {server}',body:'详情 {detail}'};saveNotificationProfile(store,{mode:'custom',profile});const id=enqueueEvent(store,'host.cpu',{body:'待发送'});const before=notificationProfiles(store).custom;
 assert.equal(setNotificationEnabled(store,{enabled:false}).monitoring.state,'off');assert.equal(store.db.prepare('SELECT status FROM events WHERE id=?').get(id).status,'disabled');assert.equal(enqueueEvent(store,'service.failed',{body:'关闭期间发生'}),null);let sent=0;await dispatchEvents(store,{fetchImpl:async()=>{sent++;throw Error('must not send');}});assert.equal(sent,0);assert.deepEqual(notificationProfiles(store).custom,before);
 const backup=exportBackup(store);importBackup(store,backup,{confirmed:true});assert.equal(notificationSettingsView(store).enabled,false);setNotificationEnabled(store,{enabled:true});await dispatchEvents(store,{fetchImpl:async()=>{sent++;throw Error('must not replay');}});assert.equal(sent,0);assert.deepEqual(notificationProfiles(store).custom,before);
 const message=notificationTestMessage(store,{mode:'custom',type:'host.cpu',template:{title:'临时 {server}',body:'{detail}'}});assert.match(message.title,/^【测试】临时/);assert.match(message.body,/不代表服务器发生真实故障/);assert.deepEqual(notificationProfiles(store).custom,before);
});
test('关闭报警后不再继续发送已抓取的下一项消息，也不继续代发失败通知',async t=>{
 const{store}=await fixture(t);configureBark(store,{pushUrl:'https://api.day.app/pauseRaceFixtureKey'});enqueueEvent(store,'service.failed',{body:'第一项'});enqueueEvent(store,'tunnel.failed',{body:'第二项'});let release,started;const gate=new Promise(resolve=>release=resolve),ready=new Promise(resolve=>started=resolve);let sent=0,delegated=0;const flushing=dispatchEvents(store,{fetchImpl:async()=>{sent++;started();await gate;throw Error('offline');},delegate:async()=>{delegated++;return{accepted:true};}});await ready;setNotificationEnabled(store,{enabled:false});release();await flushing;assert.equal(sent,1);assert.equal(delegated,0);assert.equal(store.db.prepare("SELECT COUNT(*) AS n FROM events WHERE status='pending'").get().n,0);
});
test('系统/自定义报警独立保存，仅活动配置发送；自定义变量、链接保留、备份与非法模板验证',async t=>{
 const{store}=await fixture(t);configureBark(store,{pushUrl:'https://api.day.app/localTestKeyOnly'});const profiles=notificationProfiles(store),custom=profiles.custom;custom.events=['service.failed'];custom.templates['service.failed']={title:'【{server}】自定义异常',body:'{line}：{detail}'};
 saveNotificationProfile(store,{mode:'custom',profile:custom});assert.equal(enqueueEvent(store,'host.cpu',{body:'不推送'}),null);enqueueEvent(store,'service.failed',{body:'请检查隧道',line:'Hy2 → ATT'});const sent=[];await dispatchEvents(store,{fetchImpl:async(_url,options)=>{sent.push(JSON.parse(options.body));return{ok:true,json:async()=>({code:200})};}});assert.equal(sent.length,1);assert.match(sent[0].title,/自定义异常/);assert.equal(sent[0].body,'Hy2 → ATT：请检查隧道');
 const system=notificationProfiles(store).system;saveNotificationProfile(store,{mode:'system',profile:system});assert.equal(notificationProfiles(store).custom.templates['service.failed'].title,custom.templates['service.failed'].title);enqueueEvent(store,'host.cpu',{body:'CPU持续占用'});await dispatchEvents(store,{fetchImpl:async(_url,options)=>{sent.push(JSON.parse(options.body));return{ok:true,json:async()=>({code:200})};}});assert.equal(sent[1].title,'【'+store.get('settings').serverName+'】异常提醒');
 configureBark(store,{pushUrl:'https://api.day.app/newLocalDeviceKey'});assert.deepEqual(JSON.parse(store.unseal(store.get('bark'))).events,system.events);
 const ordinary=exportBackup(store);importBackup(store,ordinary,{confirmed:true});assert.equal(notificationProfiles(store).custom.templates['service.failed'].body,custom.templates['service.failed'].body);
 custom.templates['service.failed'].body='{invalidVariable}';assert.throws(()=>saveNotificationProfile(store,{mode:'custom',profile:custom}),/未知模板变量/);assert.equal(notificationProfiles(store).active,'system');
});
test('绝对Mbps阈值必须连续满足，低值或缺失采样会重计，分钟配置和冷却准确',async t=>{
 const f=await fixture(t),profile=notificationProfiles(f.store).system;profile.rules.hostRules.forEach(rule=>rule.enabled=false);const rule=profile.rules.hostRules.find(r=>r.id==='host.bandwidth.up');Object.assign(rule,{enabled:true,unit:'mbps',threshold:300,windowSeconds:60,cooldownSeconds:600});saveNotificationProfile(f.store,{mode:'system',profile});
 const sample=value=>evaluateRules(f.store,{uploadMbps:value});sample(350);f.advance(30000);sample(100);f.advance(30000);assert.equal(sample(350).length,0);f.advance(30000);assert.equal(sample(350).length,0);f.advance(30000);assert.equal(sample(350).length,1);const event=f.store.db.prepare('SELECT payload FROM events').get(),data=JSON.parse(f.store.unseal(event.payload));assert.match(data.body,/37.5MB\/s/);assert.match(data.body,/已满1分钟/);assert.equal(data.minutes,1);f.advance(5000);assert.equal(sample(350).length,0);
});
test('线路真实运行与ATT握手联合判断，主动停机独立通知；出口上游断开有宽限且恢复可通知',async t=>{
 const f=await fixture(t),key='peer-key',system={profiles:Object.fromEntries(['hy2.direct','hy2.att','vmess.direct','vmess.att'].map(id=>[id,{active:false,state:'inactive'}])),desired:{},guardPresent:true,network:{up:true,protected:true,peers:[{publicKey:key,handshakeAt:f.clock()}]}};
 f.store.set('runtime',{maintenance:false});system.profiles['hy2.att'].active=true;system.desired['hy2.att']=true;assert.equal(connectionStates(f.store,system).lines.find(r=>r.id==='hy2.att').status,'normal');evaluateConnectionAlerts(f.store,system);system.profiles['hy2.att'].active=false;system.desired['hy2.att']=false;evaluateConnectionAlerts(f.store,system);assert.equal(f.store.db.prepare("SELECT COUNT(*) AS n FROM events WHERE type='service.stopped'").get().n,1);assert.equal(f.store.db.prepare("SELECT COUNT(*) AS n FROM events WHERE type='service.failed'").get().n,0);
 system.profiles['hy2.att'].active=true;system.desired['hy2.att']=true;system.network.up=false;assert.equal(connectionStates(f.store,system).lines.find(r=>r.id==='hy2.att').status,'error');evaluateConnectionAlerts(f.store,system);f.advance(180000);evaluateConnectionAlerts(f.store,system);assert.equal(f.store.db.prepare("SELECT COUNT(*) AS n FROM events WHERE type='service.failed'").get().n,1);
 f.store.set('settings',{...f.store.get('settings'),role:'exit'});f.store.set('network-config',f.store.seal(JSON.stringify({peers:[{publicKey:key,name:'测试中转',address:'10.76.0.2'}]})));evaluateConnectionAlerts(f.store,system);f.advance(180000);evaluateConnectionAlerts(f.store,system);assert.equal(f.store.db.prepare("SELECT COUNT(*) AS n FROM events WHERE type='upstream.disconnected'").get().n,1);system.network.up=true;system.network.peers[0].handshakeAt=f.clock();evaluateConnectionAlerts(f.store,system);assert.equal(f.store.db.prepare("SELECT COUNT(*) AS n FROM events WHERE type='upstream.connected'").get().n,1);
});

test('权限保护停线显示具体原因且不误报管理员主动停止',async t=>{
 const {store}=await fixture(t);
 store.set('runtime',{maintenance:false,emergencyStop:false});
 const stream='hy2.att',profiles={[stream]:{active:false,state:'inactive'}};
 const system={profiles,desired:{[stream]:false},protectiveStops:[{stream,reason:'access'}]};
 const line=connectionStates(store,system).lines.find(l=>l.id===stream);
 assert.equal(line.status,'error');
 assert.match(line.detail,/权限同步失败/);
 evaluateConnectionAlerts(store,system);
 assert.equal(store.db.prepare("SELECT count(*) n FROM events WHERE type='service.stopped'").get().n,0);
});
