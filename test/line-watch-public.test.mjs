import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import {setImmediate as flush} from 'node:timers/promises';
import {createPublicWatch} from '../apps/control-next/src/line-watch-public.mjs';
import {lineIds} from '../src/line-permissions.mjs';
import {probePublicEntry,validPublicEntry} from '../src/line-watch-probe.mjs';

// Synthetic assignments only. Every enabled watcher receives a fake probe.
const ip='93.184.216.34',domain='node.fixture.test',stream='hy2.direct',id='fixture-node';
function fixture(probe=()=>true,enabled=true){
 let time=1700000000000;
 const settings={
  ['next-configured-'+id]:{domain,protocols:['hy2','trojan','vmess'],exitNodeId:'exit-node'},
  ['next-info-'+id]:{publicIPv4:ip}
 };
 const store={get:k=>settings[k],clock:()=>time},calls=[];
 const node={id,role:'relay',online:true,lines:[{id:stream,port:33001,host:domain,state:'available'}]};
 const registered={id,role:'relay',online:true,ipv4:ip};
 const watch=createPublicWatch({store,enabled,probe:target=>{calls.push(target);return probe(target);}});
 const tick=async(ms=0,address=registered.ipv4)=>{
  time+=ms;
  if(address)watch.observe(id,address);
  assert.equal(watch.tick([node],[registered]),undefined);
  await flush();
 };
 return {watch,store,settings,node,registered,calls,tick,result:()=>watch.report(id)[stream]};
}

test('只检查已登记、实际来源、授权域名、签名信息与线路对应的高位端口',async()=>{
 const f=fixture(),line=f.node.lines[0];
 await f.tick(0,null);await f.tick(0,'93.184.216.35');
 f.registered.role='exit';await f.tick();f.registered.role='relay';
 f.node.awaitingEnrollment=true;await f.tick();f.node.awaitingEnrollment=false;
 f.registered.online=false;await f.tick();f.registered.online=true;
 f.node.online=false;await f.tick();f.node.online=true;
 f.settings['next-info-'+id].publicIPv4='93.184.216.35';await f.tick();
 f.settings['next-info-'+id].publicIPv4=ip;
 line.host='another.fixture.test';await f.tick();line.host=domain;
 for(const p of [80,443,1024,18444,18445,19002,51820,65531,'33001',33000.1]){
  line.port=p;await f.tick();
 }
 line.port=33001;
 const approved=f.settings['next-configured-'+id];
 delete f.settings['next-configured-'+id];await f.tick();
 f.settings['next-job-'+id]={...approved,renewOnly:true,state:'succeeded'};await f.tick();
 f.settings['next-job-'+id]={...approved,state:'running'};await f.tick();
 f.settings['next-job-'+id]={...approved,state:'succeeded',protocols:['vmess']};await f.tick();
 assert.equal(f.calls.length,0);
 f.settings['next-job-'+id]={...approved,state:'succeeded'};
 await f.tick(0,'::ffff:'+ip);
 assert.equal(f.calls.length,1);
 const {signal,...target}=f.calls[0];
 assert.deepEqual(target,{domain,stream,address:ip,port:33001});
 assert.deepEqual(f.result(),{at:f.store.clock(),attempt:0,ok:true});
 f.watch.close();assert.ok(signal.aborted);assert.deepEqual(f.watch.report(id),{});
});

test('不连接特殊地址、内网、文档地址或未批准协议，回环来源只能对应总控自身公网地址',async()=>{
 const target={domain,stream,address:ip,port:33001};
 for(const address of ['0.0.0.0','10.0.0.9','100.64.0.1','127.0.0.1','169.254.169.254','168.63.129.16','172.16.0.1',
  '192.0.2.1','192.168.1.1','192.88.99.1','198.18.0.1','198.51.100.1','203.0.113.1','224.1.1.1','255.255.255.255',
  '::1','::ffff:127.0.0.1','2130706433','localhost','relay.example.test'])
  assert.equal(validPublicEntry({...target,address}),false,address);
 assert.equal(validPublicEntry({...target,stream:'socks.direct'}),false);
 assert.equal(validPublicEntry({...target,domain:'localhost'}),false);
 const f=fixture();await f.tick(0,'127.0.0.1');assert.equal(f.calls.length,0);
 f.settings['online-ip-controller-address']=ip;await f.tick(0,'::1');
 assert.equal(f.calls.length,1);assert.equal(f.calls[0].address,ip);
});

