import {randomUUID} from 'node:crypto';
import {HttpError} from '../../../src/validation.mjs';

export const tcpPhases=[['checking','检查内核与原有设置'],['module','准备并加载算法模块'],['applying','应用内核参数'],['boot','设置开机生效'],['verifying','验证实际生效结果']];
export function tcpJobs({store,coordinator}){
 const view=id=>store.get('next-tcp-job-'+id)||null,write=job=>(store.set('next-tcp-job-'+job.nodeId,job),job);
 function start(id,mode){
  if(!['off','bbr','bbrx'].includes(mode))throw new HttpError(400,'请选择关闭、BBR或BBRX');
  if(!coordinator.nodes().some(n=>n.id===id))throw new HttpError(404,'服务器不存在');
  if(['queued','running'].includes(view(id)?.state))throw new HttpError(409,'此服务器正在配置TCP加速，请等待完成');
  const task=coordinator.queue(id,'tcp.configure',{mode},{ttl:3600000});
  const job=write({id:randomUUID(),nodeId:id,kind:'tcp',mode,state:'queued',phase:'queued',label:'等待服务器执行',taskId:task.id,created:store.clock(),completed:[]});
  store.audit('下发服务器TCP加速',{nodeId:id,mode});return job;
 }
 function tick(){for(const node of coordinator.nodes()){
  const job=view(node.id);if(!job)continue;
  if(job.state==='failed'){
   const observed=store.get('next-info-'+node.id)?.tcp,actual=observed?.job,expected=job.mode==='off'?'cubic':job.mode;
   // A later verified repair supersedes the old failure, without changing its task receipt.
   if(node.online&&actual?.state==='done'&&actual.target===job.mode&&Number.isFinite(actual.started)&&actual.started>=(job.finished||job.created)&&observed.effective===expected){
    write({...job,state:'succeeded',phase:'done',label:'配置成功',effective:observed.effective,completed:tcpPhases.map(([id])=>id),finished:actual.finished||store.clock(),message:null,reason:null,recoveredBy:actual.id});
   }
   continue;
  }
  if(!['queued','running'].includes(job.state))continue;
  const task=coordinator.taskView(job.taskId),observed=store.get('next-info-'+node.id)?.tcp,recovered=task.status==='failed'&&task.result?.code==='INTERRUPTED'&&observed?.job?.id===job.taskId;
  if(['failed','expired'].includes(task.status)&&!recovered){write({...job,state:'failed',phase:'failed',label:'配置失败',message:task.result?.message||'服务器未在有效期内确认任务',finished:store.clock()});continue;}
  if(task.status!=='succeeded'&&!recovered){if(task.status==='running')write({...job,state:'running',phase:'checking',label:'正在检查内核与原有设置'});continue;}
  job.firstRunningAt??=store.clock();if(store.clock()-job.firstRunningAt>2400000){write({...job,state:'failed',phase:'failed',label:'配置失败',message:'配置超过40分钟仍未得到最终确认，请检查服务器状态',finished:store.clock()});continue;}
  const receipt=recovered?{jobId:job.taskId,status:observed}:task.result?.data,reported=observed;
  const tcp=reported?.job?.id===receipt?.jobId?reported:receipt?.status;
  if(!tcp||tcp.job?.id!==receipt?.jobId){if(store.clock()-job.created>2400000)write({...job,state:'failed',phase:'failed',label:'配置失败',message:'未收到匹配的配置结果，请检查服务器状态后重试',finished:store.clock()});else write({...job,state:'running',phase:'checking',label:'等待服务器上报配置进度'});continue;}
  const actual=tcp.job;
  if(actual.state==='failed'){write({...job,state:'failed',phase:actual.phase||'failed',label:'配置失败',message:actual.message||'内核配置未完成',reason:actual.reason,completed:actual.completed||[],effective:tcp.effective,finished:store.clock()});continue;}
  if(actual.state==='done'){
   const expected=job.mode==='off'?'cubic':job.mode;
   if(tcp.effective!==expected){write({...job,state:'failed',phase:'verifying',label:'配置失败',message:'实际算法与所选设置不一致，未确认成功',effective:tcp.effective,finished:store.clock()});continue;}
   write({...job,state:'succeeded',phase:'done',label:'配置成功',effective:tcp.effective,completed:tcpPhases.map(([id])=>id),finished:store.clock()});continue;
  }
  write({...job,state:'running',phase:actual.phase||'checking',label:actual.label||'正在配置TCP加速',completed:actual.completed||[],effective:tcp.effective});
 }}
 return{start,view,tick};
}
