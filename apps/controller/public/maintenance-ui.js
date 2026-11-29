import{esc,badge}from'./ui-kit.mjs';
const mounted=new WeakSet();
export function controllerMaintenanceCard(meta){
 return `<details class="cc-card cc-maintenance" data-preserve><summary>系统维护与TCP加速</summary><div class="cc-form">${meta.systemChangesEnabled?'<p>这是整台VPS共用的TCP设置，同机的中转/出口与总控显示相同算法；不会更改其他VPS。</p><form data-tcp><label class="field">TCP加速<select name="mode"><option value="off">关闭</option><option value="bbr">BBR</option><option value="bbrx">BBRX（实验性功能）</option></select></label><p class="cc-hint">BBRX尚未验证相比原版BBR的性能收益，首次启用会自动安装依赖并编译。</p><div data-tcp-status role="status">展开后获取当前设置</div><div class="cc-actions"><button type="submit" class="primary" disabled>应用设置</button><button type="button" data-tcp-logs>查看配置日志</button></div></form>':'<p>本地预览未连接系统管理器。安装到服务器后可在此选择关闭、BBR或BBRX（实验性功能）。</p>'}</div></details>`;
}
export function mountControllerMaintenance(element,{api,action,dialog,feedback}){
 if(mounted.has(element))return;mounted.add(element);
 const form=element.querySelector('[data-tcp]');if(!form)return;
 const submit=form.querySelector('[type=submit]'),status=form.querySelector('[data-tcp-status]'),select=form.elements.mode;
 let timer=null,loading=false,ready=false;
 async function load({keepSelection=false}={}){
  if(loading||!element.isConnected)return;loading=true;
  try{
   const current=await api('tcp-acceleration'),running=current.job?.state==='running';
   if(!keepSelection)select.value=current.mode;
   select.querySelector('[value=bbrx]').disabled=!current.bbrxSupported;
   select.disabled=running;submit.disabled=running;ready=true;
   status.innerHTML=badge(running?'正在配置':current.job?.state==='failed'?'配置失败':'当前生效：'+current.effective,running?'info':current.job?.state==='failed'?'warn':'good')+(current.job?.message?`<p>${esc(current.job.message)}</p>`:'');
   clearTimeout(timer);if(running&&element.open)timer=setTimeout(()=>load(),2000);
  }catch(e){status.textContent=e.message;if(!ready)submit.disabled=true;}
  finally{loading=false;}
 }
 element.addEventListener('toggle',()=>{clearTimeout(timer);if(element.open)void load();});
 form.onsubmit=e=>{e.preventDefault();if(!ready)return;const mode=select.value;action(submit,async()=>{await api('tcp-acceleration',{method:'PUT',data:{mode}});await load({keepSelection:true});feedback(submit,'已提交配置，请等待生效检查');}).finally(()=>{if(select.disabled)submit.disabled=true;});};
 form.querySelector('[data-tcp-logs]').onclick=e=>action(e.currentTarget,async()=>{const value=await api('controller-system/logs'),d=dialog('TCP加速配置日志','<pre class="cc-log"></pre>');d.querySelector('pre').textContent=typeof value==='string'?value:value.text||value.output||value.logs||JSON.stringify(value,null,2);});
}
