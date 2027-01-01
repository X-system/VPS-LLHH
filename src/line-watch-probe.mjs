import net from 'node:net';
import tls from 'node:tls';
import http from 'node:http';
import dgram from 'node:dgram';
import {randomBytes} from 'node:crypto';
import {lineIds} from './line-permissions.mjs';
import {socketSample} from './transport-health.mjs';
import {publicProbeIPv4} from './node-health.mjs';

// Node probes always use loopback. Only the controller's separate ingress
// check takes a pinned public address. Neither path requests an outbound.
const host='127.0.0.1';
const validPort=p=>Number.isInteger(p)&&p>0&&p<=65535;
const failed=(reason,detail)=>({ok:false,reason,detail});
const unknown=(detail,reason='unknown')=>({ok:null,reason,detail});
const paused=()=>unknown('线路已停用、处于维护或保护停止状态','paused');

function connect(port,signal,{servername,ca,socks=false,address=host}={}){
 return new Promise((resolve,reject)=>{
  const socket=servername?tls.connect({host:address,port,signal,servername,ca,rejectUnauthorized:true,
   minVersion:'TLSv1.3',ALPNProtocols:['http/1.1']}):net.connect({host:address,port,signal});
  const done=ok=>{socket.destroy();resolve(ok);};
  socket.on('error',reject);
  socket.once('close',()=>reject(Error('closed')));
  socket.once(servername?'secureConnect':'connect',()=>{
   if(!socks)return done(true);
   // Confirm Xray's authenticated loopback return listener. Stop before
   // authentication and CONNECT: no gateway key, user identity or target.
   socket.on('readable',()=>{
    const greeting=socket.read(2);
    if(greeting)done(greeting[0]===5&&greeting[1]===2);
   });
   socket.write(Buffer.from([5,1,2]));
  });
 });
}

// Both the independent HY2 authenticator and the IP gateway must reject an
// empty identity. Use a fixed, unprivileged path without a service secret.
function rejectAnonymous(port,signal){
 return new Promise((resolve,reject)=>{
  const req=http.request({host,port,agent:false,signal,path:'/line-watch',method:'POST',
   maxHeaderSize:2048,headers:{'Content-Type':'application/json'}},res=>{
   let body='';
   res.on('error',reject);
   res.on('data',part=>{
    if(body.length+part.length>512){resolve(false);res.destroy();return;}
    body+=part;
   });
   res.once('end',()=>{
    try{resolve(res.statusCode===200&&JSON.parse(body)?.ok===false);}catch{resolve(false);}
   });
  });
  req.on('error',reject);
  req.end('{"auth":""}');
 });
}

// RFC 9000 sections 6 and 17.2.1. Ask for a reserved version and require
// swapped, random connection IDs plus a supported version in the reply.
// A successful UDP send alone says nothing about a QUIC listener.
function quicVersion(port,signal,address=host){
 return new Promise((resolve,reject)=>{
  const packet=Buffer.alloc(1200),dcid=randomBytes(8),scid=randomBytes(8);
  packet[0]=0xc0;packet.writeUInt32BE(0x0a0a0a0a,1);
  packet[5]=8;dcid.copy(packet,6);packet[14]=8;scid.copy(packet,15);
  const socket=dgram.createSocket({type:'udp4',signal});
  socket.once('close',()=>reject(Error('closed')));
  socket.on('error',error=>{reject(error);if(!signal.aborted)socket.close();});
  socket.on('message',b=>{
   if(signal.aborted||b.length<27||(b.length-23)%4||!(b[0]&0x80)||b.readUInt32BE(1)!==0||
    b[5]!==8||!b.subarray(6,14).equals(scid)||b[14]!==8||!b.subarray(15,23).equals(dcid))return;
   for(let i=23;i<b.length;i+=4)if([1,0x6b3343cf].includes(b.readUInt32BE(i))){
    resolve(true);socket.close();return;
   }
  });
  socket.connect(port,address,()=>socket.send(packet));
 });
}

const tlsFailure=code=>/CERT|ERR_SSL_|ERR_TLS_|UNABLE_TO_VERIFY/.test(code||'');
export function validPublicEntry({address,stream,domain,port}){
 // The node allocator chooses 1025..65530. Do not use privileged, management,
 // statistics or tunnel ports, special-use addresses or provider metadata.
 return lineIds.includes(stream)&&publicProbeIPv4(address)&&
  !/^(?:192\.88\.99|198\.51\.100|203\.0\.113)\./.test(address)&&address!=='168.63.129.16'&&
  validPort(port)&&port>1024&&port<=65530&&![18444,18445,51820,51874].includes(port)&&
  !(port>=19001&&port<=19006)&&typeof domain==='string'&&domain.length<=253&&
  (/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(domain)||
   stream.startsWith('vmess.')&&domain===address);
}

// Only called with a target cross-checked by the controller. The approved
// domain is for TLS SNI and certificate checks only, never for DNS lookup.
export async function probePublicEntry(target){
 if(!validPublicEntry(target)||target.signal?.aborted)return null;
 const {address,port,domain,stream}=target,tlsEntry=stream.startsWith('trojan.');
 const deadline=AbortSignal.timeout(3500);
 const signal=target.signal?AbortSignal.any([deadline,target.signal]):deadline;
 try{
  if(stream.startsWith('hy2.'))return await quicVersion(port,signal,address);
  return await connect(port,signal,{address,servername:tlsEntry?domain:undefined});
 }catch(error){
  // Lack of response is a failure from this vantage point alone. Distinguish
  // the probe deadline from cancellation on shutdown or a changed assignment.
  if(target.signal?.aborted)return null;
  if(deadline.aborted||['ETIMEDOUT','ERR_TLS_HANDSHAKE_TIMEOUT'].includes(error.code))return {ok:false,timeout:true};
  if(error.code==='ECONNREFUSED'||tlsEntry&&tlsFailure(error.code))return false;
  return null;
 }
}

