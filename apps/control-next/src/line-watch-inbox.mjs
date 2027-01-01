import {enqueueEvent,incidentNoticeLifetime} from '../../../src/bark.mjs';
import {lineIds} from '../../../src/line-permissions.mjs';

// Only fixed codes and controller-side names leave the signed report handler.
// In particular, a probe's error message may contain a target or credentials.
export const watchPhases={
 healthy:'连通正常',retry:'正在复检',repair:'正在修复',waiting:'等待重启前复检',
 scheduled:'等待重启确认',rebooting:'正在重启',verifying:'重启后复检',
 manual:'需要人工修复',stabilizing:'恢复观察中',paused:'已暂停',unknown:'待确认'
};
const reasons={
 public:'总控无法连接公网入口',core:'线路核心异常',guard:'出口保护异常',tunnel:'家宽隧道异常',peer:'对端连接异常',
 listener:'线路监听异常',tls:'TLS 验证失败',auth:'认证异常',gateway:'接入网关异常',
 meter:'流量统计异常',unknown:'原因待确认',paused:'已暂停'
};
const actions={
 gateway:'恢复本机接入网关监听',auth:'重启 HY2 认证服务',guard:'检查并修复出口保护',network:'检查并修复网络',profile:'重新应用线路配置',
 restart:'重新启动线路服务',reboot:'重启服务器',manual:'转交人工处理'
};
const label=(map,key)=>typeof key==='string'&&Object.hasOwn(map,key)?map[key]:undefined;
const record=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const validAt=(value,now)=>Number.isSafeInteger(value)&&value>0&&value<=now+60000;
const observed='next-line-watch-';

function project(input,now){
 if(!record(input)||!label(watchPhases,input.phase))return {phase:'unknown'};
 const result={phase:input.phase};
 for(const field of ['checkedAt','stableSince','incidentAt'])if(validAt(input[field],now))result[field]=input[field];
 if(Number.isSafeInteger(input.nextAt)&&input.nextAt>0&&input.nextAt<=now+12*60000)result.nextAt=input.nextAt;
 if(Number.isSafeInteger(input.attempt)&&input.attempt>=0&&input.attempt<=100)result.attempt=input.attempt;
 if(validAt(input.publicAt,now)&&now-input.publicAt<=210000){
  result.publicAt=input.publicAt;
  result.publicOk=typeof input.publicOk==='boolean'?input.publicOk:null;
 }
 const reason=label(reasons,input.reason),action=label(actions,input.action);
 if(reason)result.reason=reason;
 if(action)result.action=action;
 return result;
}

export function saveWatch(store,id,lines,watch,publicSamples){
 const key=observed+id,prior=store.get(key);
 if(watch===undefined){
  // A downgraded node must not retain a previous successful result.
  if(prior)store.set(key,null);
  return;
 }
 const now=store.clock(),snapshot={};
 for(const line of lines)if(lineIds.includes(line.id)){
  const value=record(watch?.lines)?watch.lines[line.id]:null;
  const sample=publicSamples?.[line.id];
  snapshot[line.id]=project(publicSamples&&record(value)?
   {...value,publicAt:sample?.at,publicOk:sample?.ok}:value,now);
 }
 if(JSON.stringify(prior)!==JSON.stringify(snapshot))store.set(key,snapshot);
}

export function readWatch(store,id,lines,online){
 const saved=store.get(observed+id);
 if(!saved)return {};
 const now=store.clock(),lineWatch={};
 for(const line of lines){
  const item=saved[line.id],at=item?.checkedAt;
  const maxAge=item?.phase==='waiting'?11*60000:4*60000;
  if(line.paused||line.state==='stopped')lineWatch[line.id]={phase:'paused'};
  else if(!online||!item||item.phase!=='paused'&&(!validAt(at,now)||now-at>maxAge)){
   lineWatch[line.id]={phase:'unknown',...(validAt(at,now)?{checkedAt:at}:{})};
  }else lineWatch[line.id]=item;
 }
 return {lineWatch};
}

export function watchHandling(node,stream){
 const state=node.lineWatch?.[stream];
 return state?.incidentAt>0&&['retry','repair','waiting','scheduled','rebooting','verifying','manual','stabilizing'].includes(state.phase);
}
export const watchEvents={
 down:'检测到断线',recovered:'线路恢复',rebootPending:'等待重启',rebooting:'正在重启',
 rebooted:'重启完成',failed:'修复失败',rearmed:'重新启用'
};
export function validWatchEvent(item){
 return record(item)&&typeof item.id==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(item.id)&&
  lineIds.includes(item.stream)&&!!label(watchEvents,item.type)&&Number.isSafeInteger(item.at)&&item.at>=0;
}

export function routeWatchEvent(store,node,item,changes){
 const now=store.clock(),line=node.lines.find(l=>l.id===item.stream);
 if(!validAt(item.at,now)||now-item.at>=incidentNoticeLifetime)return {status:'expired'};
 if(!line||line.paused||line.state==='stopped')return {status:'superseded'};
 if(!store.get('bark'))return {status:'unconfigured'};
 // A host-status failure can be delivered a heartbeat before the active probe.
 // Link that receipt instead of sending a second down/recovery pair.
 const previous=store.get('notification-incidents')?.['next-line:'+node.id+':'+item.stream];
 if(item.type==='down'&&previous?.notified)return {status:'received',delivery:previous.openEvent};
 const change=changes?.get(item.stream);
 if(item.type==='recovered'&&change?.open===false&&change.delivery)return {status:'received',delivery:change.delivery};
 const name='“'+line.name+'”',server='“'+node.name+'”';
 const messages={
  down:'检测到'+name+'服务不通，正在自动处理。',
  recovered:name+'服务已恢复。'+(node.lineWatch?.[item.stream]?.phase==='stabilizing'?'连续在线满 2 小时后将重新启用自动修复。':''),
  rebootPending:name+'自动修复后仍不通，10 分钟后若复检仍不通，将重启服务器'+server+'。',
  rebooting:name+'复检仍不通，正在重启服务器'+server+'。',
  rebooted:'服务器'+server+'已重启完成，正在复检'+name+'。',
  failed:name+'自动修复失败，需要人工修复。恢复前自动程序不会再尝试修复或重启，仍会定时检测。连续在线满 2 小时后重新启用自动修复。',
  rearmed:name+'已持续在线满 2 小时，已重新启用自动修复。'
 };
 const reason=label(reasons,item.reason),action=label(actions,item.action);
 let body=messages[item.type];
 if(['down','rebootPending','failed'].includes(item.type)&&reason)body+='诊断结果为'+reason+'。';
 if(item.type==='rebootPending'&&action&&['guard','network','profile','restart','auth','gateway'].includes(item.action))body+='已尝试'+action+'。';
 const recovered=['recovered','rearmed'].includes(item.type);
 const delivery=enqueueEvent(store,recovered?'service.recovered':'service.failed',{
  line:line.name,body,status:watchEvents[item.type],sourceType:'service.failed'
 },{key:'watch:'+node.id+':'+item.stream+':'+item.type,cooldown:0});
 return {delivery,status:delivery?'received':'disabled'};
}
