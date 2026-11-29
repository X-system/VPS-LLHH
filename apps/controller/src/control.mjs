import{componentValue}from'../../../src/component.mjs';
import {readFileSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {tripFuse,readFuse,clearFuse} from '../../../src/safety-fuses.mjs';

// Called under the fixed SSH flock, or as systemd's root pre-start check.
export function controllerControl(action,{directory=componentValue('/etc/vps-panel')}={}){
 const config=JSON.parse(readFileSync(join(directory,'system.json'),'utf8'));
 if(config.role!=='controller')throw new Error('当前服务器不是总控，未执行操作');
 if(action==='stop'){tripFuse(directory,'controller');return{stopped:true};}
 if(action==='start'){const observed=readFuse(directory,'controller');if(!clearFuse(directory,'controller',observed))throw new Error('停止状态已变化，请重新执行启动');return{stopped:false};}
 if(action==='check'){if(readFuse(directory,'controller')!==null)throw new Error('总控已被手动停止，请使用llhh启动，自动恢复不会覆盖此设置');return{allowed:true};}
 throw new Error('不支持的总控启停操作');
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 if(process.platform!=='linux'||process.getuid()!==0)throw new Error('总控备用启停检查必须由Linux root运行');
 controllerControl(process.argv[2]);
}
