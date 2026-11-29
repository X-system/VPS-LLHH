import{componentValue,namespaceValue}from'../../../src/component.mjs';
import {serviceUnits} from '../../../src/service-units.mjs';
export function controllerServiceUnits(){
 const shared=serviceUnits(),units={};
 for(const name of [componentValue('vps-panel-web.service'),componentValue('vps-panel-agent.service'),'llhh-host-tcp-acceleration.service',componentValue('vps-panel-ip-certificate.service'),componentValue('vps-panel-ip-certificate.timer')])units[name]=shared[name];
 units[componentValue('vps-panel-web.service')]=units[componentValue('vps-panel-web.service')].replace('/app/src/server.mjs','/app/apps/controller/src/server.mjs');
 units[componentValue('vps-panel-agent.service')]=units[componentValue('vps-panel-agent.service')].replace('/app/src/agent.mjs','/app/apps/controller/src/agent.mjs').replace(/^ExecStopPost=.*\n/m,'');
 for(const name of [componentValue('vps-panel-web.service'),componentValue('vps-panel-agent.service')])units[name]=units[name].replace('ExecStart=', componentValue('ExecStartPre=+/usr/local/lib/vps-panel/runtime/bin/node /usr/local/lib/vps-panel/app/apps/controller/src/control.mjs check\nExecStart='));
 return Object.fromEntries(Object.entries(units).map(([name,text])=>[namespaceValue(name,'controller'),namespaceValue(text,'controller')]));
}
