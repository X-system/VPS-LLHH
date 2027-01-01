import{kickHy2}from'../../../src/collectors.mjs';
import{createHash}from'node:crypto';
import{createIPGateway}from'../../../src/ip-gateway.mjs';
import{createIPCollector}from'../../../src/online-ip-collector.mjs';
import{normalizeIP}from'../../../src/online-ip.mjs';
import{controllerAuthorizationValid}from'../../../src/controller-mode.mjs';
import{linePermissions}from'../../../src/line-permissions.mjs';
import{nodeIPAdmission}from'./ip-admission.mjs';

export function hy2DisconnectTargets(line,live,ids){
 if(!line.stream.startsWith('hy2.')||!line.complete||!line.onlineComplete)return [];
 return line.users.filter(u=>{
  if(!u.online||!u.complete||!u.ips.length)return false;
  const sources=live.filter(l=>l.userId===u.userId);
  return sources.length>0&&sources.every(l=>ids.has(l.connection))&&
   u.ips.every(p=>sources.some(l=>l.ip===p.ip));
 });
}

export function createNodeIPMonitor({store,request,transport}){
 const remote=nodeIPAdmission({store,transport});let gateway=null,collector=null,timer=null,starting=false,closed=false,latest=null,sending=false,lastSent=0,setup=null;
 const internal=ip=>!ip||(store.get('online-ip-internal')||[]).includes(normalizeIP(ip));
 // A single synchronous scan sees one consistent exclusion list. Admission
 // continues to use the current configuration on every new connection.
 const internalSnapshot=()=>{
  const ips=new Set(store.get('online-ip-internal')||[]);
  return ip=>!ip||ips.has(normalizeIP(ip));
 };
 const config=()=>{const raw=store.get('relay-config');return raw?JSON.parse(store.unseal(raw)):null;};
 // The official HY2 API only accepts account IDs. Never kick a mixed or
 // incomplete account on a line where another source could be disconnected.
 async function enforce(blocked,snapshot){
  const age=store.clock()-snapshot.at;
  if(closed||latest||!gateway||!Array.isArray(blocked)||age<0||age>=15000)return;
  gateway.enforce(blocked,snapshot.at);
  if(!blocked.length)return;
  const ids=new Set(blocked);
  for(const line of snapshot.lines){
   if(!line.stream.startsWith('hy2.')||!line.complete||!line.onlineComplete)continue;
   const live=gateway.activeLeases();
   const targets=hy2DisconnectTargets(line,live,ids);
   if(targets.length&&!latest&&!closed)try{
    await kickHy2(config().stats[line.stream],targets.map(u=>u.userId));
   }catch{/* Retry only after another signed decision. */}
  }
 }
 async function publish(snapshot){latest=snapshot;if(sending||closed)return;sending=true;try{while(latest&&!closed){const value=latest;latest=null;lastSent=store.clock();const reply=await remote({operation:'snapshot',snapshot:value,leases:gateway?.activeLeases()||[]});await enforce(reply?.blocked,value);}}finally{sending=false;}}
 async function finishSetup(){if(!setup)return;const{prepared,digest}=setup;try{const status=await request('status');store.set('service-status',{at:store.clock(),profiles:status.profiles,desired:status.desired});if(store.get('online-ip-tcp-installed')!==digest){const access=store.get('access-applied')||{};for(const stream of['vmess.att','vmess.direct','trojan.att','trojan.direct'])delete access[stream];store.set('access-applied',access);store.set('online-ip-tcp-installed',digest);}const applied=store.get('online-ip-hy2-installed')||{};for(const stream of['hy2.att','hy2.direct'])if(status.profiles[stream]?.active&&applied[stream]!==digest){await request('reload-hy2-access',{stream});applied[stream]=digest;store.set('online-ip-hy2-installed',applied);}store.set('online-ip-installed',digest);store.set('online-ip-support',{version:1,gateway:true,at:store.clock()});setup=null;}catch{store.set('online-ip-support',{version:1,gateway:false,at:store.clock()});}}
 async function ensure(){if(starting||closed||store.get('settings').role!=='relay'||!config())return;if(gateway){await finishSetup();return;}starting=true;let prepared;
  try{
   let relay=config();prepared=await request('online-ip-prepare');const secret=prepared.secret;
   const validate=(id,stream)=>{const runtime=store.get('runtime'),user=store.db.prepare('SELECT enabled,expires FROM users WHERE id=?').get(id);return!!user?.enabled&&(user.expires===null||user.expires>store.clock())&&!runtime?.maintenance&&!runtime?.emergencyStop&&controllerAuthorizationValid(store)&&linePermissions(store,id).includes(stream);};
   gateway=createIPGateway({port:prepared.port,secret,clock:store.clock,internalIP:internal,internalSnapshot,authenticate:validate,
    admit:value=>{const policy=store.get('online-ip-policies')?.[value.userId];return policy?.action==='block'&&policy.threshold>0?remote(value):Promise.resolve({allowed:true});},
    returnProfile:stream=>({host:'127.0.0.1',port:config()?.onlineIp?.socksPorts?.[stream]??prepared.socksPorts[stream],credentials:{username:'ip-monitor',password:secret}}),
    hy2Authenticate:async(path,input)=>{const match=/^\/hy2\/(att|direct)\/([A-Za-z0-9_-]{32,128})$/.exec(path||'');if(!match||match[2]!==relay.authServices?.secrets?.['hy2.'+match[1]])return{ok:false};const response=await fetch('http://127.0.0.1:'+relay.authServices.port+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(input),redirect:'error',signal:AbortSignal.timeout(3000)});const result=await response.json();return result?.ok&&typeof result.id==='string'?{ok:true,id:result.id}:{ok:false};},
    onChange:()=>{if(collector)void collector.tick().catch(()=>{});}
   });
   await gateway.listen();prepared=await request('online-ip-state',{secret,ready:true});relay={...relay,onlineIp:prepared};store.set('relay-config',store.seal(JSON.stringify(relay)));
   const digest=createHash('sha256').update(JSON.stringify(prepared)).digest('hex');if(store.get('online-ip-installed')!==digest)setup={prepared,digest};
   collector=createIPCollector({store,request,gateway,internalIP:internal,internalSnapshot,onChange:value=>void publish(value)});
   timer=setInterval(async()=>{try{const value=await collector.tick();if(value&&store.clock()-lastSent>=5000)void publish(value);}catch{}},1000);timer.unref();
   store.set('online-ip-support',{version:1,gateway:!setup,at:store.clock()});await finishSetup();await collector.tick().catch(()=>{});
  }catch{
   clearInterval(timer);collector?.close();collector=null;if(gateway){await gateway.close().catch(()=>{});gateway=null;}if(prepared?.secret)try{const inactive=await request('online-ip-state',{secret:prepared.secret,ready:false}),relay=config();if(relay)store.set('relay-config',store.seal(JSON.stringify({...relay,onlineIp:inactive})));}catch{}
   store.set('online-ip-support',{version:1,gateway:false,at:store.clock()});
  }finally{starting=false;}
 }
 // Rebind only a missing local listener. Keep existing sockets, leases and
 // the current authentication policy intact when the gateway is still up.
 async function relisten(){
  if(starting||closed)return;
  if(!gateway)return ensure();
  if(!gateway.server.listening)await gateway.listen();
 }
 return{ensure,relisten,async close(){closed=true;clearInterval(timer);collector?.close();await gateway?.close();}};
}
