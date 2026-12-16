import {randomUUID} from 'node:crypto';
import {checkedOperation} from './protocol.mjs';
import {networkIdentity,readSecret,saveNetwork,saveRelay,serviceAction} from '../../../src/deployment.mjs';
import {certificateInfo} from '../../../src/certificates.mjs';
import {recordDiagnostic} from '../../../src/diagnostic-log.mjs';

export function nodeExecutor({store,request}){
 const execute=async(operation,input,context={})=>{
  const args=checkedOperation(operation,input);
  try{
   if(operation==='tcp.configure'){
    store.set('next-tcp-observation',{at:0});
    const status=await request('tcp-acceleration-set',{mode:args.mode,requestId:context.taskId});
    if(!status?.job?.id)throw new Error('系统执行器未返回配置任务，请更新节点程序后重试');
    store.set('next-tcp-observation',{at:0});return{ok:true,data:{jobId:status.job.id,status}};
   }
   if(operation==='node.disconnect'){
    store.set('next-disconnect-pending',context.taskId);
    await serviceAction(store,{action:'stop-all'},request);
    const actual=await request('status');
    if(Object.values(actual.profiles||{}).some(p=>p.active)||actual.network?.up)throw new Error('服务器尚未确认停止，请重试断开');
    return{ok:true};
   }
   if(operation==='certificate.prepare'){
    const existing=readSecret(store,'next-csr'),pair=existing?.domain===args.domain?existing:null;
    const acme=pair?null:await import('acme-client');
    const[key,csr]=pair?[pair.key,pair.csr]:await acme.crypto.createCsr({commonName:args.domain,altNames:[args.domain]},await acme.crypto.createPrivateEcdsaKey());
    store.set('next-csr',store.seal(JSON.stringify({domain:args.domain,key:key.toString(),csr:csr.toString()})));
    return{ok:true,data:{domain:args.domain,csr:csr.toString()}};
   }
   if(operation==='certificate.install'){
    const pair=readSecret(store,'next-csr');if(pair?.domain!==args.domain)throw new Error('没有匹配的本机证书请求');
    const info=certificateInfo(args.certificate,pair.key,args.domain);
    await request('certificate-install',{domain:args.domain,certificate:args.certificate,privateKey:pair.key});
    const actual=await request('certificate-status');
    return{ok:actual.fingerprint===info.fingerprint,data:{domain:args.domain,notAfter:info.notAfter}};
   }
   if(operation==='network.configure'){
    const info=await request('inspect');networkIdentity(store);
    await saveNetwork(store,{...args,physicalInterface:info.physicalInterface},request);
    await serviceAction(store,{action:'policy',autoStart:true,autoRepair:true},request);
    await serviceAction(store,{action:'network-up'},request);
    let actual=await request('status');
    if(store.get('settings').role==='relay')for(let attempt=0;attempt<15;attempt++){
     if(actual.network?.peers?.length&&actual.network.peers.every(p=>p.handshakeAt&&Math.abs(store.clock()-p.handshakeAt)<180000))break;
     await new Promise(r=>setTimeout(r,2000));actual=await request('status');
    }
    const handshake=store.get('settings').role!=='relay'||actual.network?.peers?.length&&actual.network.peers.every(p=>p.handshakeAt&&Math.abs(store.clock()-p.handshakeAt)<180000);
    return{ok:actual.network?.up===true&&actual.network.protected===true&&!!handshake};
   }
   if(operation==='relay.configure'){
    if(store.get('settings').role!=='relay')throw new Error('出口服务器不能创建用户线路');
    const plan=await request('plan-relay',{protocols:args.protocols}),previous=readSecret(store,'relay-config')||readSecret(store,'relay-pending');
    if(args.protocols.some(p=>['hy2','trojan'].includes(p))){const cert=await request('certificate-status');if((cert.certificateDomain||cert.domain)!==args.domain||cert.notAfter<=store.clock())throw new Error('域名证书尚未安装生效');}
    const before=await request('status');
    const applied=await saveRelay(store,{domain:args.domain,publicIPv4:plan.publicIPv4,ports:{...plan.ports,...previous?.ports},enabledProtocols:args.protocols,attEnabled:args.attEnabled},request);
    const additive=applied.additive===true;
    await serviceAction(store,{action:'policy',autoStart:true,autoRepair:true},request);
    const started=[];
    try{
     for(const protocol of args.protocols)for(const exit of args.attEnabled?['direct','att']:['direct']){const stream=protocol+'.'+exit;if(additive&&protocol!=='trojan')continue;await serviceAction(store,{action:'start',stream},request);started.push(stream);}
     const actual=await request('status');store.set('service-status',{at:store.clock(),profiles:actual.profiles,desired:actual.desired});
     return{ok:actual.guardPresent===true&&(!additive||Object.entries(before.profiles).every(([id,p])=>id.startsWith('trojan.')||actual.profiles[id]?.active===p.active))&&started.every(stream=>actual.profiles[stream]?.active)};
    }catch(error){for(const stream of started)await serviceAction(store,{action:'stop',stream},request).catch(()=>{});throw error;}
   }
   if(operation==='line.set-enabled'){
    const actual=await serviceAction(store,{action:args.enabled?'start':'stop',stream:args.line},request);
    return{ok:actual?.skipped!==true&&actual?.active===args.enabled};
   }
   if(operation==='line.reset-port'){
    const config=readSecret(store,'relay-config');if(!config)throw new Error('线路尚未配置');
    const[protocol,exit]=args.line.split('.'),change={id:randomUUID(),stream:args.line,oldPort:config.ports[protocol][exit],port:args.port},previous=structuredClone(config);
    if(change.oldPort===change.port)throw new Error('新端口与当前端口相同，请重新随机');
    store.set('next-port-recovery',store.seal(JSON.stringify({taskId:context.taskId,change,config:previous})));
    try{
     await request('line-port-change',{...change,phase:'prepare'});await request('line-port-change',{...change,phase:'commit'});
     config.ports[protocol][exit]=args.port;store.set('relay-config',store.seal(JSON.stringify(config)));
     return{ok:true,data:{port:args.port}};
    }catch(error){try{await request('line-port-change',{...change,phase:'abort'});store.set('relay-config',store.seal(JSON.stringify(previous)));store.set('next-port-recovery',null);}catch{}throw error;}
   }
   return{ok:false};
  }catch(error){recordDiagnostic(store,{category:'system',code:'agent.failed',operation:operation.replaceAll('.','-'),failureClass:'internal'});throw error;}
 };
 execute.acknowledge=async taskId=>{if(store.get('next-disconnect-pending')===taskId&&store.db.prepare('SELECT status FROM next_receipts WHERE id=?').get(taskId)?.status==='succeeded'){store.set('next-disconnected',true);store.set('next-disconnect-pending',null);}else if(store.get('next-disconnect-pending')===taskId){store.set('next-disconnect-pending',null);}const pending=readSecret(store,'next-port-recovery');if(pending?.taskId===taskId){await request('line-port-change',{...pending.change,phase:'finalize'});store.set('next-port-recovery',null);}};
 return execute;
}

export async function recoverNodePort({store,request}){
 const pending=readSecret(store,'next-port-recovery');if(!pending)return;
 const receipt=store.db.prepare('SELECT status FROM next_receipts WHERE id=?').get(pending.taskId);
 if(receipt?.status==='succeeded')return;
 await request('line-port-change',{...pending.change,phase:'abort'});
 store.set('relay-config',store.seal(JSON.stringify(pending.config)));store.set('next-port-recovery',null);
}
