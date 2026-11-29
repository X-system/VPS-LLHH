import{readFile,writeFile,lstat,rename,unlink}from'node:fs/promises';
import{execFile}from'node:child_process';import{promisify}from'node:util';
const execute=promisify(execFile);
// One-time upgrade from the old node-only TCP settings. Fixed, root-owned
// resources only; installing the second component never overwrites host state.
export async function prepareHostTcp({run=execute}={}){
 const stat=await lstat('/etc/llhh-host');if(!stat.isDirectory()||stat.isSymbolicLink()||stat.uid!==0||(stat.mode&0o077))throw Error('主机加速目录权限不正确');
 const legacy='/etc/vps-panel/tcp-acceleration.json',target='/etc/llhh-host/tcp-acceleration.json';
 let old;try{const info=await lstat(legacy);if(!info.isFile()||info.isSymbolicLink()||info.uid!==0)throw Error('旧加速配置身份不正确');old=JSON.parse(await readFile(legacy,'utf8'));}catch(e){if(e.code!=='ENOENT')throw e;}
 if(old){if(!['off','bbr','bbrx'].includes(old.mode||'off'))throw Error('旧加速模式不正确');try{await writeFile(target,JSON.stringify(old),{mode:0o600,flag:'wx'});}catch(e){if(e.code!=='EEXIST')throw e;}}
 const from='/etc/sysctl.d/99-vps-panel-tcp.conf',to='/etc/sysctl.d/99-llhh-host-tcp.conf';
 try{const info=await lstat(from),text=await readFile(from,'utf8');if(info.isSymbolicLink()||!info.isFile()||info.uid!==0||!text.split('\n').includes('# managed-by: vps-panel-tcp')){if(old?.baseline)throw Error('旧加速文件已被其他软件修改，未覆盖');return;}
  try{const info=await lstat(to),text=await readFile(to,'utf8');if(info.isSymbolicLink()||!info.isFile()||info.uid!==0||!text.split('\n').includes('# managed-by: vps-panel-tcp'))throw Error('共享加速文件已被其他软件修改，未覆盖');await unlink(from);}catch(e){if(e.code==='ENOENT')await rename(from,to);else throw e;}
 }catch(e){if(e.code!=='ENOENT')throw e;}
 const unit='/etc/systemd/system/vps-panel-tcp-acceleration.service';
 try{const info=await lstat(unit),text=await readFile(unit,'utf8');if(!info.isFile()||info.isSymbolicLink()||!text.includes('/usr/local/lib/vps-panel/app/src/tcp-acceleration-cli.mjs'))return;
  await run('/usr/bin/systemctl',['disable','--now','vps-panel-tcp-acceleration.service'],{timeout:30000});await unlink(unit);
 }catch(e){if(e.code!=='ENOENT')throw e;}
}
