import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {lstatSync,readFileSync} from 'node:fs';
import {uptime as hostUptime} from 'node:os';
import {join,resolve} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {component,componentValue,layout} from './component.mjs';
import {validateRelay} from './core-config.mjs';
import {lineIds} from './line-permissions.mjs';
import {readFuse,tripped} from './safety-fuses.mjs';
import {decrypt} from './security.mjs';

const delay=600_000, expires=900_000, cooldown=7_200_000;
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const tokenOk=value=>typeof value==='string'&&uuid.test(value);
const validTime=n=>Number.isSafeInteger(n)&&n>=0;
const validStamp=s=>validTime(s?.at)&&validTime(s?.up)&&typeof s?.boot==='string'&&s.boot.length>0;
const authorized=new Set(['watch-arm','watch-reboot']);
const busy=new Set();
function requireSafe(ok,message='线路巡检安全检查未通过，操作已取消'){
 if(!ok)throw new Error(message);
}
const revision=path=>{
 const file=lstatSync(path,{bigint:true,throwIfNoEntry:false});
 if(!file)return null;
 requireSafe(file.isFile());
 return [file.dev,file.ino,file.size,file.mtimeNs,file.ctimeNs].join('/');
};

// The worker can ask for only one of four fixed operations. Do not accept paths,
// unit names, deadlines or a caller-supplied copy of the system configuration.
function checkArgs(action,data){
 requireSafe(component==='node'&&data&&typeof data==='object'&&!Array.isArray(data)&&lineIds.includes(data.stream));
 const keys=authorized.has(action)?['stream','token']:['stream'];
 requireSafe(Object.keys(data).length===keys.length&&keys.every(k=>Object.hasOwn(data,k)));
 if(authorized.has(action))requireSafe(tokenOk(data.token));
 else requireSafe(['watch-auth','watch-restart'].includes(action));
}
function configMatch(relay,stream,profile){
 const [protocol,exit]=stream.split('.'),port=relay.ports[protocol][exit];
 const device=exit==='att'?relay.wireguardInterface:relay.physicalInterface;
 if(protocol==='hy2'){
  requireSafe(profile.listen==='0.0.0.0:'+port&&profile.outbounds?.[0]?.direct?.bindDevice===device);
 }else{
  const inbound=profile.inbounds?.find(i=>i.tag==='proxy');
  requireSafe(inbound?.protocol===protocol&&inbound.port===port&&inbound.listen==='0.0.0.0'&&
   profile.outbounds?.[0]?.streamSettings?.sockopt?.interface===device);
 }
}

// Re-read the application's maintenance switch at the last possible point.
// Only deployed nodes have this directory. Isolated tests can supply a fixture.
function checkRuntime(directory,stream,relay,host){
 if(!directory)return null;
 const db=new DatabaseSync(join(directory,'panel.sqlite'),{readOnly:true});
 let key;
 try{
  db.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON');
  const fields=Object.fromEntries(db.prepare(`SELECT key,value FROM config WHERE key IN
   ('runtime','settings','relay-config','line-stop-generation','service-action-generation','agent-binding',
   'next-disconnected','next-local-stopped','next-disconnect-pending')`).all()
   .map(({key,value})=>[key,JSON.parse(value)]));
  const {settings,runtime}=fields;
  requireSafe(!fields['next-disconnected']&&!fields['next-local-stopped']&&!fields['next-disconnect-pending']&&
   runtime&&!runtime.maintenance&&!runtime.emergencyStop&&settings?.role==='relay'&&
   settings.autoRepair===true&&(!host||settings.autoStart===true));
  key=readFileSync(join(directory,'master.key'));
  const saved=JSON.parse(decrypt(fields['relay-config'],key)),[protocol,exit]=stream.split('.');
  requireSafe(saved.ports?.[protocol]?.[exit]===relay.ports[protocol][exit]&&saved.domain===relay.domain&&
   saved.physicalInterface===relay.physicalInterface&&saved.wireguardInterface===relay.wireguardInterface&&
   (!saved.enabledProtocols||saved.enabledProtocols.includes(protocol))&&(exit!=='att'||saved.attEnabled!==false));
  // Stop intent is written to SQLite before the stop reaches the root socket.
  return JSON.stringify([fields['line-stop-generation']?.[stream],fields['service-action-generation'],fields['agent-binding']?.controllerId]);
 }finally{key?.fill(0);db.close();}
}

