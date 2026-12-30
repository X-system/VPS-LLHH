import net from'node:net';
import http from'node:http';
import dgram from'node:dgram';
import {resources} from './resource-budget.mjs';
import{once}from'node:events';
import{randomUUID,randomInt,createHmac,timingSafeEqual}from'node:crypto';
import{normalizeIP,publicSourceIP}from'./online-ip.mjs';
import{socketReader,connectSocks,proxyTarget}from'../apps/control-next/src/proxy-transport.mjs';

export const gatewayCredential=(secret,id,stream)=>createHmac('sha256',secret).update(id+'/'+stream).digest('base64url');
const signature=Buffer.from('0d0a0d0a000d0a515549540a','hex'),loopback=ip=>net.isIP(ip)===4&&ip.startsWith('127.')||['::1','::ffff:127.0.0.1'].includes(ip),equal=(a,b)=>typeof a==='string'&&a.length===b.length&&timingSafeEqual(Buffer.from(a),Buffer.from(b));
async function address(reader,type){if(type===1)return[...await reader.read(4)].join('.');if(type===3)return(await reader.read((await reader.read(1))[0])).toString();if(type===4){const b=await reader.read(16);return Array.from({length:8},(_,i)=>b.readUInt16BE(i*2).toString(16)).join(':');}throw Error('地址格式错误');}
function reply(port=0,ip='127.0.0.1'){return Buffer.from([5,0,0,1,...ip.split('.').map(Number),port>>8,port&255]);}
export function parseProxySource(header,body){if(!header.subarray(0,12).equals(signature)||header[12]!==0x21||![0x11,0x21].includes(header[13]))throw Error('来源信息错误');const length=header[13]===0x11?12:36;if(body.length<length)throw Error('来源信息不完整');return header[13]===0x11?[...body.subarray(0,4)].join('.'):normalizeIP(Array.from({length:8},(_,i)=>body.readUInt16BE(i*2).toString(16)).join(':'));}
export function proxySourceHeader(ip,port=23456){ip=normalizeIP(ip);if(!ip||net.isIP(ip)!==4)throw Error('仅供IPv4测试');return Buffer.concat([signature,Buffer.from([0x21,0x11,0,12,...ip.split('.').map(Number),127,0,0,1,port>>8,port&255,0,1])]);}
async function udpBackend({port,credentials}){
 const control=net.connect(port,'127.0.0.1'),reader=socketReader(control);control.on('error',()=>{});let udp;
 try{await once(control,'connect');control.write(Buffer.from([5,1,2]));if(!(await reader.read(2)).equals(Buffer.from([5,2])))throw Error();const u=Buffer.from(credentials.username),p=Buffer.from(credentials.password);control.write(Buffer.concat([Buffer.from([1,u.length]),u,Buffer.from([p.length]),p]));if(!(await reader.read(2)).equals(Buffer.from([1,0])))throw Error();control.write(Buffer.from([5,3,0,1,0,0,0,0,0,0]));const head=await reader.read(4);if(head[1]!==0)throw Error();const host=await address(reader,head[3]),targetPort=(await reader.read(2)).readUInt16BE();if(!['127.0.0.1','0.0.0.0'].includes(host))throw Error();reader.release();control.resume();udp=dgram.createSocket('udp4');udp.bind(0,'127.0.0.1');await once(udp,'listening');return{control,udp,port:targetPort,close(){control.destroy();try{udp.close();}catch{}}};}catch(error){control.destroy();try{udp?.close();}catch{}throw error;}finally{reader.release();}
}
export function tuneGatewayQueue(udp,tier=resources.tier,platform=process.platform){
 // On Linux the reported capacity is double the request and subject to rmem_max.
 // Keep 512 MiB hosts at the previous Linux request, never shrink larger defaults.
 const target=(tier===512?512:tier===768?768:1024)*1024;
 try{
  const before=udp.getRecvBufferSize();
  if(before<target)udp.setRecvBufferSize(platform==='linux'?target/2:target);
  return udp.getRecvBufferSize();
 }catch{return null;}
}
export function createIPGateway({port=0,secret,authenticate,admit=async()=>({allowed:true}),returnProfile,hy2Authenticate,internalIP=()=>false,internalSnapshot=()=>internalIP,onChange=()=>{},clock=Date.now}){
 const sockets=new Set(),leases=new Map(),pending=new Map(),tcp=new Map(),clients=new Map();let closing=false;
 // Reserve extra queue capacity only for a bounded number of associations.
 // Linux doubles SO_RCVBUF and charges pages on demand, not at bind time.
 const udpPairs=new Map(),boostLimit=resources.tier===512?4:resources.tier===768?8:16;
 const announce=()=>{try{onChange();}catch{}};
  function remember(userId,ip,stream,connection=randomUUID()){
   const entry={userId,ip,stream,connection,refs:0,tcpRefs:0,hy2:0,pendingUntil:0,blockedUntil:0};
   leases.set(userId+'|'+ip,entry);
   return entry;
  }
  async function acquire(userId,ip,stream){const key=userId+'|'+ip;if(leases.has(key)){const e=leases.get(key);return e.blockedUntil>clock()?null:e;}if(pending.has(key))return pending.get(key);const operation=(async()=>{const connection=randomUUID();let result;try{result=internalIP(ip)?{allowed:true}:await admit({userId,ip,stream,connection});}catch{result={allowed:true};}if(!result.allowed)return null;return remember(userId,ip,stream,connection);})();pending.set(key,operation);try{return await operation;}finally{pending.delete(key);}}
  function releaseIdle(entry){if(entry.tcpRefs||entry.hy2||entry.pendingUntil>clock())return;const key=entry.userId+'|'+entry.ip;if(leases.get(key)!==entry)return;leases.delete(key);if(!internalIP(entry.ip))void admit({...entry,release:true}).catch(()=>{});announce();}
 const web=http.createServer(async(req,res)=>{try{if(req.method!=='POST'||!hy2Authenticate)throw Error();let size=0,parts=[];for await(const b of req){size+=b.length;if(size>4096)throw Error();parts.push(b);}const input=JSON.parse(Buffer.concat(parts)),result=await hy2Authenticate(req.url,input);if(!result.ok)return res.end(JSON.stringify(result));const ip=publicSourceIP(input.addr);if(ip&&!internalIP(ip)){const stream=req.url.includes('/att/')?'hy2.att':'hy2.direct',entry=await acquire(result.id,ip,stream);if(!entry)return res.end(JSON.stringify({ok:false}));entry.pendingUntil=clock()+5000;}res.setHeader('Content-Type','application/json');res.end(JSON.stringify(result));}catch{res.end(JSON.stringify({ok:false}));}});web.requestTimeout=6000;web.headersTimeout=3000;
  async function socks(socket,source,reader){let back,entry,peerUDP,tracked,counted=false;const id=randomUUID();try{
  const hello=await reader.read(2);if(hello[0]!==5||!hello[1]||!(await reader.read(hello[1])).includes(2))throw Error();socket.write(Buffer.from([5,2]));const auth=await reader.read(2);if(auth[0]!==1)throw Error();const username=(await reader.read(auth[1])).toString(),password=(await reader.read((await reader.read(1))[0])).toString(),match=/^([a-f0-9-]{36})\/((?:vmess|trojan)\.(?:att|direct))$/.exec(username);if(!match||!equal(password,gatewayCredential(secret,match[1],match[2]))||!await authenticate(match[1],match[2]))throw Error();
   const[userId,stream]=match.slice(1);entry=await acquire(userId,source,stream);if(!entry||socket.destroyed)throw Error();entry.refs++;entry.tcpRefs++;clients.set(socket,entry);counted=true;socket.write(Buffer.from([1,0]));
   const request=await reader.read(4);if(request[0]!==5||![1,3].includes(request[1])||request[2]!==0)throw Error();const host=await address(reader,request[3]),targetPort=(await reader.read(2)).readUInt16BE(),profile=returnProfile(stream);tracked={userId,stream,ip:source,seen:clock(),entry,retired:false,missingAt:null,misses:0};tcp.set(id,tracked);announce();
  if(request[1]===1){const target=proxyTarget(host,targetPort);back=await connectSocks(profile,target);if(socket.destroyed||back.destroyed)throw Error();const rest=reader.release();socket.write(reply());if(rest.length)back.write(rest);socket.pipe(back);back.pipe(socket);back.on('error',()=>socket.destroy());back.once('close',()=>socket.destroy());socket.resume();back.resume();await once(socket,'close');}
  else{back=await udpBackend(profile);if(socket.destroyed)throw Error();peerUDP=dgram.createSocket('udp4');const alias='127.'+(64+randomInt(128))+'.'+randomInt(256)+'.'+(1+randomInt(254));peerUDP.bind(server.address().port,alias);await once(peerUDP,'listening');
   if(socket.destroyed||back.control.destroyed)throw Error();
   if(udpPairs.size<boostLimit)for(const udp of [peerUDP,back.udp]){
    tuneGatewayQueue(udp);
   }
   udpPairs.set(id,{stream,addresses:[peerUDP.address(),back.udp.address()]});
   socket.write(reply(peerUDP.address().port,alias));reader.release();socket.resume();let front=null;
   peerUDP.on('message',(packet,peer)=>{if(!loopback(peer.address)||packet.length<4||packet[0]||packet[1]||packet[2])return;if(front&&(front.port!==peer.port||front.address!==peer.address))return;front=peer;back.udp.send(packet,back.port,'127.0.0.1');});
   back.udp.on('message',(packet,peer)=>{if(front&&loopback(peer.address)&&peer.port===back.port)peerUDP.send(packet,front.port,front.address);});peerUDP.on('error',()=>socket.destroy());back.udp.on('error',()=>socket.destroy());back.control.on('error',()=>socket.destroy());back.control.once('close',()=>socket.destroy());await once(socket,'close');
  }
  }catch{socket.destroy();}finally{reader.release();if(back?.close)back.close();else back?.destroy();try{peerUDP?.close();}catch{}udpPairs.delete(id);tcp.delete(id);clients.delete(socket);if(entry){if(counted){entry.refs=Math.max(0,entry.refs-1);if(!tracked?.retired)entry.tcpRefs=Math.max(0,entry.tcpRefs-1);}releaseIdle(entry);}announce();}}
 const server=net.createServer(async socket=>{if(!loopback(socket.remoteAddress)||closing)return socket.destroy();sockets.add(socket);socket.on('error',()=>{});socket.once('close',()=>sockets.delete(socket));const reader=socketReader(socket,{limit:65536,timeout:5000});try{const first=await reader.read(12);if(first.equals(signature)){const tail=await reader.read(4),header=Buffer.concat([first,tail]),length=header.readUInt16BE(14);if(length>256)throw Error();const source=publicSourceIP(parseProxySource(header,await reader.read(length)));if(!source)throw Error();await socks(socket,source,reader);}else{const rest=reader.release();socket.unshift(Buffer.concat([first,rest]));web.emit('connection',socket);socket.resume();}}catch{reader.release();socket.destroy();}});
 return{server,async listen(){server.listen(port,'127.0.0.1');await once(server,'listening');return server.address().port;},
  udpEndpoints:()=>Array.from(udpPairs.values()),
   enforce(blocked,sampledAt=clock()){
   if(!Array.isArray(blocked))return;
   const denied=new Set(blocked),at=clock();
   if(!Number.isSafeInteger(sampledAt)||sampledAt>at||at-sampledAt>=15000)return;
   for(const e of leases.values())e.blockedUntil=denied.has(e.connection)?sampledAt+15000:0;
   for(const [socket,entry] of clients)if(entry.blockedUntil>at)socket.destroy();
   },
   synchronizeTCP(lines,at){
    if(!Number.isSafeInteger(at)||at>clock())return;
    const snapshots=new Map(lines.filter(l=>/^(vmess|trojan)\.(att|direct)$/.test(l.stream)).map(l=>[l.stream,l]));
    const indexes=new Map();
    for(const [stream,line] of snapshots)if(line.complete)indexes.set(stream,new Set(line.users.flatMap(u=>u.ips.map(p=>u.userId+'|'+p.ip))));
    for(const [id,source] of tcp){
     const current=indexes.get(source.stream);
     // Failed/incomplete probes never prove disconnection. A connection born
     // during this probe must first appear in a later complete core snapshot.
     if(!current||source.seen>=at){source.missingAt=null;source.misses=0;continue;}
     if(current.has(source.userId+'|'+source.ip)){source.missingAt=null;source.misses=0;continue;}
     source.missingAt??=at;source.misses++;
     if(source.misses<2||at-source.missingAt<5000)continue;
     // Retire accounting only, never destroy a business socket. The core's
     // authenticated ingress context has gone; its internal UDP/SOCKS return
     // leg may outlive it and must not keep an IP or admission slot online.
     source.retired=true;source.entry.tcpRefs=Math.max(0,source.entry.tcpRefs-1);
     tcp.delete(id);releaseIdle(source.entry);
    }
   },
  synchronizeHy2(lines){
   for(const e of leases.values())e.hy2=0;
   let exclude;
   // One ambiguous account must not release every verified lease on the line.
   for(const line of lines)for(const u of line.users){
    if(u.complete===false||!line.complete&&!(line.onlineComplete&&u.complete===true))continue;
    for(const source of u.ips){
     const key=u.userId+'|'+source.ip;
     let e=leases.get(key);
     // A worker restart or an inconclusive journal scan can lose an existing
     // authenticated HY2 connection. Re-index only a positive, reconciled
     // sample. An in-flight authentication retains its own admission ID.
     if(!e&&line.onlineComplete&&u.complete&&u.online&&!pending.has(key)){
      exclude??=internalSnapshot();
      if(publicSourceIP(source.ip)===source.ip&&!exclude(source.ip))e=remember(u.userId,source.ip,line.stream);
     }
     if(e){e.hy2++;e.pendingUntil=0;}
    }
   }
   for(const e of leases.values())releaseIdle(e);
  },
   sources(){
    const exclude=internalSnapshot();
    return [...tcp.values()].filter(r=>!exclude(r.ip)).map(({userId,stream,ip,seen})=>({userId,stream,ip,seen}));
  },
  activeLeases(){
   const exclude=internalSnapshot(),now=clock();
    return [...leases.values()].filter(e=>!exclude(e.ip)&&(e.tcpRefs||e.hy2||e.pendingUntil>now))
    .map(({userId,ip,stream,connection})=>({userId,ip,stream,connection}));
  },
  async close(){closing=true;for(const s of sockets)s.destroy();await new Promise(r=>server.close(r));web.closeAllConnections();}
 };
}
