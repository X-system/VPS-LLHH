import{componentValue,namespaceValue}from'../../../src/component.mjs';
import {serviceUnits} from '../../../src/service-units.mjs';
export function controllerServiceUnits(){
 const shared=serviceUnits(),units={};
 for(const name of [componentValue('vps-panel-web.service'),componentValue('vps-panel-agent.service'),'llhh-host-tcp-acceleration.service',componentValue('vps-panel-ip-certificate.service'),componentValue('vps-panel-ip-certificate.timer')])units[name]=shared[name];
 units[componentValue('vps-panel-web.service')]=units[componentValue('vps-panel-web.service')].replace('/app/src/server.mjs','/app/apps/controller/src/server.mjs');
 units[componentValue('vps-panel-web.service')]=units[componentValue('vps-panel-web.service')].replace('Wants=','Wants=llhh-controller-proxy.service ');
 units[componentValue('vps-panel-agent.service')]=units[componentValue('vps-panel-agent.service')].replace('/app/src/agent.mjs','/app/apps/controller/src/agent.mjs').replace(/^ExecStopPost=.*\n/m,'');
 for(const name of [componentValue('vps-panel-web.service'),componentValue('vps-panel-agent.service')])units[name]=units[name].replace('ExecStart=', componentValue('ExecStartPre=+/usr/local/lib/vps-panel/runtime/bin/node /usr/local/lib/vps-panel/app/apps/controller/src/control.mjs check\nExecStart='));
 units['llhh-controller-proxy.service']=`[Unit]
Description=LLHH Authenticated User Proxy Gateway
After=network.target llhh-controller-agent.service
Wants=llhh-controller-agent.service
[Service]
Type=simple
User=llhh-controller
Group=llhh-controller
Environment=VPS_DATA_DIR=/var/lib/llhh-controller
WorkingDirectory=/usr/local/lib/llhh-controller/app
ExecStartPre=+/usr/local/lib/llhh-controller/runtime/bin/node /usr/local/lib/llhh-controller/app/apps/controller/src/control.mjs check
ExecStartPre=+/usr/bin/flock --exclusive --wait 600 /etc/llhh-controller/proxy-prepare.lock /usr/local/lib/llhh-controller/runtime/bin/node /usr/local/lib/llhh-controller/app/apps/control-next/src/proxy-prepare.mjs
ExecStart=/usr/local/lib/llhh-controller/runtime/bin/node /usr/local/lib/llhh-controller/app/apps/control-next/src/proxy-worker.mjs
Restart=always
RestartSec=5
KillMode=control-group
TimeoutStopSec=30
TimeoutStartSec=600
RuntimeDirectory=llhh-controller-proxy
RuntimeDirectoryMode=0700
UMask=0077
NoNewPrivileges=yes
PrivateTmp=yes
ProtectHome=yes
ProtectSystem=strict
ReadWritePaths=/var/lib/llhh-controller /run/llhh-controller-proxy
RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6
LimitNOFILE=65536
[Install]
WantedBy=multi-user.target
`;
 return Object.fromEntries(Object.entries(units).map(([name,text])=>[namespaceValue(name,'controller'),namespaceValue(text,'controller')]));
}
