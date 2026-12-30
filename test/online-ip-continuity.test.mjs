import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openStore} from '../src/store.mjs';
import {createIPGateway} from '../src/ip-gateway.mjs';
import {createControllerModel} from '../apps/controller/src/model.mjs';
import {hy2DisconnectTargets} from '../apps/control-next/src/online-ip-node.mjs';

async function fixture(t,stream='hy2.direct'){
 let at=Date.UTC(2026,11,27);
 const directory=mkdtempSync(join(tmpdir(),'ip-continuity-'));
 const store=await openStore({directory,password:'fixture-only',clock:()=>at});
 t.after(()=>{store.close();rmSync(directory,{recursive:true,force:true});});
 const model=createControllerModel(store),nodes=[randomUUID(),randomUUID()];
 let monitor=model.onlineIPs;
 for(const [i,nodeId] of nodes.entries()){
  const snapshot={nodeId,serverName:'relay'+i,role:'relay',lines:[{id:stream,name:'line',host:'relay.example.test',port:42100,state:'available'}]};
  model.addNode({snapshot,target:{mode:'pull'},reportToken:'r'.repeat(43),pull:true});
  store.set('next-info-'+nodeId,{onlineIp:{gateway:true}});
 }
 const userId=model.saveUser({name:'test',grants:nodes.map(nodeId=>({nodeId,stream})),onlineIpPolicy:{threshold:1,action:'notify'}}).id;
 const entry=n=>({nodeId:nodes[0],userId,stream,ip:'203.0.113.'+n,connection:'fixture-'+n});
 const advance=ms=>at+=ms;
 const send=(i,rows,{complete=true,leases=rows,sampledAt=at}={})=>{
  const nodeId=nodes[i],line={stream,complete,onlineComplete:complete,users:rows.length?[{userId,complete,online:true,ips:rows.map(({ip})=>({ip,seen:sampledAt}))}]:[]};
  const previous=monitor.accept(nodeId,{sampledAt:at,onlineIps:{version:1,at:sampledAt,lines:[line]}});
  monitor.renew(nodeId,leases,sampledAt);
  monitor.alertNode(nodeId,previous);
  return monitor.denied(nodeId,leases);
 };
 const tick=(ms,rows,options)=>{advance(ms);send(1,[]);return send(0,rows,options);};
 const hold=(n,rows)=>{for(let i=0;i<n;i++)tick(15000,rows);};
 const details=()=>monitor.details(userId);
 const count=table=>store.db.prepare('SELECT COUNT(*) n FROM '+table).get().n;
 const block=()=>monitor.save(userId,{threshold:1,action:'block'});
 tick(0,[]);
 return {nodes,userId,store,entry,advance,send,tick,hold,details,count,block,get monitor(){return monitor;},reload(){monitor=createControllerModel(store).onlineIPs;}};
}

test('另一中转缺报不清空持续在线的来源，恢复及总控重载后只提醒一次',async t=>{
 const f=await fixture(t),rows=[f.entry(1),f.entry(2)];
 f.tick(0,rows);f.hold(19,rows);f.tick(10000,rows);
 assert.equal(f.details().counted,0);
 f.advance(1000);f.send(1,[],{complete:false});f.send(0,rows);
 assert.equal(f.details().counted,null);
 assert.equal(f.count('events'),0);
 f.reload();
 f.tick(3999,rows);assert.equal(f.details().counted,0);
 f.tick(1,rows);assert.equal(f.details().counted,2);
 assert.equal(f.count('events'),1);
 const saved=f.store.db.prepare('SELECT evidence FROM cc_ip_observations').get().evidence;
 assert.ok(!saved.includes(rows[0].ip));
 f.reload();assert.equal(f.details().counted,2);
 f.monitor.monitor();assert.equal(f.count('events'),1);
 f.tick(1,rows,{complete:false});assert.equal(f.details().counted,null);
 f.tick(1,rows);assert.equal(f.details().counted,0,'丢失该来源自身证据不补算');
 f.tick(5,[]);assert.equal(f.count('cc_ip_observations'),0);
});

test('提醒改为阻断时从签名快照重建连接，保留已有顺序且不足 5 分钟不阻断',async t=>{
 const f=await fixture(t,'trojan.direct'),a=f.entry(2),b=f.entry(1);
 f.tick(0,[a]);f.tick(5000,[a,b]);f.hold(19,[a,b]);
 assert.equal(f.count('cc_ip_leases'),0);
 f.block();
 assert.deepEqual(f.tick(5000,[b,a]),[]);
 assert.equal(f.count('cc_ip_leases'),2);
 assert.equal(f.details().counted,0);
 f.tick(5000,[a,b]);assert.equal(f.details().counted,1);
 assert.deepEqual(f.tick(4999,[a,b]),[]);
 assert.deepEqual(f.tick(1,[a,b]),[b.connection]);
 assert.equal(f.details().enforcement,'pending');
 f.tick(10,[a]);assert.equal(f.details().enforcement,'ready');
});

