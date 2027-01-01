import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,rm,unlink} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID,randomBytes} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {createSystemDriver} from '../src/system-driver.mjs';
import {buildRelayConfigs} from '../src/core-config.mjs';
import {tripFuse} from '../src/safety-fuses.mjs';
import {encrypt} from '../src/security.mjs';

const tcp='vmess.direct',quic='hy2.direct',att='vmess.att';
const ticket=(stream=tcp)=>({stream,token:randomUUID()});
async function fixture(t){
 const directory=await mkdtemp(join(tmpdir(),'local-watch-'));
 let store;
 t.after(async()=>{store?.close();await rm(directory,{recursive:true,force:true});});
 const file=name=>join(directory,name);
 const write=(name,value)=>writeFile(file(name),JSON.stringify(value));
 const relay={publicIPv4:'192.0.2.2',domain:'relay.example.test',physicalInterface:'eth0',wireguardInterface:'vps-wg',
  endpointIPv4:'192.0.2.3',endpointPort:25001,endpointPublicKey:randomBytes(32).toString('base64'),
  ports:{vmess:{att:25002,direct:25003},hy2:{att:25004,direct:25005}},
  enabledProtocols:['vmess','hy2'],attEnabled:true,
  uids:{'vmess.att':1001,'vmess.direct':1002,'hy2.att':1003,'hy2.direct':1004},
  stats:{'vmess.att':{port:26001},'vmess.direct':{port:26002},'hy2.att':{port:26003,secret:randomUUID()},'hy2.direct':{port:26004,secret:randomUUID()}},
  authServices:{port:25006,secrets:{'hy2.att':randomUUID(),'hy2.direct':randomUUID()}}};
 const config={role:'relay',relay,configured:true,autoStart:true,autoRepair:true,desired:Object.fromEntries(Object.keys(relay.uids).map(x=>[x,true])),
  networkDesired:true,network:{role:'relay',address:'10.76.0.2',physicalInterface:'eth0',wireguardInterface:'vps-wg',uids:[1001,1003],
   peers:[{publicKey:relay.endpointPublicKey,endpointIPv4:relay.endpointIPv4,endpointPort:relay.endpointPort}]}};
 store=new DatabaseSync(file('panel.sqlite'));
 store.exec('CREATE TABLE config(key TEXT PRIMARY KEY,value TEXT NOT NULL)');
 const set=(k,v)=>store.prepare('INSERT OR REPLACE INTO config VALUES (?,?)').run(k,JSON.stringify(v));
 const key=randomBytes(32);await writeFile(file('master.key'),key);
 set('runtime',{maintenance:false,emergencyStop:false});set('settings',{role:'relay',autoStart:true,autoRepair:true});
 const relayDb=r=>set('relay-config',encrypt(JSON.stringify(r),key));
 relayDb(relay);
 await write('system.json',config);
 const profiles=buildRelayConfigs(relay,[]);
 for(const [s,p] of Object.entries(profiles))await write(s+'.json',p);
 const env={at:1_800_000_000_000,up:3600_000,boot:randomUUID(),calls:[],active:true,guard:true,protected:true};
 await write('network-runtime.json',{bootId:env.boot});
 const runner=async(binary,args)=>{
  env.calls.push([binary,...args]);
  const output=stdout=>({stdout,stderr:''});
  if(binary==='/usr/bin/flock'){
   if(!env.guard)throw Object.assign(Error('missing guard'),{code:1});
   await env.onGuard?.();
   return output('');
  }
  if(binary==='/usr/bin/systemctl'){
   if(args[0]==='show')return output('ActiveState='+(env.active?'active':'inactive')+'\nSubState='+(env.active?'running':'dead')+'\nMainPID='+(env.active?123:0)+'\nInvocationID=abc\n');
   if(args[0]==='reboot'&&env.failReboot)throw Error('timeout');
   if(args[0]==='is-enabled'&&env.disabled)throw Error('disabled');
   if(args[0]==='try-restart')await env.onRestart?.();
   return output('');
  }
  if(binary==='/usr/sbin/ufw')return output('Status: inactive');
  if(binary==='/usr/bin/wg')return output('interface');
  if(binary==='/usr/sbin/ip'){
   if(args[1]==='rule')return output(JSON.stringify([{protocol:196,priority:11000,fwmark:51821,table:'main'},...[1001,1003].flatMap((uid,i)=>
    [{protocol:196,priority:11100+2*i,uid_start:uid,uid_end:uid,table:51820},{protocol:196,priority:11101+2*i,uid_start:uid,uid_end:uid,action:'unreachable'}])]));
   if(args[1]==='address')return output(JSON.stringify([{ifname:'vps-wg',flags:['UP'],addr_info:[{family:'inet',local:'10.76.0.2',prefixlen:24}]}]));
   if(args[1]==='route')return output(JSON.stringify(env.protected?[{dst:'default',dev:'vps-wg'}]:[]));
  }
  throw Error('Unexpected executable in isolated test');
 };
 const newDriver=()=>createSystemDriver({directory,dataDirectory:directory,unitDirectory:directory,coreDirectory:directory,
  runner,clock:()=>env.at,uptime:()=>env.up,boot:async()=>env.boot});
 return {directory,config,write,file,env,set,relayDb,profiles,newDriver,action:newDriver().action,
  commands:()=>env.calls.filter(([,cmd])=>['reboot','restart','try-restart'].includes(cmd)),
  advance:ms=>{env.at+=ms;env.up+=ms;}};
}

