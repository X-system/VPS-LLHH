import{pathToFileURL}from'node:url';
import{execFile}from'node:child_process';
import{promisify}from'node:util';
import * as filesystem from 'node:fs/promises';
import {stopUninstallUnits} from './uninstall-support.mjs';
export const browserProbeArtifacts = Object.freeze({base:'/usr/local/lib/llhh-browser-probe',units:['llhh-browser-probe.socket','llhh-browser-probe.service'],runtime:['/run/llhh-browser-probe','/run/llhh-browser-probe-work'],user:'vps-panel-probe'});
// Migration cleanup only. No browser installation, startup, probing or package removal.
// Fixed node-owned namespace, independent of controller installation and apt packages.
export async function removeBrowserProbe({run,fs=filesystem,component='node'}={}) {
 if(component!=='node')return {removed:false};
 const {base,user,units,runtime}=browserProbeArtifacts;
 async function directory(path) {try{const stat=await fs.lstat(path);if(!stat.isDirectory()||stat.isSymbolicLink()||await fs.realpath(path)!==path)throw Error('检测组件目录身份不正确');return true;}catch(e){if(e.code==='ENOENT')return false;throw e;}}
 if(!await directory(base))return {removed:false};
 let owned;try{owned=JSON.parse(await fs.readFile(base+'/ownership.json','utf8'));}catch(e){if(e.code==='ENOENT')throw Error('检测组件缺少安装登记，拒绝删除未知文件');throw e;}
 if(owned.format!=='llhh-browser-probe-v1'||!Number.isInteger(owned.uid)||owned.uid<1||!Number.isInteger(owned.gid)||owned.gid<1)throw Error('检测组件安装登记不正确');
 const files=[];
 for(const unit of units){const path='/etc/systemd/system/'+unit;try{const stat=await fs.lstat(path);if(!stat.isFile()||stat.isSymbolicLink())throw Error('检测组件服务身份不正确');const text=await fs.readFile(path,'utf8');if(!text.includes(unit.endsWith('.socket')?'ListenStream=/run/llhh-browser-probe/probe.sock':base+'/src/browser-probe-service.mjs'))throw Error('检测组件服务不属于本程序');files.push(path);}catch(e){if(e.code!=='ENOENT')throw e;}}
 await stopUninstallUnits(run,units);
 for(const path of files)await fs.unlink(path);
 const enabled='/etc/systemd/system/sockets.target.wants/llhh-browser-probe.socket';
 try{const stat=await fs.lstat(enabled);if(!stat.isSymbolicLink()||!['../llhh-browser-probe.socket','/etc/systemd/system/llhh-browser-probe.socket'].includes(await fs.readlink(enabled)))throw Error('检测socket启用项身份不正确');await fs.unlink(enabled);}catch(e){if(e.code!=='ENOENT')throw e;}
 await run('/usr/bin/systemctl',['daemon-reload']);
 for(const path of runtime)if(await directory(path))await fs.rm(path,{recursive:true,force:true});
 try{const actual=Number((await run('/usr/bin/id',['-u',user])).stdout.trim());if(actual!==owned.uid)throw Error('检测账户身份发生变化，拒绝删除');await run('/usr/sbin/userdel',[user]);}catch(e){if(![1,6].includes(e.code))throw e;}
 try{const group=(await run('/usr/bin/getent',['group',user])).stdout.trim().split(':');if(Number(group[2])!==owned.gid||group[3])throw Error('检测账户组身份发生变化，拒绝删除');await run('/usr/sbin/groupdel',[user]);}catch(e){if(![2,6].includes(e.code))throw e;}
 await fs.rm(base,{recursive:true,force:true});
 return {removed:true};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 if(process.platform!=='linux'||process.getuid()!==0)throw Error('旧检测组件清理只能由Linux root执行');
 const execute=promisify(execFile);
 try{await removeBrowserProbe({run:(binary,args)=>execute(binary,args,{timeout:30000}),component:'node'});}
 catch{console.error('旧检测组件清理未完成，未删除未知文件或共享依赖。');process.exitCode=1;}
}
