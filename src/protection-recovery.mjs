import{lineIds}from'./line-permissions.mjs';
export function protectionRecovery({load,save,stop,start,status,readToken,readAutomation=()=>null,emergency,protectedCheck,canRecover=async()=>true,clock=Date.now}){
 const view=state=>Object.entries(state.protectiveStops||{}).map(([stream,v])=>({stream,reason:v.reason,at:v.at,attempts:v.attempts||0,nextRetry:v.nextRetry||0}));
 async function halt(reason,target){
  const scoped=reason==='access'||reason==='metering';
  if(scoped?!lineIds.includes(target):reason!=='guard')throw Error('保护停止原因不正确');
  const state=await load(),automation=readAutomation();
  for(const stream of scoped?[target]:lineIds){
   const owned=state.desired?.[stream]&&readToken(stream)===null;
   if(!owned&&!scoped)continue;
   // An already stopped line must never acquire a new recovery entitlement.
   if(!owned&&!(await status(stream)).active)continue;
   const result=await stop(stream),latest=await load();
   if(!owned||!result.stopToken||readToken(stream)!==result.stopToken||readAutomation()!==automation)continue;
   const at=clock(),prior=latest.lastAccessRecovery?.[stream];
   const repeats=reason==='access'&&prior&&at>=prior.at&&at-prior.at<120000?Math.min(4,prior.repeats+1):0;
   const delay=scoped?Math.min(60000,5000*2**repeats):0;
   latest.protectiveStops={...latest.protectiveStops,[stream]:{
    reason,at,token:result.stopToken,automation,attempts:0,repeats,nextRetry:delay?at+delay:0
   }};
   await save(latest);
  }
  return{faults:view(await load())};
 }
 async function recover(exclude=[]){let state=await load();if(!state.autoRepair||state.emergencyStop||emergency()||!await protectedCheck())return{waiting:true,faults:view(state)};
  for(const[stream,entry]of Object.entries(state.protectiveStops||{})){if(!lineIds.includes(stream)||exclude.includes(stream))continue;let latest=await load();if(readAutomation()!==entry.automation||readToken(stream)!==entry.token||(await status(stream)).active){delete latest.protectiveStops[stream];await save(latest);continue;}if(clock()<(entry.nextRetry||0))continue;
   // A TCP config may still contain revoked users. Never start that stale config.
   if(entry.reason!=='guard'&&!(entry.reason==='access'&&stream.startsWith('hy2.')))continue;
   if(!await canRecover(stream,entry))continue;
   latest=await load();
   if(!latest.autoRepair||latest.emergencyStop||latest.protectiveStops?.[stream]?.token!==entry.token||
      readAutomation()!==entry.automation||readToken(stream)!==entry.token||emergency())continue;
   const next={...entry,attempts:(entry.attempts||0)+1,nextRetry:clock()+Math.min(60000,5000*2**Math.min(entry.attempts||0,4))};latest.protectiveStops[stream]=next;await save(latest);
   let active=false;
   try{active=!!(await start(stream,{expectedStopToken:entry.token,repair:true})).active;}
   catch{/* Keep the fault and retry after backoff, unless superseded by a manual stop. */}
   latest=await load();
   if(latest.protectiveStops?.[stream]?.token!==entry.token)continue;
   const token=readToken(stream);
   if(active||token!==null&&token!==entry.token||readAutomation()!==entry.automation){
    delete latest.protectiveStops[stream];
    if(active&&entry.reason==='access'){
     latest.lastAccessRecovery={...latest.lastAccessRecovery,[stream]:{at:clock(),repeats:entry.repeats||0}};
    }
   }else latest.protectiveStops[stream]={...next,token};
   await save(latest);
  }return{faults:view(await load())};
 }
 return{halt,recover,view};
}
