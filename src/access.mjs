import{controllerAuthorizationValid}from'./controller-mode.mjs';
import{recordDiagnostic}from'./diagnostic-log.mjs';
import { createHash } from 'node:crypto';
import { kickHy2 } from './collectors.mjs';
import{allowsLine,lineIds}from'./line-permissions.mjs';

export const streams=lineIds;
export function permitted(user,stream,now,runtime,role='relay'){
  const[protocol,exit]=stream.split('.');
  return role==='relay'&&!runtime?.maintenance&&!runtime?.emergencyStop&&user.enabled&&
    (user.expires===null||user.expires>now)&&(user.quota===null||user.up+user.down<user.quota)&&
    allowsLine(user,stream);
}
export function accessUsers(store){
  const gated=store.get('online-ip-gated-users')||{},authorized=controllerAuthorizationValid(store),ipPolicies=store.get('online-ip-policies')||{};return store.db.prepare('SELECT u.*,COALESCE(t.up,0) AS up,COALESCE(t.down,0) AS down,l.lines AS lines FROM users u LEFT JOIN totals t ON t.user_id=u.id LEFT JOIN user_lines l ON l.user_id=u.id').all().map(row=>({...row,ipGatewayEnabled:gated[row.id]===true,onlineIpPolicy:ipPolicies[row.id]||{threshold:0,action:'notify'},enabled:!!row.enabled&&authorized,protocols:JSON.parse(row.protocols),exits:JSON.parse(row.exits),lines:row.lines===null?undefined:JSON.parse(row.lines),credentials:JSON.parse(store.unseal(row.credentials))}));
}
function fingerprint(user,protocol){return createHash('sha256').update(protocol!=='hy2'&&(user.ipGatewayEnabled||user.onlineIpPolicy?.action==='block'&&user.onlineIpPolicy?.threshold>0)?JSON.stringify([user.credentials[protocol],'ip-gate']):user.credentials[protocol]).digest('hex');}
// Ports and process identities come from the trusted manager, never from a browser request.
export function createAccessReconciler({store,profiles,adapter,clock=store.clock}){
  let running=false;
  return async function reconcile(){
    if(running)return{busy:true};running=true;
    try{
      const users=accessUsers(store),runtime=store.get('runtime'),role=store.get('settings').role;
      const previous=store.get('access-applied')||{},results=[];
      for(const stream of streams){
        const profile=profiles[stream];if(!profile)continue;
        let phase='status';
        try{
          const status=await adapter.status(stream);
          if(!status.active){results.push({stream,status:'stopped'});continue;}
          if(!status.epoch)throw new Error('服务缺少启动周期');
          const protocol=stream.split('.')[0];
          const selected=users.filter(user=>permitted(user,stream,clock(),runtime,role));
          const desired=Object.fromEntries(selected.map(user=>[user.id,fingerprint(user,protocol)]));
          let prior=previous[stream]?.epoch===status.epoch?previous[stream].users:null;
          let revoked=prior?(previous[stream].revoked||[]):[];
          if(protocol==='hy2'){
            let refreshed=false;
            // Hysteria queues /kick until the next traffic event. A stale kick
            // must not survive reauthorization and disconnect a valid session.
            if(revoked.some(id=>desired[id])||Object.keys(desired).some(id=>prior?.[id]&&prior[id]!==desired[id])){
              phase='refresh';await adapter.refreshHy2(stream);
              const after=await adapter.status(stream);
              if(!after.active&&after.state==='inactive'){results.push({stream,status:'stopped'});continue;}
              if(!after.active||!after.epoch)throw new Error('Hy2服务尚未恢复');
              status.epoch=after.epoch;revoked=[];prior=null;refreshed=true;
            }
            const known=new Set([...users.map(user=>user.id),...Object.keys(prior||{}),...revoked]);
            const needsCheck=!prior||[...known].some(id=>!desired[id]||(prior[id]&&prior[id]!==desired[id]));
            // A fresh process has no old sessions; its stats listener may not
            // be ready yet. Do not mistake that startup window for revoke failure.
            phase='online';const online=needsCheck&&!refreshed?await adapter.onlineIds(stream):[];
            const revoke=online.filter(id=>!desired[id]||(prior?.[id]&&prior[id]!==desired[id]));
            revoked=[...new Set([...revoked,...revoke])];
            if(revoke.length){phase='kick';await(adapter.kick?adapter.kick(stream,revoke):kickHy2(profile,revoke));}
          }else{
            // HandlerService removal does not reliably terminate existing TCP streams.
            // Rebuild only this TCP/exit instance for a hard revocation. Never claim per-user kick.
            if(!prior||JSON.stringify(Object.entries(prior).sort())!==JSON.stringify(Object.entries(desired).sort())){
              const additions=prior&&Object.keys(prior).every(id=>desired[id]===prior[id])?Object.keys(desired).filter(id=>!prior[id]):[];
              // If the worker exits during a live change, the next pass must
              // reconcile even when a concurrent edit cancels the addition.
              if(additions.length){delete previous[stream];store.set('access-applied',previous);}
              phase='replace';await adapter.replaceTcp(stream,selected,additions.length?{epoch:status.epoch,additions}:undefined);
              const after=await adapter.status(stream);
              if(!after.active&&after.state==='inactive'){results.push({stream,status:'stopped'});continue;}
              if(!after.active||!after.epoch)throw new Error('TCP服务尚未恢复');
              status.epoch=after.epoch;
            }
          }
          previous[stream]={epoch:status.epoch,users:desired,...(protocol==='hy2'?{revoked}:{}),at:clock()};
          store.set('access-applied',previous);
          results.push({stream,status:'applied',users:selected.length});
        }catch(error){
          try{recordDiagnostic(store,{category:'system',code:'agent.failed',operation:'access.'+stream+'.'+phase,errorName:error.name,errorCode:error.code,failureClass:'internal'});}catch{/* Logging failure must never bypass access revocation. */}
          // A failed revoke must not leave unauthorized streams running.
          let stopped=false;try{await adapter.stop(stream);stopped=true;}catch{}
          results.push({stream,status:stopped?'failed-closed':'stop-unconfirmed'});
          store.audit(stopped?'用户权限同步失败，已停止受影响线路':'用户权限同步失败，未能确认线路停止',{stream,phase});
        }
      }
      return{results};
    }finally{running=false;}
  };
}
