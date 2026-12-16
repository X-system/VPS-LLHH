import{randomUUID}from'node:crypto';
import{enqueueEvent}from'./bark.mjs';
export function manuallyStopped(store,key,stream){
 const incident=store.get('notification-incidents')?.[key];if(!incident)return false;
 return store.db.prepare("SELECT detail FROM audit WHERE at>=? AND event='执行服务操作' ORDER BY id DESC LIMIT 30").all(incident.since).some(row=>{try{const d=JSON.parse(row.detail);return['stop-all','emergency-stop'].includes(d.action)||d.action==='network-down'&&(!stream||stream.endsWith('.att'))||d.action==='stop'&&d.stream===stream;}catch{return false;}});
}
export function observeIncident(store,key,{failed,type,body,line,graceMs=0,recoveryType='monitor.recovered',recoveryBody,...data}){
 const now=store.clock(),states=store.get('notification-incidents')||{},old=states[key];if(!failed&&!old)return null;const history=store.get('notification-incident-history')||{};let emitted=null;
 if(failed){
  const state=old||{id:randomUUID(),since:now,notified:false};Object.assign(state,{type,line,at:now});
  if(now-state.since>=graceMs&&(history[key]===undefined||now-history[key]>=60000)){
   if(!state.notified){emitted=enqueueEvent(store,type,{...data,body,line},{key:'incident.open.'+state.id,cooldown:0});if(emitted){state.notified=true;state.lastNotice=now;}}
   else if(now-state.since>=3600000&&now-state.lastNotice>=3600000){
    const hours=Math.max(1,Math.floor((now-state.since)/3600000));
    emitted=enqueueEvent(store,'monitor.unresolved',{...data,sourceType:type,line,minutes:Math.floor((now-state.since)/60000),body:`${line||'该监控项目'}自首次发现异常已超过${hours}小时，当前仍未恢复，请立即处理。`},{key:'incident.reminder.'+state.id,cooldown:0});state.lastNotice=now;
   }
  }
  states[key]=state;
 }else if(old){
  if(old.notified)emitted=enqueueEvent(store,recoveryType,{...data,sourceType:old.type,line:line||old.line,status:recoveryType==='monitor.closed'?'已结束':'已恢复',body:recoveryBody||`${line||old.line||'该监控项目'}已恢复正常，本次异常已解除。`},{key:'incident.close.'+old.id,cooldown:0});
  if(old.notified){history[key]=now;store.set('notification-incident-history',Object.fromEntries(Object.entries(history).slice(-4096)));}delete states[key];
 }
 store.set('notification-incidents',Object.fromEntries(Object.entries(states).slice(-4096)));return emitted;
}
export function repairNotice(store,key,type,data){
 const states=store.get('notification-incidents')||{},state=states[key];if(!state?.notified||state[type])return null;
 state[type]=true;states[key]=state;store.set('notification-incidents',states);
 return enqueueEvent(store,type,{...data,sourceType:state.type},{key:type+'.'+state.id,cooldown:0});
}
