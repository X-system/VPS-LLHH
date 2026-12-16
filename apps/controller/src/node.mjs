import {needsFullConfig} from '../../control-next/src/config-sync.mjs';
import{checkedIPPolicy,normalizeIP}from'../../../src/online-ip.mjs';
import{usageDay}from'../../../src/user-ledger.mjs';
import {randomUUID} from 'node:crypto';
import {token,digest} from '../../../src/security.mjs';
import {HttpError} from '../../../src/validation.mjs';
import {catalog} from '../../../src/line-catalog.mjs';
import {lineIds,saveLines} from '../../../src/line-permissions.mjs';
import {controllerManaged,controllerAuthorizationValid,controllerConnectionFresh} from '../../../src/controller-mode.mjs';
import {controllerPath,controllerReportPath,checkedControllerTarget,tlsFingerprint,controllerRequest} from './transport.mjs';
const uuid=v=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(v);
export function createControllerNode({store,origin,tls,endpoint,transport=controllerRequest,allowLocal=false,stop}){
 let pendingSync=null,detaching=null,confirming=null;
 function localUsersFingerprint(){return digest(JSON.stringify({users:store.db.prepare('SELECT * FROM users ORDER BY id').all(),lines:store.db.prepare('SELECT * FROM user_lines ORDER BY user_id').all()}));}
 function resetPendingReporting(){for(const key of['controller-outbox','controller-pending','controller-config-base','controller-pending-changes','controller-staged-revision','controller-report-cursor','controller-report-sequence'])store.set(key,null);}
 function discardIndependentReporting(){for(const table of['controller_usage','controller_usage_days','controller_sent_usage'])store.db.exec('DELETE FROM '+table+' WHERE user_id IN (SELECT id FROM users)');}
 function snapshot(){const raw=store.get('relay-config'),config=raw?JSON.parse(store.unseal(raw)):null;return{nodeId:store.get('identity'),serverName:store.get('settings').serverName,role:store.get('settings').role,lines:store.get('settings').role==='relay'&&config?catalog(store).filter(l=>config.ports[l.protocol]&&!store.get('agent-binding')||(!config.enabledProtocols||config.enabledProtocols.includes(l.protocol))&&(l.exit!=='att'||config.attEnabled!==false)).map(l=>({...l,...(controllerManaged(store)&&!controllerAuthorizationValid(store)?{state:'unavailable'}:{}),host:config.domain,port:config.ports[l.protocol]?.[l.exit]})):[]};}
 function view(){const b=store.get('controller-binding');return{mode:controllerManaged(store)?'controller':'standalone',pendingTakeover:!!b?.localUsersConsent&&!b.confirmed,independentUsers:controllerManaged(store)?0:store.db.prepare('SELECT COUNT(*) n FROM users').get().n,connected:controllerConnectionFresh(store),confirmed:b?.confirmed===true,revision:b?.receivedRevision??0,appliedRevision:b?.appliedRevision??0,lastContact:b?.lastContact??null};}
 function managementTarget(){
  const checked=value=>{
   if(value?.insecure)throw new HttpError(409,'请先启用HTTPS管理地址');
   try{return checkedControllerTarget({url:new URL(controllerPath,value.url).href,fingerprint:value.fingerprint,token:'x'.repeat(43)});}
   catch{throw new HttpError(409,'请先启用HTTPS管理地址');}
  };
  if(endpoint)return Promise.resolve(endpoint()).then(checked);
  if(!origin?.startsWith('https://')||!tls?.cert)throw new HttpError(409,'请先启用HTTPS管理地址');
  return checked({url:origin,fingerprint:tlsFingerprint(tls.cert)});
 }
 function invite(input={}){
  if(!store.get('onboarded'))throw new HttpError(409,'请先完成面板首次设置');
  if(!['relay','exit'].includes(store.get('settings').role))throw new HttpError(409,'此面板不属于中转端或出口端');
  if(controllerManaged(store))throw new HttpError(409,'已由总控管理，请勿重复接入');
  if(store.get('controller-binding')?.localUsersConsent)throw new HttpError(409,'正在等待总控确认；请重试接入或先取消待确认接入');
  const count=store.db.prepare('SELECT COUNT(*) n FROM users').get().n;
  if(count&&input.confirmedLocalUserRemoval!==true)throw new HttpError(409,'切换总控前需要确认清除独立用户及其订阅；验证失败不会清空');
  const mint=channel=>{const secret=token(),target={url:channel.url,fingerprint:channel.fingerprint,token:secret},expires=store.clock()+15*60000;store.set('controller-invite',{hash:digest(secret),expires,...(count?{localUsersConsent:{fingerprint:localUsersFingerprint(),expires}}:{})});return{invite:'CTRL1.'+Buffer.from(JSON.stringify(target)).toString('base64url'),expires,takeoverPending:count>0};};
  const channel=managementTarget();return channel?.then?channel.then(mint):mint(channel);
 }
 async function machine(bearer,input){
  const invitation=store.get('controller-invite'),b=store.get('controller-binding'),hash=digest(bearer),receipt=store.get('controller-release-receipt');if(input.action==='release'&&receipt?.hash===hash&&receipt.controllerId===input.controllerId&&receipt.expires>store.clock())return{ok:true};
  if(b&&hash===b.controlHash){if(input.action==='inspect')return{snapshot:snapshot(),...view()};if(input.controllerId!==b.controllerId)throw new HttpError(403,'总控身份不匹配');if(input.action==='confirm'){
   if(b.confirmed)return{ok:true};
   if(confirming)return confirming;
   confirming=(async()=>{
    store.transaction(()=>{
     const current=store.get('controller-binding');if(current?.controlHash!==hash||current.detaching)throw new HttpError(409,'接入状态已变化，独立用户已保留');
     if(current.localUsersConsent){
      if(current.localUsersConsent.expires<=store.clock()||current.localUsersConsent.fingerprint!==localUsersFingerprint())throw new HttpError(409,'独立用户配置已变化或确认已过期，请取消接入并重新确认；用户已保留');
      discardIndependentReporting();for(const table of['traffic','totals'])store.db.exec('DELETE FROM '+table+' WHERE user_id IN (SELECT id FROM users)');
      store.db.exec('DELETE FROM users');
      resetPendingReporting();
      store.audit('经确认清除独立用户及订阅，切换总控管理');
     }
     store.set('controller-binding',{...current,confirmed:true,localUsersConsent:null});store.set('first-user-mode',{mode:'controller',at:store.clock()});
    });return{ok:true};
   })().finally(()=>{confirming=null;});return confirming;
  }if(input.action==='release'&&input.confirmed===true)return detach();throw new HttpError(400,'不支持的总控操作');}
  if(!invitation||invitation.hash!==hash||invitation.expires<=store.clock())throw new HttpError(401,'总控通信密钥已过期或无效');
  if(input.action==='inspect')return{snapshot:snapshot(),takeoverPending:!!invitation.localUsersConsent};
  if(input.action!=='bind'||!uuid(input.controllerId))throw new HttpError(400,'总控绑定信息格式不正确');
  const target=checkedControllerTarget(input.reportTarget,controllerReportPath);
  if(b){if(b.controllerId!==input.controllerId||b.reportTargetDigest!==digest(JSON.stringify(target)))throw new HttpError(409,'已经绑定其他总控');return{snapshot:snapshot(),target:JSON.parse(store.unseal(b.controlTarget))};}
  if(store.db.prepare('SELECT COUNT(*) n FROM users').get().n&&(!invitation.localUsersConsent||invitation.localUsersConsent.fingerprint!==localUsersFingerprint()))throw new HttpError(409,'请先在中转面板确认清空并切换；用户已保留');
  const channel=await managementTarget(),control={url:channel.url,fingerprint:channel.fingerprint,token:token()};
  return store.transaction(()=>{
   const current=store.get('controller-invite');
   if(!current||current.hash!==hash||current.expires<=store.clock())throw new HttpError(409,'接入已取消、变化或过期，原用户保持不变');
   const active=store.get('controller-binding');
   if(active){if(active.controllerId!==input.controllerId||active.reportTargetDigest!==digest(JSON.stringify(target)))throw new HttpError(409,'接入状态已变化，请重试');return{snapshot:snapshot(),target:JSON.parse(store.unseal(active.controlTarget))};}
   const hasUsers=store.db.prepare('SELECT COUNT(*) n FROM users').get().n>0;
   if(hasUsers&&!current.localUsersConsent||current.localUsersConsent&&current.localUsersConsent.fingerprint!==localUsersFingerprint())throw new HttpError(409,'独立用户配置已变化，请重新确认清空并切换；用户已保留');
   store.set('controller-binding',{controllerId:input.controllerId,confirmed:false,generation:randomUUID(),controlHash:digest(control.token),controlTarget:store.seal(JSON.stringify(control)),reportTarget:store.seal(JSON.stringify(target)),reportTargetDigest:digest(JSON.stringify(target)),offlinePolicy:'keep-last',receivedRevision:0,appliedRevision:0,localUsersConsent:current.localUsersConsent||null});
   if(!current.localUsersConsent)store.set('first-user-mode',{mode:'controller',at:store.clock()});store.audit('服务器等待总控接入确认');return{snapshot:snapshot(),target:control};
  });
 }
 function stage(command){
  if(command?.unchanged===true){
   const current=store.get('controller-binding');
   if(!current?.confirmed||current.detaching||current.controllerId!==command.controllerId||command.nodeId!==store.get('identity')||
      !current.commandHash||current.receivedRevision!==command.revision)throw new HttpError(409,'总控版本不匹配');
   store.set('controller-binding',{...current,lastContact:store.clock()});return;
  }
  const b=store.get('controller-binding');if(!b||!b.confirmed||b.detaching||command?.controllerId!==b.controllerId||command.nodeId!==store.get('identity')||!Number.isSafeInteger(command.revision)||command.revision<1||command.offlinePolicy!=='keep-last'||!Array.isArray(command.users)||command.users.length>10000)throw new HttpError(400,'总控下发数据未通过校验');
  if(command.onlineIpInternal!==undefined&&(!Array.isArray(command.onlineIpInternal)||command.onlineIpInternal.length>10000||command.onlineIpInternal.some(ip=>!normalizeIP(ip)||normalizeIP(ip)!==ip)))throw new HttpError(400,'内部服务器地址格式不正确');const seen=new Set();for(const u of command.users){if(u.onlineIpPolicy!==undefined)checkedIPPolicy(u.onlineIpPolicy);if(!uuid(u?.id)||seen.has(u.id)||typeof u.name!=='string'||u.name.length>48||typeof u.enabled!=='boolean'||u.expires!==null&&(!Number.isSafeInteger(u.expires)||u.expires<0)||!uuid(u.credentials?.vmess)||!/^[A-Za-z0-9_-]{32,128}$/.test(u.credentials?.hy2)||(u.lines?.some(x=>x.startsWith('trojan.'))&&!/^[A-Za-z0-9_-]{32,128}$/.test(u.credentials?.trojan||''))||!Array.isArray(u.lines)||u.lines.some(x=>!lineIds.includes(x))||new Set(u.lines).size!==u.lines.length)throw new HttpError(400,'总控用户权限格式不正确');seen.add(u.id);}
  const raw=JSON.stringify(command),hash=digest(raw);
  if(command.revision<b.receivedRevision)throw new HttpError(409,'拒绝过期的总控配置');
  if(command.revision===b.receivedRevision&&b.commandHash!==hash)throw new HttpError(409,'同一版本不能下发不同权限');
  store.transaction(()=>{
   const managed=!!store.get('agent-binding');
   const base=managed?store.get('controller-config-base'):null;
   if(command.revision>b.receivedRevision||managed&&(b.baseHash!==hash||!base)){
    const sealed=store.seal(raw);
    if(command.revision>b.receivedRevision){
     store.set('controller-pending',sealed);
     // Only skip writes if the previous snapshot actually reached local SQLite.
     let changes=null;
     if(managed&&base&&b.baseHash&&store.get('controller-staged-revision')===b.receivedRevision){
      const original=store.unseal(base);
      if(digest(original)===b.baseHash){
       const prior=new Map(JSON.parse(original).users.map(u=>[u.id,JSON.stringify(u)]));
       changes=command.users.filter(u=>prior.get(u.id)!==JSON.stringify(u)).map(u=>u.id);
      }
     }
     store.set('controller-pending-changes',changes&&store.seal(JSON.stringify({hash,changes})));
    }
    if(managed)store.set('controller-config-base',sealed);
   }
   store.set('controller-binding',{...b,receivedRevision:command.revision,commandHash:hash,baseHash:managed?hash:null,lastContact:store.clock(),offlinePolicy:'keep-last'});
  });
 }
 // Called only after the worker has persisted the last counters under old permissions.
 function applyPending(){const encoded=store.get('controller-pending'),b=store.get('controller-binding');if(!encoded||!b)return;const c=JSON.parse(store.unseal(encoded));if(c.controllerId!==b.controllerId||c.revision!==b.receivedRevision)throw new Error('总控待应用配置与当前绑定不一致');store.transaction(()=>{
  const wanted=new Set(c.users.map(u=>u.id));
  // Preserve old counters. Once a missing user is disabled with an explicit
  // empty line set, later revisions must not rewrite that tombstone.
  for(const old of store.db.prepare("SELECT u.id,u.enabled,l.lines FROM users u LEFT JOIN user_lines l ON l.user_id=u.id WHERE u.enabled<>0 OR l.lines IS NULL OR l.lines<>'[]'").all()){
   if(wanted.has(old.id))continue;
   if(old.enabled)store.db.prepare('UPDATE users SET enabled=0 WHERE id=?').run(old.id);
   if(old.lines!=='[]')saveLines(store,old.id,[]);
  }
  const pendingChanges=store.get('controller-pending-changes');
  const diff=pendingChanges?JSON.parse(store.unseal(pendingChanges)):null;
  const changed=diff&&diff.hash===b.commandHash?new Set(diff.changes):null;
  const write=store.db.prepare('INSERT INTO users VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,enabled=excluded.enabled,protocols=excluded.protocols,exits=excluded.exits,quota=NULL,expires=excluded.expires,credentials=excluded.credentials');
  for(const u of c.users){if(changed&&!changed.has(u.id))continue;const protocols=[...new Set(u.lines.map(x=>x.split('.')[0]))],exits=[...new Set(u.lines.map(x=>x.split('.')[1]))],credentials=store.seal(JSON.stringify({...u.credentials,subscription:token()}));write.run(u.id,u.name,Number(u.enabled),JSON.stringify(protocols),JSON.stringify(exits),null,u.expires,credentials,store.clock());saveLines(store,u.id,u.lines);}
  const gated=store.get('online-ip-gated-users')||{};for(const u of c.users)if(u.onlineIpPolicy?.action==='block'&&u.onlineIpPolicy.threshold>0)gated[u.id]=true;store.set('online-ip-gated-users',gated);store.set('online-ip-policies',Object.fromEntries(c.users.map(u=>[u.id,u.onlineIpPolicy||{threshold:0,action:'notify'}])));store.set('online-ip-internal',c.onlineIpInternal||[]);
  store.set('controller-pending',null);store.set('controller-pending-changes',null);store.set('controller-staged-revision',c.revision);
 });}
 function acknowledge(results){const b=store.get('controller-binding');if(!b||!controllerAuthorizationValid(store)||store.get('controller-pending')||!Array.isArray(results)||results.some(x=>!['applied','stopped'].includes(x.status)))return;const revision=store.get('controller-staged-revision');if(revision===b.receivedRevision)store.set('controller-binding',{...b,appliedRevision:revision});}

 function payload(){const b=store.get('controller-binding'),live=store.get('live-traffic')||{},status=store.get('service-status'),at=store.clock(),cursor=store.get('controller-report-cursor')||'';
  const counters=store.db.prepare(`SELECT c.user_id userId,c.stream,c.day,c.up,c.down FROM controller_usage_days c LEFT JOIN controller_sent_usage s ON s.user_id=c.user_id AND s.stream=c.stream AND s.day=c.day WHERE s.up IS NULL OR c.up>s.up OR c.down>s.down ORDER BY CASE WHEN c.day||'/'||c.user_id||'/'||c.stream>? THEN 0 ELSE 1 END,c.day,c.user_id,c.stream LIMIT 1500`).all(cursor).map(x=>({...x,epoch:b.generation}));
  const userPerspective=!!store.get('agent-binding'),hasBase=!!store.get('controller-config-base');
  const presence=store.db.prepare('SELECT id FROM users WHERE enabled=1').all().map(u=>{const samples=Object.entries(live[u.id]||{}).filter(([id,x])=>status?.profiles[id]?.active&&at-x.at<=15000&&at>=x.at).map(([id,x])=>userPerspective&&id.startsWith('hy2.')?{...x,up:x.down,down:x.up}:x);return{userId:u.id,online:samples.some(x=>x.connections>0),up:samples.reduce((s,x)=>s+(x.up||0),0),down:samples.reduce((s,x)=>s+(x.down||0),0),...(userPerspective?{perspective:'user'}:{})};});
  const ipRaw=store.get('online-ip-local'),onlineIps=ipRaw?JSON.parse(store.unseal(ipRaw)):null;
  return{...(userPerspective?{configSync:1,configCompression:'deflate',receivedRevision:hasBase?b.receivedRevision:0,baseHash:hasBase?b.baseHash:null}:{}),...(onlineIps?{onlineIps,onlineIpLeases:store.get('online-ip-leases')||[]}:{}),sequence:(store.get('controller-report-sequence')||0)+1,sampledAt:at,appliedRevision:b.appliedRevision,snapshot:snapshot(),counters,presence:userPerspective?presence.filter(p=>p.online||p.up||p.down):presence};
 }

 async function sync(){if(pendingSync)return pendingSync;const b=store.get('controller-binding');if(!b||!b.confirmed||b.detaching)return;pendingSync=(async()=>{let out=store.get('controller-outbox');if(out)out=JSON.parse(store.unseal(out));else{out=payload();store.set('controller-outbox',store.seal(JSON.stringify(out)));}let recovering=false;try{const response=await transport(JSON.parse(store.unseal(b.reportTarget)),{nodeId:store.get('identity'),...out},{allowLocal,path:controllerReportPath});if(store.get('controller-binding')?.generation!==b.generation)return;if(response.ack!==out.sequence)throw new Error('总控尚未确认上报');recovering=response[needsFullConfig]===true;store.transaction(()=>{if(!recovering)stage(response.command);for(const c of out.counters)store.db.prepare('INSERT INTO controller_sent_usage VALUES(?,?,?,?,?) ON CONFLICT(user_id,stream,day) DO UPDATE SET up=excluded.up,down=excluded.down').run(c.userId,c.stream,c.day,c.up,c.down);for(const c of out.counters){if(c.day<usageDay(store.clock()-2*86400000)){store.db.prepare('DELETE FROM controller_usage_days WHERE user_id=? AND stream=? AND day=? AND up=? AND down=?').run(c.userId,c.stream,c.day,c.up,c.down);if(!store.db.prepare('SELECT 1 FROM controller_usage_days WHERE user_id=? AND stream=? AND day=?').get(c.userId,c.stream,c.day))store.db.prepare('DELETE FROM controller_sent_usage WHERE user_id=? AND stream=? AND day=?').run(c.userId,c.stream,c.day);}}const last=out.counters.at(-1);if(last)store.set('controller-report-cursor',last.day+'/'+last.userId+'/'+last.stream);store.set('controller-report-sequence',out.sequence);store.set('controller-outbox',null);});}catch{store.set('controller-sync-health',{at:store.clock(),ok:false});return;}store.set('controller-sync-health',{at:store.clock(),ok:!recovering});})().finally(()=>{pendingSync=null;});return pendingSync;}
 function detach(){const b=store.get('controller-binding');if(b?.localUsersConsent&&!b.confirmed)return Promise.resolve(cancelEnrollment());if(detaching)return detaching;detaching=detachOnce().finally(()=>{detaching=null;});return detaching;}
 async function detachOnce(){const b=store.get('controller-binding');if(!b)return{ok:true};if(!stop)throw new HttpError(501,'解除总控管理需要连接本机服务管理器');await sync();store.set('controller-binding',{...store.get('controller-binding'),detaching:true});await waitPending();await stop();store.transaction(()=>{store.db.exec('DELETE FROM traffic; DELETE FROM totals; DELETE FROM users; DELETE FROM controller_usage; DELETE FROM controller_usage_days; DELETE FROM controller_sent_usage;');for(const key of['controller-binding','controller-invite','controller-pending','controller-config-base','controller-pending-changes','controller-outbox','controller-report-sequence','controller-report-cursor','controller-staged-revision','live-traffic','access-applied'])store.set(key,null);store.set('controller-release-receipt',{hash:b.controlHash,controllerId:b.controllerId,expires:store.clock()+86400000});store.set('first-user-mode',{mode:'independent',at:store.clock()});store.audit('解除总控管理，保留线路配置和历史线路总流量，业务保持停止');});return{ok:true};}
 async function waitPending(){if(pendingSync)await pendingSync;}
 function cancelEnrollment(){const b=store.get('controller-binding');if(b?.confirmed)throw new HttpError(409,'已完成接入，请使用解除总控管理');if(confirming)throw new HttpError(409,'正在确认接入，请等待结果');store.transaction(()=>{if(b?.localUsersConsent)discardIndependentReporting();store.set('controller-binding',null);store.set('controller-invite',null);resetPendingReporting();store.audit('取消待确认总控接入，保留独立用户');});return view();}
 return{cancelEnrollment,detach,view,invite,machine,stage,applyPending,acknowledge,sync,wait:()=>pendingSync||Promise.resolve()};
}
