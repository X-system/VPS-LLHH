import{observeIncident}from'./incidents.mjs';
import { enqueueEvent } from './bark.mjs';

export const defaultRules=[
  {id:'host.cpu',metric:'cpuPercent',threshold:90,windowSeconds:300,cooldownSeconds:1800},
  {id:'host.memory',metric:'memoryPercent',threshold:90,windowSeconds:300,cooldownSeconds:1800},
  {id:'host.disk',metric:'diskPercent',threshold:90,windowSeconds:60,cooldownSeconds:3600},
  {id:'host.bandwidth.up',type:'host.bandwidth',metric:'uploadMbps',capacity:true,threshold:90,windowSeconds:600,cooldownSeconds:1800},
  {id:'host.bandwidth.down',type:'host.bandwidth',metric:'downloadMbps',capacity:true,threshold:90,windowSeconds:600,cooldownSeconds:1800}
];
const defaultUserRules={spikePercent:80,spikeSeconds:60,bandwidthPercent:50,bandwidthSeconds:600,cooldownSeconds:1800};
export function alertRules(store){return store.get('alert-rules')||{hostRules:defaultRules.map(rule=>({...rule,enabled:true})),userRules:defaultUserRules};}
export function validateAlertRules(input){
 if(!input||!Array.isArray(input.hostRules)||input.hostRules.length!==defaultRules.length||!input.userRules)throw new Error('告警规则格式错误');
 const seen=new Set();
 const hostRules=input.hostRules.map(value=>{
  const base=defaultRules.find(rule=>rule.id===value.id);if(!base||seen.has(value.id)||typeof value.enabled!=='boolean')throw new Error('告警规则标识错误');seen.add(value.id);
  const unit=base.capacity&&value.unit==='mbps'?'mbps':'percent';
  for(const[key,min,max]of[['threshold',unit==='mbps'?0.001:1,unit==='mbps'?1000000:100],['windowSeconds',10,3600],['cooldownSeconds',60,86400]])if(!(key==='threshold'&&unit==='mbps'?Number.isFinite(value[key]):Number.isInteger(value[key]))||value[key]<min||value[key]>max)throw new Error('告警阈值或时间范围错误');
  return{...base,enabled:value.enabled,...(base.capacity?{unit}:{}),threshold:value.threshold,windowSeconds:value.windowSeconds,cooldownSeconds:value.cooldownSeconds};
 });
 const userRules={};for(const[key,min,max]of[['spikePercent',1,100],['spikeSeconds',5,3600],['bandwidthPercent',1,100],['bandwidthSeconds',5,3600],['cooldownSeconds',60,86400]]){
  const value=input.userRules[key];if(!Number.isInteger(value)||value<min||value>max)throw new Error('用户告警阈值或时间错误');userRules[key]=value;
 }
 return{hostRules,userRules};
}
export function configureAlertRules(store,input){const result=validateAlertRules(input);store.transaction(()=>{store.set('alert-rules',result);const profiles=store.get('notification-profiles');if(profiles){profiles[profiles.active].rules=result;store.set('notification-profiles',profiles);}store.set('metric-samples',[]);store.set('metric-rule-states',{});store.set('user-alert-states',{});store.audit('更新告警阈值');});return result;}

export function evaluateRules(store,sample,rules=alertRules(store).hostRules){
  const now=store.clock(),retained=store.get('metric-samples')||[];
  for(const [key,value]of Object.entries(sample))if(!['cpuPercent','memoryPercent','diskPercent','uploadMbps','downloadMbps'].includes(key)||typeof value!=='number'||!Number.isFinite(value)||value<0)throw new Error('监控样本格式错误');
  const priorAt=retained.at(-1)?.at;
  if(priorAt!==undefined&&now<=priorAt)throw new Error('监控样本时间必须递增');
  // A missing collector interval must not be interpreted as continuous high usage.
  const samples=(priorAt!==undefined&&now-priorAt>60000?[]:retained).filter(item=>now-item.at<=3900000);
  samples.push({at:now,...sample});
  store.set('metric-samples',samples.slice(-900));
  const states=store.get('metric-rule-states')||{};
  const alerts=[];
  for(const rule of rules){
    if(rule.enabled===false){observeIncident(store,'metric:'+rule.id,{failed:false,recoveryType:'monitor.closed',recoveryBody:'该资源监控规则已关闭，本次异常监控已结束。'});states[rule.id]={active:false,last:now};continue;}
    const start=now-rule.windowSeconds*1000;
    const history=samples.filter((item,index)=>item.at>=start||(index+1<samples.length&&samples[index+1].at>start));
    if(history.length<2||history[0].at>start||history.some(item=>item[rule.metric]===undefined))continue;
    let average=0,duration=0;
    for(let index=1;index<history.length;index++){
      const span=history[index].at-Math.max(start,history[index-1].at);average+=history[index-1][rule.metric]*span;duration+=span;
    }
    if(!duration)continue;average/=duration;
    const threshold=rule.capacity&&rule.unit!=='mbps'?store.get('settings').bandwidthMbps*rule.threshold/100:rule.threshold;
    const exceeded=history.every(item=>item[rule.metric]>=threshold);
    const old=states[rule.id];
    if(exceeded){
      const names={cpuPercent:'CPU占用',memoryPercent:'内存占用',diskPercent:'磁盘占用',uploadMbps:'上传带宽',downloadMbps:'下载带宽'},unit=rule.capacity?'MB/s':'%',scale=rule.capacity?8:1,minutes=Number((rule.windowSeconds/60).toFixed(2));
      const body=`当前${names[rule.metric]}持续达到${Number((threshold/scale).toFixed(3))}${unit}，且已满${minutes}分钟，当前约${Number((sample[rule.metric]/scale).toFixed(3))}${unit}，请立即检查。`;
      const id=observeIncident(store,'metric:'+rule.id,{failed:true,type:rule.type||rule.id,line:names[rule.metric],body,threshold:Number((threshold/scale).toFixed(3))+unit,minutes,current:Number((sample[rule.metric]/scale).toFixed(3))+unit});
      if(id)alerts.push(id);
      states[rule.id]={active:true,last:now};
    }else if(old?.active||store.get('notification-incidents')?.['metric:'+rule.id]){
      const names={cpuPercent:'CPU占用',memoryPercent:'内存占用',diskPercent:'磁盘占用',uploadMbps:'上传带宽',downloadMbps:'下载带宽'};
      const id=observeIncident(store,'metric:'+rule.id,{failed:false,type:rule.type||rule.id,line:names[rule.metric],recoveryBody:`${names[rule.metric]}当前低于报警阈值，本次异常提醒已解除。`});
      if(id)alerts.push(id);states[rule.id]={active:false,last:now};
    }
  }
  store.set('metric-rule-states',states);return alerts;
}

