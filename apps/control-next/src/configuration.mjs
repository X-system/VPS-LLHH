import {randomUUID} from 'node:crypto';
import {publicKey} from '../../../src/core-config.mjs';
import {cloudflareDomains} from './cloudflare.mjs';
import {centralIssuer,cleanupChallenges} from './issuer.mjs';
import {HttpError} from '../../../src/validation.mjs';
import {observeIncident} from '../../../src/incidents.mjs';
import {enqueueEvent} from '../../../src/bark.mjs';
import {digest} from '../../../src/security.mjs';

const day=86400000;
const retryMs=[5,15,60,180,360].map(minutes=>minutes*60000);
const materialKey=id=>'next-renewal-material-'+id;

export function configurationJobs({store,coordinator,fetch,tcp,issue=centralIssuer(store,{fetchImpl:fetch})}){
 const pending=new Map();let cleanup,closed=false;
 const get=id=>store.get('next-job-'+id);
 const write=job=>{store.set('next-job-'+job.nodeId,job);return job;};
 function node(id){const value=coordinator.nodes().find(n=>n.id===id);if(!value)throw new HttpError(404,'服务器不存在');return value;}
 function track(id,work){
  const promise=work().finally(()=>pending.delete(id));
  pending.set(id,promise);
  return promise;
 }
 async function start(input){
  if(closed||pending.has(input.nodeId))throw new HttpError(409,'此服务器正在配置，请等待完成');
  return track(input.nodeId,()=>prepare(input,false));
 }
 async function prepare(input,automatic){
  const target=node(input.nodeId);if(target.role!=='relay')throw new HttpError(400,'请为中转服务器配置用户线路');
  if(!target.online||!store.get('next-info-'+target.id))throw new HttpError(409,'请等待服务器完成首次上报');
  if(['running','queued'].includes(get(target.id)?.state))throw new HttpError(409,'此服务器正在配置，请等待完成');
  if(!Array.isArray(input.protocols)||!input.protocols.length||input.protocols.some(p=>!['hy2','vmess','trojan'].includes(p))||new Set(input.protocols).size!==input.protocols.length)throw new HttpError(400,'请选择有效的线路协议');
  if(input.protocols.includes('trojan')&&!store.get('next-info-'+target.id)?.protocols?.includes('trojan'))throw new HttpError(409,'请先更新此节点，再启用Trojan');
  const tcpMode=input.renewOnly?'keep':input.tcpMode||'keep';if(!['keep','off','bbr','bbrx'].includes(tcpMode))throw new HttpError(400,'请选择有效的TCP加速设置');
  const old=get(target.id);if(old?.state==='succeeded'&&!old.renewOnly&&!store.get('next-configured-'+target.id))store.set('next-configured-'+target.id,{domain:old.domain,exitNodeId:old.exitNodeId,protocols:old.protocols});if(tcpMode!=='keep'&&old?.state==='succeeded'&&old.domain===input.domain&&(old.exitNodeId||null)===(input.exitNodeId||null)&&[...old.protocols].sort().join()=== [...input.protocols].sort().join())return tcp.start(target.id,tcpMode);
  if(['queued','running'].includes(tcp?.view(target.id)?.state))throw new HttpError(409,'请等待此服务器TCP加速配置完成');
  const secret=store.get('next-cf-token');if(!secret)throw new HttpError(409,'请先配置 CF 令牌');
  const records=await cloudflareDomains({token:store.unseal(secret),fetch}).matching(target.ipv4),record=records.find(r=>r.domain===input.domain);
  if(!record)throw new HttpError(409,'所选域名没有指向这台服务器，请刷新列表');
  if(record.proxied)throw new HttpError(409,'此域名开启了代理，请在 DNS 中改为仅 DNS 后重试');
  if(input.exitNodeId&&!input.renewOnly){const exit=node(input.exitNodeId);if(exit.role!=='exit'||!exit.online||!store.get('next-info-'+exit.id))throw new HttpError(409,'所选出口尚未准备好');}
  const job={id:randomUUID(),nodeId:target.id,domain:record.domain,zoneId:record.zoneId,protocols:input.protocols,exitNodeId:input.exitNodeId||null,state:'running',phase:'prepare',label:'准备证书请求',created:store.clock(),renewOnly:input.renewOnly===true,tcpMode};
  const certificate=store.get('next-info-'+target.id)?.certificate;
  if(job.renewOnly){
   const same=old?.domain===job.domain;
   Object.assign(job,{automatic,attempts:same&&old.state==='failed'?old.attempts||0:0,
    lastSuccessAt:same?(old.state==='succeeded'?old.finished:old.lastSuccessAt):undefined,
    previousExpiry:certificate?.domain===job.domain?certificate.notAfter:undefined,
    warnedExpiry:same?old.warnedExpiry:undefined});
  }
  if(!job.renewOnly&&certificate?.domain===job.domain&&certificate.notAfter>store.clock()+86400000){job.phase='ready';job.label='复用已生效证书';}
  if(tcpMode!=='keep'){if(!tcp)throw new HttpError(501,'当前实例尚未连接TCP加速管理器');job.afterTcp=job.phase;job.phase='tcp-start';job.label='准备TCP加速配置';}
  return write(job);
 }
 function task(job,nodeId,operation,args,phase,label){const queued=coordinator.queue(nodeId,operation,args,{ttl:3600000});write({...job,phase,label,taskId:queued.id});}
 function result(job){
  const task=coordinator.taskView(job.taskId);
  if(['queued','running'].includes(task.status)){
   if(job.renewOnly&&task.expires<=store.clock())throw new Error('服务器未在有效期内确认续期任务');
   return null;
  }
  if(task.status!=='succeeded')throw new Error(task.result?.message||'配置任务未完成');
  return task.result?.data||{};
 }
 function warnExpiry(job,line,initial){
  const expiry=job.previousExpiry;
  if(!Number.isSafeInteger(expiry)||expiry>store.clock()+7*day||job.warnedExpiry===expiry)return;
  const body=expiry<=store.clock()?'证书已到期，续期尚未完成。':'证书将在 7 天内到期，续期尚未完成。';
  // A first failure inside the warning window is already urgent. Escalate
  // an older incident just once when it enters that window.
  if(!initial)enqueueEvent(store,'certificate.failed',{line,body:line+' '+body},{key:'next-expiry:'+job.nodeId+':'+expiry,cooldown:day});
  job.warnedExpiry=expiry;
  return body;
 }
 function renewalFailed(job,error,line){
  const now=store.clock(),attempts=(job.attempts||0)+1;
  const delay=retryMs[Math.min(attempts-1,retryMs.length-1)];
  const reasons={lookup:'无法核对续期域名',prepare:'节点证书请求未就绪',csr:'申请或签发证书失败',issuing:'签发期间总控重启',install:'节点安装证书失败或未按时确认'};
  const message=error instanceof HttpError?error.message:reasons[job.phase]||'证书续期未完成';
  const value={...job,state:'failed',renewOnly:true,label:'证书续期失败',finished:now,attempts,retryAt:now+delay,
   message:message+'，'+delay/60000+' 分钟后重试'};
  const urgent=warnExpiry(value,line,attempts===1);
  write(value);
  observeIncident(store,'next-config:'+job.nodeId,{failed:true,type:'certificate.failed',line,
   body:line+' '+(attempts===1&&urgent||'证书续期失败。')+value.message});
 }
 async function renew(old,target,certificate){
  try{await prepare({...old,nodeId:target.id,renewOnly:true},true);}
  catch(error){
   // Preflight can fail before the first queued task. Persist that failure
   // just like a failed installation, without discarding the working config.
   renewalFailed({id:randomUUID(),nodeId:target.id,domain:old.domain,protocols:old.protocols,
    exitNodeId:old.exitNodeId||null,phase:'lookup',created:store.clock(),automatic:true,
    attempts:old.state==='failed'?old.attempts:0,previousExpiry:certificate.notAfter,
    lastSuccessAt:old.state==='succeeded'?old.finished:old.lastSuccessAt,warnedExpiry:old.warnedExpiry},error,target.name);
  }
 }
 async function issueFor(job,csr){
  const request={domain:job.domain,zoneId:job.zoneId,csr};
  if(!job.renewOnly)return issue(request);
  // Installation retries must not consume a new ACME order each time.
  // Reuse only for the same node, domain and CSR, for at most one day.
  const key=materialKey(job.nodeId),saved=store.get(key),hash=digest(csr);
  if(saved){
   const cached=JSON.parse(store.unseal(saved));
   if(cached.domain===job.domain&&cached.hash===hash&&cached.at<=store.clock()&&store.clock()-cached.at<day)return cached.certificate;
  }
  const certificate=await issue(request);
  store.set(key,store.seal(JSON.stringify({hash,domain:job.domain,at:store.clock(),certificate})));
  return certificate;
 }
 function networkPlan(job){
  const relay=node(job.nodeId),exit=node(job.exitNodeId),relayInfo=store.get('next-info-'+relay.id),exitInfo=store.get('next-info-'+exit.id);
  publicKey(relayInfo.publicKey);publicKey(exitInfo.publicKey);
  let allocations=store.get('next-tunnel-addresses')||{};
  const allocate=id=>{if(!allocations[id]){let n=1;while(Object.values(allocations).includes('10.76.0.'+n))n++;if(n>254)throw new Error('隧道地址已用完');allocations[id]='10.76.0.'+n;}return allocations[id];};
  const exitAddress=allocate(exit.id),relayAddress=allocate(relay.id);store.set('next-tunnel-addresses',allocations);
  const attachments={...(store.get('next-exit-attachments')||{}),[relay.id]:exit.id};
  const peers=Object.entries(attachments).filter(([,e])=>e===exit.id).map(([id])=>{const value=node(id),info=store.get('next-info-'+id);return{publicKey:info.publicKey,address:allocate(id),publicIPv4:value.ipv4,name:value.name};});
  return{attachments,exit:{address:exitAddress,listenPort:51820,peers},relay:{address:relayAddress,listenPort:51820,peers:[{publicKey:exitInfo.publicKey,address:exitAddress,endpointIPv4:exit.ipv4,endpointPort:51820,name:exit.name}]}};
 }
 async function advance(job,target){
  try{
   if(job.phase==='tcp-start'){const task=tcp.start(job.nodeId,job.tcpMode);write({...job,phase:'tcp-wait',tcpJobId:task.id,label:'配置TCP加速'});return;}
   if(job.phase==='tcp-wait'){const task=tcp.view(job.nodeId);if(!task||task.id!==job.tcpJobId)throw new Error('TCP加速任务已变化，请确认服务器状态');if(task.state==='failed')throw new Error(task.message);if(task.state!=='succeeded'){write({...job,label:task.label});return;}write({...job,phase:job.afterTcp,label:'TCP加速已确认，继续配置线路'});return;}
   if(job.phase==='prepare'){task(job,job.nodeId,'certificate.prepare',{domain:job.domain},'csr','生成本机证书请求');return;}
   if(job.phase==='csr'){
    const data=result(job);if(!data)return;
    write({...job,phase:'issuing',label:'申请域名证书'});
    const certificate=await issueFor(job,data.csr);
    task(job,job.nodeId,'certificate.install',{domain:job.domain,certificate},'install','安装并验证证书');return;
   }
   if(job.phase==='issuing')throw new Error('证书申请期间服务重启，请确认申请结果后重新配置');
   if(job.phase==='install'||job.phase==='ready'){
    const receipt=job.phase==='install'?result(job):{};
    if(!receipt)return;
    if(job.renewOnly){
     // Older agents return only a signed success after their local fingerprint
     // check. Newer receipts must also confirm the requested domain and expiry.
     if((receipt.notAfter!==undefined||receipt.domain!==undefined)&&
        (receipt.domain!==job.domain||!Number.isSafeInteger(receipt.notAfter)||receipt.notAfter<=store.clock()||
        job.automatic&&receipt.notAfter<=(job.previousExpiry||0))){
      throw new HttpError(409,'节点尚未确认新证书的域名和有效期');
     }
     finish(job);return;
    }
    const old=store.get('next-configured-'+job.nodeId);
    if(old&&old.domain===job.domain&&(old.exitNodeId||null)===(job.exitNodeId||null)){task(job,job.nodeId,'relay.configure',{domain:job.domain,protocols:job.protocols,attEnabled:!!job.exitNodeId},'relay','配置并启动线路');return;}
    if(job.exitNodeId){const plan=networkPlan(job);store.set('next-network-plan-'+job.nodeId,plan);task(job,job.exitNodeId,'network.configure',plan.exit,'exit','配置出口隧道');return;}
    task(job,job.nodeId,'relay.configure',{domain:job.domain,protocols:job.protocols,attEnabled:false},'relay','配置并启动线路');return;
   }
   if(job.phase==='exit'){if(!result(job))return;const plan=store.get('next-network-plan-'+job.nodeId);task(job,job.nodeId,'network.configure',plan.relay,'network','连接加密出口');return;}
   if(job.phase==='network'){if(!result(job))return;task(job,job.nodeId,'relay.configure',{domain:job.domain,protocols:job.protocols,attEnabled:true},'relay','配置并启动线路');return;}
   if(job.phase==='relay'){if(!result(job))return;const plan=store.get('next-network-plan-'+job.nodeId);if(job.exitNodeId&&plan)store.set('next-exit-attachments',plan.attachments);finish(job);}
  }catch(error){
   if(job.renewOnly){renewalFailed(job,error,target.name);return;}
   write({...job,state:'failed',label:'配置失败',message:typeof error.message==='string'?error.message.slice(0,200):'配置未完成',finished:store.clock()});
   observeIncident(store,'next-config:'+job.nodeId,{failed:true,type:'service.failed',line:target.name,body:'服务器配置失败，请在总控线路管理中查看结果。'});
  }
 }
 function finish(job){
  if(!job.renewOnly)store.set('next-configured-'+job.nodeId,{domain:job.domain,exitNodeId:job.exitNodeId,protocols:job.protocols});
  store.set(materialKey(job.nodeId),null);
  const {message,retryAt,attempts,warnedExpiry,previousExpiry,...value}=job;
  write({...value,state:'succeeded',phase:'done',label:job.renewOnly?'证书续期完成':'配置完成',finished:store.clock(),lastSuccessAt:store.clock()});
  observeIncident(store,'next-config:'+job.nodeId,{failed:false,recoveryBody:job.renewOnly?'新证书已由节点确认生效。':'服务器配置已完成，线路及证书检查通过。'});
 }
 function tick(){
  if(closed)return;
  cleanup??=cleanupChallenges(store,{fetchImpl:fetch}).catch(()=>{});
  for(const target of coordinator.nodes()){
   const job=get(target.id),info=store.get('next-info-'+target.id);
   if(!job||pending.has(target.id))continue;
   if(job.state==='running'){track(target.id,()=>advance(job,target));continue;}
   const cert=info?.certificate,now=store.clock();
   if(target.role!=='relay'||!Number.isSafeInteger(cert?.notAfter)||cert.domain!==job.domain)continue;
   if(job.state==='failed'&&job.renewOnly){
    if(target.online&&cert.notAfter>now&&cert.notAfter>(job.previousExpiry??now+30*day)){finish(job);continue;}
    if(!job.previousExpiry)job.previousExpiry=cert.notAfter;
    if(warnExpiry(job,target.name,false))write(job);
    if(job.retryAt>now)continue;
   }else if(job.state!=='succeeded'||cert.notAfter>=now+30*day||now-job.finished<day)continue;
   if(['queued','running'].includes(tcp?.view(target.id)?.state))continue;
   track(target.id,()=>renew(job,target,cert));
  }
 }
 return{start,tick,async close(){closed=true;await Promise.allSettled([cleanup,...pending.values()]);}};
}
