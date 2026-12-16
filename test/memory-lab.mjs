import assert from 'node:assert/strict';
import net from 'node:net';
import {once} from 'node:events';
import {randomUUID,randomBytes,randomInt} from 'node:crypto';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {setTimeout as delay} from 'node:timers/promises';
import {monitorEventLoopDelay} from 'node:perf_hooks';
import {createIPGateway,gatewayCredential,proxySourceHeader} from '../src/ip-gateway.mjs';
import {createProxyListener,socketReader,connectSocks} from '../apps/control-next/src/proxy-transport.mjs';
import {openStore} from '../src/store.mjs';
import {createAuthService} from '../src/auth-service.mjs';
import {spawn} from 'node:child_process';
import {ingestSnapshot,readHy2} from '../src/collectors.mjs';
import {lineIds} from '../src/line-permissions.mjs';
import {hy2SourceJournal} from '../src/hy2-sources.mjs';
import '../apps/control-next/src/node.mjs';

// Loopback only. Exercise the production gateway, auth, journal parser and
// SQLite accounting. Logs are synthetic. Set HYSTERIA_TEST_BINARY for real
// QUIC clients, a local HY2 server and counters from its statistics API.
const native=process.env.HYSTERIA_TEST_BINARY;
const mixed=native&&process.env.XRAY_TEST_BINARY;
const children=[],relays=[];
const rounds=Number(process.argv[2]||100);
assert.ok(Number.isSafeInteger(rounds)&&rounds>0);
const directory=mkdtempSync(join(tmpdir(),'llhh-memory-'));
const store=await openStore({directory,password:randomUUID()});
const {resources:budget}=await import('../src/resource-budget.mjs');
if(process.env.LAB_MIB)assert.equal(budget.mib,Number(process.env.LAB_MIB));
assert.equal(store.db.prepare('PRAGMA cache_size').get().cache_size,-budget.cacheKiB);
const secret=randomBytes(32).toString('hex');
const users=Array.from({length:10},()=>({id:randomUUID(),hy2:randomUUID()}));
for(const u of users)store.db.prepare('INSERT INTO users VALUES(?,?,?,?,?,?,?,?,?)').run(
 u.id,u.id,1,'["hy2","vmess","trojan"]','["direct","att"]',null,null,store.seal(JSON.stringify(u)),Date.now());
