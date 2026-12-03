import{actionFeedback}from'./ui-feedback.mjs';
import{esc,bytes,rate}from'./ui-kit.mjs';
import{lastOnline}from'./presence.mjs';
import{frameDialog,pinUserEditorActions}from'./ui-dialog.mjs';

const lineStatus=line=>line.state==='available'?'正常':line.state==='configuring'?'正在配置中':line.reason==='尚未开通'?'未开通':line.reason==='线路未启动'||line.reason==='已停止服务'?'已停止':line.state==='unavailable'?'当前不可用':'正在确认';
const lineDetail=line=>line.reason==='尚未开通'||line.reason===lineStatus(line)?'':line.reason||'';
const clock=value=>{if(!value)return'';const date=new Date(value);return new Date(date.getTime()-date.getTimezoneOffset()*60000).toISOString().slice(0,16);};
export async function openUserDetails(user,ctx,options={}){
 const loaded=user?await ctx.api('users/'+user.id):{lines:(await ctx.api('line-catalog')).lines},current=loaded.user||user;
 const ordered=['hy2.direct','vmess.direct','hy2.att','vmess.att'].map(id=>loaded.lines.find(line=>line.id===id)).filter(Boolean);
 const initial=ordered.find(line=>line.state==='available')||ordered.find(line=>line.state==='unknown')||ordered.find(line=>line.reason!=='尚未开通')||ordered.find(line=>line.id==='hy2.direct');
 const selected=new Set(current?.lines||(current?loaded.lines.filter(line=>current.protocols.includes(line.protocol)&&current.exits.includes(line.exit)).map(line=>line.id):initial?[initial.id]:[]));
 const dialog=document.createElement('dialog');dialog.className='user-details-dialog user-editor'+(options.firstUser?' first-user-dialog':'');
 const stats=current?`<section class="editor-usage" aria-label="流量用量">
   <div class="user-detail-metrics">${[
    ['累计已用',current.up+current.down],
    ['今日流量',loaded.usage.today.up+loaded.usage.today.down],
    ['本月流量',loaded.usage.month.up+loaded.usage.month.down]
   ].map(([label,value])=>`<div><small>${label}</small><strong>${bytes(value)}</strong></div>`).join('')}</div>
   <p class="user-detail-presence">${esc(lastOnline(current).label)} · ↑ ${rate(current.speedUp??0)} ↓ ${rate(current.speedDown??0)}</p>
  </section>`:'';
 const lines=loaded.lines.map(line=>`<label class="user-line-choice">
   <input type="checkbox" name="line" value="${esc(line.id)}" ${selected.has(line.id)?'checked':''}>
   <span class="editor-line-name"><strong>${esc(line.name)}</strong>
    <span data-line-status="${esc(line.id)}" class="badge ${line.state==='available'?'good':line.state==='unavailable'?'neutral':'warn'}">${lineStatus(line)}</span>
    <small data-line-detail="${esc(line.id)}" ${lineDetail(line)?'':'hidden'}>${esc(lineDetail(line))}</small>
   </span></label>`).join('');
 dialog.innerHTML=`<div class="dialog-heading"><h2>${current?'编辑用户':options.firstUser?'创建第一个用户':'添加用户'}</h2>
  ${options.firstUser?'':'<button type="button" class="icon-button" data-close aria-label="关闭用户详情">×</button>'}</div>
  ${options.firstUser?'<p>创建用户后即可复制订阅链接。</p>':''}${stats}
  <form>
   <div class="editor-identity">
    <label class="field">用户名称<input name="name" required maxlength="48" value="${esc(current?.name||'')}" placeholder="请输入用户名称"></label>
    <label class="check-row"><input type="checkbox" name="enabled" ${current?.enabled!==false?'checked':''}>启用用户</label>
   </div>
   <div class="user-detail-fields">
    <label class="field">流量上限（GB）<input name="quota" type="number" min="0" step="any" value="${current?.quota==null?'':current.quota/1073741824}" placeholder="留空则不限额"><small>上传与下载合计，0 表示无可用流量</small></label>
    <label class="field">到期时间<input name="expires" type="datetime-local" value="${clock(current?.expires)}"><small>按本地时间，留空则长期有效</small></label>
   </div>
   <fieldset class="user-line-picker"><legend>可用线路</legend><div class="editor-lines">${lines}</div></fieldset>
   <div class="user-detail-footer">${current?'<button type="button" class="danger" data-delete-user>删除用户</button>':''}
    <div class="actions">${options.firstUser?'<button type="button" data-controller>不创建，采用总控端模式</button>':'<button type="button" data-close>取消</button>'}
    <button type="submit" class="primary">${options.firstUser?'创建用户':'保存'}</button></div>
   </div>
  </form>`;
 frameDialog(dialog,{dismissible:!options.firstUser});pinUserEditorActions(dialog);
 document.body.append(dialog);dialog.showModal();let refreshing=false;
 const refreshLines=async()=>{if(!dialog.isConnected){clearInterval(refreshTimer);return;}if(refreshing)return;refreshing=true;try{const latest=await ctx.api('line-catalog');if(!dialog.isConnected)return;loaded.lines=latest.lines;for(const line of latest.lines){const status=dialog.querySelector('[data-line-status="'+line.id+'"]'),detail=dialog.querySelector('[data-line-detail="'+line.id+'"]');if(status){status.textContent=lineStatus(line);status.className='badge '+(line.state==='available'?'good':line.state==='unavailable'?'neutral':'warn');}if(detail){detail.textContent=lineDetail(line);detail.hidden=!detail.textContent;}}}catch{}finally{refreshing=false;}};
 const refreshTimer=setInterval(refreshLines,2000);const close=()=>{clearInterval(refreshTimer);dialog.close();dialog.remove();};
 dialog.querySelectorAll('[data-close]').forEach(button=>button.onclick=()=>{close();options.onCancel?.();});dialog.oncancel=event=>{if(options.firstUser){event.preventDefault();return;}clearInterval(refreshTimer);dialog.remove();options.onCancel?.();};
 const controller=dialog.querySelector('[data-controller]');if(controller)controller.onclick=async()=>{controller.disabled=true;try{await options.onController();close();}catch(e){actionFeedback(controller,e.message,{kind:'error'});controller.disabled=false;}};
 const error=(message,owner)=>actionFeedback(owner||dialog.querySelector('[type=submit]'),message,{kind:'error'});
 dialog.querySelector('form').onsubmit=async event=>{
  event.preventDefault();const form=event.currentTarget,button=dialog.querySelector('[type=submit]'),lines=[...form.querySelectorAll('[name=line]:checked')].map(input=>input.value);
  const protocols=[...new Set(lines.map(id=>id.split('.')[0]))],exits=[...new Set(lines.map(id=>id.split('.')[1]))];
  const data={name:form.elements.name.value,enabled:form.elements.enabled.checked,lines,protocols:protocols.length?protocols:['hy2'],exits:exits.length?exits:['direct'],quota:form.elements.quota.value===''?null:Math.round(Number(form.elements.quota.value)*1073741824),expires:form.elements.expires.value?new Date(form.elements.expires.value).getTime():null};
  button.disabled=true;try{const result=await ctx.api(current?'users/'+current.id:'users',{method:current?'PATCH':'POST',data});close();ctx.toast('用户已保存，运行线路的权限正在同步');if(options.onSaved)try{await options.onSaved(result.user);}catch(e){ctx.toast(e.message,undefined,'error');}else await ctx.navigate('users');}catch(e){error(e.message,button);button.disabled=false;}
 };
 const remove=dialog.querySelector('[data-delete-user]');if(remove)remove.onclick=async()=>{
  if(!confirm('删除“'+current.name+'”？原订阅将失效，本月已用流量归入“已删除的用户”。'))return;
  remove.disabled=true;try{await ctx.api('users/'+current.id,{method:'DELETE',data:{confirmed:true}});close();ctx.toast('用户已删除，原订阅失效，连接权限正在撤销');await ctx.navigate('users');}catch(e){error(e.message,remove);remove.disabled=false;}
 };
}