test('watch-restart only touches a live matching unit, watch-auth is a fixed HY2 service',async t=>{
 const f=await fixture(t),{action,env,commands}=f;
 assert.deepEqual(await action('watch-restart',{stream:tcp}),{repaired:true});
 assert.deepEqual(await action('watch-auth',{stream:quic}),{repaired:true});
 env.active=false;
 await assert.rejects(action('watch-restart',{stream:tcp}));
 await assert.rejects(action('watch-auth',{stream:tcp}));
 delete f.config.relay.authServices;
 await f.write('system.json',f.config);
 await assert.rejects(action('watch-auth',{stream:quic}));
 assert.deepEqual(commands(),[['/usr/bin/systemctl','try-restart','vps-panel-vmess-direct.service'],['/usr/bin/systemctl','restart','vps-panel-auth.service']]);
});
test('invalid payloads do not reach any system runner',async t=>{
 const {action,env}=await fixture(t);
 for(const [operation,input] of [['watch-arm',{stream:tcp,token:'bad'}],['watch-reboot',{...ticket(),at:0}],
  ['watch-restart',{stream:tcp,unit:'other'}],['watch-restart',{stream:'unknown'}],['watch-auth',{stream:quic,command:'other'}]]){
  await assert.rejects(action(operation,input));
 }
 assert.deepEqual(env.calls,[]);
});
test('arm tokens survive agent restart, respect both clocks, coalesce and enforce a host-wide cooldown',async t=>{
 const {action,newDriver,env,advance,commands}=await fixture(t),first=ticket(),second=ticket(quic);
 assert.deepEqual(await action('watch-arm',first),{armed:true});
 assert.deepEqual(await action('watch-arm',second),{armed:true});
 await assert.rejects(action('watch-arm',first));
 await assert.rejects(action('watch-reboot',{...first,stream:quic}));
 advance(599_999);
 env.at+=1;
 await assert.rejects(action('watch-reboot',first));
 env.up+=1;
 const again=newDriver().action;
 assert.deepEqual(await again('watch-reboot',first),{accepted:true});
 await assert.rejects(again('watch-reboot',first));
 await assert.rejects(again('watch-reboot',second));
 env.boot=randomUUID();env.up=0;
 advance(7_199_999);
 await assert.rejects(newDriver().action('watch-arm',ticket(quic)));
 advance(1);
 assert.deepEqual(await newDriver().action('watch-arm',ticket(quic)),{armed:true});
 assert.deepEqual(commands(),[['/usr/bin/systemctl','reboot','--no-block']]);
});
test('superseded, expired and cross-boot permits cannot be reused',async t=>{
 const {action,env,advance,commands}=await fixture(t),old=ticket(),fresh=ticket();
 await action('watch-arm',old);advance(600_000);await action('watch-arm',fresh);
 await assert.rejects(action('watch-reboot',old));await assert.rejects(action('watch-reboot',fresh));
 advance(600_000);
 const id=env.boot;env.boot=randomUUID();
 await assert.rejects(action('watch-reboot',fresh));
 env.boot=id;advance(300_001);
 await assert.rejects(action('watch-reboot',fresh));
 assert.deepEqual(commands(),[]);
});
test('reboot dispatch failure is still consumed and replay is denied',async t=>{
 const {action,newDriver,env,advance,commands}=await fixture(t),request=ticket();
 await action('watch-arm',request);advance(900_000);
 env.failReboot=true;
 await assert.rejects(action('watch-reboot',request),/timeout/);
 await assert.rejects(newDriver().action('watch-reboot',request));
 assert.equal(commands().length,1);
});
test('manual stop followed by explicit start invalidates an older ticket',async t=>{
 const {action,advance,commands}=await fixture(t),request=ticket();
 await action('watch-arm',request);
 await action('stop',{stream:tcp});
 await action('start',{stream:tcp});advance(600_000);
 await assert.rejects(action('watch-reboot',request));assert.deepEqual(commands(),[]);
});
test('protection, maintenance, policy and port transactions always win over watch commands',async t=>{
 const f=await fixture(t),{action,config,write,env,commands}=f;
 const denied=async()=>{
  await assert.rejects(action('watch-restart',{stream:tcp}));
  await assert.rejects(action('watch-auth',{stream:quic}));
  await assert.rejects(action('watch-arm',ticket()));
 };
 for(const change of [{emergencyStop:true},{maintenance:true},{autoRepair:false},{role:'exit'},{desired:{}},{protectiveStops:{[quic]:{},[tcp]:{}}}]){
  await write('system.json',{...config,...change});await denied();
 }
 await write('system.json',{...config,autoStart:false});await assert.rejects(action('watch-arm',ticket()));
 await write('system.json',config);
 for(const file of ['maintenance.lock','port-change.json']){
  await write(file,{});await denied();await unlink(f.file(file));
 }
 env.guard=false;await denied();env.guard=true;
 env.disabled=true;await assert.rejects(action('watch-arm',ticket()));
 env.disabled=false;f.set('runtime',{maintenance:true});await denied();
 f.set('runtime',{});tripFuse(f.directory,'emergency');await denied();
 assert.deepEqual(commands(),[]);
});
test('a stale listener, changed runtime port or changed configuration cancels repair and reboot',async t=>{
 const f=await fixture(t),{action,config,write,advance,commands}=f,request=ticket();
 await action('watch-arm',request);advance(600_000);
 const profile=f.profiles[tcp];profile.inbounds[0].port++;
 await write(tcp+'.json',profile);await assert.rejects(action('watch-restart',{stream:tcp}));
 config.relay.ports.vmess.direct++;
 await write('system.json',config);
 await assert.rejects(action('watch-restart',{stream:tcp}));
 f.relayDb(config.relay);await assert.rejects(action('watch-reboot',request));
 assert.deepEqual(commands(),[]);
});
test('ATT actions require the paired route, expected bind interface, firewall and network fuse',async t=>{
 const f=await fixture(t),{env,action,commands}=f;
 await action('watch-restart',{stream:att});
 env.protected=false;
 await assert.rejects(action('watch-arm',ticket(att)));
 await assert.rejects(action('watch-auth',{stream:'hy2.att'}));
 env.protected=true;
 f.profiles[att].outbounds[0].streamSettings.sockopt.interface='eth0';
 await f.write(att+'.json',f.profiles[att]);
 await assert.rejects(action('watch-restart',{stream:att}));
 tripFuse(f.directory,'network');
 await assert.rejects(action('watch-arm',ticket('hy2.att')));
 assert.equal(commands().length,1);
});
test('a stop arriving during guard inspection or service restart is neither cleared nor overwritten',async t=>{
 const {directory,action,env,advance,commands,file}=await fixture(t),request=ticket();
 await action('watch-arm',request);advance(600_000);
 env.onGuard=()=>tripFuse(directory,tcp);
 await assert.rejects(action('watch-reboot',request));
 assert.ok(await readFile(file('stop-'+tcp+'.fuse'),'utf8'));
 env.onGuard=null;
 env.onRestart=()=>tripFuse(directory,quic);
 await assert.rejects(action('watch-restart',{stream:quic}));
 assert.ok(await readFile(file('stop-'+quic+'.fuse'),'utf8'));
 assert.ok(env.calls.some(([,op,unit])=>op==='stop'&&unit==='vps-panel-hy2-direct.service'));
 assert.equal(commands().length,1);
});
test('intent recorded before the root stop arrives cancels an older permit and a pending restart',async t=>{
 const f=await fixture(t),request=ticket();
 await f.action('watch-arm',request);f.advance(600_000);
 f.set('line-stop-generation',{[tcp]:1});
 await assert.rejects(f.action('watch-reboot',request));
 f.env.onGuard=()=>f.set('line-stop-generation',{[tcp]:2});
 await assert.rejects(f.action('watch-restart',{stream:tcp}));
 f.set('next-disconnect-pending',true);
 await assert.rejects(f.action('watch-arm',ticket()));
 assert.deepEqual(f.commands(),[]);
});
test('temporarily disabling auto-repair or explicitly stopping a core revokes old permissions',async t=>{
 const f=await fixture(t),request=ticket();
 await f.action('watch-arm',request);f.advance(600_000);
 await f.action('policy',{autoStart:true,autoRepair:false});
 await f.action('policy',{autoStart:true,autoRepair:true});
 await assert.rejects(f.action('watch-reboot',request));
 const next=ticket();
 await f.action('watch-arm',next);
 await f.newDriver().stop(tcp);
 await f.action('start',{stream:tcp});
 f.advance(600_000);
 await assert.rejects(f.action('watch-reboot',next));
 assert.deepEqual(f.commands(),[]);
});
test('concurrent direct requests and corrupted persistent records fail closed',async t=>{
 const f=await fixture(t),request=ticket();
 await f.action('watch-arm',request);f.advance(600_000);
 const results=await Promise.allSettled([f.action('watch-reboot',request),f.newDriver().action('watch-reboot',request)]);
 assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
 await f.write('line-watch-authority.json',{v:1});
 await assert.rejects(f.action('watch-arm',ticket()));
 assert.equal(f.commands().length,1);
});
