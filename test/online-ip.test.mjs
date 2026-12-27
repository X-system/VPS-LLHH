import {lineIds} from '../src/line-permissions.mjs';
import {checkedIPSnapshots} from '../src/online-ip.mjs';
import test from'node:test';import assert from'node:assert/strict';import{mkdtempSync,rmSync}from'node:fs';import{join}from'node:path';import{tmpdir}from'node:os';import{randomUUID}from'node:crypto';
import{normalizeIP,publicSourceIP,checkedIPPolicy}from'../src/online-ip.mjs';import{openStore}from'../src/store.mjs';import{createControllerModel}from'../apps/controller/src/model.mjs';
import{configureBark,dispatchEvents}from'../src/bark.mjs';
async function fixture(t,streams=['hy2.direct','hy2.att','vmess.direct']){let now=Date.now(),sequence=0;const directory=mkdtempSync(join(tmpdir(),'online-ip-')),store=await openStore({directory,password:'fixture',clock:()=>now}),model=createControllerModel(store),nodeId=randomUUID(),reportToken='r'.repeat(43),snapshot={nodeId,serverName:'中转',role:'relay',lines:streams.map((id,i)=>({id,name:id,host:'relay.example.com',port:40001+i,state:'available'}))};model.addNode({snapshot,target:{mode:'pull'},reportToken,pull:true});store.set('next-info-'+nodeId,{onlineIp:{gateway:true}});const user=model.saveUser({name:'A',grants:snapshot.lines.map(l=>({nodeId,stream:l.id})),onlineIpPolicy:{threshold:5,action:'notify'}}),other=model.saveUser({name:'B',grants:user.grants});const report=(rows=[],complete=true,at=now)=>model.report(nodeId,reportToken,{sequence:++sequence,sampledAt:at,appliedRevision:model.command(nodeId).revision,snapshot,counters:[],presence:[user,other].map(u=>({userId:u.id,online:rows.some(r=>r.userId===u.id&&r.ips.length),up:0,down:0})),onlineIps:{version:1,lines:snapshot.lines.map(l=>({stream:l.id,complete,users:rows.map(r=>({...r,ips:r.ips.map(ip=>({ip,seen:at}))}))}))}});t.after(()=>{store.close();rmSync(directory,{recursive:true,force:true});});return{store,model,nodeId,user,other,report,snapshot,reportToken,advance:ms=>now+=ms};}
test('公网IP规范化、IPv4映射合并，IPv6独立地址不冒充设备数',()=>{assert.equal(normalizeIP('[::ffff:203.0.113.1]:3456'),'203.0.113.1');assert.equal(normalizeIP('203.0.113.1:1234'),'203.0.113.1');assert.equal(normalizeIP('2001:db8:0:0::1'),'2001:db8::1');for(const ip of['127.0.0.1','10.76.0.1','192.168.1.1','fe80::1','::1'])assert.equal(publicSourceIP(ip),null);assert.throws(()=>checkedIPPolicy({threshold:11,action:'notify'}));});
test('同账号跨线路来源去重、账号独立计数；断开立即归零，不保留旧IP',async t=>{const f=await fixture(t);f.report([{userId:f.user.id,ips:['203.0.113.1']},{userId:f.other.id,ips:['203.0.113.1']}]);assert.equal(f.model.onlineIPs.view(f.user.id).count,1);assert.equal(f.model.onlineIPs.view(f.other.id).count,1);f.report([{userId:f.user.id,ips:['203.0.113.1','203.0.113.2']},{userId:f.other.id,ips:['203.0.113.1']}]);assert.equal(f.model.onlineIPs.view(f.user.id).count,2);assert.equal(f.model.onlineIPs.view(f.other.id).count,1);f.report([]);assert.equal(f.model.onlineIPs.view(f.user.id).count,0);assert.equal(f.model.onlineIPs.view(f.user.id).online,false);});
test('陈旧、部分及缺失快照显示待确认，旧采样不覆盖新快照',async t=>{const f=await fixture(t);assert.equal(f.model.onlineIPs.view(f.user.id).count,null);f.report([{userId:f.user.id,ips:['203.0.113.1']}]);f.advance(16000);assert.equal(f.model.onlineIPs.view(f.user.id).count,null);f.report([],false);assert.equal(f.model.onlineIPs.view(f.user.id).state,'unknown');f.report([{userId:f.user.id,ips:['203.0.113.2']}]);f.report([],true,Date.now()-20000);assert.equal(f.model.onlineIPs.view(f.user.id).count,1);});
test('达到5个持续5分钟才提醒，同轮去重，低于阈值60秒重置',async t=>{
 const f=await fixture(t),ips=Array.from({length:6},(_,i)=>'203.0.113.'+(i+1));
 const count=()=>f.store.db.prepare("SELECT COUNT(*) n FROM events WHERE type='user.online-ip'").get().n;
 const step=(seconds,n)=>{f.advance(seconds*1000);f.report([{userId:f.user.id,ips:ips.slice(0,n)}]);};
 const hold=n=>{for(let i=0;i<20;i++)step(15,n);};
 step(0,5);for(let i=0;i<19;i++)step(15,5);step(14,5);assert.equal(count(),0);
 step(1,5);step(1,5);assert.equal(count(),1);
 step(1,6);assert.equal(count(),1);hold(6);assert.equal(count(),2);
 step(1,4);step(10,5);step(15,5);assert.equal(count(),2);
 step(1,0);for(let i=0;i<4;i++)step(15,0);
 step(1,5);hold(5);assert.equal(count(),3);
});
test('批量测试不占位，满5分钟后保留前5个，跨线路同IP不重复，其他账号独立',async t=>{
 const f=await fixture(t),m=f.model.onlineIPs,userId=f.user.id,nodeId=f.nodeId;
 m.save(userId,{threshold:5,action:'block'});f.report([]);
 const rows=Array.from({length:6},(_,i)=>({userId,nodeId,ip:'203.0.113.'+(i+1),connection:'test'+i}));
 rows.push({...rows[0],connection:'same-IP'});
 for(const r of rows)assert.equal(m.admit(r).allowed,true);
 const check=ms=>{
  f.advance(ms);
  m.accept(nodeId,{onlineIps:{version:1,at:f.store.clock(),lines:f.snapshot.lines.map(l=>({stream:l.id,complete:true,users:[{userId,ips:rows.map(r=>({ip:r.ip,seen:f.store.clock()}))}]}))}});
  m.renew(nodeId,rows,f.store.clock());
  m.alertNode(nodeId);
  return m.denied(nodeId,rows);
 };
 f.store.db.prepare('UPDATE cc_ip_trials SET eligible=started+15000').run();
 for(let i=0;i<19;i++)assert.deepEqual(check(15000),[]);
 assert.deepEqual(check(14999),[]);assert.equal(m.details(userId).counted,0);
 assert.deepEqual(check(1),['test5']);assert.equal(m.details(userId).counted,6);
 assert.equal(m.admit({...rows[5],connection:'retry'}).allowed,false);
 assert.equal(m.admit({...rows[5],userId:f.other.id}).allowed,true);
 m.admit({...rows[1],release:true});
 assert.deepEqual(m.denied(nodeId,rows),[]);
});
test('陈旧IP采样不能由新报告刷新时间；监控中断不误重置报警轮次',async t=>{
 const f=await fixture(t),ips=Array.from({length:5},(_,i)=>'203.0.113.'+(i+1));
 const report=()=>f.report([{userId:f.user.id,ips}]);
 const count=()=>f.store.db.prepare("SELECT COUNT(*) n FROM events WHERE type='user.online-ip'").get().n;
 report();
 for(let i=0;i<20;i++){f.advance(15000);report();}
 assert.equal(count(),1);
 f.report([]);f.advance(20000);f.model.onlineIPs.alert(f.user.id);f.advance(50000);report();
 f.advance(15000);report();
 assert.equal(count(),1);
 assert.equal(f.model.onlineIPs.details(f.user.id).counted,0);
 assert.equal(f.store.db.prepare('SELECT COUNT(*) n FROM cc_ip_alerts').get().n,1);
 for(let i=0;i<19;i++){f.advance(15000);report();}
 assert.equal(count(),2);
 const raw=f.store.db.prepare('SELECT snapshot FROM cc_ip_samples WHERE node_id=?').get(f.nodeId);const previous=JSON.parse(f.store.unseal(raw.snapshot));f.advance(20000);f.model.onlineIPs.accept(f.nodeId,{sampledAt:f.store.clock(),onlineIps:previous});assert.equal(f.model.onlineIPs.view(f.user.id).state,'unknown');});

