import{onPanelResume}from'./ui-request.mjs';
export async function waitAccessChange(result){
 if(!result.probeFrame)return result.url;
 const frame=document.createElement('iframe');frame.hidden=true;frame.title='连接检查';frame.src=result.probeFrame;
 return new Promise((resolve,reject)=>{
  let timer,remaining=245000,started=Date.now(),settled=false,checking=false,unsubscribe;
  const clean=()=>{clearTimeout(timer);window.removeEventListener('message',receive);document.removeEventListener('visibilitychange',visibility);unsubscribe?.();frame.remove();};
  const finish=(ok,message)=>{if(settled)return;settled=true;clean();ok?resolve(result.url):reject(new Error(message));};
  const arm=()=>{clearTimeout(timer);started=Date.now();timer=setTimeout(()=>finish(false,'连接检查超时，请保留当前页面，通过原入口检查访问状态'),remaining);};
  const visibility=()=>{if(document.hidden){clearTimeout(timer);remaining=Math.max(0,remaining-(Date.now()-started));}else arm();};
  const receive=event=>{if(event.source!==frame.contentWindow||event.origin!==location.origin||event.data?.token!==result.probeToken)return;if(event.data.state==='complete')finish(true);else if(event.data.state==='failed')finish(false,'访问设置未通过检查，已尝试恢复原入口，请刷新查看状态');};
  const check=async()=>{if(checking||settled)return;checking=true;const controller=new AbortController(),deadline=setTimeout(()=>controller.abort(),4000);try{const destination=new URL(result.probeFrame,location.href).searchParams.get('destination');if(!destination||new URL(destination).origin!==new URL(result.url).origin)return;const response=await fetch(destination,{cache:'no-store',credentials:'omit',signal:controller.signal});if(!response.ok)return;const value=await response.json();if(value.state==='complete')finish(true);else if(value.state==='failed')finish(false,'访问设置未通过检查，请查看当前入口状态');}catch{}finally{clearTimeout(deadline);checking=false;}};
  window.addEventListener('message',receive);document.addEventListener('visibilitychange',visibility);unsubscribe=onPanelResume(check);if(!document.hidden)arm();document.body.append(frame);
 });
}