test('三种协议各测两条，暂停、停机、未开通、保护停止以及更换端口丢弃旧结果',async()=>{
 const f=fixture();
 f.node.lines=lineIds.map((item,i)=>({id:item,host:domain,port:32000+i,state:'available'}));
 f.node.lines.find(l=>l.id==='vmess.direct').host=ip;
 await f.tick();assert.equal(f.calls.length,6);
 const line=f.node.lines.find(l=>l.id===stream);
 assert.ok(f.result().ok);line.port+=50;assert.equal(f.watch.report(id,f.node.lines)[stream],undefined);
 await f.tick();assert.equal(f.calls.length,7);
 line.state='stopped';await f.tick();assert.equal(f.result(),undefined);
 line.state='available';line.paused=true;await f.tick();assert.equal(f.result(),undefined);
 line.paused=false;line.stopReason='guard';await f.tick();assert.equal(f.result(),undefined);
 f.settings['next-service-controls']={'exit-node':{desiredPaused:true}};
 await f.tick();assert.deepEqual(Object.keys(f.watch.report(id)),['vmess.direct','trojan.direct']);
 f.settings['next-service-controls']={};delete f.settings['next-configured-'+id].exitNodeId;
 await f.tick();assert.deepEqual(Object.keys(f.watch.report(id)),['vmess.direct','trojan.direct']);
 f.watch.tick([f.node],[]);assert.deepEqual(f.watch.report(id),{});
});

test('明确失败立即重试，再隔 30 秒、60 秒和 3 分钟复查，成功和未知清零',async()=>{
 let next=false;
 const f=fixture(()=>next);
 await f.tick();assert.equal(f.calls.length,2);assert.deepEqual(f.result(),{ok:false,at:f.store.clock(),attempt:2});
 await f.tick(29999);assert.equal(f.calls.length,2);
 await f.tick(1);assert.equal(f.result().attempt,3);
 await f.tick(59999);assert.equal(f.calls.length,3);
 await f.tick(1);assert.equal(f.result().attempt,4);
 await f.tick(179999);assert.equal(f.calls.length,4);
 await f.tick(1);assert.equal(f.result().attempt,5);
 next=true;await f.tick(180000);assert.deepEqual(f.result(),{ok:true,at:f.store.clock(),attempt:0});
 next=null;await f.tick(180000);assert.deepEqual(f.result(),{ok:null,at:f.store.clock(),attempt:0});
 next=false;await f.tick(180000);assert.equal(f.result().attempt,2);
 next=null;await f.tick(30000);assert.deepEqual(f.result(),{ok:null,at:f.store.clock(),attempt:0});
});

test('临近重启时额外采样，不随每次心跳反复探测，探测异常保持未知',async()=>{
 const f=fixture(()=>{throw Error('fixture-only');});
 await f.tick();assert.equal(f.calls.length,1);assert.equal(f.result().ok,null);
 const watch={phase:'waiting',nextAt:f.store.clock()+600000};f.node.lineWatch={[stream]:watch};
 await f.tick(15000);assert.equal(f.calls.length,2);
 await f.tick(30000);assert.equal(f.calls.length,2);
 watch.nextAt=f.store.clock()+30000;await f.tick(15000);assert.equal(f.calls.length,3);
 watch.phase='scheduled';await f.tick(11000);assert.equal(f.calls.length,4);
 await f.tick(2000);assert.equal(f.calls.length,4);
 await f.tick(121000,null);assert.equal(f.result(),undefined);
});

test('公网无应答也按立即、30 秒、60 秒复检，主动取消和本机资源异常不计为超时',async t=>{
 let code='ETIMEDOUT';
 const dial=t.mock.method(net,'connect',()=>{throw Object.assign(Error('fixture'),{code});});
 const f=fixture(target=>probePublicEntry(target));
 f.node.lines[0].id='vmess.direct';
 const result=()=>f.watch.report(id)['vmess.direct'];
 await f.tick();
 assert.equal(dial.mock.callCount(),2);
 assert.deepEqual(result(),{ok:false,attempt:2,timeout:true,at:f.store.clock()});
 await f.tick(29999);assert.equal(dial.mock.callCount(),2);
 await f.tick(1);assert.equal(result().attempt,3);
 await f.tick(59999);assert.equal(dial.mock.callCount(),3);
 await f.tick(1);assert.deepEqual(result(),{ok:false,attempt:4,timeout:true,at:f.store.clock()});
 code='EMFILE';await f.tick(180000);
 assert.deepEqual(result(),{ok:null,attempt:0,at:f.store.clock()});
 const controller=new AbortController();controller.abort();
 assert.equal(await probePublicEntry({...f.calls[0],signal:controller.signal}),null);
 assert.equal(dial.mock.callCount(),5);
});

test('禁用、重叠采样、传输来源改变与失效的延迟回复',async()=>{
 const disabled=fixture(()=>false,false);await disabled.tick();assert.equal(disabled.calls.length,0);
 let resolve;
 const f=fixture(()=>new Promise(done=>{resolve=done;}));
 await f.tick();await f.tick();assert.equal(f.calls.length,1);
 f.watch.observe(id,'93.184.216.35');
 assert.equal(f.calls[0].signal.aborted,true);
 resolve(false);await flush();assert.equal(f.result(),undefined);assert.equal(f.calls.length,1);
});
