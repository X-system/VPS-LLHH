import {randomUUID} from 'node:crypto';
import {HttpError} from './validation.mjs';
import {serviceAction} from './deployment.mjs';
import {retryAgentBusy} from './agent-client.mjs';

const streams=new Set(['vmess.att','vmess.direct','hy2.att','hy2.direct','trojan.att','trojan.direct']);
const pending=job=>['queued','running'].includes(job.state);
export function createLineActionQueue({store,request,onComplete=()=>{}}){
 let active,closed=false;
 const read=()=>store.get('line-action-queue')||[];
 const write=jobs=>store.set('line-action-queue',jobs);
 const superseded=job=>job.generation!==(store.get('service-action-generation')||0)||job.stopGeneration!==((store.get('line-stop-generation')||{})[job.stream]||0);
 // After a process restart the outcome of a running command is uncertain.
 // Never replay a possibly completed start over a later manual stop.
 write(read().map(j=>pending(j)?{...j,state:'cancelled',message:'面板服务已重启，请核对线路状态后重试',finishedAt:store.clock()}:j));
 function snapshot(){let position=0;return read().map(j=>({...j,position:j.state==='queued'?++position:0}));}
 function update(id,values){write(read().map(j=>j.id===id?{...j,...values}:j));}
 async function drain(){
  while(!closed){
   const job=read().find(j=>j.state==='queued');if(!job)return;
   if(superseded(job)){
    update(job.id,{state:'cancelled',message:'已被停止或维护操作取消',finishedAt:store.clock()});continue;
   }
   update(job.id,{state:'running',startedAt:store.clock()});
   try{
    await serviceAction(store,{action:job.action,stream:job.stream},(action,data)=>retryAgentBusy(()=>{
     if(closed||superseded(job)&&job.action!=='stop')throw new HttpError(409,'已被停止或维护操作取消');
     return request(action,data);
    }));
    update(job.id,{state:'complete',finishedAt:store.clock()});
    try{onComplete();}catch{}
   }catch(error){update(job.id,{state:closed||superseded(job)&&job.action!=='stop'?'cancelled':'failed',message:error instanceof HttpError?error.message:'线路操作未完成，请查看诊断记录',finishedAt:store.clock()});}
  }
 }
 function kick(){if(active||closed)return;active=Promise.resolve().then(drain).finally(()=>{active=null;if(!closed&&read().some(j=>j.state==='queued'))kick();});}
 return {
  snapshot,
  enqueue(input){
   if(closed)throw new HttpError(503,'面板服务正在重启，请稍后重试');
   if(!['start','stop','restart'].includes(input.action)||!streams.has(input.stream))throw new HttpError(400,'线路操作不正确');
   const jobs=read(),existing=jobs.find(j=>j.stream===input.stream&&pending(j));
   if(existing){if(existing.action!==input.action)throw new HttpError(409,'此线路已有待处理操作');return existing;}
   const job={id:randomUUID(),stream:input.stream,action:input.action,state:'queued',createdAt:store.clock(),generation:store.get('service-action-generation')||0,stopGeneration:(store.get('line-stop-generation')||{})[input.stream]||0};
   write([...jobs.filter(j=>j.stream!==job.stream).slice(-11),job]);kick();return job;
  },
  async close(){closed=true;write(read().map(j=>j.state==='queued'?{...j,state:'cancelled',message:'面板服务正在重启，请核对后重试',finishedAt:store.clock()}:j));await active;}
 };
}
