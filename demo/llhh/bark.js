import {mountAlertSettings} from './alerts.js';
import {defaults,validateAlertRules,validateTemplate} from './bark-defaults.js';
export function barkPage(root,c){
 const {settings:s,icon,esc,toast}=c,b=s.bark??={enabled:true};
 const config=structuredClone(b.profiles||defaults);
 if(!b.profiles){
  config.enabled=b.enabled!==false;
  for(const p of [config.system,config.custom]){
   for(const [old,k] of Object.entries({alarm:'service.failed',restore:'service.recovered',ip:'user.online-ip',cert:'certificate.failed',bandwidth:'host.bandwidth',memory:'host.memory'}))
    if(b[old]===false)p.events=p.events.filter(v=>v!==k&&!(old==='memory'&&v==='host.cpu'));
   for(const rule of p.rules.hostRules){
    if(rule.capacity){rule.threshold=500*rule.threshold/100;rule.unit='mbps'}
    if(rule.id==='host.cpu'||rule.id==='host.memory'){
     rule.threshold=b[rule.id==='host.cpu'?'cpuPct':'memoryPct']??rule.threshold;
     if(b.minutes)rule.windowSeconds=Math.min(60,b.minutes)*60
    }
   }
  }
 }
 const groups=[
 ['服务与线路','waypoints','#137bff',['service.failed','service.recovered','service.started','service.stopped','maintenance.failed']],
 ['安全与面板','shield-check','#825aea',['login.failures','entrance.rotated','panel.changed','certificate.failed','update.status']],
 ['用户与资源','activity','#02a984',['user.quota','user.online-ip','host.bandwidth','host.cpu','host.memory','host.disk']],
 ['自动跟进','refresh-cw','#f18b22',['monitor.recovered','monitor.unresolved','monitor.closed']]
 ];
 const stamp=(name,color)=>'<i class="b-stamp" style="--tone:'+color+'">'+icon(name,17)+'</i>';
 root.innerHTML='<div class="b-layout"><section class="card b-channel"><header>'+stamp('bell-ring','#147fff')+'<h2>推送通道</h2><span class="badge" data-state></span></header><form><label>推送链接<input type="password" name="pushUrl" autocomplete="off" placeholder="粘贴 Bark 推送链接"></label><div class="b-buttons"><button class="btn primary">保存链接</button><button type="button" class="btn" data-test>'+icon('send',15)+'推送测试</button></div><p>仅在本机模拟，不保存链接或向手机推送。</p></form></section><section class="card b-alerts"></section></div>';
 const log=document.createElement('section');log.className='card b-log';
 root.querySelector('.b-layout').append(log);
 function history(){log.innerHTML='<header><h2>最近通知</h2><button class="link" data-action="notices">查看全部 '+icon('chevron-right',15)+'</button></header><div class="notices">'+s.events.slice(0,3).map(e=>'<article>'+icon('bell',17)+'<div><b>'+esc(e.title)+'</b><p>'+esc(e.body)+'</p><time>'+new Date(e.at).toLocaleString('zh-CN',{hour12:false})+'</time></div></article>').join('')+'</div>'}
 history();
 const form=root.querySelector('.b-channel form'),url=form.elements.pushUrl,state=root.querySelector('[data-state]'),holder=root.querySelector('.b-alerts');
 function channel(){state.textContent=b.linkReady?'已模拟配置':'尚未配置';state.classList.toggle('good',!!b.linkReady);url.placeholder=b.linkReady?'已配置，留空保留原设置':'粘贴 Bark 推送链接'}
 channel();
 function check(){
  if(!url.value.trim()&&b.linkReady)return true;
  try{const a=new URL(url.value.trim());if(a.protocol==='https:'&&!a.username&&!a.password&&url.value.trim().length<=4096&&/^[A-Za-z0-9_-]{8,256}$/.test(decodeURIComponent(a.pathname.split('/').filter(Boolean)[0]||'')))return true}catch{}
  toast('请输入包含设备密钥的 HTTPS 推送链接',true);url.focus();return false
 }
 function notify(title,body){s.events.unshift({title,body,at:Date.now(),read:false});s.events.splice(80);history();return c.save()}
 let refresh;
 form.onsubmit=async e=>{e.preventDefault();if(!check())return;b.linkReady=true;url.value='';channel();await c.save();await refresh?.();toast('已保存本地模拟配置')};
 form.querySelector('[data-test]').onclick=async()=>{if(check()){await notify('Bark 推送测试','本地演示通知已生成。');toast('已生成本地测试通知')}};
 function organize(el,mode,conf){
  const box=el.querySelector('.alarm-events');
  el.querySelector('h4').remove();
  for(const [title,i,color,ids] of groups){
   const group=document.createElement('section');group.className='b-group';group.innerHTML='<h4>'+stamp(i,color)+title+'</h4>';box.append(group);
   for(const id of ids){const row=box.querySelector('[data-event-card="'+id+'"]');if(row)group.append(row)}
  }
  if(mode==='custom'){const tags=document.createElement('div');tags.className='b-tags';tags.innerHTML='模板变量 '+conf.variables.map(k=>'<code>{'+esc(k)+'}</code>').join('');box.before(tags)}
 }
 async function api(path,{data}={}){
  if(path==='notification-test'){
   const tpl=validateTemplate(data.template||config[data.mode].templates[data.type]);
   const vars={server:s.title,event:config.availableEvents[data.type],detail:'本地模拟 · '+config.availableEvents[data.type],line:'HY2 家宽',user:'演示用户',port:'30101',threshold:'37.5 MB/s',minutes:'10',current:'40 MB/s',status:'测试'};
   const fill=t=>t.replace(/\{([^{}]+)\}/g,(_,k)=>vars[k]??'');
   return notify(fill(tpl.title),fill(tpl.body))
  }
  if(path==='notification-settings'&&data){
   const profile=structuredClone(data.profile);profile.rules=validateAlertRules(profile.rules);
   for(const k of Object.keys(profile.templates))profile.templates[k]=validateTemplate(profile.templates[k]);
   config[data.mode]=profile;config.active=data.mode;config.enabled=true
  }else if(path==='notification-control')config.enabled=data.enabled;
  if(data){b.profiles=structuredClone(config);b.enabled=config.enabled;await c.save()}
  const status=!b.linkReady?'unconfigured':!config[config.active].events.length?'disabled':'running';
  return structuredClone({...config,monitoring:{configured:!!b.profiles,state:status,label:({unconfigured:'待配置 Bark',disabled:'未选择报警事件',running:'本地模拟中'})[status]}})
 }
 mountAlertSettings(holder,{api,esc,toast,organize,bandwidthMbpsOnly:true,state:{meta:{role:'controller',serverName:s.title},data:{panelSettings:{bandwidthMbps:500}}},resourceTitle:'总控本机资源监控',eventLabels:{'host.bandwidth':'带宽高占用通知总开关'},alertDescriptions:{'host.bandwidth':'阈值和时长在各服务器配置中设置','service.failed':'接入服务器通信中断或线路异常'}}).then(fn=>refresh=fn).catch(e=>toast(e.message,true))
}
