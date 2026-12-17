import{componentValue}from'./component.mjs';
import{controllerAuthorizationValid}from'./controller-mode.mjs';
import{DatabaseSync}from'node:sqlite';
import{readFileSync}from'node:fs';
import{join}from'node:path';
import{chown}from'node:fs/promises';
import{decrypt}from'./security.mjs';
import{buildRelayConfigs}from'./core-config.mjs';
import{streams}from'./access.mjs';
import{atomicWrite}from'./system-driver.mjs';
import{tripped}from'./safety-fuses.mjs';
import{execFile}from'node:child_process';
import{promisify}from'node:util';

if(process.platform!=='linux'||process.getuid()!==0)throw new Error('核心启动校验必须由root运行');
const stream=process.argv[2];if(!streams.includes(stream))throw new Error('线路标识错误');
const directory=componentValue('/etc/vps-panel'),data=componentValue('/var/lib/vps-panel');
if(tripped(directory,'emergency')||tripped(directory,stream))throw new Error('安全锁已停止该线路');
const config=JSON.parse(readFileSync(join(directory,'system.json')));
if(config.emergencyStop||!config.desired?.[stream])throw new Error('服务已手动停止或急停锁定');
await promisify(execFile)('/usr/bin/flock',['--shared','--timeout','15',join(directory,'nft.lock'),process.execPath,componentValue('/usr/local/lib/vps-panel/app/src/nft-cli.mjs'),'check-guard',directory],{timeout:20000});
if(config.relay.enabledProtocols&&!config.relay.enabledProtocols.includes(stream.split('.')[0])||stream.endsWith('.att')&&config.relay.attEnabled===false)throw new Error('该协议或ATT出口尚未开通');
const db=new DatabaseSync(join(data,'panel.sqlite'),{readOnly:true});
const key=readFileSync(join(data,'master.key'));
try{
 const get=name=>{const row=db.prepare('SELECT value FROM config WHERE key=?').get(name);return row?JSON.parse(row.value):null;};
 const runtime=get('runtime');if(!runtime||runtime.maintenance||runtime.emergencyStop||get('settings')?.role!=='relay')throw new Error('维护或急停状态禁止启动');
 const ipPolicies=get('online-ip-policies')||{},gated=get('online-ip-gated-users')||{},authorized=controllerAuthorizationValid({get,clock:Date.now});
 const users=db.prepare('SELECT u.*,l.lines AS line_permissions,COALESCE(t.up,0) AS up,COALESCE(t.down,0) AS down FROM users u LEFT JOIN totals t ON t.user_id=u.id LEFT JOIN user_lines l ON l.user_id=u.id').all().map(row=>({...row,ipGatewayEnabled:gated[row.id]===true,onlineIpPolicy:ipPolicies[row.id]||{threshold:0,action:'notify'},enabled:!!row.enabled&&authorized,protocols:JSON.parse(row.protocols),exits:JSON.parse(row.exits),lines:row.line_permissions===null?undefined:JSON.parse(row.line_permissions),credentials:JSON.parse(decrypt(row.credentials,key))}));
 const generated=buildRelayConfigs(config.relay,users)[stream];
 if(stream.startsWith('hy2'))generated.tls={...generated.tls,cert:componentValue(`/run/credentials/vps-panel-${stream.replace('.','-')}.service/fullchain.pem`),key:componentValue(`/run/credentials/vps-panel-${stream.replace('.','-')}.service/privkey.pem`)};
 if(stream.startsWith('trojan'))generated.inbounds[0].streamSettings.tlsSettings.certificates=[{certificateFile:componentValue(`/run/credentials/vps-panel-${stream.replace('.','-')}.service/fullchain.pem`),keyFile:componentValue(`/run/credentials/vps-panel-${stream.replace('.','-')}.service/privkey.pem`)}];
 const identities=JSON.parse(readFileSync(join(directory,'identities.json'))),uid=identities[stream];
 if(!Number.isInteger(uid)||uid<100||uid>60000)throw new Error('服务身份错误');
 const runtimeConfig=componentValue(`/run/vps-panel-core-${stream.replace('.','-')}/config.json`);
 await atomicWrite(runtimeConfig,JSON.stringify(generated));await chown(runtimeConfig,uid,-1);
}finally{key.fill(0);db.close();}
