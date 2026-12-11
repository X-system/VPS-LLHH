import test from'node:test';import assert from'node:assert/strict';import{randomUUID}from'node:crypto';
import{hy2SourceJournal}from'../src/hy2-sources.mjs';import{normalizeXrayIPs,createIPCollector}from'../src/online-ip-collector.mjs';
const id=randomUUID(),epoch='a'.repeat(32);
test('Hy2认证连接保持在线直到断开；同IP多个连接保留引用，重启清空旧连接，日志失败标未知',async()=>{
 let current=epoch,output='',failed=false,at=1800000000000;const args=[],row=(kind,addr,cursor)=>JSON.stringify({_SYSTEMD_INVOCATION_ID:current,__CURSOR:cursor,__REALTIME_TIMESTAMP:String(at*1000),MESSAGE:kind+' '+JSON.stringify({id,addr})});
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
