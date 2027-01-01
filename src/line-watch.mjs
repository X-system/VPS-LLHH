import {randomUUID,createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {lineIds} from './line-permissions.mjs';
import {readSecret} from './deployment.mjs';
import {probeLine} from './line-watch-probe.mjs';
import {retryAgentBusy} from './agent-client.mjs';

const minute=60_000, interval=3*minute, stablePeriod=120*minute, key='next-line-watch';
const bootId=async()=>{const id=(await readFile('/proc/sys/kernel/random/boot_id','utf8')).trim();
 return /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id)?id:null;};
const repairPlan={
 guard:['guard','repair-guard'],tunnel:['network','repair-network'],core:['profile','repair-profile'],
 listener:['restart','watch-restart'],meter:['restart','watch-restart'],auth:['auth','watch-auth'],gateway:['gateway','gateway-listen']
};
const locked=l=>l?.locked||['retry','repair','waiting','scheduled','rebooting','verifying'].includes(l?.phase);
const newLine=()=>({phase:'unknown',attempt:0,nextAt:0});
const rolling=l=>['waiting','scheduled','rebooting','verifying'].includes(l.phase);

// The outbox and current incident advance in a single SQLite record. An
// interrupted process can check the outcome of a command, never reissue it.
export function createLineWatch({store,request,probe=probeLine,readBootId=bootId,
 repairGateway,readConfig=()=>readSecret(store,'relay-config')}){
 const state=store.get(key)||{lines:{},events:[]};
 let running,closed=false,external;
 const now=()=>store.clock(),save=()=>store.set(key,state);
 const off=()=>closed||store.get('next-disconnected')||store.get('next-local-stopped')||store.get('next-disconnect-pending')||store.get('settings')?.role!=='relay';
 const muted=system=>{
  const rt=store.get('runtime');
  return off()||rt?.maintenance||rt?.emergencyStop||system.emergencyStop||system.autoRepair!==true||
   Object.values(system.maintenance||{}).some(j=>['running','pending'].includes(j?.state));
 };
 const allowed=(system,s,c)=>c&&!muted(system)&&system.desired?.[s]===true&&!system.protectiveStops?.some(f=>f.stream===s)&&
  (!c.enabledProtocols||c.enabledProtocols.includes(s.split('.')[0]))&&(!s.endsWith('.att')||c.attEnabled!==false&&system.networkDesired===true);
 const snapshot=(s,c)=>createHash('sha256').update(JSON.stringify([store.get('agent-binding')?.controllerId,c.domain,c.ports?.[s.split('.')[0]]?.[s.split('.')[1]],c.endpointPublicKey])).digest('hex');
 function emit(s,l,type){
  const id=randomUUID();
  state.events.push({id,stream:s,type,at:now(),reason:l.reason,action:l.action});
  if(state.events.length>256)state.events.shift();
  return id;
 }
 function report(){
  const lines={};
  for(const [s,l] of Object.entries(state.lines)){
   const {phase,checkedAt,nextAt,reason,action,stableSince,incidentAt,attempt,deadline,publicAt,publicOk}=l;
   lines[s]={phase,checkedAt,nextAt:phase==='waiting'?deadline:nextAt,reason,action,stableSince,incidentAt,attempt,publicAt,publicOk};
  }
  return {lines,events:state.events.slice(0,16)};
 }
 function acknowledge(sent,reply){
  if(reply?.lineWatchPublic&&typeof reply.lineWatchPublic==='object')external=reply.lineWatchPublic;
  const ids=reply?.lineWatchAcks;
  if(!Array.isArray(sent)||!Array.isArray(ids)||ids.length>16)return;
  const accepted=new Set(sent.filter(e=>ids.includes(e.id)).map(e=>e.id));
  if(!accepted.size)return;
  state.events=state.events.filter(e=>!accepted.has(e.id));
  for(const l of Object.values(state.lines))if(l.phase==='scheduled'&&accepted.has(l.notice)){
   l.permit=Array.isArray(reply.lineWatchPermits)&&reply.lineWatchPermits.includes(l.notice)?now():0;
   l.nextAt=now();
  }
  save();
 }
 function pause(s,l){
  if(closed||l.phase==='paused'&&!l.stableSince)return;
  if(l.notice)state.events=state.events.filter(e=>e.id!==l.notice);
  state.lines[s]={...newLine(),phase:'paused',reason:'paused',checkedAt:now(),locked:!!l.locked||l.phase==='rebooting'||l.phase==='verifying'};
  save();
 }
 function manual(s,l){
  if(!l.locked){
   l.action='manual';emit(s,l,'failed');
  }
  if(l.notice)state.events=state.events.filter(e=>e.id!==l.notice);
  Object.assign(l,{phase:'manual',locked:true,stableSince:null,nextAt:now()+interval,notice:null,token:null});
 }
 function success(s,l,last){
  if(l.locked){
   if(!l.stableSince||now()-last>interval+30_000||now()<last){
    if(l.phase!=='stabilizing')emit(s,l,'recovered');
    l.stableSince=now();
   }
   if(now()-l.stableSince<stablePeriod){
    l.phase='stabilizing';l.nextAt=Math.min(l.stableSince+stablePeriod,now()+interval);return;
   }
   emit(s,l,'rearmed');
  }else if(l.incidentAt)emit(s,l,'recovered');
  if(l.notice)state.events=state.events.filter(e=>e.id!==l.notice);
  state.lines[s]={phase:'healthy',checkedAt:now(),nextAt:now()+interval,reason:'ok',attempt:0,signature:l.signature,publicRequired:l.publicRequired,publicAt:l.publicAt,publicOk:l.publicOk};
 }
 const boot=async()=>{try{return await readBootId();}catch{return null;}};
 async function fresh(s,l){
  const system=await request('status'),config=readConfig();
  if(!allowed(system,s,config)||l.signature!==snapshot(s,config)){pause(s,l);return;}
  return {system,config};
 }
 async function inspect(s,l,context){
  let sample;
  try{sample=await probe({store,request,stream:s,...context});}catch{}
  const last=l.checkedAt;
  l.checkedAt=now();l.reason=sample?.reason||'unknown';
  const entry=external?.[s],recent=Number.isSafeInteger(entry?.at)&&now()-entry.at>=-30_000&&now()-entry.at<=interval+30_000;
  l.publicAt=recent?entry.at:null;l.publicOk=recent&&typeof entry.ok==='boolean'?entry.ok:null;
  if(sample?.reason==='paused'||!allowed(context.system,s,context.config)){pause(s,l);return;}
  if(entry)l.publicRequired=true;
  if(sample?.ok===true&&(entry||l.publicRequired)){
   if(l.publicOk===false){
    // A fault seen from the controller alone may be on its own network.
    // Never restart a healthy VPS on the strength of that observation.
    l.reason='public';l.publicRequired=true;l.retryReason='public';
    if(!l.locked&&!l.incidentAt){l.incidentAt=now();emit(s,l,'down');}
    if(l.locked||entry.attempt>=4||rolling(l))manual(s,l);
    else Object.assign(l,{phase:'retry',attempt:entry.attempt||1,nextAt:now()+5000});
    return;
   }
   if(l.publicOk!==true||l.bootChangedAt&&entry.at<l.bootChangedAt)sample=null;
  }
  if(sample?.ok===true){success(s,l,last);return;}
  if(sample?.ok!==false){
   if(l.reason==='ok')l.reason='unknown';
   l.stableSince=null;
   if(l.locked){l.phase='manual';l.nextAt=now()+interval;}
   else if(l.phase==='scheduled'||l.phase==='waiting'&&now()>=l.deadline||l.phase==='verifying'&&now()-l.bootChangedAt>=4*minute||
    l.phase==='repair'&&now()-l.repairAt>=minute)manual(s,l);
   else{
    if(!rolling(l)&&l.phase!=='repair'){l.phase='unknown';l.attempt=0;}
    l.nextAt=now()+15_000;
   }
   return;
  }
  if(l.locked){manual(s,l);return;}
  return true;
 }
 async function repair(s,l,context){
  const plan=repairPlan[l.reason];
  if(!plan||l.reason==='gateway'&&!repairGateway){manual(s,l);return;}
  Object.assign(l,{phase:'repair',action:plan[0],repairAt:now(),nextAt:now()+10_000,original:l.reason});
  save();
  try{
   if(muted(context.system)){pause(s,l);return;}
   if(l.reason==='gateway')await repairGateway();
   else await retryAgentBusy(()=>request(plan[1],plan[0]==='guard'||plan[0]==='network'?{}:{stream:s}));
  }catch{/* A failed operation must also be rechecked. */}
  if(closed)return;
  const latest=await fresh(s,l);
  if(latest&&await inspect(s,l,latest))await arm(s,l);
 }
 async function arm(s,l){
  if(!repairPlan[l.reason]||l.reason!==l.original||off()||(state.lastReboot&&now()-state.lastReboot<stablePeriod)){manual(s,l);return;}
  const token=randomUUID(),id=await boot();
  if(!id||off()){manual(s,l);return;}
  let ticket;
  try{ticket=await request('watch-arm',{stream:s,token});}catch{}
  if(!ticket?.armed){manual(s,l);return;}
  Object.assign(l,{phase:'waiting',token,boot:id,deadline:now()+10*minute,nextAt:now()+interval});
  emit(s,l,'rebootPending');
 }
 async function reboot(s,l){
  // A signed receipt must be for this request, fresh, and not superseded by
  // a stop. Fail closed on older controllers, clock jumps or missing receipts.
  if(!l.permit||l.permit<l.scheduledAt||now()<l.permit||now()-l.permit>30_000||
   now()-l.scheduledAt>minute||await boot()!==l.boot||off()){manual(s,l);return;}
  const token=l.token;
  const group=Object.entries(state.lines).filter(([,v])=>['waiting','scheduled'].includes(v.phase));
  state.lastReboot=now();
  for(const [,v] of group)Object.assign(v,{phase:'rebooting',action:'reboot',requestedAt:now(),nextAt:now()+5000,token:null});
  save();
  try{
   const result=await request('watch-reboot',{stream:s,token});
   if(!result?.accepted)for(const [name,v] of group)manual(name,v);
  }catch{/* The socket can close during shutdown. Check boot_id before deciding. */}
 }
 async function check(s,l,context){
  if(l.phase==='rebooting'){
   const id=await boot();
   if(!id||id===l.boot){
    if(now()-l.requestedAt>=10*minute)manual(s,l);
    else l.nextAt=now()+5000;
    return;
   }
   Object.assign(l,{phase:'verifying',checkedAt:now(),bootChangedAt:now(),nextAt:now()+60_000});
   emit(s,l,'rebooted');return;
  }
  if(l.phase==='scheduled'&&l.permit===undefined&&now()-l.scheduledAt<minute){l.nextAt=now()+3000;return;}
  if(!await inspect(s,l,context))return;
  if(l.phase==='verifying'){manual(s,l);return;}
  if(l.phase==='repair'){await arm(s,l);return;}
  if(l.phase==='waiting'||l.phase==='scheduled'){
   if(l.original!==l.reason||now()>l.deadline+minute||l.boot!==await boot()){manual(s,l);return;}
   if(l.phase==='scheduled'){await reboot(s,l);return;}
   if(now()<l.deadline){l.nextAt=Math.min(now()+interval,l.deadline);return;}
   if(Object.values(state.lines).some(other=>other.phase==='scheduled'||other.phase==='rebooting')){
    l.nextAt=now()+5000;return;
   }
   Object.assign(l,{phase:'scheduled',scheduledAt:now(),nextAt:now()+3000});
   l.notice=emit(s,l,'rebooting');return;
  }
  if(!l.incidentAt){l.incidentAt=now();emit(s,l,'down');}
  // Do not use the controller's retry count as evidence of local failures.
  if(l.retryReason!==l.reason)l.attempt=0;
  l.retryReason=l.reason;
  l.phase='retry';l.attempt=(l.attempt||0)+1;
  if(l.attempt===1){
   l.nextAt=now();save();
   context=await fresh(s,l);
   if(!context||!await inspect(s,l,context))return;
   l.attempt=2;
  }
  if(l.attempt<4){l.nextAt=now()+(l.attempt===2?30_000:minute);return;}
  await repair(s,l,context);
 }
 async function run(system){
  if(off())return;
  const config=readConfig();
  if(!config&&!Object.keys(state.lines).length)return;
  // Serial probing bounds socket count, memory, and mutating agent requests.
  for(const s of lineIds){
   let l=state.lines[s];
   if(closed)return;
   if(!allowed(system,s,config)){if(l)pause(s,l);continue;}
   const signature=snapshot(s,config);
   if(!l||l.phase==='paused'||l.signature!==signature){
    if(l?.notice)state.events=state.events.filter(e=>e.id!==l.notice);
    l=state.lines[s]={...newLine(),signature,locked:!!l?.locked};
   }
   const observed=external?.[s];
   const newlyFailed=observed?.ok===false&&observed.at>0&&observed.at!==l.publicAt&&
    now()-observed.at<=interval+30_000&&['healthy','unknown','stabilizing'].includes(l.phase);
   const localFault=l.phase==='healthy'&&(system.profiles?.[s]?.active===false||system.guardPresent===false||
    s.endsWith('.att')&&(system.network?.up===false||system.network?.protected===false));
   if(!localFault&&!newlyFailed&&l.nextAt>now()&&l.checkedAt<=now())continue;
   try{
    const context=l.incidentAt||l.locked?await fresh(s,l):{system,config};
    if(context)await check(s,l,context);
   }catch{
    l.nextAt=now()+15_000;l.stableSince=null;
    if(l.phase==='scheduled'||l.phase==='waiting'&&now()>=l.deadline)manual(s,l);
   }
   save();
  }
 }
 function tick(system){
  if(!closed&&!running)running=run(system).catch(()=>{}).finally(()=>{running=null;});
  return running;
 }
 return {report,acknowledge,tick,blocked:s=>!!locked(state.lines[s]),async close(){closed=true;await running;}};
}
