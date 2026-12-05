// One-time removal of state left by the retired external port checks.
// Other service/resource incidents and notification preferences are preserved.
export function removeRetiredPortChecks(store){
 if(store.get('external-port-checks-removed'))return;
 store.transaction(()=>{
  store.db.prepare("DELETE FROM config WHERE key IN ('port-monitor','port-monitor-health','next-service-paused') OR key GLOB 'next-ports-*'").run();
  const retired=k=>k.startsWith('port:')||k.startsWith('remote-port:');
  for(const key of['notification-incidents','notification-incident-history']){const value=store.get(key);if(value)store.set(key,Object.fromEntries(Object.entries(value).filter(([id])=>!retired(id))));}
  const profiles=store.get('notification-profiles');if(profiles){for(const mode of['system','custom'])if(profiles[mode]){profiles[mode].events=profiles[mode].events.filter(t=>t!=='port.blocked');if(profiles[mode].templates)delete profiles[mode].templates['port.blocked'];}store.set('notification-profiles',profiles);}
  const bark=store.get('bark');if(bark){const value=JSON.parse(store.unseal(bark));value.events=value.events.filter(t=>t!=='port.blocked');store.set('bark',store.seal(JSON.stringify(value)));}
  for(const row of store.db.prepare('SELECT id,type,payload FROM events').all()){
   const value=JSON.parse(store.unseal(row.payload));if(row.type==='port.blocked'||value.sourceType==='port.blocked')store.db.prepare('DELETE FROM events WHERE id=?').run(row.id);
  }
  store.set('external-port-checks-removed',true);
 });
}
