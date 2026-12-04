export async function waitAccessChange(result){
 if(!result.probeFrame)return result.url;
 const frame=document.createElement('iframe');frame.hidden=true;frame.title='连接检查';frame.src=result.probeFrame;
 return new Promise((resolve,reject)=>{let timer;const clean=()=>{clearTimeout(timer);window.removeEventListener('message',receive);frame.remove();};const receive=event=>{if(event.source!==frame.contentWindow||event.origin!==location.origin||event.data?.token!==result.probeToken)return;if(event.data.state==='complete'){clean();resolve(result.url);}else if(event.data.state==='failed'){clean();reject(new Error('访问设置未通过检查，已尝试恢复原入口，请刷新查看状态'));}};window.addEventListener('message',receive);timer=setTimeout(()=>{clean();reject(new Error('连接检查超时，请保留当前页面，通过原入口检查访问状态'));},245000);document.body.append(frame);});
}
