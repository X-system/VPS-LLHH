import{observeUpdateNotices}from'../../../src/update-notices.mjs';
import {collectHost} from '../../../src/telemetry.mjs';
import {observeIncident} from '../../../src/incidents.mjs';

export function createControllerHost({store,request,collect=collectHost,intervalMs=5000,enabled=true}={}){
 let pending=null,closed=false,physicalInterface=null,checkedAt=0,failures=0;
 function tick(){
  if(closed||!enabled)return Promise.resolve();if(pending)return pending;
  pending=(async()=>{
   try{
    if(!physicalInterface||store.clock()-checkedAt>300000){const result=await request('inspect');if(!/^[a-zA-Z0-9_.:-]{1,15}$/.test(result.physicalInterface||''))throw new Error('未获取到总控网卡');physicalInterface=result.physicalInterface;checkedAt=store.clock();}
    await collect(store,{physicalInterface,directory:store.directory});
    const system=await request('status');observeUpdateNotices(store,system.updates);
    if(system.certificate?.autoRenewDomain&&!system.certificate.job)observeIncident(store,'controller-certificate',{failed:system.certificate.ok===false,type:'certificate.failed',line:'总控域名证书',body:'总控域名证书的签发或续期未完成，请检查证书设置与服务日志。',recoveryBody:'总控域名证书已恢复正常，自动续期继续生效。'});
    for(const [kind,job]of Object.entries(system.maintenance||{}))if(['panel','update'].includes(kind)&&typeof job.failed==='boolean')observeIncident(store,'controller-maintenance:'+kind,{failed:job.failed,type:'maintenance.failed',line:kind==='panel'?'总控访问设置':'总控更新',body:kind==='panel'?'总控访问设置未通过自检，请检查新旧地址及维护日志。':'总控更新未完成，请查看更新结果与回退日志。',recoveryBody:kind==='panel'?'总控访问设置已通过自检，访问已恢复正常。':'总控更新已通过自检，本次维护异常已解除。'});
    failures=0;
    store.set('controller-host-health',{at:store.clock(),ok:true});
    observeIncident(store,'controller-host-collector',{failed:false,recoveryBody:'总控服务器的资源监控已恢复。'});
   }catch{
    failures++;store.set('controller-host-health',{at:store.clock(),ok:false});
    if(failures>=2)observeIncident(store,'controller-host-collector',{failed:true,type:'service.failed',line:'总控资源监控',body:'总控服务器连续未能采集资源状态，CPU、内存与带宽提醒可能不完整，请检查总控服务日志。'});
   }
  })().finally(()=>{pending=null;});return pending;
 }
 const timer=enabled?setInterval(()=>void tick(),intervalMs):null;timer?.unref();
 return{tick,async close(){closed=true;if(timer)clearInterval(timer);await pending;}};
}