export function evaluateUserAlerts(store){
 const now=store.clock(),rules=alertRules(store).userRules,states=store.get('user-alert-states')||{},live=store.get('live-traffic')||{},statuses=store.get('service-status');
 const users=store.db.prepare('SELECT u.id,u.name,u.enabled,u.quota,COALESCE(t.up,0)+COALESCE(t.down,0) AS used FROM users u LEFT JOIN totals t ON t.user_id=u.id').all(),known=new Set(users.map(user=>user.id));
 for(const id of Object.keys(states))if(!known.has(id))delete states[id];
 for(const key of Object.keys(store.get('notification-incidents')||{}))if(key.startsWith('user:')&&!known.has(key.split(':')[1]))observeIncident(store,key,{failed:false,recoveryType:'monitor.closed',recoveryBody:'该用户已删除，本次异常监控已结束。'});
 for(const user of users){
  if(!user.enabled){for(const key of Object.keys(store.get('notification-incidents')||{}))if(key.startsWith('user:'+user.id+':'))observeIncident(store,key,{failed:false,recoveryType:'monitor.closed',recoveryBody:`用户“${user.name}”已停用，本次异常监控已结束。`});delete states[user.id];continue;}
  observeIncident(store,'user:'+user.id+':quota',{failed:user.quota>0&&user.used>=user.quota*.9,type:'user.quota',line:`用户“${user.name}”的流量额度`,body:`用户“${user.name}”已使用流量额度的${Math.floor(user.used/user.quota*100)}%，请根据需要增加额度。`,user:user.name,current:user.quota>0?Math.floor(user.used/user.quota*100)+'%':'不限额',recoveryBody:`用户“${user.name}”的流量额度提醒已解除，当前使用量低于90%阈值或已取消额度限制。`});
  const values=Object.entries(live[user.id]||{}).filter(([stream,value])=>statuses&&now-statuses.at<=20000&&statuses.profiles[stream]?.active&&store.get('collector-health.'+stream)?.ok&&now-value.at<=20000&&value.up!==null&&value.down!==null).map(([,value])=>value);
  if(!values.length){delete states[user.id];continue;}
  const rate=Math.max(values.reduce((sum,value)=>sum+value.up,0),values.reduce((sum,value)=>sum+value.down,0))*8/1e6,capacity=store.get('settings').bandwidthMbps;
  const state=states[user.id]||{};if(!state.at||now-state.at>20000){delete state.spikeSince;delete state.bandwidthSince;}
  for(const[metric,type,percent,seconds]of[['spike','user.spike',rules.spikePercent,rules.spikeSeconds],['bandwidth','user.bandwidth',rules.bandwidthPercent,rules.bandwidthSeconds]]){
   const key=metric+'Since';if(rate>=capacity*percent/100){state[key]??=now;if(now-state[key]>=seconds*1000)observeIncident(store,'user:'+user.id+':'+metric,{failed:true,type,line:`用户“${user.name}”的${metric==='spike'?'短时带宽占用':'持续带宽占用'}`,body:`用户“${user.name}”持续占用带宽${Number((seconds/60).toFixed(2))}分钟，当前约${Number((rate/8).toFixed(3))} MB/s，请检查使用情况。`,user:user.name,threshold:Number((capacity*percent/800).toFixed(3))+' MB/s',minutes:Number((seconds/60).toFixed(2)),current:Number((rate/8).toFixed(3))+' MB/s'});}else{delete state[key];observeIncident(store,'user:'+user.id+':'+metric,{failed:false,type,user:user.name,recoveryBody:`用户“${user.name}”的${metric==='spike'?'短时':'持续'}带宽占用已降至阈值以下。`});}
  }
  state.at=now;states[user.id]=state;
 }
 store.set('user-alert-states',states);
}