store.set('runtime',{maintenance:false,emergencyStop:false});
store.set('auth-services',store.seal(JSON.stringify({'hy2.direct':secret})));
const auth=createAuthService({directory});
const peers=new Set(),clients=[];
const echo=net.createServer(s=>{peers.add(s);s.on('error',()=>{});s.on('close',()=>peers.delete(s));s.pipe(s);});
let backend,gateway;
const epoch='a'.repeat(32);
const status=async s=>({active:s==='hy2.att',epoch});
let logs=0;
async function* rows(){
 for(let i=0;i<256;i++){
  logs++;
  yield JSON.stringify({_SYSTEMD_INVOCATION_ID:epoch,__CURSOR:String(logs),MESSAGE:
   'client '+(i%2?'disconnected':'connected')+' '+JSON.stringify({addr:'192.0.2.1:1234',id:users[0].id})});
 }
}
const collect=hy2SourceJournal({status,unitFor:s=>s,rows,run:async()=>({stdout:(await Array.fromAsync(rows())).join('\n')})});
const lag=monitorEventLoopDelay({resolution:10});
const block=Buffer.alloc(16384,42);
async function transfer(s){
 const reader=socketReader(s,{limit:65536,timeout:5000});
 try{s.write(block);assert.ok((await reader.read(block.length)).equals(block));}
 finally{reader.release();}
}
const allocated=new Set();
async function unusedPort(){
 for(let attempt=0;attempt<100;attempt++){
  const port=randomInt(18000,31000);
  if(allocated.has(port))continue;
  const s=net.createServer();
  s.listen(port,'127.0.0.1');
  try{await once(s,'listening');}
  catch(e){if(['EADDRINUSE','EACCES'].includes(e.code))continue;throw e;}
  await new Promise(r=>s.close(r));allocated.add(port);return port;
 }
 throw Error('测试端口不足');
}
async function launch(role,config){
 const path=join(directory,role+randomUUID()+'.json');
 writeFileSync(path,JSON.stringify(config),{mode:0o600});
 if(role==='client'&&process.env.LAB_WAIT_FOR_CLIENTS==='1'){
  console.log(JSON.stringify({path}));process.stdin.resume();
  await once(process.stdin,'data');process.stdin.pause();return;
 }
 const child=spawn(native,[role,'--config',path],{windowsHide:true,stdio:'ignore'});
 children.push(child);
 return once(child,'spawn');
}
async function nativeClients(){
 const {certificate}=await import('../test/tls-fixture.mjs');
 const pair=certificate(),cert=join(directory,'cert.pem'),key=join(directory,'key.pem');
 writeFileSync(cert,pair.cert);writeFileSync(key,pair.key,{mode:0o600});
 const port=await unusedPort(),server='127.0.0.1:'+await unusedPort();
 await launch('server',{listen:server,tls:{cert,key},auth:{type:'http',http:{
  url:'http://127.0.0.1:'+auth.server.address().port+'/hy2/direct/'+secret}},
  trafficStats:{listen:'127.0.0.1:'+port,secret},ignoreClientBandwidth:true});
 const stats={port,secret};
 for(let n=0;n<50;n++){
  try{await readHy2(stats);break;}catch(error){if(n===49)throw error;await delay(100);}
 }
 for(const u of users){
  const socks=await unusedPort();
  await launch('client',{server,auth:u.id+':'+u.hy2,tls:{sni:'localhost',ca:cert},
   lazy:true,socks5:{listen:'127.0.0.1:'+socks}});
  for(let j=0;j<(mixed?1:2);j++){
   for(let n=0;;n++){
    try{
     const socket=await connectSocks({port:socks},{host:'127.0.0.1',port:echo.address().port});
     socket.on('error',()=>{});clients.push(socket);break;
    }catch(error){if(n>=50||error.code!=='ECONNREFUSED')throw error;await delay(75);}
   }
  }
 }
 return stats;
}
async function login(u){
 const r=await fetch('http://127.0.0.1:'+auth.server.address().port+'/hy2/direct/'+secret,
  {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({auth:u.id+':'+u.hy2})});
 assert.equal((await r.json()).id,u.id);
}
try{
 auth.server.listen(0,'127.0.0.1');await once(auth.server,'listening');
 echo.listen(0,'127.0.0.1');await once(echo,'listening');
 let stats,finalSamples;
 if(native)stats=await nativeClients();
 else{
 const credentials={username:'local',password:randomUUID()};
 backend=await createProxyListener({host:'127.0.0.1',config:{type:'socks5',port:0,credentials},connect:async()=>{
  const s=net.connect(echo.address().port,'127.0.0.1');await once(s,'connect');return s;
 }});
 gateway=createIPGateway({secret,authenticate:async id=>users.some(u=>u.id===id),returnProfile:()=>({port:backend.port,credentials})});
 const port=await gateway.listen();
 for(const [i,u] of users.entries())for(const stream of ['trojan.direct','vmess.att']){
  clients.push(await gateConnection(port,{stream,id:u.id,ip:'192.0.2.'+(i+1),secret}));
 }
 }
 const groups=mixed?await (await import('./memory-tcp.mjs')).mixedTCP({
  directory,users,unusedPort,children,clients,relays,echoPort:echo.address().port
 }):[];
 const start=performance.now(),cpu=process.cpuUsage();lag.enable();
 for(let n=1;n<=rounds;n++){
  const work=Promise.all([...clients.map(transfer),login(users[n%10]),collect()]);
  if(!native)for(const stream of lineIds)ingestSnapshot(store,{stream,epoch,samples:users.map(({id})=>({
   id,connections:1,up:n*block.length,down:n*block.length
  }))});
  const result=await work;
  assert.equal(result.at(-1)[0].complete,true);
  assert.equal(result.at(-1)[0].users.length,0);
  if(native){
   if(n===rounds||n%20===0){
    const samples=await readHy2(stats);
    finalSamples=structuredClone(samples);
    assert.equal(samples.length,10);
    assert.ok(samples.every(s=>s.connections>0));
    ingestSnapshot(store,{stream:'hy2.direct',epoch,samples});
    if(mixed&&(n===rounds||n%100===0)){
     const [addresses,first]=await Promise.all([Promise.all(groups.map(g=>g.addresses())),groups[0].read()]);
     assert.deepEqual(addresses.map(rows=>rows.length),[5,5]);
     for(const group of groups){
      const counters=group===groups[0]?first:await group.read();
      assert.equal(counters.length,5);
      ingestSnapshot(store,{stream:group.stream,epoch,samples:counters});
      for(const counter of counters){
       const total=finalSamples.find(s=>s.id===counter.id);
       assert.ok(counter.up>=n*block.length&&counter.down>=n*block.length);
       total.up+=counter.up;total.down+=counter.down;
      }
     }
    }
   }
  }else assert.equal(gateway.sources().length,20);
  await delay(10);
 }
 lag.disable();
 const totals=store.db.prepare('SELECT user_id,up,down FROM totals').all();
 assert.equal(totals.length,10);
 for(const t of totals){
  if(native){
   // HY2 counts protocol framing too. Validate against the core's per-user
   // counters separately from the byte-for-byte echo assertion.
   const sample=finalSamples.find(s=>s.id===t.user_id);
   assert.equal(t.up,sample.up);assert.equal(t.down,sample.down);
   assert.ok(t.up+t.down>=rounds*block.length*4);
  }else assert.equal(t.up+t.down,rounds*block.length*2*lineIds.length);
 }
 const used=process.cpuUsage(cpu);
 console.log(JSON.stringify({budget,mode:mixed?'HY2+VMess+Trojan':native?'HY2':'gateway',rounds,connections:clients.length,verifiedBytes:rounds*block.length*clients.length*2,
  logs,ms:Math.round(performance.now()-start),cpuMs:Math.round((used.user+used.system)/1000),
  p99Ms:Math.round(lag.percentile(99)/1e6),peakRSSMiB:Math.round(process.resourceUsage().maxRSS/1024)}));
}finally{
 for(const relay of relays)relay.close();
 for(const s of clients)s.destroy();
 for(const child of children)if(child.exitCode===null&&child.signalCode===null&&child.pid){
  const closed=once(child,'exit');child.kill();await closed;
 }
 await gateway?.close();await backend?.close();
 for(const s of peers)s.destroy();
 echo.close();await auth.close();store.close();rmSync(directory,{recursive:true,force:true});
}
async function gateConnection(port,{ip,id,secret,stream='vmess.direct',target={host:'fixture.example.com',port:443},password}){const socket=net.connect(port,'127.0.0.1'),reader=socketReader(socket);try{await once(socket,'connect');socket.write(proxySourceHeader(ip));socket.write(Buffer.from([5,1,2]));assert.deepEqual(await reader.read(2),Buffer.from([5,2]));const name=Buffer.from(id+'/'+stream),pass=Buffer.from(password||gatewayCredential(secret,id,stream));socket.write(Buffer.concat([Buffer.from([1,name.length]),name,Buffer.from([pass.length]),pass]));const result=await reader.read(2);if(!result.equals(Buffer.from([1,0])))throw Error('拒绝认证');const host=Buffer.from(target.host);socket.write(Buffer.concat([Buffer.from([5,1,0,3,host.length]),host,Buffer.from([target.port>>8,target.port&255])]));const reply=await reader.read(10);if(reply[1])throw Error('拒绝连接');reader.release();return socket;}catch(error){socket.destroy();throw error;}finally{reader.release();}}
