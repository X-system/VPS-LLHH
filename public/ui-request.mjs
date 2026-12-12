function report(entry){if(typeof window!=='undefined')window.dispatchEvent(new CustomEvent('llhh-diagnostic',{detail:entry}));}
const reads=new Set(),resumeHooks=new Set(),responses=new WeakMap();let readEpoch=0,resumeInstalled=false,resumeScheduled=false,hiddenSince=null;
const pausedRead=()=>Object.assign(new Error('页面已暂停读取，返回后自动同步。'),{cancelled:true});
export function onPanelResume(callback,{element}={}){
 const hook={callback,element};resumeHooks.add(hook);
 if(!resumeInstalled&&typeof document!=='undefined'){
  resumeInstalled=true;
  const resume=(reason)=>{if(document.hidden||resumeScheduled)return;const awayMs=hiddenSince===null?0:Math.max(0,Date.now()-hiddenSince);hiddenSince=null;resumeScheduled=true;setTimeout(()=>{resumeScheduled=false;for(const item of resumeHooks){if(item.element&&!item.element.isConnected){resumeHooks.delete(item);continue;}Promise.resolve().then(()=>item.callback({awayMs,reason})).catch(()=>{});}},0);};
  const invalidate=()=>{readEpoch++;for(const controller of reads)controller.abort();};
  document.addEventListener('visibilitychange',()=>{invalidate();if(document.hidden){hiddenSince??=Date.now();}else resume('visible');});window.addEventListener('pagehide',()=>{hiddenSince??=Date.now();});
  window.addEventListener('pageshow',event=>{if(event.persisted){invalidate();resume('pageshow');}});window.addEventListener('online',()=>{invalidate();resume('online');});
 }
 return()=>resumeHooks.delete(hook);
}
export async function panelResponse(response){const request=responses.get(response);try{const value=await response.json();if(request?.method==='GET'&&request.epoch!==readEpoch)throw pausedRead();return value;}catch(cause){if(cause.cancelled||request?.method==='GET'&&request.epoch!==readEpoch)throw pausedRead();throw new Error('服务器响应格式异常，请刷新后重试',{cause});}finally{if(request){clearTimeout(request.deadline);reads.delete(request.controller);responses.delete(response);}}}
// Retry read-only requests only. A dropped write may already have taken effect.
export async function fetchPanel(url,{method='GET',data,csrf,fetchImpl=fetch,wait=ms=>new Promise(r=>setTimeout(r,ms))}={}){
 const started=Date.now(),epoch=readEpoch;
 for(let attempt=0;;attempt++){
  if(method==='GET'&&epoch!==readEpoch)throw pausedRead();
  let handed=false;const controller=new AbortController(),deadline=setTimeout(()=>{controller.abort();reads.delete(controller);},method==='GET'?15000:75000);deadline.unref?.();
  if(method==='GET')reads.add(controller);
  try{const response=await fetchImpl(url,{method,signal:controller.signal,credentials:'same-origin',headers:{...(data?{'Content-Type':'application/json'}:{}),...(csrf?{'X-CSRF-Token':csrf}:{})},body:data?JSON.stringify(data):undefined});if(response.status>=500||response.status===429)report({code:'api.http',durationMs:Date.now()-started,status:response.status,requestId:response.headers?.get('X-Request-Id')});if(typeof response.json==='function'){handed=true;responses.set(response,{method,epoch,controller,deadline});}return response;}
  catch(cause){
   if(method==='GET'&&epoch!==readEpoch)throw pausedRead();
   if(method==='GET'&&attempt<2){await wait(attempt===0?350:900);continue;}
   report({code:controller.signal.aborted?'api.timeout':'api.network',durationMs:Date.now()-started});
   const error=new Error(controller.signal.aborted?'响应时间较长，请先确认当前进度，避免重复提交。':'连接暂时中断，请稍候确认当前进度。');error.network=true;throw error;
  }finally{if(!handed){clearTimeout(deadline);reads.delete(controller);}}
 }
}
