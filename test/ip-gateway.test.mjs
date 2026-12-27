import test from'node:test';import assert from'node:assert/strict';import net from'node:net';import{once}from'node:events';import{randomUUID}from'node:crypto';
import{createIPGateway,gatewayCredential,proxySourceHeader,parseProxySource}from'../src/ip-gateway.mjs';import{createProxyListener,socketReader}from'../apps/control-next/src/proxy-transport.mjs';
async function gateConnection(port,{ip,id,secret,stream='vmess.direct',target={host:'fixture.example.com',port:443},password}){const socket=net.connect(port,'127.0.0.1'),reader=socketReader(socket);try{await once(socket,'connect');socket.write(proxySourceHeader(ip));socket.write(Buffer.from([5,1,2]));assert.deepEqual(await reader.read(2),Buffer.from([5,2]));const name=Buffer.from(id+'/'+stream),pass=Buffer.from(password||gatewayCredential(secret,id,stream));socket.write(Buffer.concat([Buffer.from([1,name.length]),name,Buffer.from([pass.length]),pass]));const result=await reader.read(2);if(!result.equals(Buffer.from([1,0])))throw Error('拒绝认证');const host=Buffer.from(target.host);socket.write(Buffer.concat([Buffer.from([5,1,0,3,host.length]),host,Buffer.from([target.port>>8,target.port&255])]));const reply=await reader.read(10);if(reply[1])throw Error('拒绝连接');reader.release();return socket;}catch(error){socket.destroy();throw error;}finally{reader.release();}}
test('原始来源解析：映射IPv4合并，缺少PROXY信息不能冒用账号来源',()=>{const raw=proxySourceHeader('203.0.113.1');assert.equal(parseProxySource(raw.subarray(0,16),raw.subarray(16)),'203.0.113.1');assert.throws(()=>parseProxySource(Buffer.alloc(16),Buffer.alloc(12)));});
test('真实SOCKS网关：前5个正常转发，第6个在目标收到数据前拒绝，同IP和不同账号相互独立',async t=>{
 const peers=new Set(),echo=net.createServer(s=>{peers.add(s);s.on('close',()=>peers.delete(s));s.pipe(s);});echo.listen(0,'127.0.0.1');await once(echo,'listening');let targetConnections=0;
 const backend=await createProxyListener({config:{type:'socks5',port:0,credentials:{username:'ip-monitor',password:'fixture-return-secret'}},host:'127.0.0.1',connect:async()=>{targetConnections++;const s=net.connect(echo.address().port,'127.0.0.1');await once(s,'connect');return s;}}),secret='fixture-secret'.repeat(4),a=randomUUID(),b=randomUUID(),active=new Map(),clients=[];
 const gateway=createIPGateway({secret,authenticate:async id=>[a,b].includes(id),admit:async value=>{const key=value.userId+'|'+value.ip;if(value.release){active.delete(key);return{allowed:true};}const count=[...active.keys()].filter(k=>k.startsWith(value.userId+'|')).length;if(value.userId===a&&!active.has(key)&&count>=5)return{allowed:false};active.set(key,value.connection);return{allowed:true};},returnProfile:()=>({port:backend.port,credentials:{username:'ip-monitor',password:'fixture-return-secret'}})}),port=await gateway.listen();
 t.after(async()=>{for(const s of clients)s.destroy();await gateway.close();await backend.close();for(const s of peers)s.destroy();await new Promise(r=>echo.close(r));});
 for(let i=1;i<=5;i++){const s=await gateConnection(port,{ip:'203.0.113.'+i,id:a,secret});clients.push(s);const response=once(s,'data');s.resume();s.write('verified '+i);assert.equal((await response)[0].toString(),'verified '+i);}
 assert.equal(targetConnections,5);await assert.rejects(gateConnection(port,{ip:'203.0.113.6',id:a,secret}));assert.equal(targetConnections,5,'拒绝的来源不能接触目标');
 clients.push(await gateConnection(port,{ip:'203.0.113.1',id:a,secret,stream:'vmess.att'}));assert.equal([...active.keys()].filter(k=>k.startsWith(a+'|')).length,5);clients.push(await gateConnection(port,{ip:'203.0.113.6',id:b,secret}));
 const released=clients[1];released.destroy();for(let i=0;i<100&&active.has(a+'|203.0.113.2');i++)await new Promise(r=>setTimeout(r,10));assert.equal(active.has(a+'|203.0.113.2'),false);clients.push(await gateConnection(port,{ip:'203.0.113.6',id:a,secret}));
 await assert.rejects(gateConnection(port,{ip:'203.0.113.8',id:a,secret,password:'wrong-secret'}));assert.ok(gateway.sources().some(r=>r.userId===a&&r.ip==='203.0.113.6'));
 const last=clients.at(-1),closed=once(last,'close');
 gateway.enforce(['expired-lease']);assert.equal(last.destroyed,false);
 gateway.enforce([active.get(a+'|203.0.113.6')]);await closed;
 assert.ok(!clients[0].destroyed);
 const echoBack=once(clients[0],'data');clients[0].write('still connected');
 assert.equal((await echoBack)[0].toString(),'still connected');
});

