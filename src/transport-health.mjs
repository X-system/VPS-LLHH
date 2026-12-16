import {createReadStream} from 'node:fs';
import {boundedLines} from './journal-rows.mjs';
import {observeIncident} from './incidents.mjs';
import {lineNames} from './line-state.mjs';

const hex=ip=>ip.split('.').reverse().map(n=>Number(n).toString(16).padStart(2,'0')).join('').toUpperCase();

// Match public listeners separately from the gateway's loopback sockets.
// Over-budget or unreadable tables are unknown, never evidence of a missing listener.
export async function socketSample(ports,pairs,open=name=>createReadStream('/proc/net/'+name)){
 const local=new Map(),listeners=new Map(),found=new Set(),drops=new Map();
 for(const {stream,addresses} of pairs)for(const a of addresses)local.set(hex(a.address)+':'+a.port,stream);
 for(const stream of Object.keys(lineNames)){
  const [protocol,path]=stream.split('.'),port=ports[protocol]?.[path];
  if(port)listeners.set((protocol==='hy2'?'udp':'tcp')+port,stream);
 }
 let tcpKnown=true,udpKnown=true,readable=0;
 const tcp=new Map();
 for(const name of ['udp','udp6','tcp','tcp6']){
  const udp=name.startsWith('udp');
  let header=false,count=0;
  try{
   for await(const line of boundedLines(open(name),2048)){
    if(!header){if(!line.includes('local_address'))throw Error('socket header');header=true;continue;}
    if(++count>8192)throw Error('socket budget');
    const fields=line.trim().split(/\s+/);
    if(!/^(?:[a-f0-9]{8}|[a-f0-9]{32}):[a-f0-9]{4}$/i.test(fields[1])||fields.length<10)throw Error('socket row');
    const [host,raw]=fields[1].split(':'),port=parseInt(raw,16);
    const gateway=udp&&local.get(host+':'+port);
    const listener=listeners.get((udp?'udp':'tcp')+port);
    const external=!(host.length===8&&host.endsWith('7F'))&&host!=='00000000000000000000000001000000';
    // Linux retransmit timer plus outstanding data, excluding idle sockets,
    // keepalives and zero-window probes. Never retain the remote address.
    if(!udp&&external&&listener&&fields[3]==='01'){
     const summary=tcp.get(listener)||{established:0,backoff:0};
     summary.established++;
     if(fields[5].startsWith('01:')&&parseInt(fields[4],16)>0&&parseInt(fields[6],16)>=2)summary.backoff++;
     tcp.set(listener,summary);
    }
    const stream=gateway||(external&&fields[3]===(udp?'07':'0A')&&listener);
    if(!stream)continue;
    if(!gateway)found.add(stream);
    const value=Number(fields.at(-1));
    if(udp&&fields[9]!=='0'&&fields.length>=13&&Number.isSafeInteger(value))
     drops.set(name+':'+fields[9],{stream,value,source:gateway?'gateway':'listener'});
   }
   if(!header)throw Error('empty socket table');
   readable++;
  }catch(e){
   if(e.code==='ENOENT'&&name.endsWith('6'))continue;
   // A partial table can prove a positive observation, never absence.
   if(udp)udpKnown=false;
   else tcpKnown=false;
  }
 }
 if(!readable)throw Error('socket tables unavailable');
 return {found,drops,tcpKnown,udpKnown,tcp};
}

export function transportObserver(store,read=socketSample){
 let previous=new Map(),last=-Infinity,busy=false,closed=false;
 const samples=new Map(),pending=new Map(),lastBackoff=new Map();
 function tick(config,status,lines,journal,pairs){
  if(closed||!config.ports)return;
  for(const item of journal)if(item.h3Errors&&item.epoch===status?.profiles?.[item.stream]?.epoch)
   pending.set(item.stream,{epoch:item.epoch,count:(pending.get(item.stream)?.epoch===item.epoch?pending.get(item.stream).count:0)+item.h3Errors});
  const now=store.clock();
  if(busy||now-last<10000&&now>=last)return;
  busy=true;last=now;
  return run(config,status,lines,journal,pairs,now).catch(()=>{samples.clear();}).finally(()=>{busy=false;});
 }
 async function run(config,status,lines,journal,pairs,now){
  let sockets;
  try{sockets=await read(config.ports,typeof pairs==='function'?pairs():pairs);}catch{previous.clear();}
  if(closed)return;
  const changes=new Map();
  for(const [key,item] of sockets?.drops||[]){
   const old=previous.get(key);
   if(!old||old.stream!==item.stream||old.source!==item.source||item.value<=old.value)continue;
   const delta=changes.get(item.stream)||{listener:0,gateway:0};
   delta[item.source]+=item.value-old.value;
   changes.set(item.stream,delta);
  }
  previous=sockets?.drops||new Map();
  const runtime=store.get('runtime')||{};
  for(const [stream,line] of Object.entries(lineNames)){
   const key='transport:'+stream,profile=status?.profiles?.[stream],batch=pending.get(stream);
   const h3=batch&&batch.epoch===profile?.epoch?batch.count:0;
   pending.delete(stream);
   const loss=changes.get(stream);
   if(loss||h3)store.audit('线路传输异常',{stream,h3,listenerDrops:loss?.listener||0,gatewayDrops:loss?.gateway||0});
   const row=lines.find(l=>l.stream===stream);
   if(!profile||!(status.at<=now&&now-status.at<30000)||runtime.emergencyStop||runtime.maintenance){
    samples.delete(stream);continue;
   }
   if(!profile.active||status.desired?.[stream]===false){
    samples.delete(stream);
    if(!profile.active&&status.desired?.[stream]===false)
     observeIncident(store,key,{failed:false,line,recoveryType:'monitor.closed',recoveryBody:line+'已停止，结束传输监测。'});
    continue;
   }
   const [protocol,path]=stream.split('.');
   if(!row||!config.ports[protocol]?.[path]){samples.delete(stream);continue;}
   const known=sockets&&(protocol==='hy2'?sockets.udpKnown!==false:sockets.tcpKnown!==false);
   const pressure=sockets?.tcp?.get(stream);
   // Sleeping clients can also cause retransmits. Record evidence only.
   if(known&&pressure?.backoff>=3&&pressure.backoff*4>=pressure.established&&
      now-(lastBackoff.get(stream)??-Infinity)>=60000){
    store.audit('TCP 连接集中重传',{stream,...pressure});
    lastBackoff.set(stream,now);
   }
   const reason=known&&!sockets.found.has(stream)?'入口端口未监听':
    !(protocol==='hy2'?row.onlineComplete:row.complete)?'核心在线统计接口异常':
    loss?'UDP 接收队列出现丢包':h3?'HY2 会话因异常 HTTP/3 帧断开':'';
   const logKnown=protocol!=='hy2'||journal.some(j=>j.stream===stream&&j.epoch===profile.epoch&&j.complete);
   if(!reason&&(!known||sockets.udpKnown===false||!logKnown)){
    samples.delete(stream);continue;
   }
   const old=samples.get(stream);
   const count=old&&old.epoch===profile.epoch&&old.reason===reason&&now>=old.at&&now-old.at<=25000?old.count+1:1;
   samples.set(stream,{epoch:profile.epoch,reason,count,at:now});
   if(count>=3)observeIncident(store,key,{failed:!!reason,line,type:'service.failed',
    body:line+'连续多次检测到'+reason+'，请检查线路。',recoveryType:'service.recovered',
    recoveryBody:line+'监听及统计接口检查正常，连续三次采样未发现新的传输异常。'});
  }
 }
 return {tick,close(){closed=true;}};
}
