import{recordInstalledDiagnostic}from'../../../src/diagnostic-log.mjs';
import{agentRequest}from'../../../src/agent-client.mjs';
import{componentValue}from'../../../src/component.mjs';
import {mkdir,lstat,chmod} from 'node:fs/promises';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createAgent} from '../../../src/agent.mjs';
import {createControllerSystem} from './system.mjs';

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 if(process.platform!=='linux'||process.getuid()!==0)throw new Error('总控系统管理器必须由Linux root服务运行');
 const socket=componentValue('/run/vps-panel/agent.sock');
 await mkdir(componentValue('/run/vps-panel'),{recursive:true,mode:0o750});
 try{await lstat(socket);throw new Error('管理器已经运行，请使用系统服务重启');}catch(error){if(error.code!=='ENOENT')throw error;}
 const driver=createControllerSystem(),agent=createAgent({driver});
 let renewing=null;
 const renew=()=>{if(!renewing)renewing=driver.renewCertificates().catch(()=>console.error('总控证书自动维护未完成，将稍后重试')).finally(()=>{renewing=null;});};
 const timer=setInterval(renew,3600000);timer.unref();
 const updateTimer=setInterval(()=>driver.maintainUpdates().catch(()=>{}),30000);updateTimer.unref();
 agent.server.listen(socket,async()=>{
  await chmod(socket,0o660);
  try{await agentRequest('sync-panel-guard',{}, {socketPath:socket,timeout:15000});recordInstalledDiagnostic({category:'system',code:'guard.ready',operation:'sync-panel-guard'});}
  catch{recordInstalledDiagnostic({category:'system',code:'guard.failed',operation:'sync-panel-guard'});console.error('总控管理端口规则尚未同步成功，请检查共存节点管理器');}
  console.log('总控本机系统管理器已启动');renew();driver.maintainUpdates().catch(()=>{});
 });
 for(const signal of ['SIGTERM','SIGINT'])process.once(signal,()=>{clearInterval(timer);clearInterval(updateTimer);agent.close().then(async()=>{await renewing;process.exit(0);});});
}
