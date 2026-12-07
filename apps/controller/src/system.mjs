import {createSystemDriver} from '../../../src/system-driver.mjs';
import{createFirewall}from'../../../src/firewall.mjs';
import{componentValue}from'../../../src/component.mjs';

// The controller gateway does not acquire node routing or node user actions.
const allowed=new Set(['sync-panel-guard','pairing-ip-certificate','inspect','tcp-acceleration-status','tcp-acceleration-set','certificate-status','certificate-configure','certificate-issue','panel-status','panel-configure','reload-panel-certificate','uninstall','update-status','update-start','update-reserve','update-cancel','update-logs']);
const logTargets=new Set(['web','agent','tcp-apply','tcp-acceleration']);
export function createControllerSystem({driver=createSystemDriver(),firewall=createFirewall()}={}){
 return{
  async action(action,data={}){
   if(action==='proxy-gateway-firewall'){
    if(!data||Object.keys(data).some(k=>k!=='ports')||!Array.isArray(data.ports)||data.ports.length>1000||new Set(data.ports).size!==data.ports.length||data.ports.some(p=>!Number.isInteger(p)||p<1025||p>65530))throw new Error('代理端口列表不正确');
    const tag=componentValue('vps-panel-proxy');await firewall.removeOwned([tag],{keepPorts:data.ports});for(const port of data.ports)await firewall.allowPort(port,'tcp',tag);return{ok:true};
   }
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
