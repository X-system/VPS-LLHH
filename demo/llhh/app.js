import icons from './icons.js';
import {skeleton,rememberLayout} from './loading.js';
import {installMonitor} from './monitor.js';

const find=s=>document.querySelector(s);
const page=find('#page'),side=find('#sidebar'),topBar=find('#top'),dock=find('#dock');
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function icon(name,size=18){
 const shapes=icons[name.replaceAll('-','').toLowerCase()]||icons.circle;
 return '<svg width="'+size+'" height="'+size+'" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+shapes.map(([tag,attr])=>'<'+tag+' '+Object.entries(attr).map(([k,v])=>k+'="'+v+'"').join(' ')+'/>').join('')+'</svg>';
}
const flag=code=>'<img class="flag" src="flags/'+(/^[a-z]{2}$/.test(code)?code:'us')+'.svg" alt="">';
const pages={overview:['运行总览','layout-dashboard',()=>import('./overview.js').then(m=>m.dashboard)],users:['用户管理','users',()=>import('./users.js').then(m=>m.usersPage)],nodes:['服务器','server',()=>import('./lines.js').then(m=>m.nodesPage)],lines:['线路管理','waypoints',()=>import('./lines.js').then(m=>m.linesPage)],bark:['Bark 推送','bell',()=>import('./bark.js').then(m=>m.barkPage)],settings:['面板设置','settings',()=>import('./prefs.js').then(m=>m.settingsPage)]};
const audio=new Audio('notice-success.wav');audio.volume=.52;
const reduced=()=>matchMedia('(prefers-reduced-motion:reduce)').matches;
function stack(box,mutate){
 const before=new Map(Array.from(box.children,e=>[e,e.getBoundingClientRect().top]));
 mutate();
 if(reduced())return;
 for(const [node,top] of before){
  if(!node.isConnected)continue;
  node.shiftAnimation?.cancel();
  const dy=top-node.getBoundingClientRect().top;
  if(Math.abs(dy)>.5)node.shiftAnimation=node.animate([{translate:'0 '+dy+'px'},{translate:'0 0'}],{duration:300,easing:'cubic-bezier(.2,.82,.22,1)'})
 }
}
function toast(text,bad=false){
 const box=find('#toasts'),parent=find('dialog[open] .dialogbody')||document.body;
 if(box.parentNode!==parent)parent.append(box);
 const el=document.createElement('div');el.className='toast'+(bad?' bad':'');
 el.innerHTML=icon(bad?'circle-alert':'circle-check',21)+'<span>'+esc(text)+'</span><i></i>';
 stack(box,()=>box.append(el));
 if(!bad&&ctx.settings.sound){audio.currentTime=0;audio.play().catch(()=>{})}
 const duration=bad?10000:5000;
 let timer,y,paused=false,closing=false;
 const dismiss=()=>{
  if(closing)return;closing=true;timer?.cancel();el.classList.add('leaving');
  setTimeout(()=>stack(box,()=>el.remove()),reduced()?0:190)
 };
 function sync(){if(timer&&!closing){if(paused||document.hidden)timer.pause();else timer.play()}}
 el.syncTimer=sync;
 el.onpointerenter=e=>{if(e.pointerType==='mouse'){paused=true;sync()}};
 el.onpointerleave=()=>{paused=false;sync()};
 el.ontouchstart=e=>{y=e.touches[0].clientY;paused=true;sync()};
 el.ontouchend=e=>{if(y-e.changedTouches[0].clientY>25)dismiss();else{paused=false;sync()}};
 el.ontouchcancel=()=>{paused=false;sync()};el.onclick=dismiss;
 const start=()=>{if(closing||timer)return;
  timer=el.lastElementChild.animate([{transform:'scaleX(1)'},{transform:'scaleX(0)'}],{duration,fill:'forwards'});
  timer.onfinish=dismiss;sync()
 };
 const entry=el.getAnimations().find(a=>a.animationName==='glide');
 if(entry)entry.finished.then(start,start);else start()
}
document.addEventListener('visibilitychange',()=>{for(const el of find('#toasts').children)el.syncTimer?.()});
function modal(title,html,callback){
 const d=document.createElement('dialog');d.setAttribute('aria-label',title);
 d.innerHTML='<div class="dialogtitle"><h2>'+esc(title)+'</h2><button class="iconbtn" aria-label="关闭">'+icon('x',19)+'</button></div><div class="dialogbody">'+html+'</div>';
 document.body.append(d);const close=()=>d.close();d.onclose=()=>{if(d.querySelector('#toasts'))document.body.append(d.querySelector('#toasts'));d.inert=true;setTimeout(()=>d.remove(),matchMedia('(prefers-reduced-motion:reduce)').matches?0:210)};d.querySelector('.dialogtitle button').onclick=close;
 d.onpointerdown=e=>{if(e.target===d&&e.clientX>=0){const b=d.getBoundingClientRect();if(e.clientX<b.left||e.clientX>b.right||e.clientY<b.top||e.clientY>b.bottom)close()}};
 d.showModal();callback?.(d,close);return d;
}
const button=(action,label,symbol)=>'<button class="round" data-action="'+action+'" title="'+label+'" aria-label="'+label+'">'+icon(symbol,19)+'</button>';
const guide='<button class="guide" data-action="help">'+icon('book-open',17)+'上手指南</button>';
const landing=Object.hasOwn(pages,location.hash.slice(1))?location.hash.slice(1):'overview';

