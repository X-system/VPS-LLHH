import {totalmem} from 'node:os';
import {readFileSync} from 'node:fs';

// Use a stable capacity, not free memory (which includes reclaimable caches).
// A VPS loses some of its advertised RAM to the kernel at boot.
const MiB=1024**2;
export function memoryBudget(host,limit=0){
 const bytes=Number.isFinite(limit)&&limit>0?Math.min(host,limit):host;
 const mib=Math.floor(bytes/MiB);
 const tier=mib>=832?960:mib>=640?768:512;
 return Object.freeze({mib,tier,probes:tier===512?2:tier===768?3:4,
  cacheKiB:tier===512?768:tier===768?1536:Math.min(8192,Math.max(2048,mib*2))});
}
function linuxLimit(){
 if(process.platform!=='linux')return 0;
 // Combine the visible mount limit with libuv’s process-specific limit.
 for(const file of ['/sys/fs/cgroup/memory.max','/sys/fs/cgroup/memory/memory.limit_in_bytes']){
  try{
   const n=Number(readFileSync(file,'utf8').trim());
   if(n>0)return n;
  }catch{}
 }
 return 0;
}
const limits=[linuxLimit(),process.constrainedMemory()].filter(n=>n>0);
export const resources=memoryBudget(totalmem(),Math.min(...limits));

// Share slots across billing and address collection in the worker. Do not
// delay authentication, forwarding or emergency actions behind these jobs.
export function queryQueue(limit){
 let active=0;
 const billing=[],background=[];
 return async function run(task,priority=false){
  if(active>=limit)await new Promise(resolve=>(priority?billing:background).push(resolve));
  else active++;
  try{return await task();}
  finally{
   const next=billing.shift()??background.shift();
   if(next)next();else active--;
  }
 };
}
export const querySlot=queryQueue(resources.tier===512?2:resources.probes+2);
