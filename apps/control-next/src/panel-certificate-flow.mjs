import{token,digest}from'../../../src/security.mjs';
import{HttpError}from'../../../src/validation.mjs';

const key='next-panel-certificate-flow',active=job=>['issuing','applying'].includes(job?.state);
export function createPanelCertificateFlow({store,request}){
 let running=null,closed=false;
 const read=()=>store.get(key),write=job=>{store.set(key,job);return job;};
 function view(){const job=read();if(!job)return null;const secret=store.unseal(job.probeToken),destination=job.targetOrigin+job.prefix+'api/panel-network/ready?token='+encodeURIComponent(secret);return{state:job.state,domain:job.domain,error:job.error||null,result:{url:job.targetOrigin+job.prefix,ipAccess:job.ipAccess,probeToken:secret,probeFrame:job.prefix+'api/panel-network/probe-frame?token='+encodeURIComponent(secret)+'&destination='+encodeURIComponent(destination)}};}
 function probe(job,update={}){const current=store.get('panel-access-probe');if(current?.hash===job.probeHash)store.set('panel-access-probe',{...current,...update});}
 function fail(job,error){write({...job,state:'failed',error:error.message||'证书应用未完成',finished:store.clock()});probe(job,{state:'failed'});}
 async function start({domain,ipAccess,previousOrigin,prefix,reuse=false}){
  if(active(read()))throw new HttpError(409,'证书正在申请或应用，请稍后');
  const network=await request('panel-status');if(network.change?.state==='pending')throw new HttpError(409,'访问设置正在生效，请稍后');
  const previousCertificate=await request('certificate-status');if(previousCertificate.job)throw new HttpError(409,'证书正在申请，请稍后');
  const secret=token(),target=new URL('https://'+domain);target.port=String(network.port);
  const job={domain,ipAccess:typeof ipAccess==='boolean'?ipAccess:network.ipAccess!==false,previousOrigin,prefix,targetOrigin:target.origin,port:network.port,probeToken:store.seal(secret),probeHash:digest(secret),created:store.clock(),state:reuse?'applying':'issuing',previousCertificate:{issued:previousCertificate.issued||null,fingerprint:previousCertificate.fingerprint||null,notAfter:previousCertificate.notAfter||null},beforeChangeId:network.change?.id||null};
  write(job);store.set('panel-access-probe',{hash:job.probeHash,previousOrigin,targetOrigin:job.targetOrigin,changeId:null,expires:store.clock()+1800000});
  try{if(!reuse)await request('certificate-issue');}catch(error){fail(job,error);throw error;}
  return view();
 }
 async function step(){
  let job=read();
  if(!job){
   const cert=await request('certificate-status'),network=await request('panel-status');
   if(cert.job||cert.error||!cert.configured||cert.certificateStaging!==false||!cert.certificateDomain||!Number.isFinite(cert.notAfter)||cert.notAfter<=store.clock()||network.useDomainCertificate||network.change?.state==='pending')return;
   const entrance=store.get('entrance')?.value;if(!entrance)return;
   await start({domain:cert.certificateDomain,previousOrigin:network.origin,prefix:'/'+entrance+'/',reuse:true});job=read();
  }
  if(!active(job))return;
  try{
   const cert=await request('certificate-status');
   if(cert.job)return;
   if(cert.error)throw Error(cert.error);
   if(cert.certificateStaging!==false||cert.certificateDomain!==job.domain||!Number.isFinite(cert.notAfter)||cert.notAfter<=store.clock())throw Error('证书尚未有效签发，访问设置保持不变');
   if(job.state==='issuing'&&(cert.issued||null)===job.previousCertificate?.issued&&(cert.fingerprint||null)===job.previousCertificate?.fingerprint&&cert.notAfter===job.previousCertificate?.notAfter)throw Error('尚未确认新的签发结果，原证书和访问设置保持不变，请重新申请');
   let network=await request('panel-status');
   if(job.state==='issuing'){job=write({...job,state:'applying',beforeChangeId:network.change?.id||null});}
   const changed=network.change?.id&&network.change.id!==job.beforeChangeId;
   if(!job.changeId&&!changed){
    // Persist the applying phase before the root manager restarts the web process.
    const result=await request('panel-configure',{port:job.port,ipAccess:job.ipAccess,useDomainCertificate:true});
    job=write({...job,changeId:result.changeId||null,submitted:true});probe(job,{changeId:result.changeId||null});
    network=await request('panel-status');
   }else if(!job.changeId&&changed){job=write({...job,changeId:network.change.id,submitted:true});probe(job,{changeId:network.change.id});}
   if(network.change?.id===job.changeId&&network.change.state==='failed')throw Error(network.change.error||'域名访问检查失败，已保留或恢复原入口');
   if(network.change?.id===job.changeId&&network.change.state==='pending')return;
   if(!network.useDomainCertificate||new URL(network.origin).hostname!==job.domain||network.ipAccess!==job.ipAccess)return;
   write({...job,state:'succeeded',finished:store.clock(),error:null});probe(job,{state:'complete'});
  }catch(error){if(!closed)fail(read()||job,error);}
 }
 function tick(){if(closed)return Promise.resolve();if(!running)running=step().catch(()=>{}).finally(()=>{running=null;});return running;}
 return{start,view,tick,active:()=>active(read()),async close(){closed=true;await running;}};
}