setPageHeader(landing,true);
skeleton(page,landing);
const first=await fetch('api/state').then(r=>{if(!r.ok)throw Error();return r.json()}).catch(()=>{page.removeAttribute('aria-busy');page.innerHTML='<button class="btn" type="button">读取失败，重新加载</button>';page.firstChild.onclick=()=>location.reload();throw Error('无法读取演示数据')});
const data=first.data;let version=first.version,current,dispose,writing=Promise.resolve(),failed=false;
const ctx={...data,icon,esc,flag,toast,modal,go,save,subscription:u=>location.origin+'/sub/'+u.token,qr:async url=>{await writing;return fetch('api/qr?token='+encodeURIComponent(url.split('/').pop())).then(r=>r.json())},health:()=>monitor.open(),notices,reset};
function post(endpoint,body){
 return fetch('api/'+endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({version,...body})}).then(async r=>{const response=await r.json();if(!r.ok)throw Error(response.error||'保存失败');version=response.version});
}
let previous=structuredClone(data);
function record(){
 const {events}=data.settings;
 const record=(title,body)=>{events.unshift({title,body,at:Date.now(),read:false});events.splice(80)};
 const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
 if(!same(previous.nodes,data.nodes)){
   const added=data.nodes.find(n=>!previous.nodes.some(v=>v.id===n.id));
   if(added)record('已接入服务器',added.name+' 已加入工作空间。');
   else if(data.nodes.some((n,i)=>previous.nodes[i].id!==n.id))record('服务器顺序已更新','订阅将按新顺序展示线路。');
   else for(const n of data.nodes){
    const old=previous.nodes.find(v=>v.id===n.id);
    if(same(old,n))continue;
    if(n.online!==old.online)record(n.online?'服务器已启用':'服务器已暂停',n.name+' 的服务状态已变更。');
    else if(!same(n.lines,old.lines))record('线路设置已更新',n.name+' 的线路配置已保存。');
    else if(n.cert===old.cert)record('服务器配置已保存',n.name+' 的配置已更新。');
   }
 }else if(!same(previous.users,data.users)){
   const removed=previous.users.find(v=>!data.users.some(u=>u.id===v.id));
   const u=data.users.find((v,i)=>!same(v,previous.users[i]));
   if(removed)record('用户已删除',removed.name+' 的演示订阅已失效。');
   else if(u)record(previous.users.some(v=>v.id===u.id)?'用户设置已更新':'用户已添加',u.name+' 已分配 '+u.lines.length+' 条线路。');
 }
 previous=structuredClone(data);
}
function save(){
 record();apply();const snapshot=structuredClone(data);
 writing=writing.then(async()=>{if(failed)throw Error('未保存，请刷新后重试');await post('state',{data:snapshot})}).catch(e=>{failed=true;toast(e.message||'无法连接本地服务',true)});
 return writing;
}
function reset(){
 modal('还原演示数据','<p>清除本地演示中做过的更改，恢复初始用户、线路与设置。</p><div class="actions"><button class="btn" data-cancel>取消</button><button class="btn danger" data-reset>还原演示</button></div>',(d,close)=>{
 d.querySelector('[data-cancel]').onclick=close;d.querySelector('[data-reset]').onclick=async()=>{await writing;try{await post('reset');location.replace(location.pathname)}catch(e){toast(e.message,true)}}});
}
function apply(){
 const s=ctx.settings;
 monitor.update();
 document.documentElement.dataset.theme=(s.theme==='auto'?matchMedia('(prefers-color-scheme:dark)').matches?'dark':'light':s.theme);
 const activeTheme=document.documentElement.dataset.theme;
 try{localStorage.setItem('llhh-demo-theme',s.theme);sessionStorage.setItem('demoAppearance',activeTheme)}catch{}
 const themeMeta=document.querySelector('meta[name="theme-color"]');
 if(themeMeta){themeMeta.removeAttribute('media');themeMeta.content=activeTheme==='dark'?'#0c1220':'#eff4fb'}
 document.querySelector('meta[name="color-scheme"]').content=activeTheme;
 document.querySelectorAll('[data-title]').forEach(el=>el.textContent=s.title);
 document.querySelectorAll('[data-action="notices"]').forEach(el=>el.classList.toggle('unread',s.events.some(e=>!e.read)));
 document.querySelectorAll('[data-action="theme"]').forEach(el=>el.innerHTML=icon(document.documentElement.dataset.theme==='dark'?'sun':'moon',19));
 document.title=pages[current]?.[0]+' · '+s.title+' · 本地演示';
}
matchMedia('(prefers-color-scheme:dark)').addEventListener('change',apply);
const nav=id=>'<button data-go="'+id+'" title="'+pages[id][0]+'">'+icon(pages[id][1],20)+'<span>'+pages[id][0]+'</span></button>';
side.innerHTML='<header><img src="logo.png" alt=""><strong data-title></strong></header><div class="navtitle">工作空间</div><nav>'+['overview','users','nodes','lines'].map(nav).join('')+'</nav><div class="navtitle">系统</div><nav>'+['bark','settings'].map(nav).join('')+'</nav><div class="sidebottom"><button class="env" data-action="demo">'+icon('flask-conical',16)+'<span>本地演示</span>'+icon('chevron-right',16)+'</button><button class="mini-trigger" data-action="health" aria-expanded="false"></button></div>';
const selection=document.createElement('i');
selection.className='nav-selection';
selection.setAttribute('aria-hidden','true');
function slideSelection(id){
 const target=side.querySelector('nav [data-go="'+id+'"]');
 if(!target||selection.parentElement===target)return;
 const from=selection.getBoundingClientRect();
 selection.getAnimations().forEach(a=>a.cancel());
 target.prepend(selection);
 if(!from.width||reduced())return;
 const to=selection.getBoundingClientRect();
 const dy=from.top-to.top;
 if(to.width&&Math.abs(dy)>1)selection.animate([
  {transform:'translateY('+dy+'px)',opacity:.89},
  {transform:'translateY(0)',opacity:1}
 ],{duration:Math.min(355,235+Math.abs(dy)*.37),easing:'cubic-bezier(.23,.8,.25,1)'});
}
const monitor=installMonitor(ctx,first,()=>version);
dock.innerHTML=['overview','users','nodes','lines'].map((id,i)=>'<button data-go="'+id+'">'+icon(pages[id][1],21)+['总览','用户','服务器','线路'][i]+'</button>').join('')+'<button data-action="more">'+icon('ellipsis',21)+'更多</button>';
let sequence=0,loadingTimer;
const renderers=new Map();
function setPageHeader(id,initial=false){
 topBar.inert=initial;
 document.body.dataset.view=id;
 const now=new Date();
 topBar.innerHTML='<div class="headrow"><button class="collapse" title="切换侧栏" aria-label="切换侧栏" data-action="collapse">'+icon('panel-left',21)+'</button><button class="mobileBrand" data-action="demo"><img src="logo.png" alt="">本地演示</button><div class="tools">'+guide+button('search','搜索 · Ctrl K','search')+button('theme','切换外观','moon')+button('notices','通知中心','bell')+'</div></div><div class="headline"><h1>'+pages[id][0]+'</h1>'+(id==='overview'?'<button class="status" data-action="health"><i></i>'+(initial?'检查中':data.nodes.every(n=>n.online||n.paused)?'运行正常':'查看异常')+'</button>':'')+'</div>'+(id==='overview'?'<div class="date">'+now.toLocaleDateString('zh-CN',{month:'long',day:'numeric'})+' '+now.toLocaleDateString('zh-CN',{weekday:'long'})+'<span></span><button data-action="refresh" title="刷新数据">'+icon('refresh-cw',14)+'<time></time></button></div>':'');
 if(!initial)apply();
}
async function go(id='overview',focus,replace=false){
 monitor.close();
 if(!Object.hasOwn(pages,id))id='overview';
 document.querySelectorAll('dialog[open]').forEach(d=>d.close());
 const ticket=++sequence;
 clearTimeout(loadingTimer);
 const controls=[...document.querySelectorAll('#sidebar [data-go],#dock button')];
 const cached=renderers.get(id);
 slideSelection(id);
 for(const b of controls){
  const selected=b.dataset.go===id||b.dataset.action==='more'&&['settings','bark'].includes(id);
  b.classList.toggle('active',selected);
  if(selected&&!cached)b.setAttribute('aria-busy','true');else b.removeAttribute('aria-busy')
 }
 if(location.hash!=='#'+id)history[replace?'replaceState':'pushState'](null,'','#'+id);
 // Keep the last complete frame until the destination or its slow-load placeholder is ready.
 let committed=false;
 function commit(){
  if(committed)return;
  committed=true;
  dispose?.();dispose=null;ctx.focus=focus;current=id;
  setPageHeader(id);window.scrollTo(0,0)
 }
 if(!cached){
  page.inert=true;
  page.setAttribute('aria-busy','true');
  if(!current){commit();skeleton(page,id)}
  else loadingTimer=setTimeout(()=>{
   if(ticket!==sequence)return;
   commit();skeleton(page,id)
  },160)
 }
 try{
  const render=cached||await pages[id][2]();
  renderers.set(id,render);
  if(ticket!==sequence)return;
  clearTimeout(loadingTimer);
  commit();
  const content=document.createElement('div');content.className='view';
  page.inert=false;page.replaceChildren(content);
  dispose=render(content,ctx);stamp();
  requestAnimationFrame(()=>{if(ticket===sequence&&content.isConnected)rememberLayout(page,id)});
  if(focus&&id!=='nodes'){const field=page.querySelector('input[type=search]');if(field){field.value=focus;field.dispatchEvent(new Event('input',{bubbles:true}))}}
 }catch(e){
  if(ticket!==sequence)return;
  commit();console.error(e);page.innerHTML='<section class="card"><button class="btn">页面加载失败，重新加载</button></section>';
  page.querySelector('button').onclick=()=>location.reload()
 }finally{
  if(ticket===sequence){
   clearTimeout(loadingTimer);page.inert=false;page.removeAttribute('aria-busy');
   controls.forEach(b=>b.removeAttribute('aria-busy'))
  }
 }
}
function stamp(){const el=find('.date time');if(el)el.textContent=new Date().toLocaleTimeString('zh-CN',{hour12:false})+' 更新'}
function notices(){
 const events=ctx.settings.events;modal('通知中心','<section class="notices" tabindex="0" aria-label="通知列表">'+events.map(v=>'<article>'+icon(v.read?'bell':'bell-ring',20)+'<div><b>'+esc(v.title)+'</b><p>'+esc(v.body)+'</p><time>'+new Date(v.at).toLocaleString('zh-CN',{hour12:false})+'</time></div></article>').join('')+'</section><div class="actions"><button class="btn" data-go="bark">推送设置</button><button class="btn primary" data-done>完成</button></div>',(d,close)=>{d.classList.add('notice-center');d.querySelector('[data-done]').onclick=close});
 if(events.some(v=>!v.read)){
  for(const event of events)event.read=true;
  save();
 }
}
const menu=keys=>'<div class="menulist">'+keys.map(nav).join('')+'</div>';
function search(){
 modal('快速查找','<input class="searchInput" type="search" placeholder="搜索页面、用户、服务器或线路" autofocus><div class="menulist" id="find"></div>',(d,close)=>{
 const field=d.querySelector('input'),list=d.querySelector('#find');
 const items=[...Object.entries(pages).map(([id,[name]])=>[id,name]),...ctx.users.map(u=>['users',u.name,u.name]),...ctx.nodes.flatMap(n=>[['nodes',n.name,n.id],...n.lines.map(l=>['lines',l.name,l.name])])];
 function update(){const visible=items.filter(([,name])=>name.toLowerCase().includes(field.value.trim().toLowerCase())).slice(0,12);
 list.innerHTML=visible.map(([id,name],i)=>'<button data-i="'+i+'">'+icon(pages[id][1])+esc(name)+'<small>'+pages[id][0]+'</small></button>').join('')||'<p>未找到结果</p>';
 list.onclick=e=>{let el=e.target.closest('[data-i]');if(!el)return;const [id,,focus]=visible[el.dataset.i];close();go(id,focus)};
 }field.oninput=update;field.onkeydown=e=>{if(e.key==='Enter')list.querySelector('button')?.click()};update();
 });
}
const actions={help:()=>modal('上手指南','<div class="help">'+[['nodes','接入服务器','选择中转或出口，设置域名、带宽和传输协议。'],['lines','配置线路','选择直出或家宽出口，调整线路名称、顺序与权限。'],['users','添加用户','设置流量、期限、IP 规则，选择线路后即可生成订阅。'],['bark','设置提醒','选择要接收的通知，试发一条本地消息。']].map(([id,title,body],i)=>'<button data-go="'+id+'"><b>'+(i+1)+'</b><span><strong>'+title+'</strong><p>'+body+'</p></span>'+icon('chevron-right')+'</button>').join('')+'</div>'),
 more:()=>modal('更多',menu(['bark','settings'])+'<div class="menulist"><button data-action="health">'+icon('activity')+'服务监控</button>'+guide+'<button data-action="demo">'+icon('flask-conical')+'本地演示</button></div>'),

 demo:()=>modal('本地演示','<p>这是独立的本地工作空间。用户、线路与设置保存在本机，可刷新后继续使用。</p><p>服务器、网速和通知使用模拟数据。订阅可在本机拉取，内含演示地址，不能用于实际上网。请勿填写真实凭据。</p><div class="actions"><button class="btn danger" data-action="reset">还原演示数据</button></div>'),
 reset,collapse:()=>document.body.classList.toggle('collapsed'),theme:()=>{ctx.settings.theme=document.documentElement.dataset.theme==='dark'?'light':'dark';save();if(current==='settings')page.querySelectorAll('[data-setting=theme]').forEach(el=>el.setAttribute('aria-pressed',el.value===ctx.settings.theme))},notices,health:ctx.health,search,
 refresh:async()=>{await writing;const s=await fetch('api/state').then(r=>r.json()).catch(()=>null);if(!s)return toast('本地服务连接失败',true);if(s.version!==version)return location.reload();go(current);toast('数据已更新')}};
document.addEventListener('click',e=>{const el=e.target.closest('[data-go],[data-action]');if(!el)return;if(el.dataset.go)go(el.dataset.go);else {el.closest('dialog')?.close();actions[el.dataset.action]?.()}});
document.addEventListener('keydown',e=>{if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'){e.preventDefault();if(!find('dialog[open]'))search()}});
window.addEventListener('pagehide',()=>{if(current)rememberLayout(page,current)});
window.onpopstate=()=>go(location.hash.slice(1),null,true);
window.addEventListener('pageshow',e=>{if(e.persisted)location.reload()});
go(location.hash.slice(1),null,true);
