import{onPanelResume}from'./ui-request.mjs';
import{userMessage}from'./ui-messages.mjs';
import{setControlBusy,actionFeedback}from'./ui-feedback.mjs';
import{waitAccessChange}from'./ui-access-change.mjs';
import{communicationCard,mountCommunication}from'./ui-communication.mjs';
import{esc,badge}from'./ui-kit.mjs';
const mounted=new WeakMap();
function addressModule(){return `<section class="available-addresses" data-access-addresses><div class="available-addresses-heading"><span class="address-symbol">⌁</span><h3>可用地址</h3></div><div data-access-links></div></section>`;}
function accessProgress(holder,text,kind='neutral'){holder.className='access-progress '+kind;holder.innerHTML=`<span class="access-progress-icon" aria-hidden="true">${kind==='pending'?'<span class="access-spinner"></span>':kind==='good'?'✓':kind==='error'?'!':'•'}</span><span>${esc(text)}</span>`;}

export function controllerAccessCard(meta){
 if(!meta.systemChangesEnabled)return'';
 const next=meta.generation==='next';
 return `<details class="cc-card cc-access ${next?'next-access':''}" data-key="controller-access" data-preserve><summary>访问地址与证书</summary>${next?'<div class="access-settings-heading">面板访问</div>':''}<div class="cc-backup-grid"><section>${next?'':'<h3>面板访问</h3>'}${meta.transport?.httpFallback?'<p class="cc-feedback error">当前为临时HTTP入口，连接未加密。IP证书会按安装策略重试，也可在右侧配置域名证书。</p>':''}<form data-access><label class="field">管理端口<input name="port" type="number" min="1" max="65535" required></label><label class="cc-check"><input name="ipAccess" type="checkbox">启用IP地址访问</label><div class="cc-actions"><button type="submit" class="primary" disabled>保存访问设置</button></div></form><div data-access-status role="status" aria-live="polite"></div>${addressModule()}</section><section>${next?'':'<h3>域名证书与自动续期</h3>'}<ol class="cc-access-steps"><li>在Cloudflare添加域名的A记录，指向这台服务器，选择“仅DNS”。<a href="https://dash.cloudflare.com/" target="_blank" rel="noopener noreferrer">打开Cloudflare →</a></li><li>创建只授权该域名的API令牌，权限选择“DNS编辑”和“区域读取”。<a href="https://dash.cloudflare.com/profile/api-tokens" target="_blank" rel="noopener noreferrer">创建令牌 →</a></li><li>把域名、令牌和联系邮箱填写在下面。</li></ol><form data-certificate><label class="field">${next?'面板访问域名':'完整域名'}<input name="domain" required placeholder="panel.example.com" autocomplete="off"></label><label class="field">Cloudflare API令牌<input name="token" type="password" placeholder="已保存时，留空保留原令牌" autocomplete="off"></label><label class="field">证书联系邮箱<input name="email" type="email" required placeholder="可收信的邮箱"></label><label class="cc-check"><input name="terms" type="checkbox" required>同意<a href="https://letsencrypt.org/repository/" target="_blank" rel="noopener noreferrer">证书服务条款</a></label><div data-certificate-status role="status">展开后获取证书状态</div><div class="cc-actions"><button type="submit" class="primary" disabled>保存并申请证书</button><button type="button" data-use-certificate disabled>使用此证书</button></div></form></section></div></details>`;
}
export function mountControllerAccess(element,{api,action,dialog,feedback,next=false}){
 if(next)for(const name of['token','email']){const input=element.querySelector('[data-certificate]').elements[name];if(input){input.disabled=true;input.required=false;input.closest('label').hidden=true;}}
 if(!next&&!element.querySelector('[data-communication-state]')){element.querySelector('[data-access]').insertAdjacentHTML('afterend',communicationCard());mountCommunication(element.querySelector('[data-communication-state]'),{api});}
 const activeForm=element.querySelector('[data-access]');if(mounted.get(element)===activeForm)return;mounted.set(element,activeForm);
 const access=element.querySelector('[data-access]'),certificate=element.querySelector('[data-certificate]'),button=certificate.querySelector('[type=submit]'),use=certificate.querySelector('[data-use-certificate]'),save=access.querySelector('[type=submit]'),status=certificate.querySelector('[data-certificate-status]');let timer=null,loading=false,ready=false,changing=false,issuing=false,awaitingApply=false,networkState=null,lastCert=null;
 if(next)use.hidden=true;
 const applicationActive=cert=>next&&['issuing','applying'].includes(cert?.panelApplication?.state);
 function certificateButton(){if(next)button.textContent=lastCert?.certificateStaging===false&&lastCert.notAfter>Date.now()&&certificate.elements.domain.value===lastCert.certificateDomain?'续期证书':'保存并申请证书';}
 certificate.elements.domain.addEventListener('change',certificateButton);
 function addresses(network){networkState=network;const holder=element.querySelector('[data-access-links]'),prefix=new URL('.',import.meta.url).pathname;const origins=[...new Set([network.origin,...(network.allowedOrigins||[])])];holder.innerHTML=origins.map(origin=>{const url=new URL(origin),ip=/^[\d.]+$/.test(url.hostname)||url.hostname.includes(':'),secure=url.protocol==='https:';return `<div class="available-address-row"><span class="address-type ${secure?'secure':'temporary'}">${ip?'IP':'域名'}</span><div><a href="${esc(origin+prefix)}" target="_blank" rel="noopener noreferrer">${esc(origin+prefix)}</a><span>${secure?'HTTPS 加密访问':'HTTP 临时访问'}</span></div><a class="button address-open" href="${esc(origin+prefix)}" target="_blank" rel="noopener noreferrer">打开</a></div>`;}).join('');}
 async function nextAddress(result,owner){
  const holder=element.querySelector('[data-access-status]');accessProgress(holder,'已提交队列，正在后台处理，请稍后…','pending');actionFeedback(owner,'已提交队列，正在后台处理，请稍后…',{kind:'pending',duration:0});
  try{const url=await waitAccessChange(result),origin=new URL(url).origin,port=new URL(url).port;
   const origins=(networkState?.allowedOrigins||[]).map(value=>{const u=new URL(value);u.port=port;return u.origin;}).filter(value=>result.ipAccess!==false||!/^\d+\.\d+\.\d+\.\d+$/.test(new URL(value).hostname));
   addresses({...networkState,origin,port:Number(port),allowedOrigins:origins});accessProgress(holder,'访问设置已生效，请从下方选择可用地址。','good');actionFeedback(owner,'访问设置已生效',{duration:5000});
  }catch(error){accessProgress(holder,error.message,'error');actionFeedback(owner,error.message,{kind:'error'});throw error;}
 }
 async function load(resume=false){
  if(loading||(!resume&&changing)||issuing||!element.isConnected)return;loading=true;if(!ready){status.textContent='正在读取访问设置…';setControlBusy(save,true);}
  try{
   const [network,cert]=await Promise.all([api('panel-network'),api('certificate')]);if(!access.isConnected||element.querySelector('[data-access]')!==access)return;
   if(!ready){access.elements.port.value=network.port;access.elements.ipAccess.checked=network.ipAccess;const domain=cert.domain||cert.certificateDomain||'',field=certificate.elements.domain;if(field.tagName!=='SELECT'||domain&&[...field.options].some(option=>option.value===domain))field.value=domain;certificate.elements.email.value=cert.email||'';ready=true;}
   addresses(network);accessProgress(element.querySelector('[data-access-status]'),'访问设置已加载');
   lastCert=cert;certificateButton();const valid=cert.certificateStaging===false&&cert.notAfter>Date.now(),busy=!!cert.job||applicationActive(cert)||awaitingApply,error=!busy&&(cert.panelApplication?.state==='failed'?cert.panelApplication.error:cert.error);
   status.className='certificate-progress';status.innerHTML=badge(cert.job?'正在申请':busy?'正在应用证书':valid?'证书有效，自动续期':error?'申请未完成':'尚未申请',busy?'info':valid?'good':'warn')+(valid?`<p>有效期至 ${esc(new Date(cert.notAfter).toLocaleString('zh-CN',{hour12:false}))}</p>`:'')+(next&&!busy&&!error&&network.useDomainCertificate?badge('域名访问已启用','good'):'')+(error?`<p>${esc(error)}</p>`:'');
   button.disabled=busy;setControlBusy(button,busy);save.disabled=busy;use.disabled=!valid||busy||network.useDomainCertificate;if(next)certificate.elements.domain.disabled=busy;
   clearTimeout(timer);timer=null;if(busy&&element.open)timer=setTimeout(()=>{timer=null;void load();},2000);
  }catch(e){if(!e.cancelled)status.textContent=userMessage(e.message);}
  finally{loading=false;setControlBusy(save,false);}
 }
 onPanelResume(async()=>{if(!element.open)return;while(loading&&element.isConnected)await new Promise(r=>setTimeout(r,50));if(element.isConnected)await load(true);},{element});
 element.addEventListener('toggle',()=>{clearTimeout(timer);timer=null;if(element.open)void load();});
 certificate.onsubmit=e=>{e.preventDefault();action(button,async()=>{
  issuing=true;let result;
  try{
   const fields=Object.fromEntries(new FormData(certificate));accessProgress(status,'正在保存证书配置…','pending');
   await api('certificate',{method:'PUT',data:{domain:fields.domain,token:fields.token,email:fields.email,termsAccepted:certificate.elements.terms.checked,staging:false}});certificate.elements.token.value='';accessProgress(status,'正在提交证书申请…','pending');
   result=await api('certificate',{method:'POST',data:next?{autoApply:true,ipAccess:access.elements.ipAccess.checked}:{}});
  }catch(error){accessProgress(status,error.message,'error');throw error;}finally{issuing=false;}
  if(!next){await load();feedback(button,'已开始申请，状态会自动更新');return;}
  awaitingApply=true;void load();
  try{
   const url=await waitAccessChange(result),origin=new URL(url).origin;
   addresses({...networkState,origin,allowedOrigins:(networkState?.allowedOrigins||[]).filter(value=>result.ipAccess!==false||!/^\d+\.\d+\.\d+\.\d+$/.test(new URL(value).hostname)),useDomainCertificate:true});
   accessProgress(status,'证书已应用，域名访问已启用','good');accessProgress(element.querySelector('[data-access-status]'),'域名访问已启用，请使用下方可用地址。','good');button.textContent='续期证书';feedback(button,'证书已应用，域名访问已启用');
  }catch(error){const message=lastCert?.panelApplication?.state==='failed'?lastCert.panelApplication.error:error.message;accessProgress(status,message,'error');throw Error(message);}
  finally{awaitingApply=false;if(!applicationActive(lastCert)){clearTimeout(timer);timer=null;certificate.elements.domain.disabled=false;save.disabled=false;}}
 }).finally(()=>{if(timer){button.disabled=true;setControlBusy(button,true);}});};
 async function change(owner,useDomain){if(changing)return;changing=true;accessProgress(element.querySelector('[data-access-status]'),'正在提交访问设置…','pending');
  try{const result=await api('panel-network',{method:'PUT',data:{port:Number(access.elements.port.value),ipAccess:access.elements.ipAccess.checked,...(useDomain?{useDomainCertificate:true}:{})}});await nextAddress(result,owner);}catch(error){accessProgress(element.querySelector('[data-access-status]'),error.message,'error');throw error;}finally{changing=false;}}
 access.onsubmit=e=>{e.preventDefault();return action(save,()=>change(save,false));};
 use.onclick=()=>action(use,()=>change(use,true));
 void load();
}
