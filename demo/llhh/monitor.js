import {controllerHealth,version} from './health-model.js';
export function installMonitor(ctx,first,revision){
 const {esc,icon}=ctx,trigger=document.querySelector('.mini-trigger');
 const strip=document.createElement('div'),build=document.createElement('span');
 strip.className='monitor-strip';build.className='monitor-version';build.textContent=version;
 trigger.replaceWith(strip);strip.append(trigger,build);
 trigger.innerHTML='<i></i><span></span>';
 const panel=document.createElement('section');
 panel.id='service-monitor';panel.className='mini-health';panel.setAttribute('popover','auto');panel.setAttribute('aria-label','服务监控');
 trigger.setAttribute('aria-controls',panel.id);
 panel.innerHTML='<header><div><h2>服务监控</h2><span>本地演示 · 模拟采样</span></div><button aria-label="关闭监控" class="iconbtn" data-dismiss>'+icon('x')+'</button></header><div class="mini-list"></div><footer><details><summary>状态说明</summary><p>绿灯正常，黄灯需关注，红灯异常，灰灯待确认，黑灯未启用。每 15 秒检查本地演示数据。</p></details><button class="btn" data-update>'+icon('refresh-cw',15)+'更新状态</button></footer>';
 let fetched=first,at=Date.now(),failed=false,hover=false,timer,busy=false;
 const list=panel.querySelector('.mini-list'),button=panel.querySelector('[data-update]');
 const showing=()=>panel.matches(':popover-open');
 function place(){
  if(!showing())return;
  const r=trigger.getBoundingClientRect(),rail=trigger.closest('aside').getBoundingClientRect();
  panel.style.left=(r.width?Math.min(rail.right+9,innerWidth-panel.offsetWidth-10):(innerWidth-panel.offsetWidth)/2)+'px';
  panel.style.top=Math.max(10,(r.width?r.bottom:innerHeight-14)-panel.offsetHeight)+'px'
 }
 const model=()=>{
  const nodes=fetched.version>revision()?fetched.data.nodes:ctx.nodes;
  const telemetry={at,cpuPercent:13,memoryPercent:36,diskPercent:24};
  const records={'cc-user-perspective':true,'worker-health':{at,ok:true},'controller-host-health':{at,ok:true},'host-telemetry':telemetry};
  const store={get:k=>records[k],clock:Date.now};
  const mapped=nodes.map(n=>{
   const online=n.online&&!n.paused;
   const diagnostics=online?[{label:'CPU 使用',value:n.cpu+'%'},{label:'内存使用',value:n.ram+'%'},{label:'可用内存',value:Math.round(1024*(100-n.ram)/100)+' MiB'},{label:'CPU 等待宿主调度',value:(n.cpu/20).toFixed(1)+'%'}]:[];
   for(const e of ctx.settings.events.filter(e=>e.body.includes(n.name)).slice(0,3))diagnostics.push({label:e.title,value:new Date(e.at).toLocaleString('zh-CN',{hour12:false})});
   return {...n,online,role:n.role==='出口'?'exit':'relay',lastContact:online?at:null,revision:fetched.version,appliedRevision:online?fetched.version:null,diagnostics,
    lines:n.lines.map(l=>({...l,id:l.protocol.toLowerCase()+'.'+l.id,state:!l.enabled?'stopped':l.exit==='直出'||nodes.some(x=>x.role==='出口'&&x.online&&!x.paused&&(!l.exitId||l.exitId===x.id))?'available':'unavailable'}))};
  });
  const result=controllerHealth(store,mapped);
  if(failed||Date.now()-at>40000)Object.assign(result,{state:'grey',label:'状态待确认',stale:true});
  return result
 };
 function update(){
  const data=model();
  trigger.dataset.state=data.state;trigger.querySelector('span').textContent=data.label;trigger.setAttribute('aria-label',data.label+'，查看服务监控，'+version);
  const title=document.querySelector('.headline .status');if(title){title.dataset.state=data.state;title.lastChild.textContent=data.state==='green'?'运行正常':data.label}
  if(!showing())return;
  const opened=new Set([...list.querySelectorAll('details[open]')].map(v=>v.dataset.key)),scroll=list.scrollTop;
  const focus=document.activeElement?.closest('.mini-list details')?.dataset.key;
  function row(r){
   const state=data.stale?'grey':r.state;
   const detail=r.children?r.children.map(row).join(''):'<div class="m-facts"><p>'+esc(r.explanation||r.detail)+'</p>'+r.facts.map(f=>'<div><span>'+esc(f.label)+'</span><b>'+esc(f.value)+'</b></div>').join('')+'</div>';
   return '<details data-key="'+esc(r.id)+'" '+(opened.has(r.id)?'open':'')+'><summary><i data-s="'+state+'"></i><strong>'+esc(r.name)+'</strong><span>'+esc(data.stale?'待确认':r.status)+'</span>'+icon('chevron-down',15)+'</summary>'+detail+'</details>'
  }
  list.innerHTML=(data.stale?'<p>未取得新数据，以下为上次记录。</p>':'')+'<h3>总控服务 <time>'+new Date(at).toTimeString().slice(0,8)+'</time></h3>'+data.rows.filter(r=>!r.children).map(row).join('')+'<h3>服务器与线路</h3>'+data.rows.filter(r=>r.children).map(row).join('');
  if(focus)[...list.querySelectorAll('details')].find(d=>d.dataset.key===focus)?.firstElementChild.focus({preventScroll:true});
  list.scrollTop=scroll;place()
 }
 async function poll(){
  if(busy)return;busy=true;button.disabled=true;
  try{const res=await fetch('api/state',{cache:'no-store',signal:AbortSignal.timeout(5000)});if(!res.ok)throw Error();const data=await res.json();if(!Array.isArray(data.data?.nodes))throw Error();fetched=data;at=Date.now();failed=false}catch{failed=true}
  finally{busy=false;button.disabled=false;update()}
 }
 const cancel=()=>clearTimeout(timer);
 function close(){cancel();if(showing())panel.hidePopover()}
 function leave(){cancel();if(hover)timer=setTimeout(()=>{if(!trigger.matches(':hover')&&!panel.matches(':hover')&&!panel.querySelector(':focus-visible'))close()},320)}
 function open(byHover=false){
  cancel();if(showing())return
  hover=byHover;document.body.append(panel);panel.showPopover();trigger.setAttribute('aria-expanded','true');update();if(Date.now()-at>5000||failed)poll()
 }
 trigger.addEventListener('pointerenter',e=>{if(e.pointerType==='mouse'&&!document.querySelector('dialog[open]'))open(true)});
 trigger.addEventListener('pointerleave',leave);panel.onpointerenter=cancel;
 panel.onfocusout=leave;panel.addEventListener('pointerleave',e=>{if(hover&&e.pointerType==='mouse'){cancel();timer=setTimeout(()=>{if(!trigger.matches(':hover')&&!panel.matches(':hover'))close()},320)}});
 panel.addEventListener('beforetoggle',e=>{if(e.newState==='closed'){cancel();trigger.setAttribute('aria-expanded','false')}});
 panel.ontoggle=()=>{if(!showing())setTimeout(()=>{if(!showing())panel.remove()},210)};
 panel.querySelector('[data-dismiss]').onclick=close;button.onclick=poll;
 new ResizeObserver(place).observe(panel);window.addEventListener('resize',place);
 document.addEventListener('visibilitychange',()=>{if(!document.hidden){update();poll()}});
 setInterval(()=>{if(!document.hidden)poll()},15000);
 return {update,open,close}
}
