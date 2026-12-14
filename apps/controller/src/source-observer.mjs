import {createHmac,randomBytes} from 'node:crypto';

// Only complete, distinct samples mature alerts. Subscription hints never authorize access.
const trial=15000, windowMs=60000, sustained=120000, retention=86400000;
const maxSources=128,maxHints=32;
export function createSourceObserver(clock){
 const key=randomBytes(32),accounts=new Map(),hints=new Map();
 function hint(id,value){
  if(typeof value!=='string'||!/^[-a-zA-Z0-9_.:]{8,128}$/.test(value))return;
  const tag=createHmac('sha256',key).update(id).update('\0').update(value).digest('hex');
  const tags=hints.get(id)??new Map();
  tags.delete(tag);
  if(tags.size>=maxHints)tags.delete(tags.keys().next().value);
  tags.set(tag,clock());
  hints.set(id,tags);
 }
 function trim(id,at){
  const tags=hints.get(id);
  if(!tags)return;
  for(const [tag,t] of tags)if(t>at||at-t>=retention)tags.delete(tag);
  if(!tags.size)hints.delete(id);
 }
 function forget(id){accounts.delete(id);hints.delete(id);}
 function sample(id,value){
  const at=clock();
  trim(id,at);
  if(value.state!=='known'||!value.threshold||value.count>maxSources){
   accounts.delete(id);
   return;
  }
  let a=accounts.get(id);
  if(!a||a.threshold!==value.threshold||at<a.at||at-a.at>trial){
   a={at,threshold:value.threshold,live:new Map(),history:new Map(),short:[],swaps:[],warned:false};
   accounts.set(id,a);
  }
  a.at=at;
  a.short=a.short.filter(t=>at-t<windowMs);
  a.swaps=a.swaps.filter(t=>at-t<windowMs);
  const next=new Map(),added=[];
  for(const {ip,sampledAt} of value.ips){
   const old=a.live.get(ip);
   if(old&&sampledAt-old.last<=trial){
    // A timer tick or an older report cannot extend evidence of activity.
    old.last=Math.max(old.last,sampledAt);
    next.set(ip,old);
    continue;
   }
   const starts=(a.history.get(ip)??[]).filter(t=>at-t<windowMs);
   starts.push(at);
   a.history.delete(ip);
   if(a.history.size>=maxSources)a.history.delete(a.history.keys().next().value);
   a.history.set(ip,starts.slice(-3));
   const row={first:sampledAt,last:sampledAt,arrival:at,repeated:starts.length>=3};
   next.set(ip,row);
   added.push(row);
  }
  const departed=[];
  for(const [ip,row] of a.live)if(!next.has(ip)){
   if(row.last-row.first<trial&&!row.repeated)a.short.push(at);
   else departed.push(row);
  }
  // A single replacement, including a brief overlap, is only a possible handover.
  if(departed.length===1){
   a.leftAt=undefined;
   const candidates=[...next.values()].filter(r=>at-r.arrival<=trial&&r.last-r.first<trial&&!r.repeated&&!r.matched);
   if(candidates.length===1){candidates[0].matched=true;a.swaps.push(at);}
   else if(!added.length&&!candidates.length)a.leftAt=at;
  }else if(departed.length>1)a.leftAt=undefined;
  if(added.length&&a.leftAt!==undefined){
   if(added.length===1&&at-a.leftAt<=trial&&!added[0].matched){
    added[0].matched=true;a.swaps.push(at);
   }
   a.leftAt=undefined;
  }
  a.live=next;
  for(const [ip,times] of a.history)if(at-times.at(-1)>=windowMs)a.history.delete(ip);
  const rows=[...next.values()];
  const long=rows.filter(r=>r.last-r.first>=sustained).length;
  a.risk=long>=Math.max(2,value.threshold);
  if(!a.risk)a.warned=false;
  if(!next.size&&!a.history.size&&!a.short.length&&!a.swaps.length)accounts.delete(id);
  if(a.risk&&!a.warned){a.warned=true;return long;}
 }
 function details(id,value){
  const at=clock(),a=accounts.get(id);
  trim(id,at);
  const result={hints:hints.get(id)?.size??0,status:'pending'};
  if(!value.threshold)return {...result,status:'disabled'};
  if(value.count>maxSources)return {...result,status:'overflow'};
  if(value.state==='known'&&!a&&!value.count)return {...result,status:'steady',stable:0,short:0,swaps:0,repeated:0};
  if(value.state!=='known'||!a||at<a.at||at-a.at>trial||a.threshold!==value.threshold||
     a.live.size!==value.ips.length||value.ips.some(r=>!a.live.has(r.ip)))return result;
  const rows=[...a.live.values()];
  const stable=rows.filter(r=>r.last-r.first>=trial||r.repeated).length;
  const swaps=a.swaps.filter(t=>at-t<windowMs).length,short=a.short.filter(t=>at-t<windowMs).length;
  return {...result,status:a.risk?'review':swaps?'handover':stable<rows.length?'observing':short?'brief':'steady',
   stable,short,swaps,repeated:rows.filter(r=>r.repeated).length};
 }
 function prune(ids){
  for(const map of [accounts,hints])for(const id of map.keys())if(!ids.has(id))map.delete(id);
 }
 function eligibleAt(id,ip){
  const row=accounts.get(id)?.live.get(ip);
  return row?(row.repeated?row.first:row.first+trial):Infinity;
 }
 return {hint,forget,sample,details,prune,eligibleAt};
}
