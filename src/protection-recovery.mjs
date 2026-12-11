import{lineIds}from'./line-permissions.mjs';
export function protectionRecovery({load,save,stop,start,status,readToken,readAutomation=()=>null,emergency,protectedCheck,clock=Date.now}){
 const view=state=>Object.entries(state.protectiveStops||{}).map(([stream,v])=>({stream,reason:v.reason,at:v.at,attempts:v.attempts||0,nextRetry:v.nextRetry||0}));
 async function halt(reason){if(reason!=='guard')throw Error('保护停止原因不正确');const state=await load(),automation=readAutomation();for(const stream of lineIds){if(!state.desired?.[stream]||readToken(stream)!==null)continue;const result=await stop(stream),latest=await load();latest.protectiveStops={...latest.protectiveStops,[stream]:{reason,at:clock(),token:result.stopToken,automation,attempts:0,nextRetry:0}};await save(latest);}return{faults:view(await load())};}
 async function recover(){let state=await load();if(!state.autoRepair||state.emergencyStop||emergency()||!await protectedCheck())return{waiting:true,faults:view(state)};
  for(const[stream,entry]of Object.entries(state.protectiveStops||{})){if(!lineIds.includes(stream))continue;let latest=await load();if(readAutomation()!==entry.automation||readToken(stream)!==entry.token||(await status(stream)).active){delete latest.protectiveStops[stream];await save(latest);continue;}if(clock()<(entry.nextRetry||0))continue;
   const next={...entry,attempts:(entry.attempts||0)+1,nextRetry:clock()+Math.min(60000,5000*2**Math.min(entry.attempts||0,4))};latest.protectiveStops[stream]=next;await save(latest);
   try{const result=await start(stream,{expectedStopToken:entry.token,repair:true});latest=await load();const token=readToken(stream);if(result.active||token!==null&&token!==entry.token||readAutomation()!==entry.automation)delete latest.protectiveStops[stream];else latest.protectiveStops[stream]={...next,token};await save(latest);}catch{latest=await load();const token=readToken(stream);if(token!==null&&token!==entry.token||readAutomation()!==entry.automation)delete latest.protectiveStops[stream];else latest.protectiveStops[stream]={...next,token};await save(latest);}
  }return{faults:view(await load())};
 }
 return{halt,recover,view};
}
