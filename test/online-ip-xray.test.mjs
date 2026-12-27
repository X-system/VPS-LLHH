import {tcpAddition,applyTcpAddition} from '../src/tcp-hot-add.mjs';
import {atomicWrite} from '../src/system-driver.mjs';
import{certificate}from'./tls-fixture.mjs';
import{execFile}from'node:child_process';import{promisify}from'node:util';import{normalizeXrayIPs}from'../src/online-ip-collector.mjs';
import test from'node:test';import assert from'node:assert/strict';import net from'node:net';import dgram from'node:dgram';import{once}from'node:events';import{existsSync,mkdtempSync,writeFileSync,rmSync}from'node:fs';import{join,resolve}from'node:path';import{tmpdir}from'node:os';import{randomUUID}from'node:crypto';import{spawn}from'node:child_process';
import{buildRelayConfigs}from'../src/core-config.mjs';import{createIPGateway,proxySourceHeader}from'../src/ip-gateway.mjs';import{connectSocks,socketReader}from'../apps/control-next/src/proxy-transport.mjs';
const binary=process.env.XRAY_TEST_BINARY||(process.platform==='win32'&&existsSync('data/local-tools/xray-client/xray.exe')?resolve('data/local-tools/xray-client/xray.exe'):null);
// Hold the entire batch until every listener has a distinct ephemeral port.
async function freePorts(count){
 const servers=Array.from({length:count},()=>net.createServer());
 try{
  for(const server of servers){server.listen(0,'127.0.0.1');await once(server,'listening');}
  return servers.map(s=>s.address().port);
 }finally{await Promise.all(servers.filter(s=>s.listening).map(s=>new Promise(r=>s.close(r))));}
}
async function launch(file,port){const child=spawn(binary,['run','-config',file],{windowsHide:true,stdio:['ignore','pipe','pipe']});let logs='';for(const stream of[child.stdout,child.stderr])stream.on('data',b=>logs=(logs+b).slice(-8192));for(let i=0;i<80;i++){if(child.exitCode!==null)throw Error(logs);const ok=await new Promise(r=>{const s=net.connect(port,'127.0.0.1');s.on('error',()=>r(false));s.on('connect',()=>{s.destroy();r(true);});});if(ok){child.fixtureLogs=()=>logs;return child;}await new Promise(r=>setTimeout(r,50));}child.kill();throw Error(logs||'core startup timeout');}
async function stop(child){if(!child||child.exitCode!==null)return;const ended=once(child,'exit');child.kill();await ended;}
async function echoThrough(port){const socket=await connectSocks({port},{host:'203.0.113.254',port:443});socket.on('error',()=>{});socket.resume();socket.write('official core forwarding');const reply=await Promise.race([once(socket,'data').then(([b])=>b),once(socket,'close').then(()=>{throw Error('connection rejected');}),new Promise((_,no)=>setTimeout(()=>no(Error('echo timeout')),6000).unref())]);assert.equal(reply.toString(),'official core forwarding');return socket;}
for(const protocol of ['vmess','trojan'])test('固定官方Xray真实'+protocol+'：原IP跨认证转发、前5允许第6拒绝、不同账号独立、UDP不降级', {skip:!binary,timeout:120000},async t=>{
 const directory=mkdtempSync(join(tmpdir(),'ip-real-xray-')),sockets=new Set(),wrappers=[],children=[],clients=[],active=new Map(),users=[0,1].map(i=>({id:randomUUID(),name:'fixture'+i,enabled:true,expires:null,quota:null,protocols:[protocol],exits:['direct'],lines:[protocol+'.direct'],credentials:{vmess:randomUUID(),trojan:'fixture-password-'+randomUUID(),hy2:'x'.repeat(40)},onlineIpPolicy:{threshold:5,action:'block'}}));let returnPort;
 const echo=net.createServer(s=>{s.on('error',()=>{});sockets.add(s);s.once('close',()=>sockets.delete(s));s.pipe(s);});echo.listen(0,'127.0.0.1');await once(echo,'listening');const udpEcho=dgram.createSocket('udp4');udpEcho.on('message',(b,r)=>udpEcho.send(b,r.port,r.address));udpEcho.bind(echo.address().port,'127.0.0.1');await once(udpEcho,'listening');
 const secret='official-core-fixture-secret'.repeat(2),gateway=createIPGateway({secret,authenticate:async id=>users.some(u=>u.id===id),admit:async v=>{const key=v.userId+'|'+v.ip;if(v.release){active.delete(key);return{allowed:true};}if(!active.has(key)&&[...active.keys()].filter(k=>k.startsWith(v.userId+'|')).length>=5)return{allowed:false};active.set(key,v.connection);return{allowed:true};},returnProfile:()=>({port:returnPort,credentials:{username:'ip-monitor',password:secret}})});const gatePort=await gateway.listen();
 t.after(async()=>{for(const s of clients)s.destroy();for(const child of children)await stop(child);for(const w of wrappers){w.closeAllConnections?.();w.close();}await gateway.close();for(const s of sockets)s.destroy();echo.close();udpEcho.close();rmSync(directory,{recursive:true,force:true});});
 const ports=await freePorts(16),more=ports.slice(9,15);returnPort=ports[15];
 const config={attEnabled:false,enabledProtocols:[protocol],publicIPv4:'192.0.2.1',physicalInterface:'eth0',domain:'fixture.example.com',wireguardInterface:'vps-wg',ports:{vmess:{att:ports[0],direct:ports[1]},hy2:{att:ports[2],direct:ports[3]}},uids:{'vmess.att':901,'vmess.direct':902,'hy2.att':903,'hy2.direct':904},stats:{'vmess.att':{port:ports[4]},'vmess.direct':{port:ports[5]},'hy2.att':{port:ports[6],secret:'s'.repeat(40)},'hy2.direct':{port:ports[7],secret:'t'.repeat(40)}},onlineIp:{port:gatePort,ready:true,secret,socksPorts:{'vmess.att':ports[8],'vmess.direct':returnPort}}};
 config.ports.trojan={att:more[0],direct:more[1]};config.uids['trojan.att']=905;config.uids['trojan.direct']=906;config.stats['trojan.att']={port:more[2]};config.stats['trojan.direct']={port:more[3]};config.onlineIp.socksPorts['trojan.att']=more[4];config.onlineIp.socksPorts['trojan.direct']=more[5];if(protocol==='trojan')config.onlineIp.socksPorts['trojan.direct']=returnPort;else config.onlineIp.socksPorts['trojan.direct']=more[5];if(protocol==='trojan')config.onlineIp.socksPorts['vmess.direct']=more[5];
 const pair=certificate('fixture.example.com'),certFile=join(directory,'cert.pem'),keyFile=join(directory,'key.pem');writeFileSync(certFile,pair.cert);writeFileSync(keyFile,pair.key);
 const prepareServer=accounts=>{const server=buildRelayConfigs(config,accounts)[protocol+'.direct'];if(protocol==='trojan')server.inbounds[0].streamSettings.tlsSettings.certificates=[{certificateFile:certFile,keyFile:keyFile}];server.log.loglevel='debug';assert.equal(server.outbounds[0].streamSettings.sockopt.interface,'eth0');server.inbounds[0].listen='127.0.0.1';server.inbounds[0].streamSettings.tcpSettings={acceptProxyProtocol:true};server.outbounds[0].streamSettings={};server.outbounds[0].settings={redirect:'127.0.0.1:'+echo.address().port,finalRules:[{action:'allow',ip:['127.0.0.1/32']}]};return server;};
 const server=prepareServer(users.slice(0,1)),next=prepareServer(users);
 const serverFile=join(directory,'server.json');writeFileSync(serverFile,JSON.stringify(server));children.push(await launch(serverFile,config.ports[protocol].direct));
 const inbound=[],outbound=[],rules=[],sourcePorts=[];
 for(let i=0;i<7;i++){const ip='203.0.113.'+(i<6?i+1:6),wrapper=net.createServer(front=>{const back=net.connect(config.ports[protocol].direct,'127.0.0.1');for(const s of[front,back]){sockets.add(s);s.on('error',()=>{front.destroy();back.destroy();});s.once('close',()=>{sockets.delete(s);front.destroy();back.destroy();});}back.once('connect',()=>{back.write(proxySourceHeader(ip));front.pipe(back);back.pipe(front);});});wrapper.listen(0,'127.0.0.1');await once(wrapper,'listening');wrappers.push(wrapper);}
 sourcePorts.push(...await freePorts(7));
 for(const [i,wrapper] of wrappers.entries()){const port=sourcePorts[i],tag='source-'+i;inbound.push({tag,listen:'127.0.0.1',port,protocol:'socks',settings:{auth:'noauth',udp:true,ip:'127.0.0.1'}});outbound.push(protocol==='vmess'?{tag,protocol:'vmess',settings:{vnext:[{address:'127.0.0.1',port:wrapper.address().port,users:[{id:users[i===6?1:0].credentials.vmess,alterId:0,security:'auto'}]}]},streamSettings:{network:'tcp',security:'none'}}:{tag,protocol:'trojan',settings:{servers:[{address:'127.0.0.1',port:wrapper.address().port,password:users[i===6?1:0].credentials.trojan}]},streamSettings:{network:'tcp',security:'tls',tlsSettings:{serverName:'fixture.example.com',allowInsecure:false,minVersion:'1.3',certificates:[{certificateFile:certFile,usage:'verify'}]}},mux:{enabled:false}});rules.push({type:'field',inboundTag:[tag],outboundTag:tag});}
 const clientFile=join(directory,'client.json');writeFileSync(clientFile,JSON.stringify({log:{loglevel:'debug'},inbounds:inbound,outbounds:outbound,routing:{rules}}));children.push(await launch(clientFile,sourcePorts[0]));
 for(let i=0;i<5;i++){clients.push(await echoThrough(sourcePorts[i]));t.diagnostic('TCP source '+(i+1)+' passed');}assert.equal([...active.keys()].filter(k=>k.startsWith(users[0].id+'|')).length,5);await assert.rejects(echoThrough(sourcePorts[5]));
 const plan=tcpAddition(server,next,[users[1].id]);
 assert.ok(plan);assert.equal(plan.rules.length,1);
 const delta=join(directory,'delta.json');
 assert.ok(await applyTcpAddition({plan,path:delta,write:atomicWrite,current:async()=>true,
  run:args=>promisify(execFile)(binary,args,{timeout:6000,windowsHide:true})}));
 assert.equal(existsSync(delta),false);
 const stayed=once(clients[0],'data');clients[0].write('existing');
 assert.equal((await stayed)[0].toString(),'existing');
 clients.push(await echoThrough(sourcePorts[6]));assert.ok(active.has(users[1].id+'|203.0.113.6'));
  const online=await promisify(execFile)(binary,['api','statsonlineiplist','--server=127.0.0.1:'+config.stats[protocol+'.direct'].port,'-all']);const sources=normalizeXrayIPs(JSON.parse(online.stdout),Date.now());assert.ok(sources.find(u=>u.userId===users[0].id)?.ips.some(p=>p.ip==='203.0.113.1'));
  // The reconciliation source must describe connection lifetime, not recent
  // traffic. An idle real connection must survive well beyond a sample window.
  await new Promise(resolve=>setTimeout(resolve,65000));
  const idle=await promisify(execFile)(binary,['api','statsonlineiplist','--server=127.0.0.1:'+config.stats[protocol+'.direct'].port,'-all']);
  assert.ok(normalizeXrayIPs(JSON.parse(idle.stdout),Date.now()).find(u=>u.userId===users[0].id)?.ips.some(p=>p.ip==='203.0.113.1'),'idle client remains in the authoritative core snapshot');
  gateway.synchronizeTCP([{stream:protocol+'.direct',complete:true,users:normalizeXrayIPs(JSON.parse(idle.stdout),Date.now())}],Date.now());
  assert.ok(gateway.sources().some(s=>s.userId===users[0].id&&s.ip==='203.0.113.1'),'reconciliation retains a real idle gateway source');
  const stayedIdle=once(clients[0],'data');clients[0].write('after-idle');assert.equal((await stayedIdle)[0].toString(),'after-idle');
  clients[4].destroy();let removed=false;
  for(let attempt=0;attempt<80;attempt++){
   const current=await promisify(execFile)(binary,['api','statsonlineiplist','--server=127.0.0.1:'+config.stats[protocol+'.direct'].port,'-all']);
   if(!normalizeXrayIPs(JSON.parse(current.stdout),Date.now()).find(u=>u.userId===users[0].id)?.ips.some(p=>p.ip==='203.0.113.5')){removed=true;break;}
   await new Promise(resolve=>setTimeout(resolve,50));
  }
  assert.equal(removed,true,'closed external client disappears from the core snapshot');
  clients.push(await echoThrough(sourcePorts[4]));
 // A real SOCKS UDP association traverses VMess, the admission gateway and the
 // original core return listener; no packet is sent outside this local fixture.
 t.diagnostic('Starting UDP association');const control=net.connect(sourcePorts[0],'127.0.0.1'),reader=socketReader(control);await once(control,'connect');control.write(Buffer.from([5,1,0]));assert.deepEqual(await reader.read(2),Buffer.from([5,0]));control.write(Buffer.from([5,3,0,1,0,0,0,0,0,0]));const bnd=await reader.read(10);assert.equal(bnd[1],0);reader.release();control.on('error',e=>t.diagnostic('UDP control '+e.message));t.diagnostic('UDP association opened '+bnd.toString('hex'));const udp=dgram.createSocket('udp4');udp.bind(0,'127.0.0.1');await once(udp,'listening');t.after(()=>{reader.release();control.destroy();udp.close();});const packet=Buffer.concat([Buffer.from([0,0,0,1,203,0,113,254,1,187]),Buffer.from('udp-preserved')]),received=Promise.race([once(udp,'message'),new Promise((_,no)=>setTimeout(()=>no(Error('UDP forwarding timeout')),7000).unref())]);control.resume();udp.send(packet,bnd.readUInt16BE(8),'127.0.0.1');let reply;try{[reply]=await received;}catch(error){for(const child of children)t.diagnostic(child.fixtureLogs());throw error;}assert.ok(reply.subarray(10).equals(Buffer.from('udp-preserved')));assert.equal([...active.keys()].filter(k=>k.startsWith(users[0].id+'|')).length,5);
});
