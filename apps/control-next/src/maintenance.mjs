import {randomUUID,createHash} from 'node:crypto';
import {writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {openStore} from '../../../src/store.mjs';
import {agentRequest} from '../../../src/agent-client.mjs';
import {serviceAction,readSecret} from '../../../src/deployment.mjs';
import {signed,verified} from './protocol.mjs';
import {controlTransport} from './transport.mjs';

export function localMaintenance(store,request){
 return async function run(action){
  if(action==='status')return{version:'0.1.0-test2',disconnected:!!store.get('next-disconnected'),stopped:!!store.get('next-local-stopped'),status:await request('status')};
  if(action==='stop'){
   if(!store.get('next-local-stopped')){const current=await request('status');store.set('next-local-resume',{network:!!current.network?.up,lines:Object.entries(current.desired||{}).filter(([,v])=>v===true).map(([id])=>id)});}
   store.set('next-local-stopped',true);
   await serviceAction(store,{action:'stop-all'},request);
   const actual=await request('status');if(actual.network?.up||Object.values(actual.profiles||{}).some(p=>p.active))throw new Error('停止尚未生效，请重试');
   return{ok:true};
  }
  if(action==='start'){
   if(store.get('next-disconnected')||store.get('next-disconnect-pending'))throw new Error('已请求断开总控，请重新获取接入命令');
   const saved=store.get('next-local-resume');
   await serviceAction(store,{action:'policy',autoStart:true,autoRepair:true},request);
   if(saved?.network&&readSecret(store,'network-config'))await serviceAction(store,{action:'network-up'},request);
   for(const stream of saved?.lines||[])await serviceAction(store,{action:'start',stream},request);
   store.set('next-local-stopped',false);return{ok:true};
  }
  throw new Error('不支持的维护操作');
 };
}

export async function downloadNodeUpdate(store,directory,transport){
 const self=store.get('agent-identity'),bound=store.get('agent-binding');
 if(!self||!bound||store.get('next-disconnected'))throw new Error('服务器未接入总控，请重新获取安装接入命令');
 const nonce=randomUUID(),envelope=signed('node-package-request',{nodeId:self.id,nonce,at:store.clock()},store.unseal(self.secret));
 const origins=[...new Set([...(store.get('next-origins')||[]),store.get('next-origin')].filter(Boolean))];
 for(const origin of origins){
  try{
   const response=await (transport||controlTransport(origin,{timeout:60000}))('/machine/v2/update',envelope),meta=verified('node-package',response.metadata,bound.controllerKey);
   if(meta.nodeId!==self.id||meta.nonce!==nonce||!/^[a-f0-9]{64}$/.test(meta.sha256))throw new Error('更新身份验证失败');
   const data=Buffer.from(response.archive,'base64');if(createHash('sha256').update(data).digest('hex')!==meta.sha256)throw new Error('安装包校验失败');
   await writeFile(resolve(directory,'package.tar.gz'),data,{mode:0o600});await writeFile(resolve(directory,'package.sha256'),meta.sha256+'\n',{mode:0o600});return;
  }catch{}
 }
 throw new Error('未能从总控获取有效更新，请检查总控连接；现有服务未更改');
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const store=await openStore({directory:process.env.VPS_DATA_DIR||'/var/lib/vps-panel'});
 try{
  const action=process.argv[2];
  if(action==='download')await downloadNodeUpdate(store,process.argv[3]);
  else{const result=await localMaintenance(store,agentRequest)(action);if(action==='status'){console.log('  节点版本：'+result.version+'\n  总控接入：'+(result.disconnected?'已断开':'已接入')+'\n  本机服务：'+(result.stopped?'已主动停止':result.status.network?.up?'运行中':'等待配置'));for(const[id,p]of Object.entries(result.status.profiles||{}))console.log('  '+id+'：'+(p.active?'运行中':'已停止'));}else console.log(action==='stop'?'  ✓ 服务已停止，开机后仍保持停止':'  ✓ 后台已启动，自动恢复与开机自启已启用');}
 }catch(error){console.error('  ✗ '+error.message);process.exitCode=1;}finally{store.close();}
}
