import{orderedPeers}from'./peer-order.mjs';
import{observeIncident,manuallyStopped}from'./incidents.mjs';
import{subscriptionSettings}from'./line-catalog.mjs';
import{enqueueEvent}from'./bark.mjs';
export const lineNames={'trojan.direct':'Trojan直出','trojan.att':'Trojan → ATT','hy2.direct':'Hy2直出','hy2.att':'Hy2 → ATT','vmess.direct':'TCP直出','vmess.att':'TCP → ATT'};
export function connectionStates(store,system){
 const now=store.clock(),runtime=store.get('runtime')||{},blocked=runtime.maintenance||runtime.emergencyStop||system?.emergencyStop;
 const network=system?.network,peers=network?.peers||[];
 const handshake=p=>Number.isFinite(p.handshakeAt)&&p.handshakeAt<=now&&now-p.handshakeAt<=180000;
 const tunnelReady=!!(network?.up&&network.protected===true&&peers.length&&peers.every(handshake));
 const config=store.get('network-config');let names=[];try{names=JSON.parse(store.unseal(config)).peers||[];}catch{}
 const upstream=orderedPeers(store,names).map(peer=>{const observed=peers.find(p=>p.publicKey===peer.publicKey);return{id:peer.publicKey,name:peer.name||peer.address,status:system&&(blocked||system.networkDesired===false&&!network?.up)?'stopped':system&&network?.up&&network.protected===true&&observed&&handshake(observed)?'normal':system?'disconnected':'unknown',handshakeAt:observed?.handshakeAt||null};});
 const lines=Object.entries(subscriptionSettings(store).names).map(([id,name])=>{
  const profile=system?.profiles?.[id],wanted=system?.desired?.[id],transition=['activating','deactivating','reloading'].includes(profile?.state);
  let status=!profile?'unknown':transition?'pending':profile.active?'normal':wanted&&!blocked?'error':'stopped';
  let detail=status==='normal'?'服务运行正常':status==='error'?'已要求启动，但服务没有正常运行':status==='stopped'?'线路已停止':status==='pending'?'正在切换状态':'未取得最新状态';
  if(status==='normal'&&!blocked&&system.guardPresent===false){status='error';detail='线路保护规则异常';}
  if(status==='normal'&&!blocked&&id.endsWith('.att')&&!tunnelReady){status='error';detail='ATT隧道未就绪或超过3分钟没有握手';}
  const protectedStops=store.get('fault-stopped-lines')||{},protectedStop=protectedStops[id];
  if(protectedStop&&!manuallyStopped(store,'line:'+id,id)&&!(profile?.active&&store.get('collector-health.'+id)?.ok&&store.get('collector-health.'+id).at>=protectedStop.at)){status='error';detail=protectedStop.reason;}
  const fault=system?.protectiveStops?.find(f=>f.stream===id);
  if(fault&&!blocked){
   status='error';
   detail=({access:'用户权限同步失败',metering:'流量统计异常',guard:'出口保护异常'}[fault.reason]||'线路故障')+'，已保护性停止';
  }
  return{id,name,status,active:!!profile?.active,wanted:!!wanted,detail};
 });
 return{lines,upstream,tunnelReady};
}
export function evaluateConnectionAlerts(store,system){
 const protectedStops=store.get('fault-stopped-lines')||{};for(const[id,value]of Object.entries(protectedStops))if(manuallyStopped(store,'line:'+id,id)||system?.profiles?.[id]?.active&&store.get('collector-health.'+id)?.ok&&store.get('collector-health.'+id).at>=value.at)delete protectedStops[id];store.set('fault-stopped-lines',protectedStops);
 const now=store.clock(),view=connectionStates(store,system),prior=store.get('connection-alert-state')||{},next={};
 const exit=store.get('settings').role==='exit';
 for(const row of exit?view.upstream:view.lines){
  const key=(exit?'peer:':'line:')+row.id,old=prior[key];next[key]={status:row.status,since:old?.status===row.status?old.since:now};
  if(['unknown','pending'].includes(row.status))continue;
  const failed=['error','disconnected'].includes(row.status)||row.status==='stopped'&&!!store.get('notification-incidents')?.[key]&&!manuallyStopped(store,key,row.id),wasIncident=store.get('notification-incidents')?.[key]?.notified;
  observeIncident(store,key,{failed,type:exit?'upstream.disconnected':'service.failed',line:row.name,body:exit?`中转机“${row.name}”连接已断开，请检查两端服务及网络。`:`“${row.name}”运行异常：${row.detail}，请检查线路。`,graceMs:exit||row.id.endsWith('.att')&&row.active?180000:0,recoveryType:row.status==='stopped'?(exit?'monitor.closed':'service.stopped'):exit?'upstream.connected':'service.recovered',recoveryBody:exit?(row.status==='stopped'?`已主动停止与中转机“${row.name}”的连接，本次异常监控已结束。`:`中转机“${row.name}”通信已恢复。`):row.status==='stopped'?`“${row.name}”已主动停止，本次异常告警已结束。`:`“${row.name}”已恢复正常，本次异常已解除。`});
  next[key].announced=!!store.get('notification-incidents')?.[key]?.notified;
  if(!exit&&!failed&&!wasIncident&&old&&old.status!==row.status&&!['error','unknown','pending'].includes(old.status)){
   const type=row.status==='stopped'?'service.stopped':'service.started';enqueueEvent(store,type,{body:`“${row.name}”${row.status==='stopped'?'已主动停止':'已启动'}。`,line:row.name,status:row.status==='stopped'?'停止':'正常'},{key:type+'.'+row.id,cooldown:60000});
  }
 }
 store.set('connection-alert-state',next);return view;
}
