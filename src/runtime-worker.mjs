import{controllerManaged}from'./controller-mode.mjs';
import{createControllerNode}from'../apps/controller/src/node.mjs';
import{observeIncident,repairNotice,manuallyStopped}from'./incidents.mjs';
import{subscriptionSettings}from'./line-catalog.mjs';
import{resolve}from'node:path';
import{fileURLToPath}from'node:url';
import{openStore}from'./store.mjs';
import{agentRequest,retryAgentBusy}from'./agent-client.mjs';
import{createAccessReconciler,streams,accessUsers}from'./access.mjs';
import{allowsLine}from'./line-permissions.mjs';
import{readHy2,readXray,kickHy2,ingestSnapshot}from'./collectors.mjs';
import{collectHost}from'./telemetry.mjs';
import{evaluateUserAlerts}from'./metrics.mjs';
import{ingestTunnel}from'./tunnel-stats.mjs';
import{enqueueEvent}from'./bark.mjs';
import{evaluateConnectionAlerts}from'./line-state.mjs';
import{observeUpdateNotices}from'./update-notices.mjs';
import{execFile}from'node:child_process';
import{promisify}from'node:util';

export function createRuntimeWorker({store,request=agentRequest,collectHy2=readHy2,collectXray=readXray,kick=kickHy2,controllerTransport,watch}){
 const controller=createControllerNode({store,transport:controllerTransport});
 let busy=false;
 const decode=()=>{const encoded=store.get('relay-config');return encoded?JSON.parse(store.unseal(encoded)):null;};
 async function tick(){
  if(busy)return;busy=true;
  try{
   const system=await request('status');
   watch?.observe(system);
   const {profiles,desired={},certificate,emergencyStop,network:networkStatus,networkDesired,autoRepair,guardPresent,panelUseAcme,maintenance={},protectiveStops=[]}=system;
   evaluateConnectionAlerts(store,system);
   observeUpdateNotices(store,system.updates);
   store.set('service-status',{at:store.clock(),profiles,desired});store.set('protective-stops',protectiveStops);
   const observed=store.get('maintenance-observed')||{};
   for(const[kind,job]of Object.entries(maintenance))if(['update','panel'].includes(kind)&&Number.isSafeInteger(job.at)&&typeof job.failed==='boolean'&&(job.failed||['complete','rolled-back'].includes(job.state))){
    observeIncident(store,'maintenance:'+kind,{failed:job.failed,type:'maintenance.failed',line:kind==='panel'?'面板访问配置':'面板更新',body:kind==='panel'?'面板访问配置未通过自检，请检查维护日志及回退结果。':'面板更新或回滚未完成，请检查更新日志及回退结果。',recoveryBody:kind==='panel'?'面板访问配置已通过自检，本次维护异常已解除。':'面板更新已通过自检，本次维护异常已解除。'});
    observed[kind]=job.at;store.set('maintenance-observed',observed);
   }
   if(networkStatus){store.set('network-status',{at:store.clock(),...networkStatus});ingestTunnel(store,networkStatus);}
   if(panelUseAcme&&certificate?.fingerprint&&certificate.fingerprint!==store.get('panel-certificate-applied')){
    try{await request('reload-panel-certificate');store.set('panel-certificate-applied',certificate.fingerprint);observeIncident(store,'panel-certificate',{failed:false,recoveryBody:'面板网页已加载更新后的证书，本次证书应用异常已解除。'});}catch{store.set('panel-certificate-health',{at:store.clock(),ok:false});observeIncident(store,'panel-certificate',{failed:true,type:'certificate.failed',line:'面板证书应用',body:'新证书未能应用到面板网页，程序会继续重试，请检查证书及网页服务日志。'});}
   }
   const network=store.get('network-config');
   const hostConfig=network?JSON.parse(store.unseal(network)):{physicalInterface:store.get('next-physical-interface')||undefined};
   try{await collectHost(store,{...hostConfig,directory:store.directory});}catch{store.set('telemetry-health',{at:store.clock(),ok:false});}
   if(store.get('settings').role==='exit'){controller.applyPending();controller.acknowledge([]);}
   const runtime=store.get('runtime');
   const blocked=runtime?.maintenance||runtime?.emergencyStop||emergencyStop;
   if(typeof guardPresent==='boolean')observeIncident(store,'guard',{failed:guardPresent===false&&(!blocked&&Object.values(profiles).some(p=>p.active)||!!store.get('notification-incidents')?.guard&&!manuallyStopped(store,'guard')),type:'service.failed',line:'线路访问与出口保护',body:'线路访问与出口保护规则异常，程序正在检查保护状态。',recoveryType:blocked?'monitor.closed':'monitor.recovered',recoveryBody:blocked?'已主动停止线路，本次保护规则异常监控已结束。':'线路访问与出口保护规则已恢复。'});
   if(networkStatus)observeIncident(store,'wg',{failed:networkStatus.configured&&(!networkStatus.up||networkStatus.protected===false)&&(networkDesired&&!blocked||!!store.get('notification-incidents')?.wg&&!manuallyStopped(store,'wg')),type:'tunnel.failed',line:'ATT加密隧道',body:'ATT加密隧道不可用，通过该出口的线路可能无法使用，请检查两端服务及网络。',recoveryType:blocked?'monitor.closed':'monitor.recovered',recoveryBody:blocked?'已主动停止ATT隧道，本次隧道异常监控已结束。':'ATT加密隧道接口及出口保护已恢复；具体线路通信由线路监控继续确认。'});
   if(certificate&&typeof certificate.ok==='boolean')observeIncident(store,'certificate',{failed:certificate.ok===false||certificate.notAfter>0&&certificate.notAfter<=store.clock()||!!store.get('notification-incidents')?.certificate&&!(certificate.notAfter>store.clock()),type:'certificate.failed',line:'域名证书自动续期',body:'域名证书申请或自动续期失败，请检查域名解析、DNS授权和证书日志。',recoveryBody:'域名证书已重新签发或续期成功，有效期检查通过。'});
   if(runtime?.maintenance||runtime?.emergencyStop){
    if(Object.values(profiles).some(item=>item.active)||runtime.emergencyStop&&!emergencyStop)await request(runtime.emergencyStop?'emergency-stop':'stop-all');
    controller.applyPending();controller.acknowledge([]);
    store.set('worker-health',{at:store.clock(),ok:true});
    return;
   }
   if(emergencyStop){store.set('worker-health',{at:store.clock(),ok:true});return;}
   if(guardPresent===false&&(Object.values(profiles).some(profile=>profile.active)||protectiveStops.length)){
    if(autoRepair)repairNotice(store,'guard','repair.started',{body:'正在自动修复线路访问与出口保护规则。'});
    let repaired=false;if(autoRepair)try{repaired=!!(await request('repair-guard')).protected;}catch{}
    if(repaired)repairNotice(store,'guard','repair.succeeded',{body:'线路访问与出口保护规则已修复。'});
    if(!repaired){repairNotice(store,'guard','repair.failed',{body:'线路保护尚未恢复，业务保持停止，后台将继续检查。'});const stopped=await request('protective-stop',{reason:'guard'});store.set('protective-stops',stopped.faults||protectiveStops);store.audit('保护规则尚未恢复，已保护性停止线路');store.set('worker-health',{at:store.clock(),ok:true});return;}
   }
   if(protectiveStops.length&&autoRepair){
    const exclude=watch?streams.filter(watch.blocked):[];
    const recovered=exclude.length?await request('recover-protected',{exclude}):await request('recover-protected');
    // Do not pair a cleared fault with the previous inactive profile: that
    // would look like an administrator stop and suspend the user's grants.
    if(recovered.faults&&protectiveStops.some(old=>!recovered.faults.some(f=>f.stream===old.stream))){
     const fresh=await request('status');
     store.set('service-status',{at:store.clock(),profiles:fresh.profiles,desired:fresh.desired});
     store.set('protective-stops',fresh.protectiveStops??recovered.faults);
     if(fresh.emergencyStop)return;
     Object.assign(profiles,fresh.profiles);
    }else store.set('protective-stops',recovered.faults||protectiveStops);
   }
   if(networkStatus?.configured&&networkDesired&&(!networkStatus.up||networkStatus.protected===false)&&
    !streams.some(s=>s.endsWith('.att')&&(watch?.blocked(s)||watch?.manages?.(s)))){
    if(autoRepair)repairNotice(store,'wg','repair.started',{body:'正在自动修复ATT加密隧道及出口保护。'});
    if(autoRepair){try{const result=await request('repair-network');if(result.repaired)repairNotice(store,'wg','repair.succeeded',{body:'ATT隧道接口及出口保护已修复，正在继续确认通信状态。'});}catch{repairNotice(store,'wg','repair.failed',{body:'ATT加密隧道自动修复未完成，请查看诊断日志。'});}}
   }
   const config=decode();if(!config){store.set('worker-health',{at:store.clock(),ok:true});return;}
   for(const stream of streams){
    const profile=profiles[stream];
    if(protectiveStops.some(f=>f.stream===stream)||!desired[stream]||!profile||profile.active||['activating','deactivating'].includes(profile.state))continue;
    const line=subscriptionSettings(store).names[stream];
    // A managed line has its own retry clock. The legacy repair loop must
    // never bypass it or restart a line awaiting manual intervention.
    if(!autoRepair||watch?.blocked(stream)||watch?.manages?.(stream))continue;
    repairNotice(store,'line:'+stream,'repair.started',{stream,line,body:`正在自动修复“${line}”。`});
    try{
     const repaired=await request('repair-profile',{stream});
     if(repaired.active){profiles[stream]=repaired;repairNotice(store,'line:'+stream,'repair.succeeded',{stream,line,body:`“${line}”服务已重新运行，正在确认线路通信状态。`});}
     else if(repaired.limited)repairNotice(store,'line:'+stream,'repair.failed',{stream,line,body:`“${line}”反复异常，已达到自动修复次数限制，请检查线路日志。`});
    }catch{repairNotice(store,'line:'+stream,'repair.failed',{stream,line,body:`“${line}”自动修复失败，请检查线路日志。`});}
   }
   async function stopForFault(stream,reason){
    let result;
    try{
     result=await request('protective-stop',{stream,reason});
     if(!Array.isArray(result?.faults))throw Error('保护停止未确认');
    }
    catch(error){
     // A previous-version agent does not know scoped stops. Fail closed.
     await request('stop',{stream});
    }
    if(result?.faults)store.set('protective-stops',result.faults);
    profiles[stream].active=false;
    store.set('service-status',{at:store.clock(),profiles,desired});
    if(reason==='access'){
     const line=subscriptionSettings(store).names[stream];
     observeIncident(store,'line:'+stream,{failed:true,type:'service.failed',line,body:'“'+line+'”用户权限同步失败，已保护性停止。'});
    }
   }
   // Persist counters before any permissions change can restart a core.
   for(const stream of streams){
    const status=profiles[stream];if(!status?.active||!status.epoch)continue;
    try{
     // Metering needs membership, never decrypted credentials or account totals.
     const members=(store.prepare??store.db.prepare.bind(store.db))('SELECT u.id,u.protocols,u.exits,l.lines FROM users u LEFT JOIN user_lines l ON l.user_id=u.id').iterate();
     const ids=[];
     for(const row of members){
      if(allowsLine({protocols:JSON.parse(row.protocols),exits:JSON.parse(row.exits),lines:row.lines?JSON.parse(row.lines):undefined},stream))ids.push(row.id);
     }
     const options={...config.stats[stream],ids};
     let samples;
     for(let attempt=0;attempt<3;attempt++){
      try{samples=await(stream.startsWith('hy2')?collectHy2(options):collectXray(options));break;}
      catch(error){if(attempt===2)throw error;await new Promise(resolve=>setTimeout(resolve,250));}
     }
     ingestSnapshot(store,{stream,epoch:status.epoch,samples});
     store.set('collector-health.'+stream,{at:store.clock(),epoch:status.epoch,ok:true});
    }catch(error){
     const reason=/计数|统计格式|采集包含|精确计数/.test(error.message||'')?'统计数据校验失败':'统计接口连续三次读取失败';
     store.set('collector-health.'+stream,{at:store.clock(),epoch:status.epoch,ok:false,reason});
     // Stop an unmetered line if it serves users with an enforced quota.
     const quota=accessUsers(store).some(user=>user.enabled&&user.quota!==null&&allowsLine(user,stream));
     if(quota){const line=subscriptionSettings(store).names[stream];observeIncident(store,'line:'+stream,{failed:true,type:'service.failed',line,body:`“${line}”流量统计异常，为确保流量限制有效，已执行保护性停止，请检查统计服务。`});store.set('fault-stopped-lines',{...store.get('fault-stopped-lines'),[stream]:{at:store.clock(),reason:'流量统计异常，线路已执行保护性停止'}});await stopForFault(stream,'metering');store.audit('额度线路统计失效，已停止受影响线路',{stream,reason});}
    }
   }
   if(certificate?.fingerprint&&certificate.fingerprint!==store.get('certificate-applied')){
    for(const stream of['hy2.att','hy2.direct'])if(profiles[stream]?.active)profiles[stream]=await request('reload-hy2-certificate',{stream});
    for(const stream of ['trojan.att','trojan.direct'])if(profiles[stream]?.active)profiles[stream]=await request('reload-tls-certificate',{stream});
    store.set('certificate-applied',certificate.fingerprint);
   }

   controller.applyPending();
   const reconcile=createAccessReconciler({store,profiles:config.stats,adapter:{
    status:async stream=>profiles[stream],
    onlineIds:async stream=>{
     // Re-read live sessions after applying permissions. Never rely on a
     // pre-revocation sample, or treat a failed read as an empty online list.
     for(let attempt=0;;attempt++){
      try{return (await collectHy2(config.stats[stream],{onlineOnly:true})).filter(item=>item.connections>0).map(item=>item.id);}
      catch(error){if(attempt>=2)throw error;await new Promise(resolve=>setTimeout(resolve,250));}
     }
    },
    kick:(stream,ids)=>kick(config.stats[stream],ids),
    refreshHy2:async stream=>{profiles[stream]=await retryAgentBusy(()=>request('reload-hy2-access',{stream}));},
    stop:stream=>stopForFault(stream,'access'),
    replaceTcp:async(stream,users,hot)=>{profiles[stream]=await retryAgentBusy(()=>request('replace-tcp',{stream,users,hot}));}
   }});
   const permissions=await reconcile();controller.acknowledge(permissions.results);
   if(!controllerManaged(store))evaluateUserAlerts(store);
   const live=store.get('live-traffic')||{};
   const healthy=new Set(streams.filter(stream=>profiles[stream]?.active&&store.get('collector-health.'+stream)?.ok));
   const values=Object.values(live).flatMap(user=>Object.entries(user).filter(([stream,sample])=>healthy.has(stream)&&store.clock()-sample.at<=20000).map(([,sample])=>sample));
   if(values.some(sample=>sample.up!==null)){
    const history=store.get('traffic-samples')||[];
    history.push({at:store.clock(),up:values.reduce((sum,sample)=>sum+(sample.up||0),0),down:values.reduce((sum,sample)=>sum+(sample.down||0),0)});
    store.set('traffic-samples',history.slice(-360));
   }
   store.set('worker-health',{at:store.clock(),ok:true});
  }catch{
   store.set('worker-health',{at:store.clock(),ok:false});
  }finally{busy=false;void controller.sync();}
 }
 return{tick,close:()=>controller.wait()};
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const store=await openStore({directory:resolve(process.env.VPS_DATA_DIR||'data')});
 const worker=createRuntimeWorker({store});let stopping=false;
 const execute=promisify(execFile),notify=async args=>{if(process.env.NOTIFY_SOCKET)await execute('/usr/bin/systemd-notify',args,{timeout:10000,windowsHide:true});};
 await notify(['--ready']);
 for(const signal of['SIGTERM','SIGINT'])process.once(signal,()=>{stopping=true;});
 while(!stopping){await worker.tick();if(store.get('worker-health')?.ok)await notify(['WATCHDOG=1']);if(!stopping)await new Promise(resolve=>setTimeout(resolve,5000));}
 await worker.close();store.close();
}
