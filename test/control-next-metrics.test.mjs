import test from'node:test';import assert from'node:assert/strict';
import{mkdtempSync,rmSync}from'node:fs';import{tmpdir}from'node:os';import{join}from'node:path';
import{openStore}from'../src/store.mjs';import{createControllerModel}from'../apps/controller/src/model.mjs';
import{serverMetrics}from'../apps/control-next/src/server-metrics.mjs';
import{enableUserPerspective}from'../apps/control-next/src/traffic-perspective.mjs';
import{schedulerSample}from'../src/telemetry.mjs';
import{serverHealthGroup}from'../apps/control-next/src/health-groups.mjs';
import{nodeMeasurements}from'../apps/control-next/src/server-metrics.mjs';

test('宿主等待时间排除 guest 重复计数，计数回退和长时间缺报不显示',()=>{
 const first=schedulerSample('cpu 1 2 3 4 5 6 7 8 9 10');
 const current='cpu 3 2 3 10 5 6 7 10 11 10';
 assert.equal(schedulerSample(current,first.counters,1000).stealPercent,20);
 assert.equal(schedulerSample(current,first.counters,61000).stealPercent,undefined);
 assert.equal(schedulerSample(current,{total:1,steal:11},1000).stealPercent,undefined);
 assert.deepEqual(schedulerSample('cpu 1 2 3'),{});
});
test('通信详情只显示新鲜资源，续期重试不受离线影响',async t=>{
 const f=await fixture(t),n=f.add('relay'),input=f.report(n);
 f.store.set('host-telemetry',{at:f.now(),physical:{up:0,down:1},availableMiB:134,stealPercent:35.74});
 input.next.measurements=nodeMeasurements(f.store);
 f.metrics.accept(n.id,input);
 f.store.set('next-job-'+n.id,{renewOnly:true,state:'failed',retryAt:f.now()+60000});
 const facts=online=>serverHealthGroup(f.store,{...n,online}).children.at(-1).facts.map(r=>r.value).join(' ');
 assert.match(facts(true),/134 MiB.*35\.7%.*重试/);
 assert.doesNotMatch(facts(false),/MiB|%/);
 f.advance(20001);assert.doesNotMatch(facts(true),/MiB|%/);
 assert.match(facts(false),/重试/);
});

async function fixture(t){const directory=mkdtempSync(join(tmpdir(),'next-metrics-'));let now=1800000000000;const store=await openStore({directory,clock:()=>now}),model=createControllerModel(store);store.set('notification-ready-at',0);enableUserPerspective(store);t.after(()=>{store.close();rmSync(directory,{recursive:true,force:true});});
 const lines=[{id:'hy2.att',name:'1号线路',host:'relay.example.test',port:443,state:'available'},{id:'hy2.direct',name:'直出线路',host:'relay.example.test',port:8443,state:'available'},{id:'vmess.direct',name:'TCP线路',host:'relay.example.test',port:18002,state:'available'}];
 const nodes=[];function add(id,role='relay'){const n={id,role,lines:role==='exit'?[]:structuredClone(lines),seq:0};model.addNode({snapshot:{nodeId:id,serverName:id,role,lines:n.lines},reportToken:'x'.repeat(43),pull:true});nodes.push(n);return n;}
 const metrics=serverMetrics({store,model});
 function report(n,{online=[],up=1e6,down=2e6,connections=online.map(userId=>({userId,lines:['hy2.att','hy2.direct']})),counters=[]}={}){const input={sequence:++n.seq,sampledAt:now,appliedRevision:model.command(n.id).revision,snapshot:{nodeId:n.id,serverName:n.id,role:n.role,lines:n.lines},presence:online.map(userId=>({userId,online:true,up:10,down:100,perspective:'user'})),counters,next:{measurements:{at:now,host:{at:now,up,down},connections}}};model.report(n.id,'x'.repeat(43),input);metrics.accept(n.id,input);return input;}
 return{store,model,metrics,add,report,advance:ms=>now+=ms,now:()=>now,events:()=>store.db.prepare('SELECT type FROM events ORDER BY rowid').all().map(r=>r.type)};
}
test('真实网卡方向不反转；连接用户跨线路和中转去重，出口只统计经该出口的用户',async t=>{
 const f=await fixture(t),a=f.add('relay-a'),b=f.add('relay-b'),exit=f.add('exit','exit');f.store.set('next-exit-attachments',{[a.id]:exit.id,[b.id]:exit.id});
 const u=f.model.saveUser({name:'用户A',grants:[{nodeId:a.id,stream:'hy2.att'},{nodeId:a.id,stream:'hy2.direct'},{nodeId:b.id,stream:'hy2.att'}]}),v=f.model.saveUser({name:'用户B',grants:[{nodeId:a.id,stream:'hy2.direct'}]});
 f.report(a,{online:[u.id,v.id],connections:[{userId:u.id,lines:['hy2.att','hy2.direct']},{userId:v.id,lines:['hy2.direct']},{userId:'forged',lines:['hy2.att']}]});f.report(b,{online:[u.id]});f.report(exit);
 assert.equal(f.metrics.view(a.id).connectedUsers,2);assert.equal(f.metrics.view(exit.id).connectedUsers,1);assert.equal(f.metrics.view(a.id).upload,1e6);assert.equal(f.metrics.view(a.id).download,2e6);
 f.advance(20001);assert.equal(f.metrics.view(a.id).upload,null);assert.equal(f.metrics.view(exit.id).connectedUsers,null);
 f.report(a,{online:[]});f.report(b,{online:[]});f.report(exit);assert.equal(f.metrics.view(exit.id).connectedUsers,0);
});

