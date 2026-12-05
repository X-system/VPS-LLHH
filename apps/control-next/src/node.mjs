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
import {nodePortReport} from './port-reports.mjs';
import {createPortMonitor} from '../../../src/port-monitor.mjs';

export async function createHeadlessNode({store,origin,request=agentRequest,transport,joinInvite,runtimeOptions={},portMonitorOptions={enabled:false}}){
 const execute=nodeExecutor({store,request}),worker=createWorker(store,{execute,onAcknowledged:execute.acknowledge});
 await recoverNodePort({store,request});
 if(!store.get('agent-binding')){
  if(!joinInvite)throw new Error('没有总控接入信息，请重新运行专属安装命令');
  const info=await request('inspect');
  worker.acceptEnrollment(await (transport||controlTransport(origin))(enrollmentPath,worker.beginEnrollment(joinInvite,info.publicIPv4)));
 }
 networkIdentity(store);
 const portMonitor=createPortMonitor({store,request,...portMonitorOptions,notify:false});
 const runtime=createRuntimeWorker({...runtimeOptions,store,request,controllerTransport:async(_target,report)=>{
  const info=await request('inspect'),cert=await request('certificate-status');
  store.set('next-physical-interface',info.physicalInterface||null);
  const network=store.get('network-status'),config=readSecret(store,'network-config');
  const next={publicIPv4:info.publicIPv4,physicalInterface:info.physicalInterface,publicKey:networkIdentity(store).publicKey,managementOrigin:store.get('next-current-origin')||origin,tunnel:{address:config?.address||null,up:network?.up===true,protected:network?.protected===true},certificate:cert.notAfter?{domain:cert.certificateDomain||cert.domain,notAfter:cert.notAfter,fingerprint:cert.fingerprint}:null};
  next.measurements=nodeMeasurements(store);next.ports=nodePortReport(store);
  const envelope=worker.request({...report,next}),cooldowns=store.get('next-address-cooldowns')||{};
  const candidates=[...new Set([...(store.get('next-origins')||[]),origin])],targets=candidates.filter(target=>!(cooldowns[target]>store.clock()));
  if(!targets.length&&candidates.length)targets.push(candidates[0]);
  for(const target of targets){
   try{
    const response=await (transport||controlTransport(target))(machinePath,envelope);
    await worker.acceptResponse(response);
    if(!response.value.report)throw new Error('总控尚未确认用户权限报告');
    const name=response.value.report.serverName;if(typeof name==='string'&&name.trim()&&name.length<=48)store.set('settings',{...store.get('settings'),serverName:name});
    store.set('next-service-paused',response.value.report.serverPaused===true);
    const origins=(response.value.report.origins||[]).filter(value=>{try{const url=new URL(value);return url.protocol==='https:'&&url.origin===value&&!url.username&&!url.password;}catch{return false;}});
    if(origins.length)store.set('next-origins',origins);
    store.set('next-current-origin',target);return response.value.report;
   }catch{cooldowns[target]=store.clock()+60000;store.set('next-address-cooldowns',cooldowns);}
  }
  throw new Error('总控通信暂时中断，继续沿用最后一次授权');
 }});
 return{async tick(){await recoverNodePort({store,request});await runtime.tick();await runtime.close();},async close(){await portMonitor.close();await runtime.close();}};
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const directory=resolve(process.env.VPS_DATA_DIR||'/var/lib/vps-panel'),store=await openStore({directory});
 let pending;
 try{pending=JSON.parse(await readFile(join(directory,'join.json'),'utf8'));}catch(e){if(e.code!=='ENOENT')throw e;}
 const origin=process.env.LLHH_CONTROL_ORIGIN||store.get('next-origin')||pending?.origin;
 if(!origin)throw new Error('总控地址缺失，请重新运行安装命令');
 const node=await createHeadlessNode({store,origin,joinInvite:pending?.invite,portMonitorOptions:{enabled:true,maxPerTick:1}});
 store.set('next-origin',origin);await unlink(join(directory,'join.json')).catch(e=>{if(e.code!=='ENOENT')throw e;});
 let stopping=false;for(const signal of['SIGINT','SIGTERM'])process.once(signal,()=>{stopping=true;});
 console.log('LLHH 后台节点已连接总控；本机不提供网页管理端口。');
 while(!stopping){try{await node.tick();}catch{store.set('next-connection',{ok:false,at:store.clock()});}if(!stopping)await new Promise(r=>setTimeout(r,3000));}
 await node.close();store.close();
}
