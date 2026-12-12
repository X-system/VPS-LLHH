import{userMessage}from'./ui-messages.mjs';
import{welcomeActivation}from'./ui-activation.mjs';
import{esc,icon}from'./ui-kit.mjs';
import{pairingControls}from'./ui-pairing.mjs';
const labels={account:'设置账户',name:'服务器名称',protocols:'选择协议',certificate:'域名与证书',bark:'手机提醒',pairing:'连接出口',review:'自动配置'};
export async function renderOnboarding(root,ctx){
 const data=await ctx.api('onboarding');Object.assign(ctx.state.meta,data.meta);
 if(!data.active)return ctx.navigate('overview');
 if(data.step==='welcome'){
  welcomeActivation(root,{activate:async()=>{
   try{const result=await ctx.api('onboarding',{method:'POST',data:{step:'welcome'}});Object.assign(ctx.state.meta,result.meta);}
   catch(e){if(e.network){const current=await ctx.api('onboarding');if(current.step!=='welcome'){Object.assign(ctx.state.meta,current.meta);return;}}throw e;}
  },advance:()=>renderOnboarding(root,ctx)});return;
 }
 const visibleSteps=data.steps.filter(id=>id!=='welcome'),index=visibleSteps.indexOf(data.step),draft=data.draft;
 root.innerHTML=`<div class="onboarding-page"><aside class="onboarding-sidebar"><div class="onboarding-brand">${icon('network')} 服务器管理</div><strong>${data.role==='controller'?'总控端':data.role==='exit'?'出口端':'中转端'}首次设置</strong><ol>${visibleSteps.map((id,i)=>`<li class="${i===index?'current':i<index?'done':''}"><span>${i<index?'✓':i+1}</span>${labels[id]}</li>`).join('')}</ol></aside><main class="onboarding-main"><div class="onboarding-step">第 ${index+1} 步，共 ${visibleSteps.length} 步</div><h1>${labels[data.step]}</h1><div data-onboarding-body></div><p class="form-error" role="alert" hidden></p></main></div>`;
 const steps=root.querySelector('.onboarding-sidebar ol'),currentStep=steps.querySelector('.current');if(matchMedia('(max-width:820px)').matches&&currentStep){const item=currentStep.getBoundingClientRect(),list=steps.getBoundingClientRect();steps.scrollLeft+=item.left-list.left-steps.clientWidth/2+item.width/2;}
 const body=root.querySelector('[data-onboarding-body]'),error=root.querySelector('[role=alert]'),next='<button class="primary" type="submit">保存并继续</button>';
 const fields={
  account:`<p>${data.accountConfigured?'可以修改管理账户；密码留空则保留原密码。':'创建你的管理账户。用户名和密码由你设置。'}</p><form><label class="field">用户名<input name="username" autocomplete="username" required maxlength="48" value="${esc(data.username||'')}" placeholder="例如：我的管理员"></label><label class="field">密码<input name="password" type="password" autocomplete="new-password" ${data.accountConfigured?'':'required'} placeholder="${data.accountConfigured?'留空保留原密码':'请输入密码'}"></label><label class="field">再输入一次密码<input name="repeat" type="password" autocomplete="new-password" ${data.accountConfigured?'':'required'}></label>${next}</form>`,
  name:`<form><label class="field">服务器名称<input name="serverName" required maxlength="48" value="${esc(draft.serverName||'')}" placeholder="例如：香港中转一号"></label>${next}</form>`,
  protocols:`<form><label class="protocol-choice"><input type="checkbox" name="protocol" value="hy2" ${(draft.protocols||['hy2']).includes('hy2')?'checked':''}><span><strong>Hy2</strong></span></label><label class="protocol-choice"><input type="checkbox" name="protocol" value="vmess" ${draft.protocols?.includes('vmess')?'checked':''}><span><strong>原始 TCP</strong></span></label><label class="protocol-choice"><input type="checkbox" name="protocol" value="trojan" ${draft.protocols?.includes('trojan')?'checked':''}><span><strong>Trojan TCP + TLS</strong></span></label>${next}</form>`,
  certificate:`<ol class="certificate-guide"><li><strong>准备代理域名</strong><a href="https://dash.cloudflare.com/" target="_blank" rel="noopener noreferrer">打开Cloudflare →</a></li><li><strong>创建证书令牌</strong><a href="https://dash.cloudflare.com/profile/api-tokens" target="_blank" rel="noopener noreferrer">打开令牌创建页 →</a> <a href="https://developers.cloudflare.com/fundamentals/api/get-started/create-token/" target="_blank" rel="noopener noreferrer">查看官方步骤图 →</a></li><li><strong>粘贴到下面</strong></li></ol><form><label class="field">完整代理域名<input name="domain" value="${esc(draft.domain||'')}" required placeholder="例如：hk.example.com"></label><label class="field">Cloudflare令牌<input name="token" type="password" autocomplete="off" ${data.hasCertificateSettings?'':'required'} placeholder="${data.hasCertificateSettings?'留空保留已保存的令牌':'粘贴刚才创建的完整令牌'}"></label><label class="field">证书联系邮箱<input name="email" type="email" ${data.hasCertificateSettings?'':'required'} placeholder="${data.hasCertificateSettings?'留空保留已保存的联系邮箱':'任意可收件邮箱，用于证书事务'}"></label><details><summary>无法自动识别区域时，手动填写</summary><label class="field">Cloudflare区域ID<input name="zoneId" placeholder="在域名概览页复制区域ID"></label></details><label class="check-row"><input type="checkbox" name="termsAccepted" required>我同意 <a href="https://letsencrypt.org/repository/" target="_blank" rel="noopener noreferrer">证书机构服务条款</a></label><button class="primary" type="submit">检查并申请证书</button><p class="certificate-job-state" role="status"></p></form>`,
  bark:`<form><label class="field">Bark推送链接<input name="url" type="password" autocomplete="off" placeholder="https://服务地址/你的推送密钥"></label><div class="actions">${next}<button type="button" data-skip>稍后配置</button></div></form>`,
  pairing:data.role==='exit'?'<div data-pairing></div><button class="primary" type="button" data-next>继续</button>':`<form><label class="protocol-choice"><input type="radio" name="useAtt" value="no" ${!draft.useAtt?'checked':''}><span><strong>先使用本机直出</strong></span></label><label class="protocol-choice"><input type="radio" name="useAtt" value="yes" ${draft.useAtt?'checked':''}><span><strong>连接ATT出口</strong></span></label><div data-pairing ${draft.useAtt?'':'hidden'}></div>${next}</form>`,
  review:`<div class="onboarding-summary"><p>服务器：<strong>${esc(draft.serverName)}</strong></p><p>角色：${data.role==='exit'?'出口端':'中转端'}</p>${data.role==='relay'?`<p>协议：${draft.protocols?.map(id=>id==='hy2'?'Hy2':id==='trojan'?'Trojan TCP + TLS':'原始 TCP').join('、')}</p><p>出口：${draft.useAtt?'本机直出 + ATT出口':'本机直出'}</p>`:''}</div><div data-job-state role="status"></div>${draft.recovery?'<label class="check-row"><input type="checkbox" name="releaseRecovery">确认解除恢复保护，并开启所选服务</label>':''}<button type="button" class="primary" data-finish ${data.job?.state==='running'?'disabled':''}>${data.job?.state==='done'?'配置完成，进入面板':data.job?.state==='failed'?'重新检查并配置':'完成配置并开启服务'}</button>`
 };
 if(data.role==='controller'&&data.step==='review')fields.review='<div data-job-state role="status"></div><button type="button" class="primary" data-finish>进入总控</button>';
 body.innerHTML=fields[data.step];
 if(data.step==='certificate'){
  const email=body.querySelector('[name=email]'),wrap=document.createElement('div'),fill=document.createElement('button');wrap.className='input-action-wrap';email.before(wrap);wrap.append(email);fill.type='button';fill.textContent='自动填写';fill.title='生成示例邮箱，无法接收证书邮件；需要邮件提醒请填写可收件邮箱';fill.onclick=()=>{const domain=body.querySelector('[name=domain]').value.trim();if(!domain){body.querySelector('[name=domain]').focus();return;}email.value='llhh-'+Array.from(crypto.getRandomValues(new Uint8Array(16)),value=>value.toString(16).padStart(2,'0')).join('')+'@'+domain;email.dispatchEvent(new Event('input',{bubbles:true}));};wrap.append(fill);
 }
 if(data.step==='bark'){
  const input=body.querySelector('[name=url]'),label=input.parentElement,heading=document.createElement('div'),test=document.createElement('button'),wrap=document.createElement('div'),result=document.createElement('span');heading.className='bark-test-heading';heading.textContent='Bark推送链接';test.type='button';test.setAttribute('aria-label','推送测试');test.textContent='推送测试';test.hidden=true;heading.append(test);label.firstChild.remove();label.prepend(heading);wrap.className='input-action-wrap';input.before(wrap);wrap.append(input,result);result.hidden=true;input.oninput=()=>{test.hidden=!input.value.trim();result.hidden=true;};test.onclick=async()=>{const value=input.value.trim();test.disabled=true;result.hidden=true;try{await ctx.api('bark/test',{method:'POST',data:{pushUrl:value}});if(input.value.trim()===value){result.className='input-result';result.textContent='✓';result.title='推送服务已受理';result.hidden=false;}}catch(e){if(input.value.trim()===value){result.className='input-result failed';result.textContent='×';result.title=e.message;result.hidden=false;}}finally{test.disabled=false;}};
 }

 const pendingButtons=[...body.querySelectorAll('form button[type=submit],[data-next],[data-finish]')].filter(button=>!button.disabled);pendingButtons.forEach(button=>button.disabled=true);
 const showError=e=>{error.hidden=false;error.textContent=userMessage(e.message||String(e));};
 let submitting=false;
 const submit=async input=>{
  if(submitting)return;submitting=true;const controls=[...body.querySelectorAll('button')].map(button=>({button,disabled:button.disabled}));controls.forEach(({button})=>button.disabled=true);error.hidden=true;
  try{const result=await ctx.api('onboarding',{method:'POST',data:{step:data.step,...input}});if(result.csrf)ctx.state.csrf=result.csrf;Object.assign(ctx.state.meta,result.meta);if(root.isConnected)await renderOnboarding(root,ctx);}
  catch(e){
   if(e.network)try{const session=await ctx.api('session');ctx.state.csrf=session.csrf;Object.assign(ctx.state.meta,session);const current=await ctx.api('onboarding');if(!current.active||current.step!==data.step||current.job?.state==='running'||data.step==='certificate'&&current.draft?.domain){Object.assign(ctx.state.meta,current.meta);await renderOnboarding(root,ctx);return;}}catch{}
   showError(e);
  }finally{submitting=false;for(const {button,disabled}of controls)if(button.isConnected)button.disabled=disabled;}
 };
 const form=body.querySelector('form');if(form)form.onsubmit=event=>{
  event.preventDefault();const values=Object.fromEntries(new FormData(form));
  if(data.step==='account'&&values.password!==values.repeat)return showError(new Error('两次输入的密码不一致'));
  if(data.step==='protocols')values.protocols=[...form.querySelectorAll('[name=protocol]:checked')].map(input=>input.value);
  if(data.step==='certificate')values.termsAccepted=form.elements.termsAccepted.checked;
  if(data.step==='pairing')values.useAtt=values.useAtt==='yes';submit(values);
 };
 const skip=body.querySelector('[data-skip]');if(skip)skip.onclick=()=>submit({skip:true});
 const finish=body.querySelector('[data-finish]');if(finish)finish.onclick=()=>submit({confirmed:true,releaseRecovery:body.querySelector('[name=releaseRecovery]')?.checked===true});
 const advance=body.querySelector('[data-next]');if(advance)advance.onclick=()=>submit({});
 const holder=body.querySelector('[data-pairing]');if(holder){await pairingControls(holder,ctx,{onBound:async()=>{if(!body.isConnected)return;if(data.role==='relay'){const choice=body.querySelector('[name=useAtt][value=yes]');if(choice)choice.checked=true;await submit({useAtt:true});}else await submit({});}});body.querySelectorAll('[name=useAtt]').forEach(input=>input.onchange=()=>{holder.hidden=form.elements.useAtt.value!=='yes';});}
 if(data.step==='certificate'&&draft.domain){
  const status=body.querySelector('.certificate-job-state'),originalSubmit=form.onsubmit;let busy=false,dirty=false;form.addEventListener('input',event=>{if(event.target.name==='termsAccepted')return;dirty=true;if(form.noValidate){form.noValidate=false;form.onsubmit=originalSubmit;delete status.dataset.success;status.textContent='配置已修改，请重新检查并申请证书。';body.querySelector('button[type=submit]').textContent='检查并申请证书';}delete status.dataset.success;status.textContent='配置已修改，请重新检查并申请证书。';});
  const tick=async()=>{if(!body.isConnected){clearInterval(timer);return;}if(busy||dirty)return;busy=true;try{const cert=await ctx.api('certificate');if(!body.isConnected||dirty)return;status.textContent=cert.job?'正在申请证书，验证域名可能需要几分钟…':cert.ok===false?'申请未完成，请检查上面的域名、令牌和邮箱后重试。':'正在检查证书结果…';if(cert.certificateStaging===false&&cert.certificateDomain===draft.domain&&cert.notAfter>Date.now()){clearInterval(timer);status.dataset.success="";status.textContent="证书申请成功，可以继续下一步。";const button=body.querySelector("button[type=submit]");button.textContent="下一步";form.noValidate=true;form.onsubmit=event=>{event.preventDefault();submit({check:true});};}}catch(e){showError(e);}finally{busy=false;}};
  const timer=setInterval(tick,2000);tick();
 }
 if(data.step==='review'){
  const status=body.querySelector('[data-job-state]');status.className='certificate-job-state';if(data.job?.state==='done')status.dataset.success='';status.textContent=data.job?.state==='failed'?data.job.message:data.job?.phase||'等待你确认开始。';
  if(data.job?.state==='running'){let busy=false;const timer=setInterval(async()=>{if(!body.isConnected){clearInterval(timer);return;}if(busy)return;busy=true;try{const current=await ctx.api('onboarding');status.textContent=current.job?.phase||'正在配置…';if(!current.active||current.job?.state!=='running'){clearInterval(timer);await renderOnboarding(root,ctx);}}catch(e){showError(e);}finally{busy=false;}},1000);}
 }
 const forward=body.querySelector('form button[type=submit],form button:not([type]),[data-next],[data-finish]');
 const canGoBack=data.step!=='account'&&index>0&&data.job?.state!=='running';
 if(forward||canGoBack){
  const footer=document.createElement('div');footer.className='onboarding-actions';const parent=forward?.closest('form')||body;
  if(canGoBack){const back=document.createElement('button');back.type='button';back.className='onboarding-previous';back.innerHTML='<span aria-hidden="true">←</span> 上一步';back.onclick=()=>submit({back:true});footer.append(back);}else footer.append(document.createElement('span'));
  if(forward){const actions=forward.parentElement.classList.contains('actions')?forward.parentElement:forward;footer.append(actions);forward.classList.add('onboarding-next');}
  parent.append(footer);
 }

 pendingButtons.forEach(button=>{if(button.isConnected)button.disabled=false;});body.dataset.ready='true';
}
