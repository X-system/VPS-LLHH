import {installChanges,changedUsers,clearSyncState} from './config-changes.mjs';
import {quotaIndex} from './quota-index.mjs';
import {statementCache} from '../../../src/statements.mjs';
import{createTrafficQuota}from'./traffic-quota.mjs';
import{defaultLineName}from'../../../src/line-catalog.mjs';
import{receivePortChange,reportedPort}from'../../../src/port-transaction.mjs';
import{ordered,checkedOrder}from'../../../src/display-order.mjs';
import {randomUUID} from 'node:crypto';
import {HttpError,text} from '../../../src/validation.mjs';
import {token,digest} from '../../../src/security.mjs';
import {lineIds} from '../../../src/line-permissions.mjs';
import {usageDay} from '../../../src/user-ledger.mjs';
import{userDelta,userPresence}from'../../control-next/src/traffic-perspective.mjs';
import {readWatch} from '../../control-next/src/line-watch-inbox.mjs';
import{createSubscriptionAccess,checkedSubscriptionAccess}from'./subscription-access.mjs';
import{createOnlineIPMonitor}from'./online-ip.mjs';
import{checkedIPPolicy}from'../../../src/online-ip.mjs';
import {checkedControllerTarget} from './transport.mjs';

const integer=(v,name)=>{if(!Number.isSafeInteger(v)||v<0)throw new HttpError(400,name+'格式不正确');return v;};
const identifier=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,80}$/.test(v);
const period=at=>usageDay(at).slice(0,7);
export function checkedSnapshot(value){
 if(!value||!identifier(value.nodeId)||!['relay','exit'].includes(value.role)||!Array.isArray(value.lines)||value.lines.length>lineIds.length)throw new HttpError(400,'服务器信息格式不正确');
 const seen=new Set(),lines=value.lines.map(line=>{
  if(!lineIds.includes(line.id)||seen.has(line.id)||value.role==='exit')throw new HttpError(400,'线路信息格式不正确');seen.add(line.id);
  const host=text(line.host,'线路地址',{max:253});
  if(!/^[a-zA-Z0-9.-]+$/.test(host)||host.includes('..')||!Number.isInteger(line.port)||line.port<1||line.port>65535||!['available','unavailable','configuring','unknown','stopped'].includes(line.state))throw new HttpError(400,'线路地址、端口或状态不正确');
  return{id:line.id,name:text(line.name,'线路名称',{max:64}),host,port:line.port,state:line.state};
 });
 return{nodeId:value.nodeId,role:value.role,serverName:text(value.serverName,'服务器名称',{max:48}),lines};
}

