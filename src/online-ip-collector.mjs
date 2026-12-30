import{execFile}from'node:child_process';
import{promisify}from'node:util';
import{componentValue}from'./component.mjs';
import{publicSourceIP}from'./online-ip.mjs';
import {resources,querySlot} from './resource-budget.mjs';
import {transportObserver} from './transport-health.mjs';
const invoke=promisify(execFile);
const execute=(...args)=>querySlot(()=>invoke(...args));

// Leave room for traffic accounting and auth while polling all TCP lines.
// Queue only the short-lived Xray CLI calls, never user connections.
export function pairedProbes(run,limit=2){
 let active=0;
 const waiting=[];
 return async(...args)=>{
  if(active>=limit)await new Promise(resolve=>waiting.push(resolve));
  else active++;
  try{return await run(...args);}
  finally{if(waiting.length)waiting.shift()();else active--;}
 };
}
export function normalizeXrayIPs(data,at,internalIP=()=>false){
 if(!data||typeof data!=='object'||Array.isArray(data)||data.users!==undefined&&!Array.isArray(data.users))throw Error('TCP在线IP数据不完整');const seen=new Set();return(data.users||[]).map(user=>{if(!/^[a-f0-9-]{36}$/.test(user?.email||'')||seen.has(user.email)||user.ips!==undefined&&!Array.isArray(user.ips))throw Error('TCP在线IP身份错误');seen.add(user.email);const ips=new Map();for(const row of user.ips||[]){const ip=publicSourceIP(row?.ip),time=Number(row?.lastSeen??row?.last_seen);if(!Number.isSafeInteger(time)||time<0)throw Error('TCP在线IP时间错误');if(ip&&!internalIP(ip))ips.set(ip,{ip,seen:Math.min(at,time<1e12?time*1000:time)});}return{userId:user.email,ips:[...ips.values()]};});
}
export function mergeGatewaySources(lines,sources){
 const indexes=new Map();
 for(const source of sources){
  let index=indexes.get(source.stream);
  if(!index){
   const line=lines.find(l=>l.stream===source.stream);
   if(!line)continue;
   index={line,users:new Map(line.users.map(u=>[u.userId,u])),ips:new Map()};
   indexes.set(source.stream,index);
  }
  let user=index.users.get(source.userId);
  if(!user){
   user={userId:source.userId,ips:[]};
   index.line.users.push(user);index.users.set(user.userId,user);
  }
  user.online=true;
  let ips=index.ips.get(user);
  if(!ips){ips=new Set(user.ips.map(p=>p.ip));index.ips.set(user,ips);}
  if(!ips.has(source.ip)){ips.add(source.ip);user.ips.push({ip:source.ip,seen:source.seen});}
 }
}
export function createIPCollector({store,request,runner=execute,fetchImpl=fetch,gateway,internalIP=()=>false,internalSnapshot=()=>internalIP,onChange=()=>{}}){
 const transport=process.platform==='linux'&&gateway?.udpEndpoints?transportObserver(store):null;
 const probe=pairedProbes(runner,resources.probes);
 let busy=false,last='',stopped=false;
 async function tick(){if(busy||stopped)return;busy=true;try{
  const raw=store.get('relay-config'),config=raw?JSON.parse(store.unseal(raw)):null;if(!config||store.get('settings').role!=='relay')return;
   const at=store.clock(),status=store.get('service-status'),ids=new Set(store.db.prepare('SELECT id FROM users WHERE enabled=1').all().map(u=>u.id)),tcpSnapshots=[];
  const streams=Object.keys(config.stats).filter(s=>(!config.enabledProtocols||config.enabledProtocols.includes(s.split('.')[0]))&&(!s.endsWith('.att')||config.attEnabled!==false));
  // VMess/Trojan-only relays have no HY2 journal to reconcile.
  let journal=[];
  if(streams.some(stream=>stream.startsWith('hy2.')))try{journal=await request('online-ip-sources',{}, {timeout:6500});}catch{}
  const lines=await Promise.all(streams.map(async stream=>{
    if(status?.profiles?.[stream]?.active===false&&status.at<=at&&at-status.at<15000)return{stream,complete:true,users:[]};
   try{const profile=config.stats[stream];let users,complete=true,onlineComplete=false;
     if(!stream.startsWith('hy2')){const output=await probe(componentValue('/usr/local/lib/vps-panel/xray'),['api','statsonlineiplist','--server=127.0.0.1:'+profile.port,'-all'],{windowsHide:true,timeout:3000,maxBuffer:4*1024*1024});users=normalizeXrayIPs(JSON.parse(output.stdout),at,internalSnapshot());tcpSnapshots.push({stream,complete:true,users:users.map(u=>({userId:u.userId,ips:u.ips.map(p=>({...p}))}))});const policies=store.get('online-ip-policies')||{},gated=store.get('online-ip-gated-users')||{};for(const u of users)if(gated[u.userId]||policies[u.userId]?.action==='block'&&policies[u.userId].threshold>0){u.ips=[];if(!gateway)complete=false;}}
    else{const r=await fetchImpl('http://127.0.0.1:'+profile.port+'/online',{headers:{Authorization:profile.secret},signal:AbortSignal.timeout(2000),redirect:'error'});if(!r.ok)throw Error();const online=await r.json(),source=journal.find(l=>l.stream===stream);if(!online||Array.isArray(online)||typeof online!=='object')throw Error();complete=source?.complete===true&&source.epoch===status?.profiles?.[stream]?.epoch;users=[];
     const peers=new Map(source?.users?.map(u=>[u.userId,u]));const sourceComplete=complete,exclude=internalSnapshot();for(const[id,count]of Object.entries(online)){if(!/^[a-f0-9-]{36}$/.test(id)||!Number.isSafeInteger(count)||count<0)throw Error();const peer=peers.get(id);const userComplete=count===0||sourceComplete&&peer?.connections===count;if(!userComplete)complete=false;const ips=count>0?(peer?.ips||[]).filter(p=>!exclude(p.ip)):[];users.push({userId:id,ips,online:count>0,complete:userComplete});}onlineComplete=true;
    }
    return{stream,complete,onlineComplete,users:users.filter(u=>ids.has(u.userId))};
   }catch{return{stream,complete:false,users:[]};}
  }));
  // Diagnostics never hold up IP admission or snapshot publication.
  if(transport&&!stopped)void transport.tick(config,status,lines,journal,gateway.udpEndpoints);
   gateway?.synchronizeHy2(lines.filter(l=>l.stream.startsWith('hy2.')));
   gateway?.synchronizeTCP?.(tcpSnapshots,at);
  // The core tracks the gateway's internal return legs too. Only the external
  // gateway-side source belongs to the user; merge that source once.
  mergeGatewaySources(lines,gateway?.sources()||[]);
  const snapshot={version:1,at,lines};store.set('online-ip-local',store.seal(JSON.stringify(snapshot)));store.set('online-ip-leases',gateway?.activeLeases()||[]);
  const fingerprint=JSON.stringify(lines.map(l=>[l.stream,l.complete,l.users.map(u=>[u.userId,u.online,u.complete,u.ips.map(p=>p.ip).sort()]).sort()]));if(fingerprint!==last){last=fingerprint;onChange(snapshot);}return snapshot;
 }finally{busy=false;}}
 return{tick,close(){stopped=true;transport?.close();}};
}
