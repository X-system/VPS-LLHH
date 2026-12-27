import test from'node:test';import assert from'node:assert/strict';import{randomUUID}from'node:crypto';
import{hy2SourceJournal}from'../src/hy2-sources.mjs';import{normalizeXrayIPs,createIPCollector}from'../src/online-ip-collector.mjs';
const id=randomUUID(),epoch='a'.repeat(32);
test('Hy2跨公网IP迁移后断开：完整日志中唯一连接被释放，不残留旧IP或影响其他账号',async()=>{
 let output='',cursor=0;const other=randomUUID(),row=(kind,addr,user=id)=>JSON.stringify({_SYSTEMD_INVOCATION_ID:epoch,__CURSOR:String(++cursor),MESSAGE:kind+' '+JSON.stringify({id:user,addr})});
 const collect=hy2SourceJournal({status:async stream=>({active:stream==='hy2.att',epoch}),unitFor:s=>s,run:async()=>({stdout:output})});
 output=[row('client connected','203.0.113.1:1000'),row('client connected','198.51.100.1:2000',other)].join('\n');await collect();
 output=row('client disconnected','203.0.113.2:3000');let sample=(await collect())[0];assert.equal(sample.complete,true);assert.deepEqual(sample.users.map(u=>u.userId),[other]);
 output=row('client connected','203.0.113.3:4000');sample=(await collect())[0];assert.deepEqual(sample.users.find(u=>u.userId===id).ips.map(p=>p.ip),['203.0.113.3']);assert.equal(sample.users.find(u=>u.userId===id).connections,1);
});
test('Hy2跨IP断开不能猜测并发连接；日志不完整时不能使用唯一连接推断',async()=>{
 let output='',cursor=0;const row=(kind,addr)=>JSON.stringify({_SYSTEMD_INVOCATION_ID:epoch,__CURSOR:String(++cursor),MESSAGE:kind+' '+JSON.stringify({id,addr})}),collect=hy2SourceJournal({status:async stream=>({active:stream==='hy2.att',epoch}),unitFor:s=>s,run:async()=>({stdout:output})});
 output=[row('client connected','203.0.113.1:1000'),row('client connected','203.0.113.2:1001')].join('\n');await collect();output=row('client disconnected','203.0.113.3:1002');assert.equal((await collect())[0].users[0].connections,2);
 output=row('client disconnected','203.0.113.1:1000');await collect();
 output=JSON.stringify({_SYSTEMD_INVOCATION_ID:epoch,__CURSOR:String(++cursor),MESSAGE:'client connected {broken'});assert.equal((await collect())[0].complete,false);
 output=row('client disconnected','203.0.113.4:1003');const sample=(await collect())[0];assert.equal(sample.complete,false);assert.equal(sample.users[0].connections,1);
});
test('Hy2同公网IP发生端口重绑定，断开仍释放一个引用，其他并发连接和其他IP保留',async()=>{let output='';const row=(kind,addr)=>JSON.stringify({_SYSTEMD_INVOCATION_ID:epoch,__CURSOR:kind+addr,MESSAGE:kind+' '+JSON.stringify({id,addr})}),collect=hy2SourceJournal({status:async()=>({active:true,epoch}),unitFor:s=>s,run:async()=>({stdout:output})});output=[row('client connected','203.0.113.1:1000'),row('client connected','203.0.113.1:1001'),row('client connected','203.0.113.2:1002')].join('\n');await collect();output=row('client disconnected','203.0.113.1:9000');const r=(await collect())[0];assert.equal(r.users[0].connections,2);assert.equal(r.users[0].ips.filter(p=>p.ip==='203.0.113.1').length,1);assert.equal(r.users[0].ips.filter(p=>p.ip==='203.0.113.2').length,1);});
test('journalctl空结果返回1并携带游标，仍是完整的零连接快照',async()=>{const collect=hy2SourceJournal({status:async()=>({active:true,epoch}),unitFor:s=>s,run:async()=>{throw Object.assign(Error('empty'),{code:1,stdout:'\n-- cursor: fixture-cursor\n',stderr:''});}});assert.ok((await collect()).every(l=>l.complete&&l.users.length===0));});
test('连接事件始终顺序读取，不使用导致倒序的grep与条数组合，其他日志不参与统计',async()=>{const row=(event,cursor)=>JSON.stringify({_SYSTEMD_INVOCATION_ID:epoch,__CURSOR:cursor,MESSAGE:event+' '+JSON.stringify({id,addr:'203.0.113.1:1234'})});const collect=hy2SourceJournal({status:async()=>({active:true,epoch}),unitFor:s=>s,run:async args=>{assert.ok(!args.some(a=>a.startsWith('--grep')));return{stdout:[row('client connected','1'),row('client disconnected','2'),row('client connected','3'),JSON.stringify({_SYSTEMD_INVOCATION_ID:epoch,__CURSOR:'4',MESSAGE:'other log {invalid payload'})].join('\n')};}});assert.ok((await collect()).every(l=>l.complete&&l.users[0].connections===1));});
test('Hy2认证连接保持在线直到断开；同IP多个连接保留引用，重启清空旧连接，日志失败标未知',async()=>{
 let current=epoch,output='',failed=false,at=1800000000000;const args=[],row=(kind,addr,cursor)=>JSON.stringify({_SYSTEMD_INVOCATION_ID:current,__CURSOR:cursor,__REALTIME_TIMESTAMP:String(at*1000),MESSAGE:kind==='client connected'?[...Buffer.from('\\x1b[34m'+kind+' '+JSON.stringify({id,addr}))]:kind+' '+JSON.stringify({id,addr})});
 const collect=hy2SourceJournal({clock:()=>at,status:async stream=>({active:stream==='hy2.direct',epoch:current}),unitFor:s=>s,run:async a=>{args.push(a);if(failed)throw Error();return{stdout:output};}});
 output=[row('client connected','203.0.113.1:1111','c1'),row('client connected','203.0.113.1:2222','c2')].join('\n');let sample=(await collect()).find(l=>l.stream==='hy2.direct');assert.equal(sample.complete,true);assert.equal(sample.users[0].connections,2);
 at+=60000;output='';sample=(await collect()).find(l=>l.stream==='hy2.direct');assert.equal(sample.users[0].connections,2,'空闲不判离线');assert.ok(args.at(-1).includes('--after-cursor=c2'));
 output=row('client disconnected','203.0.113.1:1111','c3');sample=(await collect()).find(l=>l.stream==='hy2.direct');assert.equal(sample.users[0].connections,1);
 output=row('client disconnected','203.0.113.1:2222','c4');sample=(await collect()).find(l=>l.stream==='hy2.direct');assert.deepEqual(sample.users,[]);
 failed=true;assert.equal((await collect()).find(l=>l.stream==='hy2.direct').complete,false);failed=false;current='b'.repeat(32);output='';sample=(await collect()).find(l=>l.stream==='hy2.direct');assert.equal(sample.complete,true);assert.deepEqual(sample.users,[]);
});
test('TCP在线API合并映射来源，排除内部转发IP，格式损坏不能伪装零在线',()=>{const at=1800000000000;assert.deepEqual(normalizeXrayIPs({users:[{email:id,ips:[{ip:'::ffff:203.0.113.1',lastSeen:at/1000},{ip:'203.0.113.1',lastSeen:at/1000},{ip:'198.51.100.1',lastSeen:at/1000}]}]},at,ip=>ip==='198.51.100.1'),[{userId:id,ips:[{ip:'203.0.113.1',seen:at}]}]);assert.throws(()=>normalizeXrayIPs({users:[{email:id,ips:[{ip:'203.0.113.1'}]}]},at));});
test('Hy2日志与官方在线连接数必须一致，内部跳转不重复计数，采集失败不停止数据面',async()=>{
 let at=1800000000000,count=1,broken=false,stopped=false;const values=new Map([['settings',{role:'relay'}],['relay-config',JSON.stringify({enabledProtocols:['hy2'],attEnabled:false,stats:{'hy2.direct':{port:12345,secret:'fixture'}}})],['service-status',{at,profiles:{'hy2.direct':{active:true,epoch}}}]]),store={clock:()=>at,get:k=>values.get(k),set:(k,v)=>values.set(k,v),seal:s=>s,unseal:s=>s,db:{prepare:()=>({all:()=>[{id}]})}};
 const collect=createIPCollector({store,request:async op=>{assert.equal(op,'online-ip-sources');if(broken)throw Error();return[{stream:'hy2.direct',epoch,complete:true,users:[{userId:id,connections:1,ips:[{ip:'203.0.113.1',seen:at},{ip:'198.51.100.1',seen:at}]}]}];},fetchImpl:async()=>({ok:true,json:async()=>({[id]:count})}),internalIP:ip=>ip==='198.51.100.1'});
 let snapshot=await collect.tick();assert.equal(snapshot.lines[0].complete,true);assert.equal(snapshot.lines[0].users[0].ips.length,1);count=2;snapshot=await collect.tick();assert.equal(snapshot.lines[0].complete,false);broken=true;snapshot=await collect.tick();assert.equal(snapshot.lines[0].complete,false);assert.equal(stopped,false);count=0;broken=false;snapshot=await collect.tick();assert.deepEqual(snapshot.lines[0].users[0].ips,[]);collect.close();
});

