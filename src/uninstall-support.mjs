import{componentValue}from'./component.mjs';
import{readFile,lstat,realpath}from'node:fs/promises';

export async function verifyUninstallRoots(roots){
 const existing=[];for(const path of roots){try{const stat=await lstat(path);if(!stat.isDirectory()||stat.isSymbolicLink()||await realpath(path)!==path)throw Error('程序目录不安全，已停止卸载：'+path);existing.push(path);}catch(e){if(e.code!=='ENOENT')throw e;}}return existing;
}
export async function optionalUninstallJson(path){
 try{const value=JSON.parse(await readFile(path,'utf8'));if(!value||typeof value!=='object'||Array.isArray(value))throw Error();return value;}
 catch(e){if(e.code==='ENOENT')return null;if(e instanceof SyntaxError||!e.code)throw Error('卸载配置损坏，未执行清理：'+path);throw e;}
}
export async function stopUninstallUnits(run,units){
 const present=[];for(const unit of units){
  const load=(await run('/usr/bin/systemctl',['show',unit,'--property=LoadState','--value'])).stdout.trim();
  if(load==='not-found')continue;if(!load)throw Error('无法确认服务状态，已停止清理：'+unit);
  // Disarm restart timers before touching any files. Missing units are expected
  // in interrupted installations; systemd failures are not silently ignored.
  await run('/usr/bin/systemctl',['stop',unit]);
  const state=(await run('/usr/bin/systemctl',['show',unit,'--property=ActiveState','--value'])).stdout.trim();
  if(!['inactive','failed'].includes(state))throw Error('服务尚未停止，已取消清理：'+unit);
  present.push(unit);
 }
 for(const unit of present){try{await run('/usr/bin/systemctl',['disable',unit]);}catch(e){if(e.code!==1&&e.code!==5)throw e;let result;try{result=await run('/usr/bin/systemctl',['is-enabled',unit]);}catch(status){if(status.code!==1)throw status;result=status;}const state=String(result.stdout||'').trim();if(!['static','disabled','generated','transient','indirect','masked'].includes(state))throw e;}}
 return present;
}
export async function deleteUninstallAccounts(run,identities={},accounts={}){
 const allowed=[componentValue('vps-panel'),componentValue('vps-panel-vmess-att'),componentValue('vps-panel-vmess-direct'),componentValue('vps-panel-hy2-att'),componentValue('vps-panel-hy2-direct'),componentValue('vps-panel-trojan-att'),componentValue('vps-panel-trojan-direct')];
 for(const name of allowed){const stream=name.slice(10).replace(/-(att|direct)$/,'.$1'),uid=accounts[name]?.uid??(name===componentValue('vps-panel')?undefined:identities[stream]);if(!Number.isInteger(uid))continue;
  try{const actual=Number((await run('/usr/bin/id',['-u',name])).stdout.trim());if(actual===uid)await run('/usr/sbin/userdel',[name]);else throw Error('管理账户身份发生变化，拒绝删除：'+name);}catch(e){if(e.code!==1&&e.code!==6)throw e;}
 }
 for(const name of allowed){const gid=accounts[name]?.gid;if(!Number.isInteger(gid))continue;try{const line=(await run('/usr/bin/getent',['group',name])).stdout.trim().split(':');if(Number(line[2])===gid&&!line[3])await run('/usr/sbin/groupdel',[name]);}catch(e){if(![2,6,8].includes(e.code))throw e;}}
}
