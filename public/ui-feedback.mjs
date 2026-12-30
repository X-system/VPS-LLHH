import{armNoticeSound,playNoticeSound}from'./ui-notice-sound.mjs';
import{userMessage}from'./ui-messages.mjs';
import{logoLoader}from'./ui-brand.mjs';
const overlays=new Map();
export function showOverlay(node,{owner}={}){
 overlays.set(node,{owner});const parent=owner?.closest('dialog[open],[role=dialog][aria-modal=true]')||[...document.querySelectorAll('dialog[open]')].at(-1)||document.body;
 if(node.parentElement!==parent){if(node.hidePopover&&node.matches(':popover-open'))node.hidePopover();parent.append(node);}
 if(typeof node.showPopover==='function'){node.setAttribute('popover','manual');if(!node.matches(':popover-open'))node.showPopover();}
}
export function hideOverlay(node){if(!node)return;overlays.delete(node);if(node.hidePopover&&node.matches(':popover-open'))node.hidePopover();}
const wrapped=Symbol('feedback-wrapper'),pending=new WeakSet(),messages=new WeakMap(),visibleMessages=new Set();let lastControl=null;
export function setControlBusy(owner,busy){
 if(!owner)return;
 if(busy){if(!owner.hasAttribute('data-busy'))owner.style.setProperty('--button-spinner',getComputedStyle(owner).color);owner.dataset.busy='';owner.setAttribute('aria-busy','true');}
 else{delete owner.dataset.busy;owner.removeAttribute('aria-busy');owner.style.removeProperty('--button-spinner');}
}
function descriptor(owner){return{ownerId:owner.id,formId:owner.closest('form')?.id,text:owner.textContent.trim(),dialog:!!owner.closest('dialog'),transient:!!owner.closest('[popover],.health-popup')};}
function replacement(key){if(key.dialog||key.transient)return null;if(key.ownerId)return document.getElementById(key.ownerId);const scope=key.formId?document.getElementById(key.formId):document;return [...(scope?.querySelectorAll('button')||[])].find(n=>n.textContent.trim()===key.text);}
function discard(entry){if(entry.closing)return;entry.closing=true;entry.sound?.cancel();cancelAnimationFrame(entry.timer);visibleMessages.delete(entry);if(messages.get(entry.owner)===entry)messages.delete(entry.owner);entry.node.dataset.leaving='';placeAll();const remove=()=>{hideOverlay(entry.node);entry.node.remove();};if(matchMedia('(prefers-reduced-motion: reduce)').matches)remove();else setTimeout(remove,320);}
const mobileNotice=()=>matchMedia('(max-width:600px)').matches;
function placeAll(){
 const mobile=mobileNotice();let offset=mobile?12:20;
 for(const entry of mobile?[...visibleMessages]:[...visibleMessages].reverse()){
  if(entry.closing||!entry.node.isConnected)continue;
  entry.node.toggleAttribute('data-mobile-notice',mobile);
  if(mobile&&entry.kind==='health'){
   const header=document.querySelector('.topbar');
   if(header)offset=Math.max(offset,Math.ceil(header.getBoundingClientRect().bottom)+8);
  }
  const old=parseFloat(entry.node.style.top),top=mobile?offset:Math.max(12,innerHeight-offset-entry.node.offsetHeight);
  entry.node.style.left=Math.max(12,mobile?(innerWidth-entry.node.offsetWidth)/2:innerWidth-entry.node.offsetWidth-20)+'px';
  entry.node.style.top=top+'px';
  if(!entry.dragging&&Number.isFinite(old)&&old!==top&&!matchMedia('(prefers-reduced-motion: reduce)').matches)entry.node.animate([{translate:'0 '+(old-top)+'px'},{translate:'0 0'}],{duration:220,easing:'ease-out'});
  offset+=entry.node.offsetHeight+12;
 }
}
function place(entry,owner){showOverlay(entry.node,{owner:entry.key.dialog||entry.key.transient?owner:undefined});entry.owner=owner;messages.set(owner,entry);placeAll();}
export function feedbackAnchor(){return lastControl?.isConnected?lastControl:lastControl?replacement(descriptor(lastControl)):null;}