test('HY2 仅在完整采样且账号下所有来源都被阻断时才断开，混合或过期结果不误踢',async()=>{
 const {hy2DisconnectTargets}=await import('../apps/control-next/src/online-ip-node.mjs');
 const a={userId:'a',ip:'203.0.113.1',connection:'first'},b={...a,ip:'203.0.113.2',connection:'second'};
 const u={userId:'a',online:true,complete:true,ips:[a]};
 const line={stream:'hy2.direct',complete:true,onlineComplete:true,users:[u]};
 const blocked=new Set(['first']);
 assert.deepEqual(hy2DisconnectTargets(line,[a],blocked),[u]);
 assert.deepEqual(hy2DisconnectTargets(line,[a,b],blocked),[]);
 assert.deepEqual(hy2DisconnectTargets({...line,complete:false},[a],blocked),[]);
 assert.deepEqual(hy2DisconnectTargets(line,[{...a,connection:'later'}],blocked),[]);
 assert.deepEqual(hy2DisconnectTargets({...line,users:[{...u,ips:[a,b]}]},[a],blocked),[]);
});

test('a partial HY2 line retains verified users only and releases exactly once',async t=>{
 let now=10000,blocked=false,scans=0;
 const released=[],a=randomUUID(),b=randomUUID(),ip='203.0.113.15';
 const gateway=createIPGateway({clock:()=>now,internalSnapshot:()=>{scans++;return ()=>blocked;},hy2Authenticate:async(_,input)=>({ok:true,id:input.id}),
  admit:async row=>{if(row.release)released.push(row.userId);return {allowed:true};}});
 const port=await gateway.listen();
 t.after(()=>gateway.close());
 for(const id of [a,b]){
  const reply=await fetch('http://127.0.0.1:'+port+'/hy2/att/fixture',{method:'POST',body:JSON.stringify({id,addr:ip+':2500'}),headers:{connection:'close'}});
  assert.equal((await reply.json()).ok,true);
 }
 assert.equal(gateway.activeLeases().length,2);
 assert.equal(scans,1);
 blocked=true;assert.deepEqual(gateway.activeLeases(),[]);blocked=false;
 assert.equal(scans,2);
 now+=6000;
 const line={stream:'hy2.att',complete:false,onlineComplete:true,users:[
  {userId:a,complete:true,ips:[{ip}]},{userId:b,complete:false,ips:[{ip}]}]};
 gateway.synchronizeHy2([line]);gateway.synchronizeHy2([line]);
 assert.deepEqual(gateway.activeLeases().map(l=>l.userId),[a]);
 assert.deepEqual(released,[b]);
 gateway.synchronizeHy2([]);gateway.synchronizeHy2([]);
  assert.deepEqual(released,[b,a]);
});

async function reconciliationFixture(t){
 let at=100000;const peers=new Set(),clients=[],events=[],active=new Map();
 const echo=net.createServer(s=>{peers.add(s);s.on('error',()=>{});s.once('close',()=>peers.delete(s));s.pipe(s);});echo.listen(0,'127.0.0.1');await once(echo,'listening');
 const backend=await createProxyListener({config:{type:'socks5',port:0,credentials:{username:'ip-monitor',password:'fixture-return-secret'}},host:'127.0.0.1',connect:async()=>{const s=net.connect(echo.address().port,'127.0.0.1');await once(s,'connect');return s;}});
 const id=randomUUID(),secret='reconcile-fixture-secret'.repeat(2),gateway=createIPGateway({secret,clock:()=>at,authenticate:async()=>true,
  admit:async value=>{events.push({...value});const key=value.userId+'|'+value.ip;if(value.release){if(active.get(key)===value.connection)active.delete(key);}else active.set(key,value.connection);return{allowed:true};},
  hy2Authenticate:async()=>({ok:true,id}),returnProfile:()=>({port:backend.port,credentials:{username:'ip-monitor',password:'fixture-return-secret'}})}),port=await gateway.listen();
 t.after(async()=>{for(const s of clients)s.destroy();await gateway.close();await backend.close();for(const s of peers)s.destroy();await new Promise(r=>echo.close(r));});
 return{id,gateway,events,active,advance:ms=>at+=ms,time:()=>at,
  async open(ip,stream='trojan.direct'){const s=await gateConnection(port,{ip,id,secret,stream});s.on('error',()=>{});s.resume();clients.push(s);return s;},
  async hy2(ip){const r=await fetch('http://127.0.0.1:'+port+'/hy2/att/fixture',{method:'POST',body:JSON.stringify({addr:ip+':1234'}),headers:{connection:'close'}});assert.equal((await r.json()).ok,true);},
  sample(stream,ips=[],complete=true){return{stream,complete,users:ips.length?[{userId:id,ips:ips.map(ip=>({ip,seen:at}))}]:[]};},
  async ping(s){const reply=once(s,'data');s.write('business-stays-open');assert.equal((await reply)[0].toString(),'business-stays-open');}
 };
}