test('乱序续租不会复活已释放连接或删除后来连接；监控未知不会阻断正常业务',async t=>{const f=await fixture(t),v={userId:f.user.id,ip:'203.0.113.1',nodeId:f.nodeId,stream:'hy2.direct',connection:'old'};f.model.onlineIPs.save(f.user.id,{threshold:1,action:'block'});f.report([]);f.model.onlineIPs.admit(v);const at=f.store.clock();f.model.onlineIPs.admit({...v,release:true});f.model.onlineIPs.renew(f.nodeId,[v],at);assert.equal(f.store.db.prepare('SELECT COUNT(*) n FROM cc_ip_leases').get().n,0);f.advance(1000);f.model.onlineIPs.admit({...v,connection:'new'});f.model.onlineIPs.renew(f.nodeId,[],at);assert.equal(f.store.db.prepare('SELECT COUNT(*) n FROM cc_ip_leases').get().n,1);f.advance(16000);assert.equal(f.model.onlineIPs.admit({...v,ip:'203.0.113.2',connection:'unknown'}).allowed,true);});
test('未支持阻断的节点不能通过用户编辑或代理编辑绕过校验',async t=>{const f=await fixture(t);f.store.set('next-info-'+f.nodeId,null);assert.throws(()=>f.model.onlineIPs.save(f.user.id,{threshold:5,action:'block'}),/尚未准备好/);assert.throws(()=>f.model.saveUser({name:'A',grants:f.user.grants,onlineIpPolicy:{threshold:5,action:'block'}},f.user.id),/尚未准备好/);});
test('单个用户的IP来源缺失不拖累其他用户，核心已确认在线时不改成待确认或离线',async t=>{const f=await fixture(t);f.report([]);f.model.onlineIPs.accept(f.nodeId,{sampledAt:f.store.clock(),onlineIps:{version:1,lines:['hy2.att','hy2.direct','vmess.direct'].map(stream=>({stream,complete:false,onlineComplete:true,users:[{userId:f.user.id,complete:false,online:true,ips:[]},{userId:f.other.id,complete:true,online:false,ips:[]}]}))}});assert.equal(f.model.onlineIPs.view(f.user.id).state,'unknown');assert.equal(f.model.users().find(u=>u.id===f.user.id).online,true);assert.equal(f.model.onlineIPs.view(f.other.id).count,0);assert.equal(f.model.users().find(u=>u.id===f.other.id).online,false);});
test('正常后台任务延迟普通上报时，已验签的新IP快照更新心跳，不把所有用户改为待确认',async t=>{const f=await fixture(t);f.report([{userId:f.user.id,ips:['203.0.113.1']}]);const row=f.store.db.prepare('SELECT snapshot FROM cc_ip_samples WHERE node_id=?').get(f.nodeId),sample=JSON.parse(f.store.unseal(row.snapshot));f.advance(30000);sample.at=f.store.clock();f.model.onlineIPs.accept(f.nodeId,{sampledAt:f.store.clock(),onlineIps:sample});assert.equal(f.model.onlineIPs.view(f.user.id).count,1);assert.equal(f.model.users().find(u=>u.id===f.user.id).online,true);});
test('持续达到阈值的Bark在观察期后发送，不被初始化宽限延迟；总开关关闭不发送',async t=>{const f=await fixture(t),sent=[];configureBark(f.store,{pushUrl:'https://api.day.app/testIPOnly',events:['user.online-ip']});f.store.set('notification-ready-at',f.store.clock()+600000);f.report([{userId:f.user.id,ips:Array.from({length:5},(_,i)=>'203.0.113.'+(i+1))}]);for(let i=0;i<20;i++){f.advance(15000);f.report([{userId:f.user.id,ips:Array.from({length:5},(_,i)=>'203.0.113.'+(i+1))}]);}await dispatchEvents(f.store,{fetchImpl:async(_url,o)=>{sent.push(JSON.parse(o.body));return{ok:true,json:async()=>({code:200})};}});assert.equal(sent.length,1);assert.equal(sent[0].title,'LLHH');assert.match(sent[0].body,/提醒阈值：5，当前数量：5/);assert.match(sent[0].body,/未限制用户连接/);configureBark(f.store,{pushUrl:'https://api.day.app/testIPOnly',events:[]});f.report([{userId:f.user.id,ips:Array.from({length:6},(_,i)=>'203.0.113.'+(i+1))}]);for(let i=0;i<20;i++){f.advance(15000);f.report([{userId:f.user.id,ips:Array.from({length:6},(_,i)=>'203.0.113.'+(i+1))}]);}await dispatchEvents(f.store,{fetchImpl:async()=>{throw Error('关闭后不应发送');}});assert.equal(sent.length,1);});

