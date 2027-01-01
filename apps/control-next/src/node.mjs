import {createLineWatch} from '../../../src/line-watch.mjs';
import{createNodeIPMonitor}from'./online-ip-node.mjs';
import {readFile,unlink} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {openStore} from '../../../src/store.mjs';
import {agentRequest} from '../../../src/agent-client.mjs';
import {createRuntimeWorker} from '../../../src/runtime-worker.mjs';
import {networkIdentity,readSecret} from '../../../src/deployment.mjs';
import {createWorker} from './worker.mjs';
import {nodeExecutor,recoverNodePort} from './node-executor.mjs';
import {controlTransport} from './transport.mjs';
import {enrollmentPath,machinePath} from './protocol.mjs';
import {nodeMeasurements} from './server-metrics.mjs';
import {createNodeNotices} from './node-notices.mjs';

export async function createHeadlessNode({store,origin,request=agentRequest,transport,joinInvite,runtimeOptions={}}){
 const execute=nodeExecutor({store,request}),worker=createWorker(store,{execute,onAcknowledged:execute.acknowledge});
 await recoverNodePort({store,request});
 if(!store.get('agent-binding')){
  if(!joinInvite)throw new Error('没有总控接入信息，请重新运行专属安装命令');
  const info=await request('inspect');
  worker.acceptEnrollment(await (transport||controlTransport(origin))(enrollmentPath,worker.beginEnrollment(joinInvite,info.publicIPv4)));
 }
 networkIdentity(store);
 const ipMonitor=createNodeIPMonitor({store,request,transport});
 const notices=createNodeNotices(store);
 const watch=createLineWatch({repairGateway:ipMonitor.relisten,...runtimeOptions.lineWatch,store,request});
 let observed;
 const monitor={
  blocked:watch.blocked,
  observe:system=>{observed=system;},
  manages:stream=>observed?.desired?.[stream]===true&&observed.autoRepair===true&&
   store.get('settings').role==='relay'&&!!store.get('relay-config')
 };
 const runtime=createRuntimeWorker({...runtimeOptions,store,request,watch:monitor,controllerTransport:async(_target,report)=>{
  const info=await request('inspect'),cert=await request('certificate-status');
  store.set('next-physical-interface',info.physicalInterface||null);
  const network=store.get('network-status'),config=readSecret(store,'network-config');
  const next={version:'0.1.0-test2',publicIPv4:info.publicIPv4,physicalInterface:info.physicalInterface,publicKey:networkIdentity(store).publicKey,managementOrigin:store.get('next-current-origin')||origin,tunnel:{address:config?.address||null,up:network?.up===true,protected:network?.protected===true},certificate:cert.notAfter?{domain:cert.certificateDomain||cert.domain,notAfter:cert.notAfter,fingerprint:cert.fingerprint}:null};
  let tcp=store.get('next-tcp-observation');
  if(!tcp||store.clock()-tcp.at>=(tcp.status?.job?.state==='running'?2500:15000)){
   try{const status=await request('tcp-acceleration-status',{}, {timeout:5000});tcp={at:store.clock(),status};store.set('next-tcp-observation',tcp);}catch{tcp={at:store.clock(),status:null};store.set('next-tcp-observation',tcp);}
  }
  next.protocols=['hy2','vmess','trojan'];
  next.onlineIp=store.get('online-ip-support');
  next.protectiveStops=store.get('protective-stops')||[];
  next.tcp=tcp.status;next.tcpObservedAt=tcp.at;
  next.measurements=nodeMeasurements(store);
  if(store.get('settings').role==='relay')next.lineWatch=watch.report();
  let envelope;
  try{envelope=notices.request(worker,{...report,next});}
  catch(error){
   if(error.status!==413||!next.lineWatch)throw error;
   delete next.lineWatch;envelope=notices.request(worker,{...report,next});
  }
  const cooldowns=store.get('next-address-cooldowns')||{};
  const candidates=[...new Set([...(store.get('next-origins')||[]),origin])],targets=candidates.filter(target=>!(cooldowns[target]>store.clock()));
  if(!targets.length&&candidates.length)targets.push(candidates[0]);
  for(const target of targets){
   try{
    const send=transport||controlTransport(target);
    const response=await send(machinePath,envelope);
    await worker.acceptResponse(response,send);
    if(store.get('next-disconnected'))throw new Error('服务器已断开总控');
    if(!response.value.report)throw new Error('总控尚未确认用户权限报告');
    // A pending exchange can predate this tick. Only accept receipts for the
    // batch actually inside that signed request, after verifying the response.
    notices.acknowledge(envelope.value.report?.nodeEvents,response.value.report.eventAcks);
    watch.acknowledge(envelope.value.report?.next?.lineWatch?.events,response.value.report);
    const name=response.value.report.serverName;if(typeof name==='string'&&name.trim()&&name.length<=48)store.set('settings',{...store.get('settings'),serverName:name});
    const origins=(response.value.report.origins||[]).filter(value=>{try{const url=new URL(value);return url.protocol==='https:'&&url.origin===value&&!url.username&&!url.password;}catch{return false;}});
    if(origins.length)store.set('next-origins',origins);
    store.set('next-current-origin',target);return response.value.report;
   }catch(error){if(store.get('next-disconnected'))throw error;cooldowns[target]=store.clock()+60000;store.set('next-address-cooldowns',cooldowns);}
  }
  throw new Error('总控通信暂时中断，继续沿用最后一次授权');
 }});
 return{async tick(){if(store.get('next-disconnected')||store.get('next-local-stopped'))return;await recoverNodePort({store,request});await ipMonitor.ensure();
  observed=null;
  await runtime.tick();
  if(observed)void watch.tick(observed);
  await runtime.close();
 },async close(){await watch.close();await ipMonitor.close();await runtime.close();}};
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const directory=resolve(process.env.VPS_DATA_DIR||'/var/lib/vps-panel'),store=await openStore({directory});
 let pending;
 try{pending=JSON.parse(await readFile(join(directory,'join.json'),'utf8'));}catch(e){if(e.code!=='ENOENT')throw e;}
 const origin=process.env.LLHH_CONTROL_ORIGIN||store.get('next-origin')||pending?.origin;
 if(!origin)throw new Error('总控地址缺失，请重新运行安装命令');
 const node=await createHeadlessNode({store,origin,joinInvite:pending?.invite});
 store.set('next-origin',origin);await unlink(join(directory,'join.json')).catch(e=>{if(e.code!=='ENOENT')throw e;});
 let stopping=false;for(const signal of['SIGINT','SIGTERM'])process.once(signal,()=>{stopping=true;});
 console.log('LLHH 后台节点已连接总控；本机不提供网页管理端口。');
 while(!stopping){try{await node.tick();}catch{store.set('next-connection',{ok:false,at:store.clock()});}if(!stopping)await new Promise(r=>setTimeout(r,3000));}
 await node.close();store.close();
}
