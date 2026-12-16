import {createSourceObserver} from './source-observer.mjs';
import {statementCache} from '../../../src/statements.mjs';
import{randomUUID}from'node:crypto';
import{checkedIPPolicy,checkedIPSnapshots,publicSourceIP}from'../../../src/online-ip.mjs';
import{enqueueEvent}from'../../../src/bark.mjs';
import{HttpError}from'../../../src/validation.mjs';

export function createOnlineIPMonitor(store){
 const db=store.db,prepared=statementCache(db),now=store.clock;store.transaction(()=>db.exec(`CREATE TABLE IF NOT EXISTS cc_ip_policy(user_id TEXT PRIMARY KEY,threshold INTEGER NOT NULL DEFAULT 0,action TEXT NOT NULL DEFAULT 'notify');CREATE TABLE IF NOT EXISTS cc_ip_samples(node_id TEXT PRIMARY KEY,at INTEGER NOT NULL,snapshot TEXT NOT NULL);CREATE TABLE IF NOT EXISTS cc_ip_leases(user_id TEXT NOT NULL,ip TEXT NOT NULL,node_id TEXT NOT NULL,connection TEXT NOT NULL,expires INTEGER NOT NULL,updated INTEGER NOT NULL,PRIMARY KEY(user_id,node_id,connection));CREATE TABLE IF NOT EXISTS cc_ip_alerts(user_id TEXT PRIMARY KEY,round TEXT NOT NULL,highest INTEGER NOT NULL DEFAULT 0,below_since INTEGER);`));
 db.exec('CREATE INDEX IF NOT EXISTS cc_grants_node_user ON cc_grants(node_id,user_id,stream);CREATE INDEX IF NOT EXISTS cc_ip_leases_node ON cc_ip_leases(node_id,connection);CREATE INDEX IF NOT EXISTS cc_ip_leases_expires ON cc_ip_leases(expires)');
 if(!prepared('PRAGMA table_info(cc_ip_leases)').all().some(c=>c.name==='updated'))db.exec('ALTER TABLE cc_ip_leases ADD COLUMN updated INTEGER NOT NULL DEFAULT 0');
 db.exec(`CREATE TABLE IF NOT EXISTS cc_ip_released(
  node_id TEXT NOT NULL,user_id TEXT NOT NULL,ip TEXT NOT NULL,at INTEGER NOT NULL,expires INTEGER NOT NULL,
  PRIMARY KEY(node_id,user_id,ip));
  CREATE INDEX IF NOT EXISTS cc_ip_released_expiry ON cc_ip_released(expires)`);
 // One start per distinct public source across nodes. Store the two preceding
 // starts so the third appearance within one minute counts immediately.
 db.exec(`CREATE TABLE IF NOT EXISTS cc_ip_trials(
  user_id TEXT NOT NULL,ip TEXT NOT NULL,started INTEGER NOT NULL,previous INTEGER,
  eligible INTEGER NOT NULL,PRIMARY KEY(user_id,ip));
  CREATE INDEX IF NOT EXISTS cc_ip_trials_age ON cc_ip_trials(started)`);
 const observer=createSourceObserver(now);
 function begin(id,ip,at){
  const old=prepared('SELECT started,previous FROM cc_ip_trials WHERE user_id=? AND ip=?').get(id,ip);
  const recent=t=>t!=null&&at>=t&&at-t<60000;
  const eligible=recent(old?.previous)?at:at+15000;
  prepared('INSERT OR REPLACE INTO cc_ip_trials VALUES(?,?,?,?,?)').run(id,ip,at,recent(old?.started)?old.started:null,eligible);
 }
 function classify(id,value){
  const at=now(),live=new Map(value.ips.map(s=>[s.ip,s.sampledAt]));
  const leases=prepared('SELECT ip,updated FROM cc_ip_leases WHERE user_id=? AND expires>?').all(id,at);
  for(const r of leases)live.set(r.ip,Math.max(live.get(r.ip)??0,Math.min(r.updated,at)));
  const trials=prepared('SELECT ip,eligible,rowid AS seq FROM cc_ip_trials WHERE user_id=? ORDER BY rowid').all(id);
  const started=new Map(trials.map(r=>[r.ip,r]));
  const ranked=[];
  for(const [ip,last] of live){
   const row=started.get(ip);
   const due=row?.eligible??observer.eligibleAt(id,ip);
   if(last>=due)ranked.push({ip,due,seq:row?.seq??0});
  }
  ranked.sort((a,b)=>a.due-b.due||a.seq-b.seq);
  const excess=new Set(value.action==='block'&&value.threshold&&value.state==='known'?ranked.slice(value.threshold).map(r=>r.ip):[]);
  return {count:value.state==='known'?ranked.length:null,excess};
 }
 function denied(nodeId,leases){
  if(!Array.isArray(leases)||leases.length>10000)return [];
  const byUser=new Map(),read=batch(),blocked=[];
  for(const l of leases){
   if(!l||typeof l.userId!=='string'||typeof l.connection!=='string'||l.connection.length>128||!publicSourceIP(l.ip))continue;
   if(!byUser.has(l.userId))byUser.set(l.userId,classify(l.userId,read(l.userId)).excess);
   if(byUser.get(l.userId).has(l.ip)&&prepared('SELECT 1 FROM cc_ip_leases WHERE node_id=? AND user_id=? AND connection=? AND ip=? AND expires>?').get(nodeId,l.userId,l.connection,l.ip,now()))blocked.push(l.connection);
   if(blocked.length>=500)break;
  }
  return blocked;
 }
 function display(id,value){
  const counted=value.threshold?classify(id,value).count:value.count;
  return {...value,counted};
 }
 const policy=id=>{const r=prepared('SELECT threshold,action FROM cc_ip_policy WHERE user_id=?').get(id);return r||{threshold:0,action:'notify'};};
 function save(id,input,{touch=true}={}){const p=checkedIPPolicy(input),old=policy(id);if(touch&&p.action==='block'&&p.threshold>0){const pending=prepared('SELECT DISTINCT n.id,n.name FROM cc_grants g JOIN cc_nodes n ON n.id=g.node_id WHERE g.user_id=? AND g.enabled=1 AND n.removed IS NULL').all(id).filter(n=>store.get('next-info-'+n.id)?.onlineIp?.gateway!==true);if(pending.length)throw new HttpError(409,'这些服务器尚未准备好在线IP阻断，请先更新或等待同步：'+pending.map(n=>n.name).join('、'));}if(old.threshold===p.threshold&&old.action===p.action)return p;if(touch)prepared('UPDATE cc_nodes SET revision=revision+1 WHERE id IN (SELECT node_id FROM cc_grants WHERE user_id=?)').run(id);prepared('INSERT INTO cc_ip_policy VALUES(?,?,?) ON CONFLICT(user_id) DO UPDATE SET threshold=excluded.threshold,action=excluded.action').run(id,p.threshold,p.action);prepared('DELETE FROM cc_ip_alerts WHERE user_id=?').run(id);store.audit('设置在线IP监控',{id,...p});if(touch)alert(id);return p;}
 function accept(nodeId,report){if(report.onlineIps===undefined)return;const observed=report.onlineIps.at??report.sampledAt??now();if(!Number.isSafeInteger(observed)||observed<0||observed>now()+60000)throw new HttpError(400,'在线IP采样时间不正确');const previous=candidates(nodeId);const allowed=prepared('SELECT 1 FROM cc_grants WHERE node_id=? AND user_id=? AND stream=?');
  const at=Math.min(observed,report.sampledAt??now(),now()),snapshot=checkedIPSnapshots(report.onlineIps,{at,allowed:(userId,stream)=>!!allowed.get(nodeId,userId,stream)});const internal=new Set(store.get('online-ip-server-addresses')||[]);for(const l of snapshot.lines)for(const u of l.users)u.ips=u.ips.filter(p=>!internal.has(p.ip));prepared('INSERT INTO cc_ip_samples VALUES(?,?,?) ON CONFLICT(node_id) DO UPDATE SET at=excluded.at,snapshot=excluded.snapshot WHERE excluded.at>=cc_ip_samples.at').run(nodeId,at,store.seal(JSON.stringify(snapshot)));if(now()-at<=15000)prepared('UPDATE cc_nodes SET contact=MAX(COALESCE(contact,0),?) WHERE id=? AND removed IS NULL').run(now(),nodeId);return previous;}
 // Never share decrypted samples or permissions across requests.
 function batch(){
  const nodes=new Map(),gateways=new Map();
  const at=now();
  let proxy;
  const hasProxy=!!prepared("SELECT 1 FROM sqlite_master WHERE type='table' AND name='cc_proxy'").get();
  function load(g){
   if(!nodes.has(g.node_id)){
    const row=prepared('SELECT snapshot FROM cc_ip_samples WHERE node_id=?').get(g.node_id);
    const sample=row?JSON.parse(store.unseal(row.snapshot)):null;
    const parts=new Map(sample?.lines.map(l=>[l.stream,{...l,users:new Map(l.users.map(u=>[u.userId,u]))}]));
    const released=new Set();
    if(sample){
     const rows=prepared('SELECT user_id,ip FROM cc_ip_released WHERE node_id=? AND at>=? AND expires>?').all(g.node_id,sample.at,now());
     for(const r of rows)released.add(r.user_id+'|'+r.ip);
    }
    const meta=prepared('SELECT snapshot,contact,removed FROM cc_nodes WHERE id=?').get(g.node_id);
    const states=new Map(JSON.parse(meta.snapshot).lines.map(l=>[l.id,l.state]));
    nodes.set(g.node_id,{states,removed:meta.removed!==null,contact:meta.contact,sample,parts,released});
   }
   return nodes.get(g.node_id);
  }
  function gateway(g){
   if(!gateways.has(g.node_id))gateways.set(g.node_id,store.get('next-info-'+g.node_id)?.onlineIp?.gateway===true);
   return gateways.get(g.node_id);
  }
  return function read(id){
  const p=policy(id),grants=prepared('SELECT g.node_id,g.stream FROM cc_grants g WHERE g.user_id=? AND g.enabled=1').all(id).filter(g=>!load(g).removed),ips=new Map();let complete=true,observed=false,provenOnline=false;
  for(const g of grants){const {states,contact,sample,parts,released}=load(g);if(states.get(g.stream)==='stopped')continue;if(sample)observed=true;
   const part=parts.get(g.stream);if(!sample||!part||contact===null||at<sample.at||at-sample.at>15000||at-contact>20000){complete=false;continue;}
   const user=part.users.get(id);if(user?.online===true)provenOnline=true;if(!(user?.complete??(!user&&part.onlineComplete===true?true:part.complete))){complete=false;continue;}
   for(const source of user?.ips||[]){if(released.size&&released.has(id+'|'+source.ip))continue;const entry=ips.get(source.ip)||{ip:source.ip,seen:source.seen,lines:[]};entry.sampledAt=Math.max(entry.sampledAt??0,sample.at);entry.seen=Math.max(entry.seen,source.seen);entry.lines.push({nodeId:g.node_id,stream:g.stream});ips.set(source.ip,entry);}
  }
  if(hasProxy&&prepared('SELECT 1 FROM cc_proxy WHERE user_id=? AND enabled=1').get(id)){if(proxy===undefined)proxy=proxySnapshot();const sample=proxy;if(sample)observed=true;if(!sample||!sample.complete||now()<sample.at||now()-sample.at>15000)complete=false;else for(const source of sample.sources.filter(r=>r.userId===id)){const entry=ips.get(source.ip)||{ip:source.ip,seen:source.seen,lines:[]};entry.sampledAt=Math.max(entry.sampledAt??0,sample.at);entry.seen=Math.max(entry.seen,source.seen);if(!entry.lines.some(l=>l.nodeId===source.nodeId&&l.stream===source.stream))entry.lines.push({nodeId:source.nodeId,stream:source.stream});ips.set(source.ip,entry);}}
  return{...p,enforcing:p.action==='block'&&p.threshold>0&&grants.every(gateway),observed,state:complete?'known':'unknown',count:complete?ips.size:null,online:provenOnline||ips.size>0?true:complete?false:null,ips:[...ips.values()].sort((a,b)=>a.ip.localeCompare(b.ip))};
 }
 }
 function view(id){return batch()(id);}
 function candidates(nodeId,confirmed){
  const ids=new Set(),at=now();
  // A fresh positive on one authorized, running line is sufficient for the
  // overview's online flag. Full IP counts still require all line snapshots.
  const granted=confirmed&&prepared('SELECT 1 FROM cc_grants WHERE node_id=? AND stream=? AND user_id=? AND enabled=1');
  const rows=nodeId?prepared('SELECT node_id,snapshot FROM cc_ip_samples WHERE node_id=?').iterate(nodeId):prepared('SELECT node_id,snapshot FROM cc_ip_samples').iterate();
  for(const row of rows){
   const data=JSON.parse(store.unseal(row.snapshot));
   const meta=confirmed&&data.lines&&prepared('SELECT snapshot FROM cc_nodes WHERE id=? AND removed IS NULL AND contact>=?').get(row.node_id,at-20000);
   const live=meta&&data.at<=at&&at-data.at<=15000?new Set(JSON.parse(meta.snapshot).lines.filter(l=>l.state!=='stopped').map(l=>l.id)):null;
   for(const line of data.lines||[])for(const u of line.users){
    if(u.online||u.ips?.length)ids.add(u.userId);
    if(u.online===true&&live?.has(line.stream)&&!confirmed.has(u.userId)&&granted.get(row.node_id,line.stream,u.userId))confirmed.add(u.userId);
   }
   for(const u of data.sources||[])ids.add(u.userId);
  }
  return ids;
 }
 function alertNode(nodeId,previous){
  // Include disappearing sources while their trials or alert rounds are open.
  const ids=candidates(nodeId),read=batch();
  for(const id of previous||[])ids.add(id);
  for(const row of prepared('SELECT user_id FROM cc_ip_alerts UNION SELECT user_id FROM cc_ip_leases WHERE node_id=? AND expires>?').iterate(nodeId,now()))ids.add(row.user_id);
  const granted=prepared('SELECT 1 FROM cc_grants g JOIN cc_ip_policy p ON p.user_id=g.user_id JOIN cc_users u ON u.id=g.user_id WHERE g.node_id=? AND g.user_id=? AND p.threshold>0 AND u.deleted IS NULL');
  for(const id of ids)if(granted.get(nodeId,id))alert(id,read(id));
 }
 function monitor(){
  const ids=candidates(),read=batch();
  for(const r of prepared('SELECT user_id FROM cc_ip_alerts UNION SELECT user_id FROM cc_ip_trials UNION SELECT user_id FROM cc_ip_leases WHERE expires>?').iterate(now()))ids.add(r.user_id);
  const all=prepared('SELECT id FROM cc_users WHERE deleted IS NULL').all();
  observe(all);
  for(const {id} of all)if(ids.has(id))alert(id,read(id));
 }
 function proxySnapshot(){const row=prepared("SELECT snapshot FROM cc_ip_samples WHERE node_id='@proxy'").get();return row?JSON.parse(store.unseal(row.snapshot)):null;}
 function acceptProxy(sources,complete=true){const at=now();const snapshot={version:1,at,complete,sources:sources.map(r=>({...r,ip:publicSourceIP(r.ip)})).filter(r=>r.ip)};prepared("INSERT INTO cc_ip_samples VALUES('@proxy',?,?) ON CONFLICT(node_id) DO UPDATE SET at=excluded.at,snapshot=excluded.snapshot").run(at,store.seal(JSON.stringify(snapshot)));for(const id of new Set(snapshot.sources.map(r=>r.userId)))alert(id);}
 function nodeConnections(nodeId){const row=prepared('SELECT snapshot FROM cc_ip_samples WHERE node_id=?').get(nodeId);if(!row)return null;const sample=JSON.parse(store.unseal(row.snapshot)),contact=prepared('SELECT contact FROM cc_nodes WHERE id=?').get(nodeId)?.contact,connections=new Map();let complete=now()>=sample.at&&now()-sample.at<=15000&&contact!==null&&now()-contact<=20000;for(const line of sample.lines){if(!line.complete&&!line.onlineComplete)complete=false;for(const user of line.users)if(user.online===true||user.online===undefined&&user.ips.length){const value=connections.get(user.userId)||{userId:user.userId,lines:[]};value.lines.push(line.stream);connections.set(user.userId,value);}}const proxy=proxySnapshot();if(proxy&&proxy.complete&&now()>=proxy.at&&now()-proxy.at<=15000)for(const source of proxy.sources.filter(r=>r.nodeId===nodeId)){const value=connections.get(source.userId)||{userId:source.userId,lines:[]};if(!value.lines.includes(source.stream))value.lines.push(source.stream);connections.set(source.userId,value);}return{complete,connections:[...connections.values()]};}
 function alert(id,value=view(id)){
  const long=observer.sample(id,value);
  if(long){
   const user=prepared('SELECT name FROM cc_users WHERE id=? AND enabled=1 AND deleted IS NULL').get(id);
   if(user)enqueueEvent(store,'user.online-ip',{user:user.name,threshold:value.threshold,current:long,
    body:`用户「${user.name}」有 ${long} 个公网 IP 连续在线至少 2 分钟。请核对是否共享，公网 IP 数量不能代表设备数。`},
    {key:'sustained-ip:'+id,cooldown:1800000});
  }
  if(value.state!=='known'){prepared('UPDATE cc_ip_alerts SET below_since=NULL WHERE user_id=?').run(id);return;}const p=value;if(!p.threshold){prepared('DELETE FROM cc_ip_alerts WHERE user_id=?').run(id);return;}
  const current=classify(id,value).count,old=prepared('SELECT * FROM cc_ip_alerts WHERE user_id=?').get(id);
  if(current<p.threshold){if(old&&old.below_since===null)prepared('UPDATE cc_ip_alerts SET below_since=? WHERE user_id=?').run(now(),id);else if(old&&now()-old.below_since>=60000)prepared('DELETE FROM cc_ip_alerts WHERE user_id=?').run(id);return;}
  const reset=old?.below_since!==null&&old?.below_since!==undefined&&now()-old.below_since>=60000,round=!old||reset?randomUUID():old.round,highest=!old||reset?0:old.highest;
  if(current>highest){const name=prepared('SELECT name FROM cc_users WHERE id=? AND deleted IS NULL').get(id)?.name;if(!name)return;const event=enqueueEvent(store,'user.online-ip',{user:name,threshold:p.threshold,current,body:`用户「${name}」在线IP数量已达到提醒阈值，测速或切换网络也可能触发。提醒阈值：${p.threshold}，当前数量：${current}。${p.action==='block'?'已启用超额 IP 阻断。':'本次未限制用户连接。'}`},{key:'online-ip:'+round+':'+current,cooldown:0});if(event)prepared('INSERT INTO cc_ip_alerts VALUES(?,?,?,NULL) ON CONFLICT(user_id) DO UPDATE SET round=excluded.round,highest=excluded.highest,below_since=NULL').run(id,round,current);}
  else if(old?.below_since!==null)prepared('UPDATE cc_ip_alerts SET below_since=NULL WHERE user_id=?').run(id);
 }
 // Admission is serialized by SQLite across all ingress nodes. Existing IPs do not
 // consume another slot; disconnected leases are released independently of alert debounce.
 function admit({userId,ip,nodeId,connection,release=false,at=now()}){ip=publicSourceIP(ip);if(!ip||typeof connection!=='string'||connection.length>128)return{allowed:true,monitoring:'unknown'};return store.transaction(()=>{
  prepared('DELETE FROM cc_ip_leases WHERE expires<=?').run(now());if(release){
   const lease=prepared('DELETE FROM cc_ip_leases WHERE user_id=? AND node_id=? AND connection=? AND ip=? RETURNING updated').get(userId,nodeId,connection,ip);
   // A confirmed last release supersedes only this node's older snapshots.
   // Other live leases for this address still count independently of this release.
   if(lease&&nodeId!=='@proxy'&&Number.isSafeInteger(at)&&at>=lease.updated&&Math.abs(now()-at)<=15000&&
      !prepared('SELECT 1 FROM cc_ip_leases WHERE user_id=? AND node_id=? AND ip=?').get(userId,nodeId,ip)){
    prepared('DELETE FROM cc_ip_released WHERE expires<=?').run(now());
    prepared('INSERT INTO cc_ip_released VALUES(?,?,?,?,?) ON CONFLICT(node_id,user_id,ip) DO UPDATE SET at=MAX(at,excluded.at),expires=excluded.expires').run(nodeId,userId,ip,Math.min(at,now()),now()+15000);
   }
   return{allowed:true};
  }
  const sample=view(userId);
  const existing=prepared('SELECT 1 FROM cc_ip_leases WHERE user_id=? AND ip=?').get(userId,ip);
  if(!existing)begin(userId,ip,now());
  prepared('DELETE FROM cc_ip_released WHERE node_id=? AND user_id=? AND ip=?').run(nodeId,userId,ip);
  prepared('INSERT INTO cc_ip_leases VALUES(?,?,?,?,?,?) ON CONFLICT(user_id,node_id,connection) DO UPDATE SET ip=excluded.ip,expires=excluded.expires,updated=excluded.updated').run(userId,ip,nodeId,connection,now()+15000,now());
  if(classify(userId,sample).excess.has(ip)){
   prepared('DELETE FROM cc_ip_leases WHERE user_id=? AND node_id=? AND connection=?').run(userId,nodeId,connection);
   return{allowed:false,monitoring:sample.state};
  }
  return{allowed:true,monitoring:sample.state};
 });}
 function renew(nodeId,leases,at){if(!Number.isSafeInteger(at)||!Array.isArray(leases)||leases.length>10000||now()-at>15000||at>now()+60000||leases.some(l=>!l||typeof l.connection!=='string'||l.connection.length>128||typeof l.userId!=='string'||!publicSourceIP(l.ip)))return;const active=new Set(leases.map(l=>l.connection));for(const row of prepared('SELECT connection,updated FROM cc_ip_leases WHERE node_id=?').all(nodeId))if(row.updated<=at&&!active.has(row.connection))prepared('DELETE FROM cc_ip_leases WHERE node_id=? AND connection=?').run(nodeId,row.connection);for(const l of leases)prepared('UPDATE cc_ip_leases SET expires=?,updated=? WHERE node_id=? AND user_id=? AND connection=? AND ip=? AND updated<=?').run(now()+15000,at,nodeId,l.userId,l.connection,publicSourceIP(l.ip),at);}
 function observe(users){
  observer.prune(new Set(users.map(u=>u.id)));
  prepared('DELETE FROM cc_ip_trials WHERE started<=? AND NOT EXISTS(SELECT 1 FROM cc_ip_leases l WHERE l.user_id=cc_ip_trials.user_id AND l.ip=cc_ip_trials.ip AND expires>?)').run(now()-60000,now());
  prepared('DELETE FROM cc_ip_released WHERE expires<=?').run(now());
 }
 function details(id){const value=display(id,view(id));return{...value,observation:{...observer.details(id,value),stable:value.counted}};}
 return{monitor,candidates,observe,display,denied,details,hint:observer.hint,forget:observer.forget,policy,save,batch,alertNode,accept,acceptProxy,nodeConnections,view,alert,admit,renew};
}