test('线路清单中的全部线路及缺任一条的组合都能上报，非法线路、重复线路和未授权用户仍被拒绝',()=>{
 const line=stream=>({stream,complete:true,users:[]});
 const check=lines=>checkedIPSnapshots({version:1,lines},{at:Date.now(),allowed:()=>false});
 for(const streams of [lineIds,...lineIds.map(id=>lineIds.filter(s=>s!==id))]){
  assert.deepEqual(check(streams.map(line)).lines,streams.map(line));
 }
 assert.throws(()=>check([line('unknown.direct')]),/线路快照/);
 assert.throws(()=>check([line(lineIds[0]),line(lineIds[0])]),/线路快照/);
 assert.throws(()=>check([...lineIds.map(line),line(lineIds[0])]),/快照格式/);
 assert.throws(()=>check([{...line(lineIds[0]),users:[{userId:'other',ips:[]}]}]),/用户快照/);
});

for(const streams of [lineIds.slice(0,-1),lineIds]){
 test(streams.length+'条线路联合上报，拒绝坏快照后重试，流量只记一次、同IP只算一个',async t=>{
  const {model,nodeId,snapshot,reportToken,user,store}=await fixture(t,streams);
  const sampledAt=store.clock(),userId=user.id;
  const lines=streams.map(stream=>({stream,complete:true,users:[{userId,ips:[{ip:'203.0.113.1',seen:sampledAt}]}]}));
  const counters=streams.map(stream=>({stream,userId,epoch:'test',up:1000,down:2000}));
  const send=rows=>model.report(nodeId,reportToken,{sequence:1,sampledAt,appliedRevision:0,snapshot,counters,presence:[],onlineIps:{version:1,lines:rows}});
  assert.throws(()=>send([...lines.slice(1),lines.at(-1)]),/线路快照/);
  assert.equal(model.usage(userId).quota.used,0);
  assert.equal(send(lines).ack,1);
  assert.equal(send(lines).ack,1);
  assert.equal(model.usage(userId).quota.used,streams.length*3000);
  assert.equal(model.onlineIPs.view(userId).count,1);
 });
}