test('服务器在线人数忽略已删除、停用和撤销授权的旧会话；同一用户跨服务器不冒充两位全局用户',async t=>{
 const f=await fixture(t),a=f.add('relay-a'),b=f.add('relay-b');const u=f.model.saveUser({name:'同一个用户',grants:[{nodeId:a.id,stream:'hy2.direct'},{nodeId:b.id,stream:'hy2.direct'}]});f.report(a,{online:[u.id]});f.report(b,{online:[u.id]});assert.equal(f.metrics.view(a.id).connectedUsers,1);assert.equal(f.metrics.view(b.id).connectedUsers,1);assert.equal(f.model.users().filter(u=>u.online).length,1);
 f.model.saveUser({name:u.name,enabled:false,grants:u.grants},u.id);assert.equal(f.metrics.view(a.id).connectedUsers,0);assert.equal(f.metrics.view(b.id).connectedUsers,0);f.model.deleteUser(u.id);assert.equal(f.metrics.view(a.id).connectedUsers,0);
});
test('带宽按单方向峰值计算：持续达标后一次报警，恢复闭环，缺测不累计且不误报恢复',async t=>{
 const f=await fixture(t),n=f.add('relay');f.report(n);f.metrics.save(n.id,{enabled:true,bandwidthMbps:100,thresholdPercent:80,durationMinutes:1});
 assert.equal(f.metrics.view(n.id).utilizationPercent,16);
 await assert.rejects(async()=>f.metrics.save(n.id,{enabled:true,bandwidthMbps:0,thresholdPercent:101,durationMinutes:0}),/有效带宽/);
 for(let i=0;i<7;i++){f.report(n,{up:10e6,down:10e6});f.metrics.tick();f.advance(10000);}
 assert.deepEqual(f.events(),['host.bandwidth']);const alert=f.store.db.prepare('SELECT payload FROM events LIMIT 1').get();assert.match(f.store.unseal(alert.payload),/12.5 MB\/s/);assert.doesNotMatch(f.store.unseal(alert.payload),/Mbps/);f.report(n,{up:10e6,down:10e6});f.metrics.tick();assert.equal(f.events().length,1);
 f.advance(25000);f.metrics.tick();assert.equal(f.events().length,1);f.report(n,{up:0,down:0});f.metrics.tick();assert.deepEqual(f.events(),['host.bandwidth','monitor.recovered']);
 f.metrics.save(n.id,{enabled:true,bandwidthMbps:100,thresholdPercent:80,durationMinutes:1});
 f.report(n,{up:10e6});f.metrics.tick();f.advance(40000);f.metrics.tick();f.report(n,{up:10e6});f.metrics.tick();f.advance(20000);f.report(n,{up:10e6});f.metrics.tick();assert.equal(f.events().length,2);
 f.report(n,{up:0,down:0});f.metrics.tick();assert.equal(f.events().length,2);
});
test('用户视角仅转换Hy2，保持原始计数幂等、总用量及TCP方向；历史迁移只执行一次',async t=>{
 const f=await fixture(t),n=f.add('relay'),u=f.model.saveUser({name:'用户',grants:[{nodeId:n.id,stream:'hy2.att'},{nodeId:n.id,stream:'vmess.direct'}]});
 const counters=[{userId:u.id,stream:'hy2.att',epoch:'core',up:900,down:100},{userId:u.id,stream:'vmess.direct',epoch:'tcp',up:20,down:80}];
 f.report(n,{counters});assert.deepEqual(f.model.users()[0].usage.month,{up:120,down:980,period:'2027-01'});
 f.report(n,{counters});assert.equal(f.model.users()[0].usage.month.up+f.model.users()[0].usage.month.down,1100);
 f.store.set('cc-user-perspective',false);f.store.db.prepare('UPDATE cc_days SET up=920,down=180 WHERE user_id=?').run(u.id);enableUserPerspective(f.store);enableUserPerspective(f.store);assert.equal(f.model.users()[0].usage.month.up,120);assert.equal(f.model.users()[0].usage.month.down,980);
 f.advance(3000);counters[0].up+=90;counters[0].down+=10;const incoming=f.report(n,{counters});assert.equal(f.model.users()[0].usage.month.up,130);assert.equal(f.model.users()[0].usage.month.down,1070);
 const replay={...incoming,sequence:++n.seq,sampledAt:f.now()+3000,presence:[{userId:u.id,online:true,up:999,down:1}],counters:counters.map(c=>({...c,up:c.up+30,down:c.down+3}))};f.advance(3000);f.model.report(n.id,'x'.repeat(43),replay);assert.equal(f.model.users()[0].speedUp,11);assert.equal(f.model.users()[0].speedDown,11);

});

