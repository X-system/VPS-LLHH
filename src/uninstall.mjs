import{tripFuse}from'./safety-fuses.mjs';
import{verifyUninstallRoots,optionalUninstallJson,stopUninstallUnits,deleteUninstallAccounts}from'./uninstall-support.mjs';
import{readFile,rm,unlink}from'node:fs/promises';
import{execFile}from'node:child_process';
import{promisify}from'node:util';
import{createSystemDriver}from'./system-driver.mjs';
import{createFirewall}from'./firewall.mjs';
import{serviceUnits}from'./service-units.mjs';
import{ownsRouteRule}from'./network.mjs';
import{removeInstallerArtifacts,removeProgramResidues}from'./owned-artifacts.mjs';

if(process.platform!=='linux'||process.getuid()!==0)throw new Error('卸载程序只能由Linux的root运行');
const mode=process.argv[2];if(!['--purge-data','--keep-data'].includes(mode))throw new Error('必须明确选择保留或清除数据');
const roots=['/usr/local/lib/vps-panel','/etc/vps-panel','/var/lib/vps-panel'];
const presentRoots=await verifyUninstallRoots(roots);if(presentRoots.includes('/etc/vps-panel'))tripFuse('/etc/vps-panel','emergency');
const execute=promisify(execFile),run=(binary,args)=>execute(binary,args,{timeout:30000,maxBuffer:1024*1024,windowsHide:true});
const savedState=await optionalUninstallJson('/etc/vps-panel/system.json'),state=savedState||{};
const identities=await optionalUninstallJson('/etc/vps-panel/identities.json')||{};
const accounts=await optionalUninstallJson('/etc/vps-panel/accounts.json')||{};
let networkRuntime={};try{networkRuntime=JSON.parse(await readFile('/etc/vps-panel/network-runtime.json','utf8'));}catch(error){if(error.code!=='ENOENT')throw error;}
const units=Object.keys(serviceUnits()),extraUnits=['vps-panel-tcp-apply.service','vps-panel-update.timer','vps-panel-update.service','vps-panel-rebind.timer','vps-panel-rebind.service'];
// Stop timers and workers first; then confirm every remaining unit is inactive.
const first=['vps-panel-worker.service',...['vmess-att','vmess-direct','hy2-att','hy2-direct'].map(s=>'vps-panel-'+s+'.service')];await stopUninstallUnits(run,[...extraUnits,...units.filter(u=>u.endsWith('.timer')),...first,...units.filter(u=>!u.endsWith('.timer')&&!first.includes(u))]);
if(savedState){try{await createSystemDriver().action('emergency-stop');}catch(e){if(![4,5].includes(e.code))throw e;}}
else console.log('检测到未完成安装：系统配置尚未生成，按已确认的LLHH文件和服务清理。');
const{createTcpAcceleration}=await import('./tcp-acceleration.mjs');await createTcpAcceleration({runner:execute}).restore();
await createFirewall().removeOwned();
for(const[family,table]of[['inet','vps_panel_guard'],['inet','vps_panel_forward'],['ip','vps_panel_nat']]){
 try{await run('/usr/sbin/nft',['list','table',family,table]);await run('/usr/sbin/nft',['delete','table',family,table]);}catch(error){if(error.code!==1)throw error;}
}
for(const priority of[11000,11100,11101,11102,11103]){
 const rules=JSON.parse((await run('/usr/sbin/ip',['-j','rule','show'])).stdout);
 if(rules.some(rule=>rule.priority===priority&&!ownsRouteRule(rule,[identities['vmess.att'],identities['hy2.att']])))continue;
 try{await run('/usr/sbin/ip',['rule','delete','pref',String(priority),'protocol','196']);}catch(error){if(error.code!==2)throw error;}
}
if((networkRuntime.forwardPrior??state.forwardPrior)===0&&state.network){
 const interfaces=JSON.parse((await run('/usr/sbin/ip',['-j','link','show'])).stdout);
 if(interfaces.every(item=>['lo',state.network.physicalInterface].includes(item.ifname)))await run('/usr/sbin/sysctl',['-w','net.ipv4.ip_forward=0']);
 else console.log('其他接口可能仍需转发，保留当前IP转发设置。');
}
for(const unit of Object.keys(serviceUnits())){
 await unlink('/etc/systemd/system/'+unit).catch(error=>{if(error.code!=='ENOENT')throw error;});
 await rm('/etc/systemd/system/'+unit+'.d',{recursive:true,force:true});
}
await run('/usr/bin/systemctl',['daemon-reload']);
await unlink('/usr/local/bin/llhh').catch(error=>{if(error.code!=='ENOENT')throw error;});
await unlink('/usr/local/bin/vps-panel').catch(error=>{if(error.code!=='ENOENT')throw error;});
if(mode==='--purge-data'){await removeInstallerArtifacts();await removeProgramResidues();}
// The running process has already loaded its code. Only fixed, verified roots are removed.
await rm('/usr/local/lib/vps-panel',{recursive:true,force:true});
if(mode==='--purge-data')for(const target of['/etc/vps-panel','/var/lib/vps-panel'])await rm(target,{recursive:true,force:true});
// Keep disabled nologin identities with retained data to preserve ownership on restore.
if(mode==='--purge-data')await deleteUninstallAccounts(run,identities,accounts);
console.log(mode==='--purge-data'?'LLHH已彻底卸载：面板、账号、配置、证书、缓存和已登记安装脚本已清除；系统共享依赖及其他软件未删除。':'面板已卸载，账户与加密运行数据已保留；重新安装请使用--restore。');
await unlink('/etc/vps-panel/maintenance.lock').catch(error=>{if(error.code!=='ENOENT')throw error;});