test('五个短连接不占名额；批量短连接消失后独立展示',async t=>{
 const f=await fixture(t),m=f.model,id=f.user.id;
 m.onlineIPs.save(id,{threshold:5,action:'block'});
 const sample=ips=>{f.report([{userId:id,ips}]);m.onlineIPs.observe(m.users());return m.onlineIPs.details(id);};
 const ips=Array.from({length:5},(_,i)=>'203.0.113.'+(i+1));
 const first=sample(ips);
 assert.equal(first.count,5);
 assert.equal(first.observation.stable,0);
 assert.equal(m.onlineIPs.admit({userId:id,nodeId:f.nodeId,connection:'extra',ip:'203.0.113.6'}).allowed,true);
 f.advance(3000);
 assert.equal(sample([]).observation.short,5);
});

test('同一订阅可选标识按账号去重，限流、过期和重置不残留错误归属',async t=>{
 const f=await fixture(t),m=f.model,id=f.user.id,raw=m.subscription(id).token;
 const read=()=>m.onlineIPs.details(id).observation;
 const pull=(hwid,allow=true)=>m.resolveSubscription(raw,{consume:true,hwid,allow:()=>allow});
 const testId='private-test-identifier';
 assert.equal(pull('another-id',false).rateLimited,true);
 pull(undefined);pull('bad header');assert.equal(read().hints,0);
 pull(testId);pull(testId);assert.equal(read().hints,1);
 assert.ok(!JSON.stringify(m.onlineIPs.details(id)).includes(testId));
 assert.equal(m.onlineIPs.details(f.other.id).observation.hints,0);
 pull('another-id');assert.equal(read().hints,2);
 assert.equal(m.subscription(id).token,raw);
 f.advance(86400000);assert.equal(read().hints,0);
 pull(testId);m.resetSubscription(id);assert.equal(read().hints,0);
 assert.equal(pull(testId),null);
});