function precheck({store,stream,system,config}){
 if(!lineIds.includes(stream)||!config||!system)return unknown('缺少线路配置或服务状态');
 const [protocol,exit]=stream.split('.'),runtime=store.get('runtime'),p=system.profiles?.[stream];
 if(runtime?.maintenance||runtime?.emergencyStop||system.emergencyStop||system.desired?.[stream]===false||
  Object.values(system.maintenance||{}).some(job=>['pending','running'].includes(job?.state))||
  system.protectiveStops?.some(f=>f.stream===stream)||config.enabledProtocols&&!config.enabledProtocols.includes(protocol)||
  exit==='att'&&(config.attEnabled===false||system.networkDesired===false))return paused();
 if(system.desired?.[stream]!==true||typeof p?.active!=='boolean'||['activating','deactivating','reloading','unknown'].includes(p.state))
  return unknown('线路状态尚未稳定');
 if(system.guardPresent===false)return failed('guard','访问和出口保护异常');
 if(system.guardPresent!==true)return unknown('访问和出口保护尚未确认');
 if(exit==='att'){
  const n=system.network;
  if(n?.configured===false||n?.up===false||n?.protected===false)return failed('tunnel','家宽隧道或出口保护异常');
  if(!n?.configured||!n.up||n.protected!==true||system.networkDesired!==true)return unknown('家宽隧道状态尚未确认');
 }
 if(!p.active)return failed('core','线路核心未运行');
 if(protocol!=='vmess'){
  const cert=system.certificate,now=store.clock();
  if(typeof config.domain!=='string'||!config.domain||net.isIP(config.domain))return unknown('缺少 TLS 域名');
  if(cert?.certificateStaging===true||cert?.certificateDomain&&cert.certificateDomain!==config.domain||
   Number.isFinite(cert?.notAfter)&&cert.notAfter<=now||cert?.notBefore>now)return failed('tls','证书不可用或域名不匹配');
  if(protocol==='hy2'&&(!Number.isFinite(cert?.notAfter)||!cert.certificateDomain||cert.certificateStaging!==false))
   return unknown('HY2 证书状态尚未确认');
 }
}

export async function probeLine({store,stream,system,config},{timeoutMs=1600,ca}={}){
 const blocked=precheck({store,stream,system,config});
 if(blocked)return blocked;
 const [protocol,exit]=stream.split('.'),port=config.ports?.[protocol]?.[exit],gateway=config.onlineIp;
 if(!validPort(port))return unknown('入口端口配置不完整');
 const signal=AbortSignal.timeout(timeoutMs);
 let stage='listener';
 try{
  if(protocol==='hy2')await quicVersion(port,signal);
  else await connect(port,signal,protocol==='trojan'?{servername:config.domain,ca}:{});
  if(protocol==='hy2'&&config.authServices){
   stage='auth';
   if(!validPort(config.authServices.port))return unknown('认证端口配置不完整');
   if(!await rejectAnonymous(config.authServices.port,signal))return failed(stage,'HY2 认证接口应答异常');
  }
  if(gateway?.ready){
   stage='gateway';
   if(!validPort(gateway.port))return unknown('在线 IP 网关配置不完整');
   if(!await rejectAnonymous(gateway.port,signal))return failed(stage,'在线 IP 网关应答异常');
   if(protocol!=='hy2'){
    const back=gateway.socksPorts?.[stream];
    if(!validPort(back))return unknown('线路回程端口配置不完整');
    if(!await connect(back,signal,{socks:true}))return failed(stage,'线路回程认证协商异常');
   }
  }
 }catch(error){
  if(error.code==='ECONNREFUSED')return failed(stage,({listener:'线路入口拒绝连接',auth:'HY2 认证端口拒绝连接',gateway:'在线 IP 网关或回程端口拒绝连接'})[stage]);
  if(stage==='listener'&&protocol==='trojan'&&tlsFailure(error.code))return failed('tls','Trojan TLS 握手或证书验证失败');
  if(stage==='listener'&&protocol==='hy2'&&signal.aborted&&process.platform==='linux'){
   // A listener may suppress negotiation. Only a complete kernel table can
   // turn a missing reply into evidence of a missing UDP port.
   const s=await socketSample(config.ports,[]).catch(()=>null);
   if(s?.udpKnown&&!s.found.has(stream))return failed(stage,'HY2 入口未监听');
  }
  return unknown('本机探测未取得有效应答');
 }
 // Reuse the worker's read-only, authenticated API sample. Spawning additional
 // Xray CLI processes for every line is costly on 512 MiB nodes.
 const now=store.clock(),meter=store.get('collector-health.'+stream);
 if(!Number.isFinite(meter?.at)||meter.at>now||now-meter.at>25000||typeof meter.ok!=='boolean'||
  meter.epoch&&meter.epoch!==system.profiles[stream].epoch)return unknown('等待新的核心统计样本');
 if(!meter.ok)return failed('meter','核心统计接口异常');
 if(exit==='att'){
  const peer=system.network.peers?.find(p=>config.endpointPublicKey&&p.publicKey===config.endpointPublicKey);
  if(!Number.isSafeInteger(peer?.handshakeAt)||peer.handshakeAt<=0||peer.handshakeAt>now||now-peer.handshakeAt>180000)
   return unknown('家宽对端近期握手尚未确认','peer');
 }
 const entry={hy2:'QUIC 协商',vmess:'TCP 入口',trojan:'TLS 握手'}[protocol];
 return {ok:true,reason:'ok',detail:entry+'及本机检查通过'+(exit==='att'?'，家宽握手正常':'')+'，未验证公网转发'};
}