export function createLineWatchDriver({directory,dataDirectory,state,trustedDirectory,maintenanceState,status,unitFor,
 guardStatus,networkStatus,call,atomicWrite,clock,boot,uptime=clock===Date.now?()=>Math.floor(hostUptime()*1000):clock}){
 const path=resolve(directory,'line-watch-authority.json'),system=join(directory,'system.json');
 const lock=join(directory,'maintenance.lock'),changing=join(directory,'port-change.json');
 const save=value=>atomicWrite(path,JSON.stringify(value),0o600);
 async function ledger(){
  if(!revision(path))return {v:1,leases:{},seen:[],last:null};
  const value=JSON.parse(await readFile(path,'utf8'));
  requireSafe(value?.v===1&&value.leases&&typeof value.leases==='object'&&!Array.isArray(value.leases)&&
   Object.entries(value.leases).every(([stream,item])=>lineIds.includes(stream)&&validStamp(item)&&tokenOk(item.token))&&
   Array.isArray(value.seen)&&value.seen.every(tokenOk)&&(value.last===null||validStamp(value.last)));
  return value;
 }
 function time(id){
  const result={at:clock(),up:uptime(),boot:id};
  requireSafe(validStamp(result));return result;
 }
 function elapsed(when,now){
  // A wall-clock adjustment cannot shorten the same-boot waiting period.
  return [now.at-when.at,now.up-(when.boot===now.boot?when.up:0)];
 }
 function validLease(lease,now){
  requireSafe(lease.boot===now.boot&&elapsed(lease,now).every(n=>n>=delay&&n<=expires),'重启授权未到期或已经失效');
 }
 async function inspect(action,stream){
  const [protocol,exit]=stream.split('.'),att=exit==='att',host=authorized.has(action);
  const file=join(directory,stream+'.json'),generation=readFuse(directory,'automation');
  const initial=revision(system),profile=revision(file);
  const safe=()=>{
   requireSafe(!revision(lock)&&!revision(changing)&&!!initial&&!!profile&&revision(system)===initial&&revision(file)===profile);
   if(host&&directory===layout.etc)requireSafe(!revision('/etc/llhh-controller/maintenance.lock'));
   requireSafe(!tripped(directory,'emergency')&&!tripped(directory,stream)&&(!att||!tripped(directory,'network'))&&
    readFuse(directory,'automation')===generation,'已有停止操作，已取消自动处理');
  };
  safe();
  const current=await state(),relay=validateRelay(current.relay);
  requireSafe(current.role==='relay'&&current.configured!==false&&!current.emergencyStop&&!current.maintenance&&
   current.desired?.[stream]===true&&!current.protectiveStops?.[stream]&&current.autoRepair===true&&
   (!host||current.autoStart===true)&&(!relay.enabledProtocols||relay.enabledProtocols.includes(protocol))&&
   !!relay.ports[protocol]&&(!att||relay.attEnabled!==false));
  if(action==='watch-auth')requireSafe(protocol==='hy2'&&relay.authServices);
  const runtime=checkRuntime(dataDirectory,stream,relay,host);
  const jobs=await maintenanceState();
  requireSafe(!Object.values(jobs).some(job=>['pending','running'].includes(job?.state)));
  const raw=await readFile(file,'utf8');
  configMatch(relay,stream,JSON.parse(raw));
  if(action==='watch-restart'){
   const live=await status(stream);
   requireSafe(live.active&&live.pid>0&&live.substate==='running','线路核心未运行，已取消自动重启');
  }
  if(host)await call('systemctl',['is-enabled','--quiet',unitFor(stream)]);
  if(att){
   const n=current.network,peer=n?.peers?.[0];
   requireSafe(current.networkDesired===true&&n?.role==='relay'&&n.wireguardInterface===relay.wireguardInterface&&
    n.physicalInterface===relay.physicalInterface&&n.uids?.includes(relay.uids[stream])&&peer&&
    peer.publicKey===relay.endpointPublicKey&&peer.endpointIPv4===relay.endpointIPv4&&peer.endpointPort===relay.endpointPort);
   const network=await networkStatus();
   requireSafe(network.configured&&network.up&&network.protected===true&&network.role==='relay');
  }
  requireSafe(await guardStatus());
  const checked=()=>{requireSafe(checkRuntime(dataDirectory,stream,relay,host)===runtime);safe();};
  const signature=createHash('sha256').update(raw).update(JSON.stringify([
   stream,relay,att?current.network:null,generation,current.watchStops?.[stream],current.watchPolicy,runtime
  ])).digest('hex');
  return {checked,signature};
 }
 async function execute(action,{stream,token}){
  await trustedDirectory();
  const host=authorized.has(action);
  const book=host?await ledger():null;
  const lease=book?.leases[stream];
  if(action==='watch-reboot')requireSafe(lease?.token===token,'重启授权已撤销或已使用');
  if(action==='watch-arm')requireSafe(!book.seen.includes(token)&&!Object.values(book.leases).some(item=>item.token===token),'请勿重复提交重启授权');
  const {checked,signature}=await inspect(action,stream);
  if(!host){
   checked();
   if(action==='watch-auth'){
    await call('systemctl',['restart',componentValue('vps-panel-auth.service')]);
   }else{
    // Unlike stop()+start(), try-restart cannot start an inactive unit,
    // clear a stop fuse, open a firewall port or change desired state.
    try{await call('systemctl',['try-restart',unitFor(stream)]);}
    finally{
     if(tripped(directory,stream)||tripped(directory,'emergency')||stream.endsWith('.att')&&tripped(directory,'network'))
      await call('systemctl',['stop',unitFor(stream)]);
    }
    requireSafe((await status(stream)).active,'线路核心未恢复运行');
   }
   checked();
   return {repaired:true};
  }
  const id=await boot(),now=time(id);
  if(book.last)requireSafe(elapsed(book.last,now).every(n=>n>=cooldown),'本机自动重启冷却中');
  checked();
  if(action==='watch-arm'){
   book.leases[stream]={...now,token,signature};
   book.seen=[...book.seen.slice(-63),token];
   await save(book);
   checked();
   return {armed:true};
  }
  requireSafe(lease.signature===signature,'线路配置或停止记录已变更');
  validLease(lease,now);
  // Persist before dispatch. A timeout or process death after handing the
  // request to systemd must never allow a second reboot on another line.
  await save({...book,leases:{},last:now});
  checked();
  validLease(lease,time(id));
  await call('systemctl',['reboot','--no-block']);
  return {accepted:true};
 }
 return async(action,data)=>{
  checkArgs(action,data);
  // The agent serializes non-emergency commands. Keep direct callers and test
  // instances in this process under the same exclusion as well.
  requireSafe(!busy.has(path),'另一项自动处理仍在执行');
  busy.add(path);
  try{return await execute(action,data);}finally{busy.delete(path);}
 };
}
