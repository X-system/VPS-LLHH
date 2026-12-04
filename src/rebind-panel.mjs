import{componentValue}from'./component.mjs';
import{readFile,unlink}from'node:fs/promises';
import{join,resolve}from'node:path';
import{fileURLToPath}from'node:url';
import{execFile}from'node:child_process';
import{promisify}from'node:util';
import{atomicWrite,createSystemDriver}from'./system-driver.mjs';
import{managementHealth}from'./management-health.mjs';
import{parseWebEnvironment}from'./panel-network.mjs';
import{createFirewall}from'./firewall.mjs';

const failureStages=new Set(['restart','guard','health','rollback-files','rollback-restart','rollback-guard','rollback-health','firewall','notify']);
const errorCodes=new Set(['EACCES','EPERM','ENOENT','ECONNREFUSED','ETIMEDOUT','EADDRINUSE','ENETUNREACH','ECONNRESET','EHOSTUNREACH','EIO','EINVAL','EROFS','ENOSPC','TIMEOUT']);
const safeCode=error=>error?.code==='ETIMEDOUT'||error?.killed&&['SIGTERM','SIGKILL'].includes(error.signal)?'TIMEOUT':errorCodes.has(error?.code)?error.code:Number.isInteger(error?.code)?'COMMAND_FAILED':'FAILED';

// systemd may spend 90 seconds stopping and 90 seconds starting the service.
// Killing its client after 30 seconds does not cancel that in-flight restart.
export const managementRestartTimeoutMs=200000;
export async function restartManagement(run=promisify(execFile)){
 await run('/usr/bin/systemctl',['reset-failed',componentValue('vps-panel-web.service')],{timeout:15000,windowsHide:true});
 await run('/usr/bin/systemctl',['restart',componentValue('vps-panel-web.service')],{timeout:managementRestartTimeoutMs,windowsHide:true});
}

export function rebindFailureSummary(state={}){
 const stage=failureStages.has(state.failureStage)?state.failureStage:'unknown';
 const code=errorCodes.has(state.errorCode)||['COMMAND_FAILED','FAILED'].includes(state.errorCode)?state.errorCode:'FAILED';
 const rollback=failureStages.has(state.rollbackFailureStage)?'；恢复失败阶段：'+state.rollbackFailureStage:'';
 return '管理连接变更失败；阶段：'+stage+'；错误码：'+code+rollback+'。'+(state.rolledBack?'已恢复原连接。':'请通过SSH检查面板恢复状态。');
}

export async function executeRebind({root=componentValue('/etc/vps-panel'),restart,health=managementHealth,notify=async()=>{},firewall=createFirewall(),syncGuard=()=>createSystemDriver({directory:root}).syncPanelGuard()}){
 const request=JSON.parse(await readFile(join(root,'panel-rebind-request.json'),'utf8'));
 if(!/^panel-backup-[a-f0-9]{20}$/.test(request.backup))throw new Error('管理连接回退标识错误');
 let failure=null,rollbackFailure=null;
 async function step(stage,operation){try{return await operation();}catch(error){if(stage.startsWith('rollback-'))rollbackFailure={rollbackFailureStage:stage,rollbackErrorCode:safeCode(error)};else if(!failure)failure={failureStage:stage,errorCode:safeCode(error)};throw error;}}
 const record=value=>atomicWrite(join(root,'panel-rebind-state.json'),JSON.stringify({id:request.backup,state:value.ok?'complete':'failed',...value,...failure,...rollbackFailure,at:Date.now()}));
 async function cleanFirewall(){
  const env=parseWebEnvironment(await readFile(join(root,'web.env'),'utf8'));
  await firewall.removeOwned([componentValue('vps-panel-web')],{keepPorts:env.VPS_HOST==='0.0.0.0'?[Number(env.VPS_PORT)]:[]});
 }
 try{
  try{await step('restart',restart);await step('guard',syncGuard);await step('health',health);}
  catch{
   try{
    await step('rollback-files',async()=>{
    const backup=join(root,request.backup);
    await atomicWrite(join(root,'web.env'),await readFile(join(backup,'web.env')));
    for(const name of['panel-fullchain.pem','panel-privkey.pem'])await atomicWrite(join(root,'certs',name),await readFile(join(backup,name)));
    const state=JSON.parse(await readFile(join(root,'system.json'),'utf8')),previous=JSON.parse(await readFile(join(backup,'state.json'),'utf8'));
    await atomicWrite(join(root,'system.json'),JSON.stringify({...state,...previous}));
    });
    await step('rollback-restart',restart);await step('rollback-guard',syncGuard);await step('rollback-health',health);
   }catch{await record({ok:false,rolledBack:false,needsRecovery:true});throw new Error('新旧管理连接均未通过自检，请通过SSH恢复面板');}
   let firewallCleanupFailed=false;try{await step('firewall',cleanFirewall);}catch{firewallCleanupFailed=true;}
   await record({ok:false,rolledBack:true,firewallCleanupFailed});return{ok:false,rolledBack:true};
  }
  // Notification or old-rule cleanup failure must not undo an already healthy connection.
  let notificationFailed=false,firewallCleanupFailed=false;
  try{await step('firewall',cleanFirewall);}catch{firewallCleanupFailed=true;}
  try{await step('notify',()=>notify(request.origin));}catch{notificationFailed=true;}
  await record({ok:true,notificationFailed,firewallCleanupFailed});return{ok:true};
 }finally{await unlink(join(root,'maintenance.lock')).catch(error=>{if(error.code!=='ENOENT')throw error;});}
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 if(process.platform!=='linux'||process.getuid()!==0)throw new Error('管理连接变更必须由root运行');
 const run=promisify(execFile);
 try{
 const result=await executeRebind({
  restart:()=>restartManagement(run),
  notify:origin=>run('/usr/sbin/runuser',['-u',componentValue('vps-panel'),'--',componentValue('/usr/local/lib/vps-panel/runtime/bin/node'),componentValue('/usr/local/lib/vps-panel/app/src/panel-event.mjs'),origin],{timeout:20000,windowsHide:true})
 });
 if(!result.ok){let state;try{state=JSON.parse(await readFile(componentValue('/etc/vps-panel/panel-rebind-state.json'),'utf8'));}catch{}console.error(rebindFailureSummary(state));process.exitCode=1;}
 }catch{let state;try{state=JSON.parse(await readFile(componentValue('/etc/vps-panel/panel-rebind-state.json'),'utf8'));}catch{}console.error(rebindFailureSummary(state));process.exitCode=1;}
}