test('总览网速汇总所有服务器真实网卡，包含出口、零速度，不使用本机或用户流量；缺失不可冒充零',async t=>{
 const f=await fixture(t),a=f.add('sum-a'),b=f.add('sum-b'),exit=f.add('sum-exit','exit');f.store.set('host-telemetry',{at:f.now(),physical:{up:999e6,down:888e6}});f.report(a,{up:100,down:200});f.report(b,{up:300,down:400});f.report(exit,{up:0,down:50});f.metrics.captureNetwork();let h=f.metrics.networkHistory();assert.equal(h.scope,'all-servers');assert.equal(h.latest.networkUp,400);assert.equal(h.latest.networkDown,650);assert.equal(h.latest.servers,3);assert.equal(h.latest.sampled,3);assert.equal(h.fresh,true);assert.equal(h.points[0].networkUp,400);
 f.advance(21000);f.metrics.captureNetwork();h=f.metrics.networkHistory();assert.equal(h.fresh,false);assert.equal(h.latest.networkUp,null);assert.equal(h.points.at(-1).networkDown,null);f.report(a,{up:10,down:20});f.report(b,{up:30,down:40});assert.equal(f.metrics.aggregate().complete,false);f.report(exit,{up:50,down:60});assert.equal(f.metrics.aggregate().networkUp,90);
 f.store.set('next-disconnected-'+b.id,true);assert.equal(f.metrics.aggregate().servers,2);assert.equal(f.metrics.aggregate().networkDown,80);assert.throws(()=>f.metrics.networkHistory('bad'),/请选择/);
});
test('全服网速历史保留同采样窗口峰值及服务器方向，长窗口降采样不混用旧用户历史',async t=>{
 const f=await fixture(t),a=f.add('peak-a');f.report(a,{up:800,down:200});f.metrics.captureNetwork();f.advance(1000);f.report(a,{up:100,down:900});f.metrics.captureNetwork();let h=f.metrics.networkHistory('1h');assert.equal(h.peaks.networkUp,800);assert.equal(h.peaks.networkDown,900);assert.equal(h.latest.networkUp,100);assert.equal(h.latest.networkDown,900);assert.equal(h.points.length,1);assert.equal(h.points[0].networkUp,100);assert.equal(h.stepMs,15000);f.advance(5000);f.report(a,{up:200,down:300});f.metrics.captureNetwork();h=f.metrics.networkHistory('24h');assert.equal(h.stepMs,300000);assert.equal(h.peaks.networkUp,800);
});