// Controller tables never share node-local user ownership or credentials.
export function createControllerModel(store){
 const db=store.db,now=store.clock;
 const prepared=statementCache(db);
 const subscriptionAccess=store.transaction(()=>{db.exec(`CREATE TABLE IF NOT EXISTS cc_nodes(id TEXT PRIMARY KEY,name TEXT NOT NULL UNIQUE,role TEXT NOT NULL,target TEXT NOT NULL,report_hash TEXT NOT NULL,snapshot TEXT NOT NULL,revision INTEGER NOT NULL DEFAULT 1,applied INTEGER NOT NULL DEFAULT 0,contact INTEGER,sequence INTEGER NOT NULL DEFAULT 0,report_digest TEXT,created INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS cc_users(id TEXT PRIMARY KEY,name TEXT NOT NULL UNIQUE,enabled INTEGER NOT NULL,quota INTEGER,expires INTEGER,credentials TEXT NOT NULL,subscription TEXT NOT NULL UNIQUE,deleted INTEGER,created INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS cc_grants(user_id TEXT NOT NULL REFERENCES cc_users(id),node_id TEXT NOT NULL REFERENCES cc_nodes(id),stream TEXT NOT NULL,enabled INTEGER NOT NULL,PRIMARY KEY(user_id,node_id,stream));
 CREATE TABLE IF NOT EXISTS cc_suspended_grants(user_id TEXT NOT NULL REFERENCES cc_users(id),node_id TEXT NOT NULL REFERENCES cc_nodes(id),stream TEXT NOT NULL,PRIMARY KEY(user_id,node_id,stream));
 CREATE TABLE IF NOT EXISTS cc_counters(node_id TEXT NOT NULL,user_id TEXT NOT NULL,stream TEXT NOT NULL,epoch TEXT NOT NULL,up INTEGER NOT NULL,down INTEGER NOT NULL,PRIMARY KEY(node_id,user_id,stream,epoch));
 CREATE TABLE IF NOT EXISTS cc_days(user_id TEXT NOT NULL,day TEXT NOT NULL,up INTEGER NOT NULL,down INTEGER NOT NULL,online_ms INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(user_id,day));
 CREATE TABLE IF NOT EXISTS cc_last_seen(user_id TEXT PRIMARY KEY,at INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS cc_history(at INTEGER PRIMARY KEY,up REAL NOT NULL,down REAL NOT NULL);
 CREATE TABLE IF NOT EXISTS cc_presence(node_id TEXT NOT NULL,user_id TEXT NOT NULL,at INTEGER NOT NULL,online INTEGER NOT NULL,up REAL NOT NULL,down REAL NOT NULL,last_seen INTEGER,PRIMARY KEY(node_id,user_id));`);
 if(!db.prepare('PRAGMA table_info(cc_nodes)').all().some(x=>x.name==='removed'))db.exec('ALTER TABLE cc_nodes ADD COLUMN removed INTEGER');
 return createSubscriptionAccess(store);});
 store.transaction(()=>{for(const row of db.prepare('SELECT id,credentials FROM cc_users').all()){const credentials=JSON.parse(store.unseal(row.credentials));if(!credentials.trojan){credentials.trojan=token();db.prepare('UPDATE cc_users SET credentials=? WHERE id=?').run(store.seal(JSON.stringify(credentials)),row.id);db.prepare('UPDATE cc_nodes SET revision=revision+1 WHERE id IN (SELECT node_id FROM cc_grants WHERE user_id=?)').run(row.id);}}});
 db.exec('CREATE INDEX IF NOT EXISTS cc_presence_user ON cc_presence(user_id)');
 const trafficQuota=createTrafficQuota(store);
 const onlineIPs=createOnlineIPMonitor(store);if(store.get('online-ip-command-generation')!==1)store.transaction(()=>{db.exec('UPDATE cc_nodes SET revision=revision+1');store.set('online-ip-command-generation',1);});
 function node(id){const row=prepared('SELECT * FROM cc_nodes WHERE id=?').get(id);if(!row)throw new HttpError(404,'服务器不存在');return row;}
 function authorizeReport(id,bearer){if(!identifier(id)||typeof bearer!=='string')throw new HttpError(401,'服务器上报验证失败');const n=node(id);if(digest(bearer)!==n.report_hash)throw new HttpError(401,'服务器上报验证失败');return n;}
 function account(id){const row=db.prepare('SELECT * FROM cc_users WHERE id=? AND deleted IS NULL').get(id);if(!row)throw new HttpError(404,'用户不存在');return row;}
 function servicePaused(nodeId,line,desired=false){const states=store.get('next-service-controls')||{},paused=id=>!!states[id]?.[desired?'desiredPaused':'effectivePaused'];return paused(nodeId)||line.id.endsWith('.att')&&paused(store.get('next-job-'+nodeId)?.exitNodeId);}
 function renameNode(id,name){node(id);name=text(name,'服务器名称',{max:48});if(db.prepare('SELECT id FROM cc_nodes WHERE name=? AND id<>?').get(name,id))throw new HttpError(409,'已有同名服务器，请更换名称');db.prepare('UPDATE cc_nodes SET name=? WHERE id=?').run(name,id);return{name};}
 function presentLine(nodeId,line,row=node(nodeId),snapshot=JSON.parse(row.snapshot),context){const paused=context?(context.paused||line.id.endsWith('.att')&&context.exitPaused):servicePaused(nodeId,line);const at=Math.min(line.observedAt??snapshot.observedAt??row.contact??row.created,row.contact??row.created),fresh=now()>=at&&now()-at<=120000;const faults=line.state==='unavailable'?store.get('next-info-'+nodeId)?.protectiveStops:null;
 const reason=Array.isArray(faults)&&faults.find(f=>f?.stream===line.id)?.reason;
 return{...line,...(line.state==='unavailable'&&['guard','access','metering'].includes(reason)?{stopReason:reason}:{}),...(paused&&line.state!=='stopped'?{paused:true}:{}),state:line.state==='stopped'?'stopped':paused?'unavailable':fresh?line.state:'unknown',name:(context?context.names:store.get('cc-line-names'))?.[nodeId+':'+line.id]||([`${snapshot.serverName} · ${line.id.startsWith('hy2')?'Hy2':line.id.startsWith('trojan')?'Trojan':'TCP'} · ${line.id.endsWith('att')?'ATT':'直出'}`,`${snapshot.serverName}|${line.id.startsWith('hy2')?'Hy2':line.id.startsWith('trojan')?'Trojan':'TCP'}|${line.id.endsWith('att')?'ATT':'直出'}`].includes(line.name)?defaultLineName(snapshot.serverName,line.id):line.name)};}
 function nodes(){
  const orders=store.get('cc-line-order'),awaiting=store.get('cc-awaiting-enrollment'),names=store.get('cc-line-names'),controls=store.get('next-service-controls');
  return ordered(prepared('SELECT id,name,role,snapshot,created,contact,revision,applied FROM cc_nodes WHERE removed IS NULL ORDER BY created,id').all(),store.get('cc-node-order')||[]).map(row=>{
   const snapshot=JSON.parse(row.snapshot),pending=!!awaiting?.[row.id],at=row.contact??row.created;
   const exit=store.get('next-job-'+row.id)?.exitNodeId;
   const context={names,paused:!!controls?.[row.id]?.effectivePaused,exitPaused:!!controls?.[exit]?.effectivePaused};
   const lines=ordered(snapshot.lines,orders?.[row.id]||[]).map(l=>presentLine(row.id,l,row,snapshot,context));
   const online=!pending&&now()>=at&&now()-at<120000;
   return {id:row.id,name:row.name,role:row.role,lines,...readWatch(store,row.id,lines,online),
    lastContact:row.contact,online,revision:row.revision,appliedRevision:row.applied,awaitingEnrollment:pending,syncing:!pending&&row.applied<row.revision};
  });
 }
 function enrollmentPlan(snapshot,replaceNodeId){snapshot=checkedSnapshot(snapshot);const awaiting=store.get('cc-awaiting-enrollment')||{};const replacement=replaceNodeId||(awaiting[snapshot.nodeId]?snapshot.nodeId:null);if(replacement){const old=node(replacement);if(!awaiting[replacement]||old.removed!==null||old.role!==snapshot.role)throw new HttpError(409,'请选择同角色、等待重新接入的服务器');}const duplicate=db.prepare('SELECT id FROM cc_nodes WHERE removed IS NULL AND (id=? OR name=?)').all(snapshot.nodeId,snapshot.serverName);if(duplicate.some(n=>n.id!==replacement))throw new HttpError(409,'该服务器已接入，或服务器名称重复，请检查后重试');return replacement;}
 function addNode({snapshot,target,reportToken,replaceNodeId,pull=false}){
  snapshot=checkedSnapshot(snapshot);target=pull?{mode:'pull'}:checkedControllerTarget(target);
  if(typeof reportToken!=='string'||!/^[A-Za-z0-9_-]{32,128}$/.test(reportToken))throw new HttpError(400,'上报密钥格式不正确');
  return store.transaction(()=>{
   const replaced=enrollmentPlan(snapshot,replaceNodeId);if(replaced&&replaced!==snapshot.nodeId)clearSyncState(db,replaced);if(replaced&&replaced!==snapshot.nodeId)db.prepare('UPDATE cc_nodes SET removed=?,name=? WHERE id=?').run(now(),'replaced-'+replaced,replaced);
   db.prepare('DELETE FROM config WHERE key=?').run('next-line-watch-'+snapshot.nodeId);
   db.prepare('INSERT INTO cc_nodes(id,name,role,target,report_hash,snapshot,created) VALUES(?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,role=excluded.role,target=excluded.target,report_hash=excluded.report_hash,snapshot=excluded.snapshot,created=excluded.created,removed=NULL,revision=cc_nodes.revision+1,applied=0,contact=NULL,sequence=0,report_digest=NULL').run(snapshot.nodeId,snapshot.serverName,snapshot.role,store.seal(JSON.stringify(target)),digest(reportToken),JSON.stringify(snapshot),now());if(replaced&&replaced!==snapshot.nodeId){db.prepare('UPDATE cc_grants SET node_id=? WHERE node_id=?').run(snapshot.nodeId,replaced);db.prepare('UPDATE cc_suspended_grants SET node_id=? WHERE node_id=?').run(snapshot.nodeId,replaced);const names=store.get('cc-line-names')||{};for(const [key,name]of Object.entries(names))if(key.startsWith(replaced+':')){names[snapshot.nodeId+':'+key.split(':')[1]]=name;delete names[key];}store.set('cc-line-names',names);store.set('cc-node-order',(store.get('cc-node-order')||[]).map(id=>id===replaced?snapshot.nodeId:id));const orders=store.get('cc-line-order')||{};if(orders[replaced]){orders[snapshot.nodeId]=orders[replaced];delete orders[replaced];store.set('cc-line-order',orders);}}const awaiting=store.get('cc-awaiting-enrollment')||{};delete awaiting[replaced];delete awaiting[snapshot.nodeId];store.set('cc-awaiting-enrollment',awaiting);store.audit('总控接入服务器',{id:snapshot.nodeId,role:snapshot.role});return nodes().find(x=>x.id===snapshot.nodeId);
  });
 }
 function usage(id){const day=usageDay(now()),month=period(now()),today=prepared('SELECT up,down,online_ms FROM cc_days WHERE user_id=? AND day=?').get(id,day)||{up:0,down:0,online_ms:0},monthly=prepared('SELECT COALESCE(SUM(up),0) up,COALESCE(SUM(down),0) down FROM cc_days WHERE user_id=? AND substr(day,1,7)=?').get(id,month);return{today:{up:today.up,down:today.down,onlineMs:today.online_ms},month:{...monthly,period:month},quota:trafficQuota.view(id)};}
 function presence(id){const rows=prepared('SELECT p.*,n.contact,n.removed FROM cc_presence p JOIN cc_nodes n ON n.id=p.node_id WHERE user_id=?').all(id),fresh=rows.filter(x=>x.removed===null&&x.contact!==null&&now()>=x.at&&now()-x.at<15000&&now()-x.contact<20000),lastSeen=Math.max(prepared('SELECT at FROM cc_last_seen WHERE user_id=?').get(id)?.at||0,...rows.map(x=>x.last_seen||0))||null;return{online:fresh.some(x=>x.online===1),lastOnline:lastSeen,speedUp:fresh.reduce((s,x)=>s+x.up,0),speedDown:fresh.reduce((s,x)=>s+x.down,0)};}
 function grants(id){return prepared('SELECT node_id nodeId,stream FROM cc_grants WHERE user_id=? AND enabled=1 ORDER BY node_id,stream').all(id);}
 function assignedNodes(id){return prepared('SELECT DISTINCT node_id FROM cc_grants WHERE user_id=?').all(id).map(row=>row.node_id);}
 function users(rows=prepared('SELECT id,name,enabled,quota,expires,created FROM cc_users WHERE deleted IS NULL ORDER BY created DESC,id').all()){const read=onlineIPs.batch();return rows.map(row=>{const onlineIp=onlineIPs.display(row.id,read(row.id));return{...row,enabled:!!row.enabled,subscriptionAccess:subscriptionAccess.view(row.id),onlineIp,grants:grants(row.id),usage:usage(row.id),...presence(row.id),...(onlineIp.observed?{online:onlineIp.online}:{})};});}
 function user(id){return users(prepared('SELECT id,name,enabled,quota,expires,created FROM cc_users WHERE deleted IS NULL AND id=?').all(id))[0];}
 function checkedUser(input){
  if(!input||Object.keys(input).some(k=>!['name','enabled','quota','expires','grants','subscriptionAccess','onlineIpPolicy','trafficCycle','usedTraffic'].includes(k)))throw new HttpError(400,'用户设置格式不正确');
  if(input.trafficCycle!==undefined&&!trafficQuota.valid(input.trafficCycle))throw new HttpError(400,'请选择有效的流量周期');
  if(input.usedTraffic!==undefined)integer(input.usedTraffic,'已用流量');
  if(input.onlineIpPolicy!==undefined)checkedIPPolicy(input.onlineIpPolicy);
  const name=text(input.name,'用户名称',{max:48}),enabled=input.enabled??true,quota=input.quota??null,expires=input.expires??null;
  if(typeof enabled!=='boolean')throw new HttpError(400,'启用状态不正确');if(expires!==null&&expires>253402300799999)throw new HttpError(400,'年份最多输入4位');for(const v of[quota,expires])if(v!==null)integer(v,'流量或到期时间');
  if(!Array.isArray(input.grants)||input.grants.length>1000)throw new HttpError(400,'请选择用户可用线路');const seen=new Set();
  const available=new Map();
  const checked=input.grants.map(g=>{const key=g?.nodeId+':'+g?.stream;if(seen.has(key)||!identifier(g?.nodeId)||!lineIds.includes(g?.stream))throw new HttpError(400,'分配的线路重复或格式错误');seen.add(key);if(!available.has(g.nodeId)){
    const n=node(g.nodeId);
    const lines=n.removed===null&&n.role==='relay'?JSON.parse(n.snapshot).lines:[];
    available.set(g.nodeId,new Set(lines.filter(l=>l.state!=='stopped').map(l=>l.id)));
   }
   if(!available.get(g.nodeId).has(g.stream))throw new HttpError(400,'所选线路不存在，请刷新线路列表');return{nodeId:g.nodeId,stream:g.stream};});
  if(input.onlineIpPolicy?.action==='block'&&input.onlineIpPolicy.threshold>0){const pending=[...new Set(checked.map(g=>g.nodeId))].filter(id=>store.get('next-info-'+id)?.onlineIp?.gateway!==true);if(pending.length)throw new HttpError(409,'这些服务器尚未准备好在线IP阻断，请先更新或等待同步：'+pending.map(id=>node(id).name).join('、'));}
  return{name,enabled,quota,expires,grants:checked,...(input.subscriptionAccess===undefined?{}:{subscriptionAccess:checkedSubscriptionAccess(input.subscriptionAccess)})};
 }
 function saveUser(input,id){const next=checkedUser({...input,onlineIpPolicy:input.onlineIpPolicy??(id?onlineIPs.policy(id):undefined)});return store.transaction(()=>{
  const old=id?account(id):null,idValue=id||randomUUID();
  if(db.prepare('SELECT id FROM cc_users WHERE name=? AND id<>?').get(next.name,idValue))throw new HttpError(409,'用户名称已存在');
  const touched=new Set([...assignedNodes(idValue),...next.grants.map(g=>g.nodeId)]);
  if(old)db.prepare('UPDATE cc_users SET name=?,enabled=?,quota=?,expires=? WHERE id=?').run(next.name,Number(next.enabled),next.quota,next.expires,idValue);
  else db.prepare('INSERT INTO cc_users VALUES(?,?,?,?,?,?,?,?,?)').run(idValue,next.name,Number(next.enabled),next.quota,next.expires,store.seal(JSON.stringify({vmess:randomUUID(),hy2:token(),trojan:token()})),digest(token()),null,now());
  trafficQuota.save(idValue,{trafficCycle:input.trafficCycle,usedTraffic:input.usedTraffic});
  if(next.subscriptionAccess)subscriptionAccess.set(idValue,next.subscriptionAccess);
  if(input.onlineIpPolicy!==undefined)onlineIPs.save(idValue,input.onlineIpPolicy,{touch:false});
  // Keep historical grants for late counters. A rename need not flip all
  // active lines off and on, firing change tracking twice per line.
  const prior=new Map(grants(idValue).map(g=>[g.nodeId+':'+g.stream,g]));
  for(const g of next.grants){
   if(prior.delete(g.nodeId+':'+g.stream))continue;
   prepared('INSERT INTO cc_grants VALUES(?,?,?,1) ON CONFLICT(user_id,node_id,stream) DO UPDATE SET enabled=1').run(idValue,g.nodeId,g.stream);
  }
  for(const g of prior.values())prepared('UPDATE cc_grants SET enabled=0 WHERE user_id=? AND node_id=? AND stream=?').run(idValue,g.nodeId,g.stream);
  for(const n of touched)db.prepare('UPDATE cc_nodes SET revision=revision+1 WHERE id=?').run(n);
  onlineIPs.alert(idValue);store.audit(old?'总控修改用户':'总控创建用户',{id:idValue});return user(idValue);
 });}
 function deleteUser(id){return store.transaction(()=>{account(id);for(const nodeId of assignedNodes(id))db.prepare('UPDATE cc_nodes SET revision=revision+1 WHERE id=?').run(nodeId);db.prepare('UPDATE cc_users SET enabled=0,deleted=?,subscription=?,name=? WHERE id=?').run(now(),digest(token()),'deleted-'+id,id);db.prepare('UPDATE cc_grants SET enabled=0 WHERE user_id=?').run(id);db.prepare('DELETE FROM cc_suspended_grants WHERE user_id=?').run(id);onlineIPs.forget(id);store.audit('总控删除用户',{id});return{ok:true};});}
 function deletedUsage(){return db.prepare('SELECT COALESCE(SUM(d.up),0) up,COALESCE(SUM(d.down),0) down FROM cc_days d JOIN cc_users u ON u.id=d.user_id WHERE u.deleted IS NOT NULL AND substr(d.day,1,7)=?').get(period(now()));}
 store.transaction(()=>{installChanges(db);clearSyncState(db);});
 const refreshQuotas=quotaIndex(store,trafficQuota);
 // During a burst of full snapshots only, share decryption of identical
 // ciphertext within this controller. Grants, quotas and enabled flags are
 // always queried anew. Never expose a shared mutable object to callers.
 let batch;
 function decodeCredentials(ciphertext,bulk){
  if(!bulk)return JSON.parse(store.unseal(ciphertext));
  const at=performance.now();
  if(!batch||at>=batch.expires){
   batch?.values.clear();
   const current=batch={expires:at+3000,values:new Map()};
   setTimeout(()=>{current.values.clear();if(batch===current)batch=null;},3000).unref();
  }
  let value=batch.values.get(ciphertext);
  if(!value){
   value=JSON.parse(store.unseal(ciphertext));
   if(batch.values.size<5000)batch.values.set(ciphertext,value);
  }
  return {...value};
 }
 function commandLines(id,delta,paused,exitPaused){
  const lines=new Map();
  if(paused)return lines;
  function assign(user,stream){
   let current=lines.get(user);
   if(!current){current=[];lines.set(user,current);}
   current.push(stream);
  }
  if(delta){
   // A small edit should only seek the changed users in cc_grants_node_user.
   const rows=prepared(`SELECT user_id,stream FROM cc_grants
    WHERE node_id=? AND user_id IN (SELECT value FROM json_each(?)) AND enabled=1
    ORDER BY user_id,stream`).iterate(id,delta);
   for(const row of rows)if(!exitPaused||!row.stream.endsWith('.att'))assign(row.user_id,row.stream);
  }else{
   // Full snapshots use the covering (node,stream,enabled,user) index. Return
   // one list per stream instead of sorting and crossing JS once per grant.
   // Ordering streams here preserves the exact per-user wire order.
   const groups=prepared(`SELECT stream,json_group_array(user_id) AS ids FROM cc_grants
    WHERE node_id=? AND enabled=1 GROUP BY stream ORDER BY stream`).iterate(id);
   for(const row of groups){
    if(exitPaused&&row.stream.endsWith('.att'))continue;
    for(const user of JSON.parse(row.ids))assign(user,row.stream);
   }
  }
  return lines;
 }
 function command(id,received,baseHash){
  refreshQuotas();
  const n=node(id),controllerId=store.get('identity');
  if(received>0&&received===n.revision)return {unchanged:true,nodeId:id,controllerId,revision:received};
  const controls=store.get('next-service-controls')||{},paused=controls[id]?.desiredPaused;
  const exitPaused=controls[store.get('next-job-'+id)?.exitNodeId]?.desiredPaused;
  const scope='live-v1:'+JSON.stringify([!!paused,!!exitPaused,n.removed,controllerId]);
  const delta=received>0&&typeof baseHash==='string'&&baseHash.length<=128?changedUsers(db,id,received,scope):null;
  const keys=delta?JSON.stringify(delta):null,lines=commandLines(id,keys,paused,exitPaused);
  const args=delta?[id,keys]:[id];
  const filter=delta?' AND user_id IN (SELECT value FROM json_each(?))':'';
  const bulk=received!==undefined&&!delta&&lines.size>=1000;
  // Include historical assignments even after the last active grant is
  // removed: the agent needs the empty line list to revoke that user.
  const rows=prepared(`SELECT u.id,u.name,u.credentials,u.enabled,u.quota,u.deleted,u.expires,q.used,p.threshold,p.action
    FROM cc_users u LEFT JOIN cc_quota_index q ON q.id=u.id LEFT JOIN cc_ip_policy p ON p.user_id=u.id
    WHERE u.id IN (SELECT DISTINCT user_id FROM cc_grants WHERE node_id=?${filter})
    ${received!==undefined?'AND u.deleted IS NULL':''} ORDER BY u.id`).all(...args);
  const users=rows.map(u=>({
   id:u.id,name:u.name,enabled:!paused&&n.removed===null&&!u.deleted&&!!u.enabled&&(u.quota===null||u.used!==null&&u.used<u.quota),
   expires:u.expires,onlineIpPolicy:{threshold:u.threshold??0,action:u.action??'notify'},
   credentials:decodeCredentials(u.credentials,bulk),lines:u.deleted?[]:(lines.get(u.id)||[])
  }));
  const onlineIpInternal=prepared('SELECT snapshot FROM cc_nodes WHERE removed IS NULL').all()
   .flatMap(r=>{const s=JSON.parse(r.snapshot);return s.publicIPv4?[s.publicIPv4]:[]}).concat(store.get('online-ip-server-addresses')||[]);
  return{...(received!==undefined?{syncScope:scope,...(delta?{changed:delta}:{})}:{}),controllerId,nodeId:id,revision:n.revision,offlinePolicy:'keep-last',onlineIpInternal,users};
 }
 function portChange(id,bearer,input){
  const n=authorizeReport(id,bearer);if(n.removed!==null)throw new HttpError(401,'服务器上报验证失败');
  const snapshot=JSON.parse(n.snapshot);if(!snapshot.lines.some(l=>l.id===input.stream))throw new HttpError(409,'线路不存在');
  return receivePortChange(store,id,input,{getPort:stream=>snapshot.lines.find(l=>l.id===stream).port,setPort:(stream,port)=>{snapshot.lines.find(l=>l.id===stream).port=port;db.prepare('UPDATE cc_nodes SET snapshot=? WHERE id=?').run(JSON.stringify(snapshot),id);}});
 }
 function reportCommand(id,input){
  if(input.configSync!==1)return command(id);
  // Old snapshots included disabled tombstones. Changing that representation
  // requires a higher revision, even if the agent just lost its local base.
  const prior=prepared('SELECT scope FROM cc_config_base WHERE node=?').get(id);
  if(!prior?.scope.startsWith('live-v1:')&&prepared('SELECT 1 FROM cc_grants g JOIN cc_users u ON u.id=g.user_id WHERE g.node_id=? AND u.deleted IS NOT NULL LIMIT 1').get(id)){
   prepared('UPDATE cc_nodes SET revision=revision+1 WHERE id=?').run(id);
  }
  return command(id,input.receivedRevision??0,input.baseHash);
 }
 function report(id,bearer,input){
  const n=authorizeReport(id,bearer);
  if(!input||!Number.isSafeInteger(input.sequence)||input.sequence<1||!Array.isArray(input.counters)||input.counters.length>10000||!Array.isArray(input.presence)||input.presence.length>10000)throw new HttpError(400,'上报数据格式不正确');
  const sampledAt=input.sampledAt??now();if(!Number.isSafeInteger(sampledAt)||sampledAt<0||sampledAt>now()+60000)throw new HttpError(400,'采样时间不正确');
  const sampleObservedAt=Math.min(sampledAt,now());const hash=digest(JSON.stringify(input));if(input.sequence<=n.sequence){if(input.sequence===n.sequence&&hash!==n.report_digest)throw new HttpError(409,'同一上报序号不能对应不同内容');return{ack:n.sequence,command:reportCommand(id,input)};}
  integer(input.appliedRevision,'已应用版本');if(input.appliedRevision>n.revision)throw new HttpError(409,'已应用版本超过总控下发版本');
  const snapshot=checkedSnapshot(input.snapshot);const priorSnapshot=JSON.parse(n.snapshot);snapshot.lines=snapshot.lines.map(line=>{const old=priorSnapshot.lines.find(x=>x.id===line.id);if(servicePaused(id,line)&&line.state==='stopped'&&old?.state!=='stopped')return{...line,state:'unavailable',observedAt:sampleObservedAt};const observedAt=Math.min(old?.observedAt??priorSnapshot.observedAt??n.contact??n.created,n.contact??n.created);if(line.state==='unknown'&&old&&Number.isFinite(observedAt)&&now()>=observedAt&&now()-observedAt<120000)return{...line,state:old.state,observedAt};return{...line,observedAt:sampleObservedAt};});for(const line of snapshot.lines)line.port=reportedPort(store,id,line.id,line.port);if(snapshot.nodeId!==id||snapshot.role!==n.role)throw new HttpError(409,'服务器身份发生变化');
  input={...input,counters:input.counters.map(c=>({...c}))};
  const countersSeen=new Set(),presenceSeen=new Set();
  for(const c of input.counters){c.day??=usageDay(now());if(typeof c.day!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(c.day)||!Number.isFinite(Date.parse(c.day+'T00:00:00+08:00'))||usageDay(Date.parse(c.day+'T00:00:00+08:00'))!==c.day||c.day>usageDay(now()))throw new HttpError(400,'流量日期不正确');}
  for(const c of input.counters){if(!identifier(c?.userId)||!lineIds.includes(c?.stream)||!identifier(c?.epoch)||countersSeen.has(c.userId+':'+c.stream+':'+c.epoch+':'+c.day)||!prepared('SELECT 1 FROM cc_grants WHERE node_id=? AND user_id=? AND stream=?').get(id,c.userId,c.stream))throw new HttpError(400,'流量记录不属于该服务器的已分配用户');countersSeen.add(c.userId+':'+c.stream+':'+c.epoch+':'+c.day);integer(c.up,'上传流量');integer(c.down,'下载流量');}
  for(const p of input.presence){if(!identifier(p?.userId)||presenceSeen.has(p.userId)||!prepared('SELECT 1 FROM cc_grants WHERE node_id=? AND user_id=?').get(id,p.userId)||typeof p.online!=='boolean'||![p.up,p.down].every(v=>Number.isFinite(v)&&v>=0&&v<=1e12))throw new HttpError(400,'在线数据格式不正确');presenceSeen.add(p.userId);}
  if(store.get('cc-user-perspective')){
   const elapsed=sampleObservedAt-(priorSnapshot.observedAt??sampleObservedAt),rates=new Map();
   if(elapsed>0&&elapsed<=20000)for(const c of input.counters){const old=prepared('SELECT up,down FROM cc_counters WHERE node_id=? AND user_id=? AND stream=? AND epoch=?').get(id,c.userId,c.stream,c.epoch+':'+c.day);if(!old||c.up<old.up||c.down<old.down)continue;const delta=userDelta(c.stream,c.up-old.up,c.down-old.down),r=rates.get(c.userId)||{up:0,down:0};r.up+=delta.up*1000/elapsed;r.down+=delta.down*1000/elapsed;rates.set(c.userId,r);}
   input.presence=input.presence.map(p=>userPresence(p,snapshot.lines,rates.get(p.userId)||{up:0,down:0}));
  }
  return store.transaction(()=>{
   const active=input.presence.filter(p=>p.online||p.up||p.down);
   const at=now(),day=usageDay(at),before=new Map(active.map(p=>[p.userId,presence(p.userId)]));
   for(const c of input.counters){const prior=prepared('SELECT up,down FROM cc_counters WHERE node_id=? AND user_id=? AND stream=? AND epoch=?').get(id,c.userId,c.stream,c.epoch+':'+c.day)||{up:0,down:0};if(c.up<prior.up||c.down<prior.down)throw new HttpError(409,'同一计数周期的流量不能倒退');const delta=store.get('cc-user-perspective')?userDelta(c.stream,c.up-prior.up,c.down-prior.down):{up:c.up-prior.up,down:c.down-prior.down},up=delta.up,down=delta.down,current=prepared('SELECT COALESCE(SUM(up),0) up,COALESCE(SUM(down),0) down FROM cc_days WHERE user_id=? AND substr(day,1,7)=?').get(c.userId,c.day.slice(0,7));if(![current.up+up,current.down+down,current.up+up+current.down+down].every(Number.isSafeInteger))throw new HttpError(400,'流量超出精确计数范围');prepared('INSERT INTO cc_counters VALUES(?,?,?,?,?,?) ON CONFLICT(node_id,user_id,stream,epoch) DO UPDATE SET up=excluded.up,down=excluded.down').run(id,c.userId,c.stream,c.epoch+':'+c.day,c.up,c.down);prepared('INSERT INTO cc_days VALUES(?,?,?,?,0) ON CONFLICT(user_id,day) DO UPDATE SET up=up+excluded.up,down=down+excluded.down').run(c.userId,c.day,up,down);}
   prepared('UPDATE cc_nodes SET snapshot=?,applied=?,contact=?,sequence=?,report_digest=? WHERE id=?').run(JSON.stringify({...snapshot,serverName:n.name,observedAt:sampleObservedAt}),input.appliedRevision,at,input.sequence,hash,id);
   let changed=0;const permissionLines=[...snapshot.lines,...priorSnapshot.lines.filter(old=>!snapshot.lines.some(line=>line.id===old.id)).map(old=>({...old,state:'stopped'}))];for(const line of permissionLines){
    if(line.state==='stopped'){
     prepared('INSERT OR IGNORE INTO cc_suspended_grants SELECT user_id,node_id,stream FROM cc_grants WHERE node_id=? AND stream=? AND enabled=1').run(id,line.id);
     changed+=prepared('UPDATE cc_grants SET enabled=0 WHERE node_id=? AND stream=? AND enabled=1').run(id,line.id).changes;
    }else if(line.state==='available'&&!servicePaused(id,line)){
     changed+=prepared('UPDATE cc_grants SET enabled=1 WHERE node_id=? AND stream=? AND enabled=0 AND EXISTS(SELECT 1 FROM cc_suspended_grants s JOIN cc_users u ON u.id=s.user_id WHERE s.user_id=cc_grants.user_id AND s.node_id=cc_grants.node_id AND s.stream=cc_grants.stream AND u.deleted IS NULL)').run(id,line.id).changes;
     prepared('DELETE FROM cc_suspended_grants WHERE node_id=? AND stream=?').run(id,line.id);
    }
   }if(changed)prepared('UPDATE cc_nodes SET revision=revision+1 WHERE id=?').run(id);
   prepared('UPDATE cc_presence SET online=0,up=0,down=0 WHERE node_id=? AND (online<>0 OR up<>0 OR down<>0)').run(id);
   for(const p of active){const old=prepared('SELECT last_seen FROM cc_presence WHERE node_id=? AND user_id=?').get(id,p.userId);prepared('INSERT INTO cc_presence VALUES(?,?,?,?,?,?,?) ON CONFLICT(node_id,user_id) DO UPDATE SET at=excluded.at,online=excluded.online,up=excluded.up,down=excluded.down,last_seen=excluded.last_seen').run(id,p.userId,sampleObservedAt,Number(p.online),p.up,p.down,p.online?Math.max(old?.last_seen||0,sampleObservedAt):old?.last_seen??null);
    if(p.online)prepared('INSERT INTO cc_last_seen VALUES(?,?) ON CONFLICT(user_id) DO UPDATE SET at=MAX(at,excluded.at)').run(p.userId,sampleObservedAt);
    // One aggregate interval per user, even if multiple nodes report simultaneously.
    const key='cc-online-'+p.userId,last=store.get(key);if(presence(p.userId).online&&at>=sampleObservedAt&&at-sampleObservedAt<15000&&before.get(p.userId)?.online&&last!==undefined){const elapsed=Math.max(0,Math.min(15000,at-last,at-Date.parse(day+'T00:00:00+08:00')));prepared('INSERT INTO cc_days VALUES(?,?,0,0,?) ON CONFLICT(user_id,day) DO UPDATE SET online_ms=online_ms+excluded.online_ms').run(p.userId,day,elapsed);}if(at>=sampleObservedAt&&at-sampleObservedAt<15000)store.set(key,at);
   }
   const previous=onlineIPs.accept(id,input);onlineIPs.renew(id,input.onlineIpLeases||[],input.sampledAt??now());onlineIPs.alertNode(id,previous);
   const totals=prepared('SELECT COALESCE(SUM(p.up),0) up,COALESCE(SUM(p.down),0) down FROM cc_presence p JOIN cc_nodes n ON n.id=p.node_id JOIN cc_users u ON u.id=p.user_id WHERE u.deleted IS NULL AND n.removed IS NULL AND n.contact>? AND p.at<=? AND p.at>?').get(at-20000,at,at-15000);prepared('INSERT INTO cc_history VALUES(?,?,?) ON CONFLICT(at) DO UPDATE SET up=excluded.up,down=excluded.down').run(Math.floor(at/5000)*5000,totals.up,totals.down);prepared('DELETE FROM cc_history WHERE at<?').run(at-86400000);
   return{ack:input.sequence,command:reportCommand(id,input)};
  });
 }

 function resetSubscription(id){return store.transaction(()=>{account(id);db.prepare('UPDATE cc_users SET subscription=? WHERE id=?').run(digest(token()),id);onlineIPs.forget(id);store.audit('重置用户订阅链接',{id});return{ok:true};});}
 function subscription(id){const u=account(id);return{id:u.id,token:u.subscription};}
 function setSubscriptionAccess(id,input){account(id);return store.transaction(()=>subscriptionAccess.set(id,input));}
 function resolveSubscription(raw,{consume=false,allow=()=>true,hwid}={}){const u=db.prepare('SELECT * FROM cc_users WHERE subscription=? AND deleted IS NULL').get(raw);if(!u||!subscriptionAccess.view(u.id).open)return null;const result=buildSubscription(u);if(!consume)return result;const permission=subscriptionAccess.claim(u.id,allow);if(permission?.accepted&&u.enabled)onlineIPs.hint(u.id,hwid);return !permission?null:permission.rateLimited?permission:result;}
 function buildSubscription(u){const used=usage(u.id).quota;if(!u.enabled)return{quotaLimited:u.quota!==null,body:'',title:store.get('cc-settings')?.subscriptionTitle||store.get('settings').serverName,userinfo:`upload=${used.up}; download=${used.down}; total=${u.quota??0}${u.expires!==null?'; expire='+Math.floor(u.expires/1000):''}`};const credentials=JSON.parse(store.unseal(u.credentials)),links=[],blockedReason=u.expires!==null&&u.expires<=now()?'已到期':u.quota!==null&&used.used>=u.quota?'流量已用完':null;
  for(const g of ordered(grants(u.id),nodes().flatMap(n=>n.lines.map(l=>n.id+':'+l.id)),g=>g.nodeId+':'+g.stream)){const n=node(g.nodeId),line=JSON.parse(n.snapshot).lines.find(x=>x.id===g.stream);if(!line||n.removed!==null)continue;if(line.state==='stopped')continue;const available=now()>=(n.contact??n.created)&&now()-(n.contact??n.created)<120000&&presentLine(n.id,line).state==='available',name=presentLine(n.id,line).name+(blockedReason?' | '+blockedReason:available?'':' | 当前不可用');if(g.stream.startsWith('hy2'))links.push(`hysteria2://${encodeURIComponent(u.id+':'+credentials.hy2)}@${line.host}:${line.port}/?sni=${line.host}&insecure=0#${encodeURIComponent(name)}`);else if(g.stream.startsWith('trojan'))links.push(`trojan://${encodeURIComponent(credentials.trojan)}@${line.host}:${line.port}?security=tls&type=tcp&sni=${encodeURIComponent(line.host)}&allowInsecure=0#${encodeURIComponent(name)}`);else links.push('vmess://'+Buffer.from(JSON.stringify({v:'2',ps:name,add:line.host,port:String(line.port),id:credentials.vmess,aid:'0',scy:'auto',net:'tcp',type:'none',host:'',path:'',tls:''})).toString('base64'));}
  return{quotaLimited:u.quota!==null,body:Buffer.from(links.join('\n')).toString('base64'),title:store.get('cc-settings')?.subscriptionTitle||store.get('settings').serverName,userinfo:`upload=${used.up}; download=${used.down}; total=${u.quota??0}${u.expires!==null?'; expire='+Math.floor(u.expires/1000):''}`};
 }
 function removeNode(id){node(id);return store.transaction(()=>{clearSyncState(db,id);const awaiting=store.get('cc-awaiting-enrollment')||{};delete awaiting[id];store.set('cc-awaiting-enrollment',awaiting);db.prepare('UPDATE cc_nodes SET removed=?,name=?,revision=revision+1 WHERE id=?').run(now(),'removed-'+id,id);db.prepare('UPDATE cc_grants SET enabled=0 WHERE node_id=?').run(id);db.prepare('DELETE FROM cc_suspended_grants WHERE node_id=?').run(id);store.audit('从总控移除服务器',{id});return{ok:true};});}
 function renameLine(nodeId,id,name){const n=node(nodeId);if(n.removed!==null||!JSON.parse(n.snapshot).lines.some(l=>l.id===id))throw new HttpError(404,'线路不存在');name=text(name,'线路名称',{max:64});store.set('cc-line-names',{...store.get('cc-line-names'),[nodeId+':'+id]:name});store.audit('修改总控线路名称',{nodeId,id});return{ok:true};}
 function renameLines(lines){
  if(!Array.isArray(lines)||!lines.length||lines.length>4000)throw new HttpError(400,'线路名称列表不正确');
  const checked=[],seen=new Set();for(const line of lines){const key=line?.nodeId+':'+line?.id;if(seen.has(key)||!identifier(line?.nodeId)||!lineIds.includes(line?.id))throw new HttpError(400,'线路列表重复或格式错误');seen.add(key);const n=node(line.nodeId);if(n.removed!==null||!JSON.parse(n.snapshot).lines.some(l=>l.id===line.id))throw new HttpError(409,'线路列表已变化，请刷新后重试');checked.push([key,text(line.name,'线路名称',{max:64})]);}
  return store.transaction(()=>{store.set('cc-line-names',{...store.get('cc-line-names'),...Object.fromEntries(checked)});store.audit('批量修改总控线路名称',{count:checked.length});return{ok:true,count:checked.length};});
 }
 function history(range='5m'){const ms=({'5m':300000,'1h':3600000,'24h':86400000})[range];if(!ms)throw new HttpError(400,'请选择有效时间范围');const to=now(),from=to-ms,rows=db.prepare('SELECT * FROM cc_history WHERE at>=? AND at<=? ORDER BY at').all(from,to),step=Math.ceil(rows.length/150)||1,points=[];for(let i=0;i<rows.length;i+=step){const part=rows.slice(i,i+step);points.push({at:part.at(-1).at,up:part.reduce((s,p)=>s+p.up,0)/part.length,down:part.reduce((s,p)=>s+p.down,0)/part.length});}return{from,to,points};}
 function saveOrder(input){const list=nodes();if(input.lineOrders!==undefined){
  const order=checkedOrder(input.order,list.map(n=>n.id)),groups=list.filter(n=>n.lines.length),values=input.lineOrders;
  if(!values||typeof values!=='object'||Array.isArray(values))throw new HttpError(409,'线路列表已变化，请刷新后重新排序');
  checkedOrder(Object.keys(values),groups.map(n=>n.id));const lines={...store.get('cc-line-order')};for(const n of groups)lines[n.id]=checkedOrder(values[n.id],n.lines.map(l=>l.id));
  store.transaction(()=>{store.set('cc-node-order',order);store.set('cc-line-order',lines);store.audit('调整总控线路显示与订阅顺序');});return{ok:true};
 }if(input.nodeId){const n=list.find(n=>n.id===input.nodeId);if(!n)throw new HttpError(409,'服务器已变化');store.set('cc-line-order',{...store.get('cc-line-order'),[n.id]:checkedOrder(input.order,n.lines.map(l=>l.id))});}else store.set('cc-node-order',checkedOrder(input.order,list.map(n=>n.id)));store.audit('调整总控线路显示与订阅顺序');return{ok:true};}
 return{onlineIPs,user,refreshQuotas,authorizeReport,renameNode,saveOrder,enrollmentPlan,removeNode,history,renameLine,renameLines,nodes,addNode,users,saveUser,deleteUser,setSubscriptionAccess,resetSubscription,deletedUsage,command,report,portChange,subscription,resolveSubscription,usage,nodeTarget:id=>{const value=JSON.parse(store.unseal(node(id).target));if(!value)throw new HttpError(409,'该服务器尚未重新接入');return value;}};
}