test('断报清理过期记录后，重新观察满五分钟才拒绝额外来源',async t=>{
 const f=await fixture(t,'vmess.direct'),a=f.entry(1),b=f.entry(2),z=f.entry(3);
 f.block();f.monitor.admit(a);f.monitor.admit(b);f.tick(0,[a,b]);f.hold(18,[a,b]);
 f.advance(20000);f.monitor.admit(z);f.monitor.admit({...z,release:true});
 assert.equal(f.count('cc_ip_leases'),0);
 f.tick(0,[a,b]);assert.equal(f.count('cc_ip_leases'),2);
 f.hold(19,[a,b]);assert.deepEqual(f.tick(14999,[a,b]),[]);
 assert.deepEqual(f.tick(1,[a,b]),[b.connection]);
 assert.equal(f.monitor.admit({...b,connection:'retry'}).allowed,false);
});

test('缺失租约不能靠孤立连接表、旧样本、已释放记录、错误线路或撤权来源复活',async t=>{
 const f=await fixture(t),a=f.entry(1);
 f.block();f.tick(0,[],{leases:[a]});
 assert.equal(f.count('cc_ip_leases'),0);
 f.tick(10,[a],{leases:[{...a,stream:'hy2.att'}]});
 assert.equal(f.count('cc_ip_leases'),0);
 f.tick(10,[a],{complete:false});assert.equal(f.count('cc_ip_leases'),0);
 f.tick(10,[a]);assert.equal(f.count('cc_ip_leases'),1);
 const at=f.store.clock();
 f.monitor.admit({...a,release:true});
 f.monitor.renew(f.nodes[0],[a],at);
 assert.equal(f.count('cc_ip_leases'),0);
 f.advance(1000);f.send(0,[]);
 f.monitor.renew(f.nodes[0],[a],at);
 assert.equal(f.count('cc_ip_leases'),0);
 f.store.db.prepare('UPDATE cc_grants SET enabled=0 WHERE user_id=?').run(f.userId);
 f.tick(10,[a]);assert.equal(f.count('cc_ip_leases'),0);
});

test('HY2 采集恢复能重建已验证的来源，只拒绝超额来源的新连接，混合账号不误踢',async t=>{
 const f=await fixture(t),a=f.entry(1),b=f.entry(2),clock=f.store.clock;
 f.block();
 const gateway=createIPGateway({clock,hy2Authenticate:async()=>({ok:true,id:f.userId})});
 const port=await gateway.listen();
 t.after(()=>gateway.close());
 const auth=async ip=>(await (await fetch('http://127.0.0.1:'+port+'/hy2/direct/fixture',{
  method:'POST',headers:{connection:'close'},body:JSON.stringify({addr:ip+':13579'})
 })).json()).ok;
 const u={userId:f.userId,complete:true,online:true,ips:[a,b]};
 const line={stream:a.stream,complete:true,onlineComplete:true,users:[u]};
 gateway.synchronizeHy2([line]);
 const original=gateway.activeLeases();
 assert.equal(original.length,2);
 gateway.synchronizeHy2([{...line,complete:false,users:[{...u,complete:false}]}]);
 assert.deepEqual(gateway.activeLeases(),[]);
 gateway.synchronizeHy2([{...line,complete:false,onlineComplete:false,users:[]}]);
 assert.deepEqual(gateway.activeLeases(),[]);
 gateway.synchronizeHy2([line]);
 const rows=gateway.activeLeases();
 assert.equal(rows.length,2);assert.notEqual(rows[0].connection,original[0].connection);
 f.tick(0,rows);f.hold(19,rows);
 const blocked=f.tick(15000,rows);
 assert.deepEqual(blocked,[rows[1].connection]);
 assert.equal(f.details().enforcement,'partial');
 assert.deepEqual(hy2DisconnectTargets(line,rows,new Set(blocked)),[]);
 gateway.enforce(blocked);assert.equal(await auth(a.ip),true);assert.equal(await auth(b.ip),false);
 f.advance(15000);assert.equal(await auth(b.ip),true,'过期决策不能独自阻断新连接');
});
