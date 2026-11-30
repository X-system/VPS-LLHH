import{componentValue}from'./component.mjs';
import{boundedIpAttempt}from'./ip-certificate-attempt.mjs';
import{readFile,mkdir}from'node:fs/promises';
import{execFile}from'node:child_process';import{fileURLToPath}from'node:url';
import{promisify}from'node:util';import{isIP}from'node:net';
import{issueIpCertificate,installIpMaterial}from'./ip-certificate.mjs';
import{createFirewall}from'./firewall.mjs';import{atomicWrite}from'./system-driver.mjs';
import{ipCertificatePolicy}from'./ip-certificate-policy.mjs';import{parseWebEnvironment}from'./panel-network.mjs';
const run=promisify(execFile),mode=process.argv[2],root=componentValue('/etc/vps-panel'),envFile=root+'/web.env',retryFile=root+'/certs/ip/retry.json';
if(process.platform!=='linux'||process.getuid()!==0||!['--initial','--renew','--attempt'].includes(mode))throw Error('IP证书只能由服务器安装或续签任务管理');
const oldText=await readFile(envFile,'utf8'),env=parseWebEnvironment(oldText),origin=new URL(env.VPS_ORIGIN);let system={};try{system=JSON.parse(await readFile(root+'/system.json','utf8'));}catch(e){if(e.code!=='ENOENT')throw e;}
const ip=new URL(system.initialOrigin||origin.origin).hostname;if(isIP(ip)!==4)throw Error('未找到面板初始公网IP');
if(mode==='--attempt'){try{await issueIpCertificate({ip,firewall:createFirewall()});process.exit(0);}catch(error){console.error(error.message);process.exit(1);}}
await mkdir(root+'/certs/ip',{recursive:true,mode:0o700});
let state={};try{state=JSON.parse(await readFile(retryFile,'utf8'));}catch(e){if(e.code!=='ENOENT')throw e;}
if(state.ip&&state.ip!==ip)state={};
if(state.state==='exhausted'&&mode==='--renew')process.exit(0);
if(!state.state&&env.VPS_HTTP_FALLBACK!=='1'&&mode==='--renew')state={state:'trusted'};
let info;try{info=JSON.parse(await readFile(root+'/certs/ip/status.json','utf8'));}catch(e){if(e.code!=='ENOENT')throw e;}
if(state.state==='trusted'&&info?.ip===ip&&info.notAfter-Date.now()>72*3600000)process.exit(0);
async function envWrite(value){await atomicWrite(envFile,Object.entries(value).map(([key,value])=>key+'='+value).join('\n')+'\n');}
async function notify(value){if(mode==='--initial')return;await run('/usr/sbin/runuser',['-u',componentValue('vps-panel'),'--',process.execPath,fileURLToPath(new URL('./ip-certificate-notice.mjs',import.meta.url)),JSON.stringify(value)],{timeout:10000,windowsHide:true});}
const result=await ipCertificatePolicy({mode:mode==='--initial'?'initial':'renew',state,
 save:async value=>{await atomicWrite(retryFile,JSON.stringify({...value,ip}));await notify({...value,ip}).catch(()=>console.error('证书状态已保存，面板状态通知暂未完成'));},
 attempt:()=>boundedIpAttempt({script:fileURLToPath(import.meta.url),cleanup:()=>createFirewall().removeOwned([componentValue('vps-panel-ip-certificate')])}),
 fallback:async()=>{if(system.panelUseAcme||env.VPS_HTTP_FALLBACK==='1')return;const next={...env,VPS_ORIGIN:'http://'+origin.host,VPS_HTTP_FALLBACK:'1'};delete next.VPS_TLS_CERT;delete next.VPS_TLS_KEY;delete next.VPS_ALLOWED_ORIGINS;await envWrite(next);},
 activate:async()=>{
  if(system.panelUseAcme){const{copyFile}=await import('node:fs/promises');for(const name of['fullchain','privkey'])await copyFile(root+'/certs/ip/'+name+'.pem',root+'/certs/panel-initial/panel-'+name+'.pem');if(system.initialOrigin){system.initialOrigin=new URL('https://'+new URL(system.initialOrigin).host).origin;await atomicWrite(root+'/system.json',JSON.stringify(system));}return;}
  await installIpMaterial({ip});
  if(mode==='--initial'&&env.VPS_HTTP_FALLBACK!=='1')return;
  const next={...env,VPS_ORIGIN:'https://'+origin.host,VPS_HTTP_FALLBACK:'0',VPS_TLS_CERT:componentValue('/run/credentials/vps-panel-web.service/fullchain.pem'),VPS_TLS_KEY:componentValue('/run/credentials/vps-panel-web.service/privkey.pem')};delete next.VPS_ALLOWED_ORIGINS;
  try{await envWrite(next);if(mode==='--renew'){await run('/usr/bin/systemctl',['restart',componentValue('vps-panel-web')],{timeout:30000});const{managementHealth}=await import('./management-health.mjs');await managementHealth({attempts:10,totalTimeout:45000});await run('/usr/sbin/runuser',['-u',componentValue('vps-panel'),'--',process.execPath,fileURLToPath(new URL('./panel-event.mjs',import.meta.url)),next.VPS_ORIGIN],{timeout:10000}).catch(()=>console.error('HTTPS已启用，地址变更通知暂未完成'));}if(system.initialOrigin){system.initialOrigin=new URL('https://'+new URL(system.initialOrigin).host).origin;await atomicWrite(root+'/system.json',JSON.stringify(system));}}
  catch(e){await atomicWrite(envFile,oldText);if(mode==='--renew')await run('/usr/bin/systemctl',['restart',componentValue('vps-panel-web')],{timeout:30000});throw e;}
 }
});
if(result.state!=='trusted'&&result.lastError)console.log('本次IP证书未签发原因：'+result.lastError);
if(result.state!=='trusted'&&result.nextAttemptAt)console.log('下次自动重试：'+new Date(result.nextAttemptAt).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false})+'（北京时间）');
if(result.state==='trusted')console.log('受信任IP证书已就绪，HTTPS已启用，后续正常自动续期。');
else if(result.state==='exhausted')console.log('IP证书已完成3次每日重试，均未成功；自动申请已永久停止，保留HTTP的IP入口。');
else console.log(`IP证书暂未签发，继续使用HTTP的IP入口（明文连接）。24小时后自动重试，每天一次，最多3次；已重试${result.attempts}次。`);