test('持续在线满五分钟合并阈值与核对提醒，提醒无IP或HWID明文',async t=>{
 const f=await fixture(t),m=f.model,id=f.user.id;
 configureBark(f.store,{pushUrl:'https://api.day.app/testIPOnly',events:['user.online-ip']});
 m.onlineIPs.save(id,{threshold:2,action:'notify'});
 for(let i=0;i<=62;i++){
  f.report([{userId:id,ips:['203.0.113.1','203.0.113.2']}]);m.onlineIPs.observe(m.users());
  if(i<60){
   assert.notEqual(m.onlineIPs.details(id).observation.status,'review');
   assert.equal(f.store.db.prepare("SELECT COUNT(*) n FROM events WHERE type='user.online-ip'").get().n,0);
  }
  f.advance(5000);
 }
 assert.equal(m.onlineIPs.details(id).observation.status,'review');
 const messages=f.store.db.prepare("SELECT payload FROM events WHERE type='user.online-ip'").all().map(r=>f.store.unseal(r.payload));
 assert.equal(messages.length,1);
 assert.equal(messages.filter(v=>v.includes('连续在线')).length,1);
 assert.ok(!messages.join('').includes('203.0.113.'));
});

test('同一订阅链接兼容三种客户端请求，只有主动携带的 X-HWID 参与去重',async t=>{
 const {createApp}=await import('../src/server.mjs');
 const directory=mkdtempSync(join(tmpdir(),'observer-http-'));
 const app=await createApp({directory,controller:true,password:'fixture',healthEnabled:false});
 app.store.set('onboarded',true);
 await new Promise(r=>app.server.listen(0,'127.0.0.1',r));
 t.after(async()=>{await app.close();rmSync(directory,{recursive:true,force:true});});
 const m=app.controller.model,nodeId=randomUUID();
 m.addNode({snapshot:{nodeId,role:'relay',serverName:'中转',lines:[{id:'vmess.direct',name:'直出',host:'relay.example.com',port:40001,state:'available'}]},reportToken:'x'.repeat(43),pull:true});
 const user=m.saveUser({name:'订阅测试',grants:[{nodeId,stream:'vmess.direct'}]});
 const link='http://127.0.0.1:'+app.server.address().port+'/sub/'+m.subscription(user.id).token;
 for(const client of ['v2rayN','v2rayNG','Shadowrocket','Shadowrocket']){
  const hwid=client==='Shadowrocket'?{'X-HWID':'synthetic-test-only'}:{};
  const response=await fetch(link,{headers:{...hwid,'User-Agent':client}});
  assert.equal(response.status,200);
  assert.ok(!JSON.stringify([...response.headers]).includes('synthetic-test-only'));
  assert.ok(!(await response.text()).includes('synthetic-test-only'));
  const v=m.onlineIPs.details(user.id);
  assert.equal(v.observation.hints,client==='Shadowrocket'?1:0);
  assert.equal(v.ips.length,0);
 }
});

