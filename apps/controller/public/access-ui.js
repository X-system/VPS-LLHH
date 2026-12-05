import{setControlBusy}from'./ui-feedback.mjs';
import{waitAccessChange}from'./ui-access-change.mjs';
import{communicationCard,mountCommunication}from'./ui-communication.mjs';
import{esc,badge}from'./ui-kit.mjs';
const mounted=new WeakMap();
export function controllerAccessCard(meta){
 if(!meta.systemChangesEnabled)return'';
 return `<details class="cc-card cc-access" data-key="controller-access" data-preserve><summary>访问地址与证书</summary><div class="cc-backup-grid"><section><h3>面板访问</h3>${meta.transport?.httpFallback?'<p class="cc-feedback error">当前为临时HTTP入口，连接未加密。IP证书会按安装策略重试，也可在右侧配置域名证书。</p>':''}<form data-access><label class="field">管理端口<input name="port" type="number" min="1" max="65535" required></label><label class="cc-check"><input name="ipAccess" type="checkbox">启用IP地址访问</label><div class="cc-actions"><button type="submit" class="primary" disabled>保存访问设置</button></div></form><div data-access-status role="status"></div></section><section><h3>域名证书与自动续期</h3><ol class="cc-access-steps"><li>在Cloudflare添加域名的A记录，指向这台服务器，选择“仅DNS”。<a href="https://dash.cloudflare.com/" target="_blank" rel="noopener noreferrer">打开Cloudflare →</a></li><li>创建只授权该域名的API令牌，权限选择“DNS编辑”和“区域读取”。<a href="https://dash.cloudflare.com/profile/api-tokens" target="_blank" rel="noopener noreferrer">创建令牌 →</a></li><li>把域名、令牌和联系邮箱填写在下面。</li></ol><form data-certificate><label class="field">完整域名<input name="domain" required placeholder="panel.example.com" autocomplete="off"></label><label class="field">Cloudflare API令牌<input name="token" type="password" placeholder="已保存时，留空保留原令牌" autocomplete="off"></label><label class="field">证书联系邮箱<input name="email" type="email" required placeholder="可收信的邮箱"></label><label class="cc-check"><input name="terms" type="checkbox" required>同意<a href="https://letsencrypt.org/repository/" target="_blank" rel="noopener noreferrer">证书服务条款</a></label><div data-certificate-status role="status">展开后获取证书状态</div><div class="cc-actions"><button type="submit" class="primary" disabled>保存并申请证书</button><button type="button" data-use-certificate disabled>使用此证书</button></div></form></section></div></details>`;
}
export function mountControllerAccess(element,{api,action,dialog,feedback,next=false}){
 if(!next&&!element.querySelector('[data-communication-state]')){element.querySelector('[data-access]').insertAdjacentHTML('afterend',communicationCard());mountCommunication(element.querySelector('[data-communication-state]'),{api});}
 const activeForm=element.querySelector('[data-access]');if(mounted.get(element)===activeForm)return;mounted.set(element,activeForm);
 const access=element.querySelector('[data-access]'),certificate=element.querySelector('[data-certificate]'),button=certificate.querySelector('[type=submit]'),use=certificate.querySelector('[data-use-certificate]'),save=access.querySelector('[type=submit]'),status=certificate.querySelector('[data-certificate-status]');let timer=null,loading=false,ready=false;
 async function nextAddress(result){const url=await waitAccessChange(result),status=element.querySelector('[data-access-status]');status.replaceChildren();const a=document.createElement('a');a.href=url;a.textContent='已完成 · 打开新入口';a.className='button';status.append(a);}
 async function load(){
  if(loading||!element.isConnected)return;loading=true;if(!ready){status.textContent='正在读取访问设置…';setControlBusy(save,true);}
  try{
   const [network,cert]=await Promise.all([api('panel-network'),api('certificate')]);if(!access.isConnected||element.querySelector('[data-access]')!==access)return;
   if(!ready){access.elements.port.value=network.port;access.elements.ipAccess.checked=network.ipAccess;certificate.elements.domain.value=cert.domain||'';certificate.elements.email.value=cert.email||'';ready=true;}
   element.querySelector('[data-access-status]').textContent='当前地址：'+network.origin;
   const valid=cert.certificateStaging===false&&cert.notAfter>Date.now();
   status.innerHTML=badge(cert.job?'正在申请':valid?'证书有效，自动续期':cert.error?'申请未完成':'尚未申请',cert.job?'info':valid?'good':'warn')+(valid?`<p>有效期至 ${esc(new Date(cert.notAfter).toLocaleString('zh-CN',{hour12:false}))}</p>`:'')+(cert.error?`<p>${esc(cert.error)}</p>`:'');
   button.disabled=!!cert.job;save.disabled=!!cert.job;use.disabled=!valid||!!cert.job||network.useDomainCertificate;
   clearTimeout(timer);if(cert.job&&element.open)timer=setTimeout(()=>load(),2000);
  }catch(e){status.textContent=e.message;}
  finally{loading=false;setControlBusy(save,false);}
 }
 element.addEventListener('toggle',()=>{clearTimeout(timer);if(element.open)void load();});
 certificate.onsubmit=e=>{e.preventDefault();action(button,async()=>{const fields=Object.fromEntries(new FormData(certificate));await api('certificate',{method:'PUT',data:{domain:fields.domain,token:fields.token,email:fields.email,termsAccepted:certificate.elements.terms.checked,staging:false}});certificate.elements.token.value='';await api('certificate',{method:'POST',data:{}});await load();feedback(button,'已开始申请，状态会自动更新');}).finally(()=>{if(timer)button.disabled=true;});};
 access.onsubmit=e=>{e.preventDefault();action(save,async()=>{const result=await api('panel-network',{method:'PUT',data:{port:Number(access.elements.port.value),ipAccess:access.elements.ipAccess.checked}});await nextAddress(result);});};
 use.onclick=()=>action(use,async()=>{const result=await api('panel-network',{method:'PUT',data:{port:Number(access.elements.port.value),ipAccess:access.elements.ipAccess.checked,useDomainCertificate:true}});await nextAddress(result);});
 void load();
}