test('gateway merges 5000 users and 20000 sources by line and account',async()=>{
 const {mergeGatewaySources}=await import('../src/online-ip-collector.mjs');
 const lines=['vmess.att','trojan.direct'].map(stream=>({stream,users:Array.from({length:5000},(_,i)=>({userId:String(i),ips:[]}))}));
 const sources=lines.flatMap(l=>l.users.flatMap(u=>[1,2].map(seen=>({userId:u.userId,stream:l.stream,ip:'203.0.113.1',seen}))));
 mergeGatewaySources(lines,sources);
 for(const l of lines){
  assert.equal(l.users.length,5000);
  assert.ok(l.users.every(u=>u.online&&u.ips.length===1&&u.ips[0].seen===1));
  }
});

test('TCP对账使用清空阻断用户显示前的核心原始来源，失败不伪造完整空快照',async()=>{
 let at=1800000000000,failed=false,sources=[{userId:id,stream:'trojan.direct',ip:'203.0.113.1',seen:at}];const observed=[],order=[];
 const values=new Map([['settings',{role:'relay'}],['relay-config',JSON.stringify({enabledProtocols:['trojan'],attEnabled:false,stats:{'trojan.direct':{port:12345}}})],['online-ip-gated-users',{[id]:true}]]);
 const store={clock:()=>at,get:k=>values.get(k),set:(k,v)=>values.set(k,v),seal:s=>s,unseal:s=>s,db:{prepare:()=>({all:()=>[{id}]})}};
 const gateway={synchronizeTCP(lines,start){order.push('tcp');observed.push({lines:structuredClone(lines),start});if(lines.some(l=>l.complete&&!l.users.length))sources=[];},synchronizeHy2(){order.push('hy2');},sources:()=>sources,activeLeases:()=>[]};
 let present=true;
 const collector=createIPCollector({store,gateway,request:async()=>[],runner:async()=>{if(failed)throw Error('fixture core unavailable');return{stdout:JSON.stringify({users:present?[{email:id,ips:[{ip:'203.0.113.1',lastSeen:at/1000}]}]:[]})};}});
 try{
  let snapshot=await collector.tick();assert.equal(observed[0].lines[0].users[0].ips[0].ip,'203.0.113.1');assert.equal(snapshot.lines[0].users[0].ips[0].ip,'203.0.113.1');
  at+=1000;failed=true;snapshot=await collector.tick();assert.deepEqual(observed[1].lines,[]);assert.equal(snapshot.lines[0].complete,false);assert.equal(sources.length,1);
  at+=1000;failed=false;present=false;snapshot=await collector.tick();assert.equal(observed[2].lines[0].complete,true);assert.deepEqual(observed[2].lines[0].users,[]);assert.deepEqual(snapshot.lines[0].users,[]);
  assert.deepEqual(order,['hy2','tcp','hy2','tcp','hy2','tcp'],'refresh shared HY2 references before retiring TCP references');
  at+=1000;values.set('service-status',{at,profiles:{'trojan.direct':{active:false}}});await collector.tick();
  assert.deepEqual(observed[3].lines,[],'cached stopped state is not an authoritative empty core snapshot');
 }finally{collector.close();}
});
