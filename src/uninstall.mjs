import{componentValue,layout,hostTcpUnit}from'./component.mjs';
import{removeBrowserProbe}from'./retired-probe-cleanup.mjs';
import{tripFuse}from'./safety-fuses.mjs';
import{verifyUninstallRoots,optionalUninstallJson,stopUninstallUnits,deleteUninstallAccounts}from'./uninstall-support.mjs';
import{readFile,writeFile,rm,unlink}from'node:fs/promises';
import{execFile}from'node:child_process';
import{promisify}from'node:util';
import{createSystemDriver}from'./system-driver.mjs';
import{createFirewall}from'./firewall.mjs';
import{serviceUnits}from'./service-units.mjs';
import{controllerServiceUnits}from'../apps/controller/src/service-units.mjs';
import{ownsRouteRule}from'./network.mjs';
import{removeInstallerArtifacts,removeProgramResidues}from'./owned-artifacts.mjs';

if(process.platform!=='linux'||process.getuid()!==0)throw new Error('卸载程序只能由Linux的root运行');
if(process.env.LLHH_HOST_LOCKED!=='1'){
 const{spawn}=await import('node:child_process');const{fileURLToPath}=await import('node:url');
 const child=spawn('/usr/bin/flock',['--exclusive','/run/llhh-maintenance.lock',process.execPath,...process.execArgv,fileURLToPath(import.meta.url),...process.argv.slice(2)],{stdio:'inherit',env:{...process.env,LLHH_HOST_LOCKED:'1'}});
 child.on('error',()=>process.exit(1));process.exit(await new Promise(resolve=>child.on('exit',code=>resolve(code??1))));
}
const mode=process.argv[2];if(!['--purge-data','--keep-data'].includes(mode))throw new Error('必须明确选择保留或清除数据');
const roots=[componentValue('/usr/local/lib/vps-panel'),componentValue('/etc/vps-panel'),componentValue('/var/lib/vps-panel')];
const presentRoots=await verifyUninstallRoots(roots);if(presentRoots.includes(componentValue('/etc/vps-panel')))tripFuse(componentValue('/etc/vps-panel'),'emergency');
const execute=promisify(execFile),run=(binary,args)=>execute(binary,args,{timeout:30000,maxBuffer:1024*1024,windowsHide:true});
const savedState=await optionalUninstallJson(componentValue('/etc/vps-panel/system.json')),state=savedState||{};
const identities=await optionalUninstallJson(componentValue('/etc/vps-panel/identities.json'))||{};
const accounts=await optionalUninstallJson(componentValue('/etc/vps-panel/accounts.json'))||{};
let networkRuntime={};try{networkRuntime=JSON.parse(await readFile(componentValue('/etc/vps-panel/network-runtime.json'),'utf8'));}catch(error){if(error.code!=='ENOENT')throw error;}
const otherBase=layout.component==='controller'?'/usr/local/lib/vps-panel':'/usr/local/lib/llhh-controller';
let otherInstalled=false;try{otherInstalled=JSON.parse(await readFile(otherBase+'/app/package.json','utf8')).name==='vps-panel';if(otherInstalled)await verifyUninstallRoots([otherBase]);}catch(e){if(e.code!=='ENOENT')throw e;}
try{await run('/usr/bin/systemctl',['is-active','--quiet','llhh-host-tcp-apply.service']);throw Error('主机TCP加速正在配置，请完成后再卸载面板');}catch(e){if(![3,4].includes(e.code))throw e;}
const installedUnits=layout.component==='controller'?controllerServiceUnits():serviceUnits();
const units=Object.keys(installedUnits).filter(name=>!otherInstalled||name!=='llhh-host-tcp-acceleration.service'),extraUnits=[componentValue('vps-panel-tcp-apply.service'),componentValue('vps-panel-update.timer'),componentValue('vps-panel-update.service'),componentValue('vps-panel-rebind.timer'),componentValue('vps-panel-rebind.service')];
// Stop timers and workers first; then confirm every remaining unit is inactive.
const first=[componentValue('vps-panel-worker.service'),...['vmess-att','vmess-direct','hy2-att','hy2-direct','trojan-att','trojan-direct'].map(s=>componentValue('vps-panel-')+s+'.service')];await stopUninstallUnits(run,[...extraUnits,...units.filter(u=>u.endsWith('.timer')),...first,...units.filter(u=>!u.endsWith('.timer')&&!first.includes(u))]);
if(savedState&&state.role!=='controller'){try{await createSystemDriver().action('emergency-stop');}catch(e){if(![4,5].includes(e.code))throw e;}}
else if(!savedState)console.log('检测到未完成安装：系统配置尚未生成，按已确认的LLHH文件和服务清理。');
const{createTcpAcceleration}=await import('./tcp-acceleration.mjs');if(!otherInstalled)await createTcpAcceleration({runner:execute}).restore();else await writeFile('/etc/systemd/system/llhh-host-tcp-acceleration.service',hostTcpUnit(otherBase),{mode:0o644});
await createFirewall().removeOwned();
if(state.role!=='controller'){
for(const[family,table]of[['inet',componentValue('vps_panel_guard')],['inet',componentValue('vps_panel_forward')],['ip',componentValue('vps_panel_nat')]]){
 try{await run('/usr/sbin/nft',['list','table',family,table]);await run('/usr/sbin/nft',['delete','table',family,table]);}catch(error){if(error.code!==1)throw error;}
}
for(const priority of[11000,11100,11101,11102,11103,11104,11105]){
 const rules=JSON.parse((await run('/usr/sbin/ip',['-j','rule','show'])).stdout);
 if(rules.some(rule=>rule.priority===priority&&!ownsRouteRule(rule,[identities['vmess.att'],identities['hy2.att'],...(identities['trojan.att']?[identities['trojan.att']]:[])])))continue;
 try{await run('/usr/sbin/ip',['rule','delete','pref',String(priority),'protocol','196']);}catch(error){if(error.code!==2)throw error;}
}
if((networkRuntime.forwardPrior??state.forwardPrior)===0&&state.network){
 const interfaces=JSON.parse((await run('/usr/sbin/ip',['-j','link','show'])).stdout);
 if(interfaces.every(item=>['lo',state.network.physicalInterface].includes(item.ifname)))await run('/usr/sbin/sysctl',['-w','net.ipv4.ip_forward=0']);
 else console.log('其他接口可能仍需转发，保留当前IP转发设置。');
}
}
for(const unit of Object.keys(installedUnits).filter(name=>!otherInstalled||name!=='llhh-host-tcp-acceleration.service')){
 await unlink('/etc/systemd/system/'+unit).catch(error=>{if(error.code!=='ENOENT')throw error;});
 await rm('/etc/systemd/system/'+unit+'.d',{recursive:true,force:true});
}
await run('/usr/bin/systemctl',['daemon-reload']);
if(!otherInstalled)await unlink('/usr/local/bin/llhh').catch(error=>{if(error.code!=='ENOENT')throw error;});
await unlink(componentValue('/usr/local/bin/vps-panel')).catch(error=>{if(error.code!=='ENOENT')throw error;});
if(layout.component==='node'&&state.role!=='controller')await removeBrowserProbe({run,component:'node'});
if(mode==='--purge-data'){await removeInstallerArtifacts();await removeProgramResidues();}
// The running process has already loaded its code. Only fixed, verified roots are removed.
await rm(componentValue('/usr/local/lib/vps-panel'),{recursive:true,force:true});
if(mode==='--purge-data')for(const target of[componentValue('/etc/vps-panel'),componentValue('/var/lib/vps-panel')])await rm(target,{recursive:true,force:true});
// Keep disabled nologin identities with retained data to preserve ownership on restore.
if(mode==='--purge-data'&&!otherInstalled){await verifyUninstallRoots(['/etc/llhh-host']);await rm('/etc/llhh-host',{recursive:true,force:true});}
if(mode==='--purge-data')await deleteUninstallAccounts(run,identities,accounts);
console.log(mode==='--purge-data'?'LLHH已彻底卸载：面板、账号、配置、证书、缓存和已登记安装脚本已清除；系统共享依赖及其他软件未删除。':'面板已卸载，账户与加密运行数据已保留；重新安装请使用--restore。');
await unlink(componentValue('/etc/vps-panel/maintenance.lock')).catch(error=>{if(error.code!=='ENOENT')throw error;});
