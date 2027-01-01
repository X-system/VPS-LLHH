import {lineIds} from '../../../src/line-permissions.mjs';
import {probePublicEntry,validPublicEntry} from '../../../src/line-watch-probe.mjs';
import {identifier} from './protocol.mjs';

const interval=180000,freshFor=120000,limit=6;
const key=(id,stream)=>id+':'+stream;
const fresh=(at,now,ttl=freshFor)=>Number.isSafeInteger(at)&&at<=now&&now-at<=ttl;
const active=line=>!line.paused&&!line.stopReason&&['available','unavailable'].includes(line.state);
const same=(entry,line)=>line.id===entry.stream&&line.port===entry.port&&line.host===entry.domain;
const stopping=control=>control?.effectivePaused||control?.desiredPaused;
const udp=stream=>stream.startsWith('hy2.');

// A controller-approved domain has already been checked against the registered
// address during configuration. Neither DNS nor a host supplied by a report
// decides where a probe connects. The transport source is observed only after
// successful signature verification, never via forwarding headers.
export function createPublicWatch({store,enabled=false,probe=probePublicEntry}){
 const sources=new Map(),entries=new Map();
 let closed=enabled!==true||!!process.env.NODE_TEST_CONTEXT&&probe===probePublicEntry;
 let running=0;
 function drop(item){
  entries.delete(item.key);
  item.controller.abort();
 }
 function observe(id,address){
  if(closed||!identifier(id)||typeof address!=='string')return;
  address=address.replace(/^::ffff:/i,'');
  const previous=sources.get(id);
  if(previous&&previous.address!==address)for(const item of entries.values())if(item.id===id)drop(item);
  sources.set(id,{address,at:store.clock()});
 }
 function collect(node,registration,now,controls,seen){
  const {id}=node,source=sources.get(id),ip=registration?.ipv4;
  if(!source||!fresh(source.at,now)||!node.online||node.awaitingEnrollment||node.role!=='relay'||
   registration?.role!=='relay'||!registration.online||stopping(controls[id]))return;
  const local=['127.0.0.1','::1'].includes(source.address)&&ip===store.get('online-ip-controller-address');
  if(source.address!==ip&&!local)return;
  const info=store.get('next-info-'+id),job=store.get('next-job-'+id);
  if(info?.publicIPv4!==ip||job?.state==='running'||job?.state==='queued')return;
  const config=store.get('next-configured-'+id)??(job?.state==='succeeded'&&!job.renewOnly?job:null);
  if(!Array.isArray(config?.protocols)||!Array.isArray(node.lines)||node.lines.length>lineIds.length)return;
  for(const line of node.lines){
   const stream=line.id;
   if(!lineIds.includes(stream)||!active(line)||node.lineWatch?.[stream]?.phase==='paused'||
    node.lines.some(other=>other!==line&&(other.id===stream||other.port===line.port&&udp(other.id)===udp(stream))))continue;
   const [protocol,exit]=stream.split('.');
   if(!config.protocols.includes(protocol)||exit==='att'&&(!config.exitNodeId||stopping(controls[config.exitNodeId])))continue;
   if(line.host!==config.domain&&!(protocol==='vmess'&&line.host===ip))continue;
   const target={stream,port:line.port,address:ip,domain:line.host};
   if(!validPublicEntry(target))continue;
   const k=key(id,stream);
   seen.add(k);
   let item=entries.get(k);
   if(item&&(!same(item,line)||item.address!==ip||item.result&&now<item.result.at)){
    drop(item);item=null;
   }
   if(!item){
    item={...target,id,key:k,due:now,controller:new AbortController()};
    entries.set(k,item);
   }
   // One extra sample as the line enters each pre-reboot phase and one
   // near its deadline. Never skip the 30/60 s retry spacing or probe on
   // every heartbeat of a ten-minute countdown.
   const watch=node.lineWatch?.[stream],phase=watch?.phase;
   if(['waiting','scheduled','verifying'].includes(phase)){
    const near=Number.isSafeInteger(watch.nextAt)&&watch.nextAt-now<=25000;
    const token=phase+(near?'-due':'');
    if(item.phase!==token&&item.result&&now-item.result.at>=10000&&
     (!item.result.attempt||item.result.attempt>=4))item.due=now;
    item.phase=token;
   }else item.phase=null;
  }
 }
 function pump(){
  if(closed||running>=limit)return;
  const now=store.clock();
  for(const item of entries.values()){
   if(running>=limit)break;
   if(item.busy||item.due>now||!fresh(sources.get(item.id)?.at,now))continue;
   item.busy=true;running++;
   void run(item).finally(()=>{running--;item.busy=false;pump();});
  }
 }
 async function run(item){
  const {address,port,domain,stream,controller}=item;
  let ok=null,timeout=false;
  try{
   const value=await probe({address,port,domain,stream,signal:controller.signal});
   if(typeof value==='boolean')ok=value;
   else if(value?.ok===false&&value.timeout===true){ok=false;timeout=true;}
  }catch{/* Inconclusive, including resource errors on the controller. */}
  if(closed||entries.get(item.key)!==item)return;
  const at=store.clock(),attempt=ok===false?Math.min(100,(item.result?.attempt||0)+1):0;
  item.result={ok,at,attempt,...(timeout?{timeout:true}:{})};
  item.due=at+([interval,0,30000,60000][attempt]??interval);
 }
 function tick(nodes,registered){
  if(closed)return;
  const now=store.clock(),seen=new Set(),controls=store.get('next-service-controls')||{};
  const registry=new Map(registered.map(n=>[n.id,n]));
  for(const [id,source] of sources)if(!registry.has(id)||!fresh(source.at,now))sources.delete(id);
  for(const node of nodes)collect(node,registry.get(node.id),now,controls,seen);
  for(const item of entries.values())if(!seen.has(item.key))drop(item);
  pump();
 }
 function report(id,lines){
  const result={};
  if(closed||!fresh(sources.get(id)?.at,store.clock()))return result;
  for(const stream of lineIds){
   const item=entries.get(key(id,stream));
   if(!item?.result||!fresh(item.result.at,store.clock(),interval+15000))continue;
   if(lines&&!lines.some(line=>active(line)&&same(item,line)))continue;
   result[stream]={...item.result};
  }
  return result;
 }
 function close(){closed=true;sources.clear();for(const item of entries.values())drop(item);}
 return {observe,tick,report,close};
}