test('切网时确认最后一个连接已释放即可用新IP，旧快照不能继续占位',async t=>{
 const f=await fixture(t),m=f.model.onlineIPs,userId=f.user.id,nodeId=f.nodeId;
 m.save(userId,{threshold:1,action:'block'});f.report([]);
 const ip='203.0.113.1',next='203.0.113.2';
 const request=(connection,address=ip,release=false)=>m.admit({userId,nodeId,ip:address,connection,release}).allowed;
 assert.ok(request('a'));assert.ok(request('b'));
 m.accept(nodeId,{onlineIps:{version:1,at:f.store.clock(),lines:f.snapshot.lines.map(l=>({stream:l.id,complete:true,users:[{userId,ips:[{ip,seen:f.store.clock()}]}]}))}});
 f.advance(500);
 request('a',ip,true);assert.equal(m.view(userId).count,1);
 request('b',next,true);assert.equal(m.view(userId).count,1);
 request('b',ip,true);assert.equal(m.view(userId).count,0);
 assert.ok(request('new',next));assert.equal(request('extra',ip),true);
 f.advance(500);f.report([{userId,ips:[ip]}]);assert.equal(m.view(userId).count,1);
});
test('反复短时测速三次仍不占位、不提醒',async t=>{
 const f=await fixture(t),m=f.model.onlineIPs,userId=f.user.id;
 m.save(userId,{threshold:1,action:'notify'});
 const count=()=>f.store.db.prepare("SELECT COUNT(*) n FROM events WHERE type='user.online-ip'").get().n;
 for(let i=1;i<=3;i++){
  f.report([{userId,ips:['203.0.113.1']}]);assert.equal(count(),0);assert.equal(m.details(userId).counted,0);
  f.advance(1000);f.report([]);f.advance(1000);
 }
});

test('已有稳定来源时新IP多次短连均不提前阻断',async t=>{
 const f=await fixture(t),m=f.model.onlineIPs,userId=f.user.id,nodeId=f.nodeId;
 m.save(userId,{threshold:1,action:'block'});
 const stable=()=>f.report([{userId,ips:['203.0.113.1']}]);
 stable();for(let i=0;i<20;i++){f.advance(15000);stable();}
 assert.equal(m.details(userId).counted,1);
 for(let i=0;i<3;i++){
  const r={userId,nodeId,ip:'203.0.113.2',connection:'short'+i};
  assert.equal(m.admit(r).allowed,true);
  m.admit({...r,release:true});f.advance(1000);
 }
 for(let i=0;i<7;i++){f.advance(10000);stable();}
 assert.equal(m.admit({userId,nodeId,ip:'203.0.113.2',connection:'later'}).allowed,true);
});

test('断开再连或续租中断均不能继承先前的观察时长',async t=>{
 const f=await fixture(t),m=f.model.onlineIPs,userId=f.user.id,nodeId=f.nodeId;
 const row={userId,nodeId,ip:'203.0.113.1',connection:'one'};
 f.report([]);m.admit(row);
 const tick=ms=>{
  f.advance(ms);
  m.accept(nodeId,{onlineIps:{version:1,at:f.store.clock(),lines:f.snapshot.lines.map(l=>({stream:l.id,complete:true,users:[]}))}});
  m.renew(nodeId,[row],f.store.clock());
  return m.details(userId).counted;
 };
 for(let i=0;i<19;i++)assert.equal(tick(15000),0);
 assert.equal(tick(15001),0);
 for(let i=0;i<19;i++)assert.equal(tick(15000),0);
 assert.equal(tick(15000),1);
 m.admit({...row,release:true});m.admit(row);
 assert.equal(tick(15000),0);
});
