// Preserve the wire/raw counter contract: Hy2 rx/tx was historically stored as
// up/down. Convert at the controller ledger boundary, never reset core counters.
export function enableUserPerspective(store){
 if(store.get('cc-user-perspective'))return;
 store.transaction(()=>{
  const deltas=new Map();
  for(const c of store.db.prepare("SELECT user_id,epoch,up,down FROM cc_counters WHERE stream LIKE 'hy2.%'").all()){
   const day=c.epoch.slice(-10);if(!/^\d{4}-\d{2}-\d{2}$/.test(day))continue;
   const key=c.user_id+':'+day,d=deltas.get(key)||{id:c.user_id,day,delta:0};d.delta+=c.down-c.up;deltas.set(key,d);
  }
  for(const{id,day,delta}of deltas.values()){
   const row=store.db.prepare('SELECT up,down FROM cc_days WHERE user_id=? AND day=?').get(id,day);
   if(!row||![row.up+delta,row.down-delta].every(v=>Number.isSafeInteger(v)&&v>=0))throw new Error('历史流量方向校验未通过，未修改累计用量');
   store.db.prepare('UPDATE cc_days SET up=up+?,down=down-? WHERE user_id=? AND day=?').run(delta,delta,id,day);
  }
  store.set('cc-user-perspective',true);store.audit('统一用户视角流量方向，保留累计流量和核心计数');
 });
}
export function userDelta(stream,up,down){return stream.startsWith('hy2.')?{up:down,down:up}:{up,down};}
export function userPresence(p,lines,rates){
 if(p.perspective==='user')return p;
 // Old agents without per-stream presence remain compatible when their selected
 // protocols have an unambiguous direction. New headless agents label the sum.
 const active=lines.filter(l=>l.state!=='stopped');
 if(active.length&&active.every(l=>l.id.startsWith('hy2.')))return{...p,up:p.down,down:p.up};
 if(active.some(l=>l.id.startsWith('hy2.'))&&rates)return{...p,...rates};
 return p;
}
