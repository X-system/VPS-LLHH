import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import tls from 'node:tls';
import http from 'node:http';
import dgram from 'node:dgram';
import {once} from 'node:events';
import {spawn} from 'node:child_process';
import {existsSync,mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {setTimeout as delay} from 'node:timers/promises';
import {certificate} from './tls-fixture.mjs';
import {probeLine} from '../src/line-watch-probe.mjs';
import {createIPGateway} from '../src/ip-gateway.mjs';
import {readXray} from '../src/collectors.mjs';

const host='127.0.0.1',domain='fixture.example.test',pair=certificate(domain);
async function listen(t,server){
 server.listen(0,host);
 await once(server,'listening');
 t.after(()=>new Promise(done=>server.close(done)));
 return server.address().port;
}
async function udp(t){
 const socket=dgram.createSocket('udp4');
 socket.bind(0,host);
 await once(socket,'listening');
 t.after(()=>socket.close());
 return socket;
}
function fixture(stream,port){
 const [protocol,exit]=stream.split('.'),now=Date.now();
 const values={runtime:{},['collector-health.'+stream]:{ok:true,at:now}};
 const store={clock:()=>now,get:key=>values[key]};
 const system={desired:{[stream]:true},profiles:{[stream]:{active:true,state:'active'}},guardPresent:true,
  certificate:{certificateDomain:domain,certificateStaging:false,notAfter:now+86400000},
  networkDesired:true,network:{configured:true,up:true,protected:true,peers:[{publicKey:'peer-one',handshakeAt:now-100}]}};
 const config={ports:{[protocol]:{[exit]:port}},domain,endpointPublicKey:'peer-one'};
 return {store,system,stream,config,values};
}

test('手动停止、急停、维护、保护停机及过渡态不触发修复，缺失信息不能判正常',async()=>{
 const f=fixture('vmess.direct',1);
 for(const change of [{desired:{'vmess.direct':false}},{emergencyStop:true},{protectiveStops:[{stream:f.stream}]},{maintenance:{panel:{state:'pending'}}}]){
  const r=await probeLine({...f,system:{...f.system,...change}});
  assert.equal(r.ok,null);assert.equal(r.reason,'paused');
 }
 for(const key of ['maintenance','emergencyStop']){
  f.values.runtime[key]=true;assert.equal((await probeLine(f)).reason,'paused');f.values.runtime[key]=false;
 }
 f.system.profiles[f.stream]={active:false,state:'activating'};
 assert.equal((await probeLine(f)).ok,null);
 f.system.profiles[f.stream].state='failed';assert.equal((await probeLine(f)).reason,'core');
 f.system.guardPresent=false;assert.equal((await probeLine(f)).reason,'guard');
 delete f.system.guardPresent;assert.equal((await probeLine(f)).ok,null);
 assert.equal((await probeLine({...f,stream:'other.direct'})).ok,null);
});

test('ATT 必须使用指定对端，隧道或保护异常立即阻断，不试探直出',async t=>{
 let attempts=0;
 const port=await listen(t,net.createServer(s=>{attempts++;s.end();}));
 const f=fixture('vmess.att',port),n=f.system.network;
 f.config.ports.vmess.direct=port;
 for(const key of ['configured','up','protected']){
  n[key]=false;assert.equal((await probeLine(f)).reason,'tunnel');n[key]=true;
 }
 f.system.networkDesired=false;assert.equal((await probeLine(f)).reason,'paused');
 f.system.networkDesired=true;assert.equal(attempts,0);
 assert.equal((await probeLine(f)).ok,true);
 n.peers[0].handshakeAt=f.store.clock()-180001;
 n.peers.push({publicKey:'other',handshakeAt:f.store.clock()});
 const r=await probeLine(f);assert.equal(r.ok,null);assert.equal(r.reason,'peer');
});

test('VMess TCP 入口、统计、在线 IP 网关和回程 SOCKS；不提交账号，不产生租约',async t=>{
 const port=await listen(t,net.createServer(s=>s.end())),f=fixture('vmess.direct',port);
 let wrong=false,bytes=0,admissions=0;
 const back=await listen(t,net.createServer(s=>s.on('data',b=>{bytes+=b.length;s.end(Buffer.from([5,wrong?0:2]));})));
 const gateway=createIPGateway({secret:'fixture-only',admit:async()=>{admissions++;},hy2Authenticate:async(path,data)=>{
  assert.equal(path,'/line-watch');assert.deepEqual(data,{auth:''});return {ok:false};
 }});
 t.after(()=>gateway.close());
 f.config.onlineIp={ready:true,port:await gateway.listen(),socksPorts:{[f.stream]:back}};
 const r=await probeLine(f);assert.equal(r.ok,true);assert.match(r.detail,/未验证公网转发/);
 assert.equal(bytes,3);assert.equal(admissions,0);assert.deepEqual(gateway.activeLeases(),[]);
 wrong=true;assert.equal((await probeLine(f)).reason,'gateway');
 wrong=false;const meter=f.values['collector-health.'+f.stream];meter.ok=false;
 assert.equal((await probeLine(f)).reason,'meter');
 meter.epoch='previous';f.system.profiles[f.stream].epoch='new';
 assert.equal((await probeLine(f)).ok,null);meter.epoch='new';
 meter.at-=25001;assert.equal((await probeLine(f)).ok,null);
});

test('本机监听拒绝与无应答分开处理，慢回程受同一探测时限约束', {timeout:4500},async t=>{
 const s=net.createServer();s.listen(0,host);await once(s,'listening');
 const f=fixture('vmess.direct',s.address().port);await new Promise(done=>s.close(done));
 const r=await probeLine(f);assert.equal(r.ok,false);assert.equal(r.reason,'listener');
 f.config.ports.vmess.direct=await listen(t,net.createServer(s=>s.end()));
 const back=await listen(t,net.createServer(s=>s.resume()));
 f.config.onlineIp={ready:true,port:await listen(t,http.createServer((_,res)=>res.end('{"ok":false}'))),socksPorts:{[f.stream]:back}};
 assert.equal((await probeLine(f,{timeoutMs:150})).ok,null);
});

test('Trojan 校验真实 TLS 1.3 握手、证书链和 SNI，不能按 TCP 握手报正常',async t=>{
 const port=await listen(t,tls.createServer({...pair,minVersion:'TLSv1.3',ALPNProtocols:['http/1.1']},s=>s.end()));
 for(const exit of ['att','direct']){
  const f=fixture('trojan.'+exit,port);
  const good=await probeLine(f,{ca:pair.cert});assert.equal(good.ok,true);assert.match(good.detail,/TLS/);
  assert.equal((await probeLine(f)).reason,'tls');
  f.system.certificate.certificateDomain=f.config.domain='other.example.test';
  assert.equal((await probeLine(f,{ca:pair.cert})).reason,'tls');
 }
});

test('HY2 只认可匹配本次连接 ID 的 QUIC 版本协商，认证接口不能放行匿名身份',async t=>{
 const s=await udp(t),f=fixture('hy2.att',s.address().port);
 let correct=false,auth=false;
 s.on('message',(b,peer)=>{
  assert.equal(peer.address,host);assert.equal(b.length,1200);
  const reply=Buffer.concat([Buffer.from([0x80,0,0,0,0,8]),b.subarray(15,23),Buffer.from([8]),b.subarray(6,14),Buffer.from([0,0,0,1])]);
  if(!correct)reply[6]^=1;
  s.send(reply,peer.port,peer.address);
 });
 f.config.authServices={port:await listen(t,http.createServer((req,res)=>{
  assert.equal(req.url,'/line-watch');assert.equal(req.headers.authorization,undefined);
  res.end(JSON.stringify({ok:auth}));
 }))};
 // The fixture listens on loopback only. Linux may additionally detect that
 // there is no public listener after an unanswered version challenge.
 const mismatch=await probeLine(f,{timeoutMs:100});assert.notEqual(mismatch.ok,true);
 correct=true;assert.equal((await probeLine(f)).ok,true);
 auth=true;assert.equal((await probeLine(f)).reason,'auth');
 f.system.certificate.notAfter=f.store.clock()-1;assert.equal((await probeLine(f)).reason,'tls');
});

const binary=process.env.HYSTERIA_TEST_BINARY||(process.platform==='win32'&&existsSync('data/local-tools/hysteria-client.exe')?resolve('data/local-tools/hysteria-client.exe'):null);
test('真实 HY2 核心在回环地址完成 QUIC 协商，未创建用户会话', {skip:!binary,timeout:12000},async t=>{
 const temp=mkdtempSync(join(tmpdir(),'line-watch-hy2-')),socket=dgram.createSocket('udp4');
 t.after(()=>rmSync(temp,{recursive:true,force:true}));
 socket.bind(0,host);await once(socket,'listening');const port=socket.address().port;
 await new Promise(done=>socket.close(done));
 let authCalls=0;
 const auth=await listen(t,http.createServer((_,res)=>{authCalls++;res.end('{"ok":false}');}));
 const file=join(temp,'server.json'),cert=join(temp,'cert.pem'),key=join(temp,'key.pem');
 writeFileSync(cert,pair.cert);writeFileSync(key,pair.key);
 writeFileSync(file,JSON.stringify({listen:host+':'+port,tls:{cert,key},auth:{type:'http',http:{url:'http://'+host+':'+auth}}}));
 const child=spawn(binary,['server','--disable-update-check','-c',file],{windowsHide:true,stdio:'ignore'});
 t.after(async()=>{if(child.exitCode===null&&child.signalCode===null){const stopped=once(child,'exit');child.kill();await stopped;}});
 const f=fixture('hy2.direct',port);
 let r;
 for(let i=0;i<12;i++){
  await delay(75);assert.equal(child.exitCode,null);
  r=await probeLine(f,{timeoutMs:450});if(r.ok)break;
 }
 assert.equal(r.ok,true,r.detail);assert.equal(authCalls,0);
});

const xray=process.env.XRAY_TEST_BINARY||(process.platform==='win32'&&existsSync('data/local-tools/xray-client/xray.exe')?resolve('data/local-tools/xray-client/xray.exe'):null);
test('真实 Xray 回环 VMess、Trojan 和回程协商通过，未新增用户计量', {skip:!xray,timeout:20000},async t=>{
 const temp=mkdtempSync(join(tmpdir(),'line-watch-xray-'));
 const reserved=await Promise.all(Array.from({length:4},async()=>{
  const s=net.createServer();s.listen(0,host);await once(s,'listening');return s;
 }));
 const [vmess,trojan,back,stats]=reserved.map(s=>s.address().port);
 const cert=join(temp,'cert.pem'),key=join(temp,'key.pem'),file=join(temp,'server.json');
 writeFileSync(cert,pair.cert);writeFileSync(key,pair.key);
 writeFileSync(file,JSON.stringify({
  log:{loglevel:'none'},stats:{},api:{tag:'api',services:['StatsService']},
  inbounds:[
   {listen:host,port:vmess,protocol:'vmess',settings:{clients:[],disableInsecureEncryption:true}},
   {listen:host,port:trojan,protocol:'trojan',settings:{clients:[]},streamSettings:{network:'tcp',security:'tls',
    tlsSettings:{minVersion:'1.3',alpn:['http/1.1'],certificates:[{certificateFile:cert,keyFile:key}]}}},
   {listen:host,port:back,protocol:'socks',settings:{auth:'password',accounts:[{user:'test',pass:'fixture-only'}]}},
   {listen:host,port:stats,protocol:'dokodemo-door',tag:'api-in',settings:{address:host}}],
  outbounds:[{protocol:'blackhole'}],routing:{rules:[{type:'field',inboundTag:['api-in'],outboundTag:'api'}]}
 }));
 await Promise.all(reserved.map(s=>new Promise(done=>s.close(done))));
 const child=spawn(xray,['run','-config',file],{windowsHide:true,stdio:'ignore'});
 t.after(async()=>{
  if(child.exitCode===null&&child.signalCode===null){const stopped=once(child,'exit');child.kill();await stopped;}
  rmSync(temp,{recursive:true,force:true});
 });
 const gateway=await listen(t,http.createServer((_,res)=>res.end('{"ok":false}')));
 const sample=()=>readXray({binary:xray,port:stats});
 for(let i=0;i<40;i++){
  await delay(60);assert.equal(child.exitCode,null);
  if(await new Promise(done=>{const s=net.connect(stats,host);s.on('error',()=>done(false));s.on('connect',()=>{s.destroy();done(true);});}))break;
 }
 assert.deepEqual(await sample(),[]);
 for(const [stream,port] of [['vmess.direct',vmess],['trojan.att',trojan]]){
  const f=fixture(stream,port);
  f.config.onlineIp={ready:true,port:gateway,socksPorts:{[stream]:back}};
  const r=await probeLine(f,{ca:pair.cert});assert.equal(r.ok,true,r.detail);
 }
 assert.deepEqual(await sample(),[]);
});
