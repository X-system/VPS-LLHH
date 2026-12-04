import {createSystemDriver} from '../../../src/system-driver.mjs';

// Controllers never acquire node routing, proxy processes or node user actions.
const allowed=new Set(['sync-panel-guard','pairing-ip-certificate','inspect','tcp-acceleration-status','tcp-acceleration-set','certificate-status','certificate-configure','certificate-issue','panel-status','panel-configure','reload-panel-certificate','uninstall','update-status','update-start','update-reserve','update-cancel','update-logs']);
const logTargets=new Set(['web','agent','tcp-apply','tcp-acceleration']);
export function createControllerSystem({driver=createSystemDriver()}={}){
 return{
  async action(action,data={}){
   if(action==='status'){const [updates,certificate,maintenance]=await Promise.all([driver.action('update-status',{}),driver.action('certificate-status',{}),driver.maintenanceStatus?.()||{}]);return{role:'controller',profiles:{},updates,certificate,maintenance};}
   if(action==='logs'){
    if(Object.keys(data).some(key=>key!=='target')||!logTargets.has(data.target))throw new Error('请选择总控服务或TCP加速日志');
    return driver.action(action,data);
   }
   if(!allowed.has(action))throw new Error('总控不提供此节点操作');
   return driver.action(action,data);
  },
  renewCertificates:()=>driver.renewCertificates(),maintainUpdates:()=>driver.maintainUpdates()
 };
}
