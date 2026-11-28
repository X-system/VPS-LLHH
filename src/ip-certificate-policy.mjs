const DAY=86400000;
// Persist attempts before starting so reboot cannot reset the daily budget.
export async function ipCertificatePolicy({mode,state={},clock=Date.now,save,attempt,activate,fallback}){
 const at=clock();
 if(state.state==='exhausted'){if(mode==='initial')await fallback();return state;}
 if(state.state==='waiting'&&(mode==='initial'||at<state.nextAttemptAt)){if(mode==='initial')await fallback();return state;}
 const deferred=state.state==='waiting',attempts=deferred?(state.attempts||0)+1:0;
 if(deferred&&attempts>3){state={...state,state:'exhausted',nextAttemptAt:null};await save(state);return state;}
 if(deferred){state={...state,attempts,nextAttemptAt:at+DAY};await save(state);}
 try{await attempt();await activate();state={state:'trusted',attempts,nextAttemptAt:null,lastAttemptAt:at};await save(state);return state;}
 catch(error){
  if(state.state==='trusted')throw error;
  await fallback();state={state:attempts>=3?'exhausted':'waiting',attempts,nextAttemptAt:attempts>=3?null:at+DAY,lastAttemptAt:at,lastError:String(error.message||error).slice(0,700)};await save(state);return state;
 }
}