test('TCP来源对账：旧内部连接不占在线IP或准入名额，不关闭数据连接，旧清理不删除同IP新租约',async t=>{
 const f=await reconciliationFixture(t),ip='203.0.113.31',old=await f.open(ip),first=f.gateway.activeLeases()[0].connection;
 f.advance(1);f.gateway.synchronizeTCP([f.sample('trojan.direct')],f.time());
 assert.equal(f.gateway.sources().length,1,'one absence is not enough');
 f.advance(5000);f.gateway.synchronizeTCP([f.sample('trojan.direct')],f.time());
 assert.deepEqual(f.gateway.sources(),[]);assert.deepEqual(f.gateway.activeLeases(),[]);
 assert.equal(f.events.filter(e=>e.release).length,1);assert.equal(old.destroyed,false);await f.ping(old);
 const fresh=await f.open(ip),second=f.gateway.activeLeases()[0].connection;
 assert.notEqual(second,first,'same IP must be admitted again after its old ingress retired');
 const ended=once(old,'close');old.destroy();await ended;await new Promise(r=>setImmediate(r));
 assert.equal(f.gateway.activeLeases()[0].connection,second);assert.equal(f.active.get(f.id+'|'+ip),second);await f.ping(fresh);
});

test('TCP来源对账：空闲不超时，失败不当零，采样期间新连接不误删，按用户线路独立核对',async t=>{
 const f=await reconciliationFixture(t),ip='203.0.113.32',socket=await f.open(ip);
 f.advance(3*86400000);f.gateway.synchronizeTCP([f.sample('trojan.direct',[ip])],f.time());assert.equal(f.gateway.sources().length,1);await f.ping(socket);
 f.advance(1);f.gateway.synchronizeTCP([f.sample('trojan.direct')],f.time());
 f.advance(20000);f.gateway.synchronizeTCP([f.sample('trojan.direct',[],false)],f.time());
 f.advance(1);f.gateway.synchronizeTCP([f.sample('trojan.direct')],f.time());assert.equal(f.gateway.sources().length,1,'failure resets consecutive confirmation');
 f.gateway.synchronizeTCP([f.sample('trojan.att')],f.time());assert.equal(f.gateway.sources().length,1,'another line cannot retire this source');
 const started=f.time();await f.open('203.0.113.33');f.advance(6000);
 f.gateway.synchronizeTCP([f.sample('trojan.direct')],started);assert.equal(f.gateway.sources().length,2,'snapshot start precedes the new connection');
 f.gateway.synchronizeTCP([f.sample('trojan.direct',[ip,'203.0.113.33'])],f.time());assert.equal(f.gateway.sources().length,2);
});

test('TCP来源对账：同IP跨线路或HY2仍有会话时保留共享租约',async t=>{
 const f=await reconciliationFixture(t),ip='203.0.113.34';await f.open(ip,'trojan.direct');await f.open(ip,'vmess.att');
 f.advance(1);const samples=()=>[f.sample('trojan.direct'),f.sample('vmess.att',[ip])];f.gateway.synchronizeTCP(samples(),f.time());
 f.advance(5000);f.gateway.synchronizeTCP(samples(),f.time());assert.deepEqual(f.gateway.sources().map(s=>s.stream),['vmess.att']);assert.equal(f.gateway.activeLeases().length,1);assert.equal(f.events.filter(e=>e.release).length,0);
 await f.hy2(ip);const hy2=[{stream:'hy2.att',complete:true,onlineComplete:true,users:[{userId:f.id,complete:true,ips:[{ip}]}]}];f.gateway.synchronizeHy2(hy2);
 f.advance(1);f.gateway.synchronizeTCP([f.sample('vmess.att')],f.time());f.advance(5000);f.gateway.synchronizeTCP([f.sample('vmess.att')],f.time());
 assert.deepEqual(f.gateway.sources(),[]);assert.equal(f.gateway.activeLeases().length,1,'HY2 retains the shared address');assert.equal(f.events.filter(e=>e.release).length,0);
 f.gateway.synchronizeHy2([]);assert.deepEqual(f.gateway.activeLeases(),[]);assert.equal(f.events.filter(e=>e.release).length,1);
});