export function actionFeedback(owner,message,{kind='success',duration,activate}={}){
 if(message?.cancelled||message==='页面已暂停读取，返回后自动同步。')return;message=userMessage(message);if(kind==='success'&&/^(?:操作未完成|页面运行异常|浏览器未允许|连接失败|请求超时|权限不足|身份验证失败)/.test(message))kind='error';
 if(owner&&!owner.isConnected){owner=replacement(descriptor(owner));if(!owner)return;}
 owner=owner||feedbackAnchor();if(!owner)owner=document.querySelector('dialog[open] button,#page .primary,#page button:not([data-page]),.onboarding-main button');if(!owner)return;
 // A pending operation is replaced by its own result; independent notices stack.
 const pendingEntry=messages.get(owner);if(pendingEntry?.kind==='pending')discard(pendingEntry);
 const node=document.createElement('div');node.className='action-feedback';node.dataset.kind=kind;node.setAttribute('aria-live',['error','health'].includes(kind)?'assertive':'polite');node.setAttribute('role',['error','health'].includes(kind)?'alert':'status');
 const text=document.createElement('span'),close=document.createElement('button');text.className='action-feedback-message';text.textContent=message;close.type='button';close.className='action-feedback-close';close.setAttribute('aria-label','关闭操作提示');close.innerHTML='<svg class="action-feedback-countdown" viewBox="0 0 32 32" aria-hidden="true"><circle class="countdown-track" cx="16" cy="16" r="13"/><circle class="countdown-progress" cx="16" cy="16" r="13" pathLength="1"/></svg><span aria-hidden="true">×</span>';node.append(text,close);
 const track=document.createElement('div'),bar=document.createElement('i');track.className='action-feedback-timeline';track.setAttribute('aria-hidden','true');track.append(bar);node.append(track);
 const total=duration??(kind==='error'?10000:5000),entry={node,message:text,key:descriptor(owner),kind,total,remaining:total,paused:false,last:performance.now(),progress:close.querySelector('.countdown-progress')};visibleMessages.add(entry);place(entry,owner);node.dataset.duration=String(total);close.onclick=()=>discard(entry);
 const paint=()=>{const ratio=entry.total?entry.remaining/entry.total:1;entry.progress.style.strokeDashoffset=String(1-ratio);bar.style.transform='scaleX('+ratio+')';};
 function tick(now){if(entry.closing)return;if(!entry.paused)entry.remaining=Math.max(0,entry.remaining-(now-entry.last));entry.last=now;paint();if(entry.remaining<=0){discard(entry);return;}entry.timer=requestAnimationFrame(tick);}
 const pause=()=>{if(!entry.paused){if(entry.arrived)entry.remaining=Math.max(0,entry.remaining-(performance.now()-entry.last));entry.paused=true;node.dataset.paused='';paint();}};
 const resume=({touch=false}={})=>{if(!touch&&node.matches(':hover')||node.contains(document.activeElement))return;entry.paused=false;entry.last=performance.now();delete node.dataset.paused;};node.addEventListener('mouseenter',pause);node.addEventListener('mouseleave',resume);node.addEventListener('focusin',pause);node.addEventListener('focusout',()=>queueMicrotask(resume));
 const sound=()=>{if(!entry.closing)entry.sound??=playNoticeSound(kind,{visible:()=>!entry.closing&&node.isConnected});};
 if(mobileNotice())node.addEventListener('animationstart',event=>{
  if(event.target===node&&event.animationName==='operation-notice-mobile-in')sound();
 });
 const begin=()=>{if(entry.closing||entry.arrived)return;entry.arrived=true;sound();node.dataset.arrived='';entry.last=performance.now();entry.paused=node.matches(':hover')||node.contains(document.activeElement);if(entry.paused)node.dataset.paused='';if(total&&kind!=='pending'){paint();entry.timer=requestAnimationFrame(tick);}else close.querySelector('svg').hidden=true;};
 if(!total||kind==='pending'){close.querySelector('svg').hidden=true;track.hidden=true;}else paint();
 let gesture=null,suppressClick=false;
 if(activate){
  const run=()=>{if(!entry.closing){discard(entry);activate();}};
  text.setAttribute('role','button');text.tabIndex=0;
  text.onkeydown=event=>{if(event.key==='Enter'||event.key===' '){event.preventDefault();run();}};
  node.addEventListener('click',event=>{if(!close.contains(event.target)&&!suppressClick)run();});
  node.addEventListener('pointerdown',()=>{suppressClick=false;});
  node.addEventListener('pointermove',event=>{
   if(gesture?.id===event.pointerId&&Math.hypot(event.clientX-gesture.x,event.clientY-gesture.y)>8)suppressClick=true;
  });
 }
 node.addEventListener('pointerdown',event=>{if(!mobileNotice()||!['touch','pen'].includes(event.pointerType)||event.target.closest('button'))return;if(event.cancelable)event.preventDefault();gesture={id:event.pointerId,x:event.clientX,y:event.clientY,at:performance.now()};entry.dragging=true;pause();try{node.setPointerCapture?.(event.pointerId);}catch{}});
 node.addEventListener('pointermove',event=>{if(!gesture||gesture.id!==event.pointerId)return;const dy=Math.min(0,event.clientY-gesture.y),dx=event.clientX-gesture.x;if(Math.abs(dy)>Math.abs(dx)){node.style.translate='0 '+dy+'px';if(Math.abs(dy)>6)event.preventDefault();}});
 const finishGesture=(event,cancelled=false)=>{if(!gesture||gesture.id!==event.pointerId)return;const dy=event.clientY-gesture.y,dx=event.clientX-gesture.x,speed=dy/Math.max(1,performance.now()-gesture.at),dismiss=!cancelled&&Math.abs(dy)>Math.abs(dx)*1.2&&(dy<-48||dy<-22&&speed<-.45);gesture=null;entry.dragging=false;node.style.translate='';if(dismiss){node.style.setProperty('--notice-swipe-offset',Math.min(0,dy)+'px');discard(entry);}else{node.animate([{translate:'0 '+Math.min(0,dy)+'px'},{translate:'0 0'}],{duration:matchMedia('(prefers-reduced-motion: reduce)').matches?0:160,easing:'ease-out'});resume({touch:true});}};
 node.addEventListener('pointerup',event=>finishGesture(event));node.addEventListener('pointercancel',event=>finishGesture(event,true));
 node.addEventListener('animationend',event=>{if(event.target===node&&['operation-notice-in','operation-notice-mobile-in'].includes(event.animationName))begin();});
 const entrance=node.getAnimations().find(animation=>['operation-notice-in','operation-notice-mobile-in'].includes(animation.animationName));if(entrance)entrance.finished.then(begin).catch(()=>{});else queueMicrotask(begin);
 return entry;
}
export function loadingMarkup(){return `<div class="connection-loader" role="status" aria-live="polite">${logoLoader()}<strong>正在获取面板数据</strong></div>`;}
export function installFeedback(ctx){
 for(const type of ['pointerdown','pointerup','touchend','click','keydown'])document.addEventListener(type,event=>{if(event.isTrusted)armNoticeSound();},{capture:true});
 function bind(node,key){
  const original=node[key];if(typeof original!=='function'||original[wrapped])return;
  const handler=function(event){
   const control=key==='onsubmit'?(event.submitter||node.querySelector('button[type=submit],button:not([type])')):event.target.closest?.('button')||null;
   if(control&&pending.has(control)){if(control.disabled||control.hasAttribute('data-busy')||control.getAttribute('aria-busy')==='true'){event.preventDefault();event.stopImmediatePropagation();return;}pending.delete(control);}
   if(control)lastControl=control;
   let result;try{result=original.call(this,event);}catch(error){actionFeedback(control,error.message||'操作未完成，请重试',{kind:'error'});return;}
   if(!result||typeof result.then!=='function'){if(control?.disabled&&!control.hasAttribute('data-busy')){pending.add(control);setControlBusy(control,true);}return result;}
   if(control?.matches('.nav [data-page]'))return result;
   const ownsBusy=control&&!control.hasAttribute('data-busy');if(control){pending.add(control);if(ownsBusy)setControlBusy(control,true);}
   return Promise.resolve(result).catch(error=>actionFeedback(control,error.message||'操作未完成，请重试',{kind:'error'})).finally(()=>{if(control){pending.delete(control);if(ownsBusy)setControlBusy(control,false);}});
  };handler[wrapped]=true;node[key]=handler;
 }
 function enhance(scope){for(const node of [scope,...scope.querySelectorAll('*')]){bind(node,'onclick');bind(node,'onsubmit');}}
 new MutationObserver(records=>{for(const r of records)for(const n of r.addedNodes)if(n.nodeType===1)enhance(n);}).observe(document.querySelector('#app'),{childList:true,subtree:true});
 new MutationObserver(records=>{for(const r of records)for(const n of r.addedNodes)if(n.nodeType===1&&n.matches('dialog'))enhance(n);}).observe(document.body,{childList:true});
 document.addEventListener('pointerdown',event=>{const button=event.target.closest?.('button,summary');if(!button||button.disabled)return;if(button.matches('button:not(.help-trigger)'))lastControl=button;button.dataset.pressed='';setTimeout(()=>delete button.dataset.pressed,180);},true);
 new MutationObserver(()=>{for(const entry of visibleMessages){if(!entry.owner.isConnected){const owner=replacement(entry.key);if(owner)place(entry,owner);else if(entry.key.dialog||entry.key.transient||entry.kind==='pending')discard(entry);}}for(const[node,options]of [...overlays]){if(options.owner&&!options.owner.isConnected){hideOverlay(node);node.remove();}else showOverlay(node,options);}}).observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:['open']});
 document.addEventListener('click',event=>{const control=event.target.closest?.('button:not(.help-trigger)');if(control)lastControl=control;},true);
 document.addEventListener('submit',event=>{lastControl=event.submitter||event.target.querySelector('button');},true);
 enhance(document.querySelector('#app'));
 new MutationObserver(records=>{for(const r of records){const button=r.target;if(!button.disabled&&pending.has(button)){pending.delete(button);setControlBusy(button,false);}}}).observe(document.body,{subtree:true,attributes:true,attributeFilter:['disabled']});
 for(const event of ['scroll','resize'])window.addEventListener(event,()=>{for(const entry of visibleMessages)if(entry.owner.isConnected)place(entry,entry.owner);},{capture:true,passive:true});
 return{enhance};
}

