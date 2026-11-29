import{fileURLToPath}from'node:url';
// The installed location fixes ownership. Source tests/installers select a
// component explicitly; no user-supplied filesystem root is accepted.
const installed=fileURLToPath(import.meta.url).replaceAll('\\','/');
export const component=installed.startsWith('/usr/local/lib/llhh-controller/')?'controller':installed.startsWith('/usr/local/lib/vps-panel/')?'node':process.env.LLHH_COMPONENT==='controller'?'controller':'node';
export function namespaceValue(value,target=component){
 if(target!=='node'&&target!=='controller')throw Error('组件标识不正确');
 if(target==='node')return value;
 if(value instanceof RegExp)return new RegExp(value.source.replaceAll('vps-panel','llhh-controller').replaceAll('vps_panel','llhh_controller'),value.flags);
 return String(value).replaceAll('vps-panel','llhh-controller').replaceAll('vps_panel','llhh_controller');
}
export const componentValue=value=>namespaceValue(value);
export const layout={component,base:componentValue('/usr/local/lib/vps-panel'),etc:componentValue('/etc/vps-panel'),data:componentValue('/var/lib/vps-panel'),run:componentValue('/run/vps-panel'),user:componentValue('vps-panel'),unit:componentValue('vps-panel'),defaultPort:component==='controller'?18445:18443};

export function hostTcpUnit(base=layout.base){
 if(!['/usr/local/lib/vps-panel','/usr/local/lib/llhh-controller'].includes(base))throw Error('共享加速程序目录不正确');
 return`[Unit]
Description=LLHH Host TCP Congestion Control
After=systemd-sysctl.service bbrx-restore.service
Before=network-pre.target
[Service]
Type=oneshot
ExecStart=/usr/bin/flock --exclusive --nonblock /etc/llhh-host/tcp-acceleration.lock ${base}/runtime/bin/node ${base}/app/src/tcp-acceleration-cli.mjs --boot
TimeoutStartSec=45
RemainAfterExit=yes
[Install]
WantedBy=multi-user.target
`;
}
