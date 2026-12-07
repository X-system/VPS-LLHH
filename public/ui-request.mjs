function report(entry){if(typeof window!=='undefined')window.dispatchEvent(new CustomEvent('llhh-diagnostic',{detail:entry}));}
export async function panelResponse(response){try{return await response.json();}catch(cause){throw new Error('服务器响应格式异常，请刷新后重试',{cause});}}
// Retry read-only requests only. A dropped write may already have taken effect.
export async function fetchPanel(url,{method='GET',data,csrf,fetchImpl=fetch,wait=ms=>new Promise(r=>setTimeout(r,ms))}={}){
 const started=Date.now();
 for(let attempt=0;;attempt++){
  const controller=new AbortController(),deadline=setTimeout(()=>controller.abort(),method==='GET'?15000:75000);
  try{const response=await fetchImpl(url,{method,signal:controller.signal,credentials:'same-origin',headers:{...(data?{'Content-Type':'application/json'}:{}),...(csrf?{'X-CSRF-Token':csrf}:{})},body:data?JSON.stringify(data):undefined});if(response.status>=500||response.status===429)report({code:'api.http',durationMs:Date.now()-started,status:response.status,requestId:response.headers?.get('X-Request-Id')});return response;}
  catch(cause){
   if(method==='GET'&&attempt<2){await wait(attempt===0?350:900);continue;}
   report({code:controller.signal.aborted?'api.timeout':'api.network',durationMs:Date.now()-started});
   const error=new Error(controller.signal.aborted?'响应时间较长，请先确认当前进度，避免重复提交。':'连接暂时中断，请稍候确认当前进度。');error.network=true;throw error;
  }finally{clearTimeout(deadline);}
 }
}