let resumeView=null,resumeGeneration=0;
function clearResumeView(){if(!resumeView)return;const {node,blocked,overflow,scrollbarGutter}=resumeView;resumeView=null;if(node.hidePopover&&node.matches(':popover-open'))node.hidePopover();node.remove();document.documentElement.style.overflow=overflow;document.documentElement.style.scrollbarGutter=scrollbarGutter;for(const [element,inert] of blocked)element.inert=inert;}
export async function withResumeLoading(work,{delay=450}={}){
 const generation=++resumeGeneration;clearResumeView();if(document.hidden)return;
 const show=()=>{if(generation!==resumeGeneration||document.hidden||resumeView)return;const node=document.createElement('div');node.className='panel-resume-loading';node.setAttribute('role','dialog');node.setAttribute('aria-modal','true');node.setAttribute('aria-label','正在加载最新数据');node.innerHTML=`<div class="panel-resume-card" role="status">${logoLoader()}<strong>加载中</strong></div>`;const blocked=[...document.querySelectorAll('#app,dialog[open]>*')].map(element=>[element,element.inert]);for(const [element]of blocked)element.inert=true;([...document.querySelectorAll('dialog[open]')].at(-1)||document.body).append(node);if(node.showPopover){node.setAttribute('popover','manual');node.showPopover();}const root=document.documentElement,overflow=root.style.overflow,scrollbarGutter=root.style.scrollbarGutter;if(innerWidth-root.clientWidth>0)root.style.scrollbarGutter='stable';root.style.overflow='hidden';resumeView={node,blocked,overflow,scrollbarGutter};};
 const timer=setTimeout(show,delay);try{await work();if(generation===resumeGeneration)clearResumeView();}catch(error){if(generation!==resumeGeneration)return;if(error.cancelled||document.hidden){clearResumeView();return;}show();const node=resumeView?.node;if(!node)return;const card=node.querySelector('.panel-resume-card');card.innerHTML='<strong>暂时无法加载</strong><div><button type="button" data-resume-retry>重试</button><button type="button" data-resume-close>关闭</button></div>';node.setAttribute('aria-label','暂时无法加载');card.querySelector('[data-resume-retry]').onclick=()=>withResumeLoading(work,{delay});card.querySelector('[data-resume-close]').onclick=()=>{resumeGeneration++;clearResumeView();};}finally{clearTimeout(timer);}
}
if(typeof document!=='undefined')document.addEventListener('visibilitychange',()=>{if(document.hidden){resumeGeneration++;clearResumeView();}});
