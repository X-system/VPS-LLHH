import {createSourceObserver,IP_TRIAL_MS} from './source-observer.mjs';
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
 // Retain the legacy previous column for existing databases.
 db.exec(`CREATE TABLE IF NOT EXISTS cc_ip_trials(
  user_id TEXT NOT NULL,ip TEXT NOT NULL,started INTEGER NOT NULL,previous INTEGER,
  eligible INTEGER NOT NULL,PRIMARY KEY(user_id,ip));
  CREATE INDEX IF NOT EXISTS cc_ip_trials_age ON cc_ip_trials(started);
  CREATE INDEX IF NOT EXISTS cc_ip_blocking ON cc_ip_policy(user_id) WHERE action='block' AND threshold>0`);
 db.exec(`CREATE TABLE IF NOT EXISTS cc_ip_observations(
  user_id TEXT PRIMARY KEY,at INTEGER NOT NULL,evidence TEXT NOT NULL);
  CREATE INDEX IF NOT EXISTS cc_ip_observations_age ON cc_ip_observations(at)`);
 // Retain only the current continuity window, encrypted like the IP snapshots.
 // Never persist subscription hints, inactive sources or alert heuristics.
 const observer=createSourceObserver(now,{checkpoint(id,evidence){
  if(!evidence){prepared('DELETE FROM cc_ip_observations WHERE user_id=?').run(id);return;}
  const at=Math.max(...evidence.rows.map(r=>r[2]));
  prepared('INSERT INTO cc_ip_observations VALUES(?,?,?) ON CONFLICT(user_id) DO UPDATE SET at=excluded.at,evidence=excluded.evidence')
    .run(id,at,store.seal(JSON.stringify(evidence)));
 }});
 const opened=now();
 for(const row of prepared('SELECT user_id,evidence FROM cc_ip_observations WHERE at BETWEEN ? AND ?').iterate(opened-15000,opened)){
  try{observer.restore(row.user_id,JSON.parse(store.unseal(row.evidence)));}
  catch{/* A damaged optional checkpoint must never prevent startup or imply activity. */}
 }
 function begin(id,ip,at){
  prepared('INSERT OR REPLACE INTO cc_ip_trials VALUES(?,?,?,NULL,?)').run(id,ip,at,at+IP_TRIAL_MS);
 }
 function classify(id,value){
  if(value.state!=='known')return {count:null,excess:new Set(),leases:[]};
  const at=now(),live=new Map(value.ips.map(s=>[s.ip,s.sampledAt]));
  const leases=prepared('SELECT ip,updated,node_id FROM cc_ip_leases WHERE user_id=? AND expires>?').all(id,at);
  for(const r of leases)live.set(r.ip,Math.max(live.get(r.ip)??0,Math.min(r.updated,at)));
  const trials=leases.length?prepared('SELECT ip,started,rowid AS seq FROM cc_ip_trials WHERE user_id=? ORDER BY rowid').all(id):[];
  const started=new Map(trials.map(r=>[r.ip,r]));
  const leased=new Set(leases.map(r=>r.ip));
  const ranked=[];
  for(const [ip,last] of live){
   const row=leased.has(ip)?started.get(ip):null;
   // Older databases store an earlier deadline. Only live leases can use their start.
   const due=row?row.started+IP_TRIAL_MS:observer.eligibleAt(id,ip);
   if(last>=due)ranked.push({ip,due,seq:row?.seq??0});
  }
  ranked.sort((a,b)=>a.due-b.due||a.seq-b.seq);
  const excess=new Set(value.action==='block'&&value.threshold?ranked.slice(value.threshold).map(r=>r.ip):[]);
  return {count:ranked.length,excess,leases};
 }
 function denied(nodeId,leases){
  if(!Array.isArray(leases)||leases.length>10000)return [];
  const byUser=new Map(),read=batch(),blocked=[];
  for(const l of leases){
   const ip=publicSourceIP(l?.ip);
   if(!ip||typeof l.userId!=='string'||typeof l.connection!=='string'||l.connection.length>128)continue;
   if(!byUser.has(l.userId)){
    const v=read(l.userId);
    byUser.set(l.userId,v.action==='block'&&v.threshold&&v.state==='known'?classify(l.userId,v).excess:null);
   }
   if(byUser.get(l.userId)?.has(ip)&&prepared('SELECT 1 FROM cc_ip_leases WHERE node_id=? AND user_id=? AND connection=? AND ip=? AND expires>?').get(nodeId,l.userId,l.connection,ip,now()))blocked.push(l.connection);
   if(blocked.length>=500)break;
  }
  return blocked;
 }
 function display(id,value){
  if(!value.threshold)return {...value,counted:value.count,enforcement:'off'};
  const {count:counted,excess,leases}=classify(id,value);
  let enforcement='off';
  if(value.action==='block'){
   enforcement=!value.enforcing||value.state!=='known'?'unknown':excess.size?'pending':'ready';
   // A signed denial is a request, not proof that a business socket closed.
   // The HY2 API only targets whole accounts. A mixed account must stay online.
   if(enforcement==='pending'){
    const byNode=new Map(),mixed=new Set();
    for(const l of leases){
     if(!byNode.has(l.node_id))byNode.set(l.node_id,new Set());
     byNode.get(l.node_id).add(l.ip);
     if(!excess.has(l.ip))mixed.add(l.node_id);
    }
    for(const source of value.ips)if(!excess.has(source.ip))for(const line of source.lines)mixed.add(line.nodeId);
    for(const source of value.ips)for(const line of source.lines){
     if(!excess.has(source.ip))continue;
     const matched=byNode.get(line.nodeId)?.has(source.ip)||byNode.get('@proxy')?.has(source.ip);
     if(!matched||(line.stream.startsWith('hy2.')&&mixed.has(line.nodeId))){enforcement='partial';break;}
    }
   }
  }
  return {...value,counted,enforcement};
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
  observer.sample(id,value);
  if(value.state!=='known'){prepared('UPDATE cc_ip_alerts SET below_since=NULL WHERE user_id=?').run(id);return;}const p=value;if(!p.threshold){prepared('DELETE FROM cc_ip_alerts WHERE user_id=?').run(id);return;}
  const current=classify(id,value).count,old=prepared('SELECT * FROM cc_ip_alerts WHERE user_id=?').get(id);
  if(current<p.threshold){if(old&&old.below_since===null)prepared('UPDATE cc_ip_alerts SET below_since=? WHERE user_id=?').run(now(),id);else if(old&&now()-old.below_since>=60000)prepared('DELETE FROM cc_ip_alerts WHERE user_id=?').run(id);return;}
  const reset=old?.below_since!==null&&old?.below_since!==undefined&&now()-old.below_since>=60000,round=!old||reset?randomUUID():old.round,highest=!old||reset?0:old.highest;
  if(current>highest){
   const name=prepared('SELECT name FROM cc_users WHERE id=? AND deleted IS NULL').get(id)?.name;
   if(!name)return;
   const review=current>=2?'请核对是否共享，公网 IP 数量不能代表设备数。':'';
   const body=`用户「${name}」在线IP数量已达到提醒阈值。提醒阈值：${p.threshold}，当前数量：${current}。以上公网 IP 均连续在线至少 5 分钟。${review}${p.action==='block'?'已启用超额 IP 阻断。':'本次未限制用户连接。'}`;
   const event=enqueueEvent(store,'user.online-ip',{user:name,threshold:p.threshold,current,body},{key:'online-ip:'+round+':'+current,cooldown:0});
   if(event)prepared('INSERT INTO cc_ip_alerts VALUES(?,?,?,NULL) ON CONFLICT(user_id) DO UPDATE SET round=excluded.round,highest=excluded.highest,below_since=NULL').run(id,round,current);
  }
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
 // Only a fresh verified snapshot of this very node can rebuild an expired
 // connection. A lease list by itself is neither a grant nor proof of activity.
 function restoreLeases(nodeId,missing,at){
  const row=prepared('SELECT snapshot FROM cc_ip_samples WHERE node_id=? AND at=?').get(nodeId,at);
  if(!row)return;
  const sample=JSON.parse(store.unseal(row.snapshot)),sources=new Map();
  const add=(userId,ip,node,stream,connection)=>{
   const key=userId+'|'+ip;
   if(!sources.has(key))sources.set(key,[]);
   sources.get(key).push({node,stream,connection});
  };
  if(nodeId==='@proxy'){
   if(!sample.complete)return;
   for(const l of sample.sources)add(l.userId,l.ip,l.nodeId,l.stream,l.connection);
  }else{
   for(const line of sample.lines)for(const u of line.users){
    if(!(u.complete??line.complete)||u.online===false)continue;
    for(const {ip} of u.ips)add(u.userId,ip,nodeId,line.stream);
   }
  }
  const grant=prepared(`SELECT 1 FROM cc_grants g
    JOIN cc_nodes n ON n.id=g.node_id JOIN cc_users u ON u.id=g.user_id JOIN cc_ip_policy p ON p.user_id=u.id
    WHERE g.node_id=? AND g.user_id=? AND g.stream=? AND g.enabled=1 AND n.removed IS NULL
      AND u.deleted IS NULL AND u.enabled=1 AND (u.expires IS NULL OR u.expires>?)
      AND p.action='block' AND p.threshold>0`);
  const released=prepared('SELECT 1 FROM cc_ip_released WHERE node_id=? AND user_id=? AND ip=? AND at>=? AND expires>?');
  for(const {userId,ip,connection,stream} of missing){
   const lines=sources.get(userId+'|'+ip);
   if(!lines?.some(l=>(!stream||stream===l.stream)&&(nodeId!=='@proxy'||l.connection===connection)&&grant.get(l.node,userId,l.stream,now())))continue;
   if(released.get(nodeId,userId,ip,at,now()))continue;
   if(!prepared('SELECT 1 FROM cc_ip_leases WHERE user_id=? AND ip=? AND expires>=?').get(userId,ip,at)){
    // An already-observed continuous address keeps its place when the policy
    // changes. A gap longer than one sampling window starts a new trial.
    const first=observer.eligibleAt(userId,ip,at)-IP_TRIAL_MS;
    begin(userId,ip,Math.min(at,first));
   }
   prepared('INSERT OR IGNORE INTO cc_ip_leases VALUES(?,?,?,?,?,?)').run(userId,ip,nodeId,connection,at+15000,at);
  }
 }
 function renew(nodeId,leases,at){
  const t=now();
  if(!Number.isSafeInteger(at)||!Array.isArray(leases)||leases.length>10000||t-at>15000||at>t+60000)return;
  const active=new Map();
  for(const l of leases){
   const ip=publicSourceIP(l?.ip);
   if(!ip||typeof l.userId!=='string'||typeof l.connection!=='string'||!l.connection.length||l.connection.length>128||active.has(l.connection))return;
   active.set(l.connection,{...l,ip});
  }
  const stamp=prepared('SELECT at FROM cc_ip_samples WHERE node_id=?').get(nodeId)?.at;
  if(stamp===undefined||stamp>at||stamp>t||t-stamp>15000)return;
  // Heartbeats may repeat an older snapshot. Never extend the trial, displace
  // a more recent admission or refresh a lease beyond the actual sample time.
  for(const row of prepared('SELECT connection,user_id,ip,expires,updated FROM cc_ip_leases WHERE node_id=?').all(nodeId)){
   const l=active.get(row.connection);
   active.delete(row.connection);
   if(row.updated>stamp)continue;
   if(!l){
    if(row.updated<stamp)prepared('DELETE FROM cc_ip_leases WHERE node_id=? AND user_id=? AND connection=?').run(nodeId,row.user_id,row.connection);
    continue;
   }
   if(row.user_id!==l.userId||row.ip!==l.ip||row.updated===stamp)continue;
   if(row.expires<stamp&&!prepared('SELECT 1 FROM cc_ip_leases WHERE user_id=? AND ip=? AND expires>=?').get(row.user_id,row.ip,stamp)){
    begin(row.user_id,row.ip,stamp);
   }
   prepared('UPDATE cc_ip_leases SET expires=?,updated=? WHERE node_id=? AND user_id=? AND connection=? AND ip=? AND updated<?')
     .run(stamp+15000,stamp,nodeId,l.userId,l.connection,l.ip,stamp);
  }
  if(active.size&&prepared("SELECT 1 FROM cc_ip_policy WHERE action='block' AND threshold>0 LIMIT 1").get())restoreLeases(nodeId,active.values(),stamp);
 }
 function observe(users){
  observer.prune(new Set(users.map(u=>u.id)));
  prepared('DELETE FROM cc_ip_observations WHERE at<? OR at>?').run(now()-15000,now());
  prepared('DELETE FROM cc_ip_trials WHERE started<=? AND NOT EXISTS(SELECT 1 FROM cc_ip_leases l WHERE l.user_id=cc_ip_trials.user_id AND l.ip=cc_ip_trials.ip AND expires>?)').run(now()-60000,now());
  prepared('DELETE FROM cc_ip_released WHERE expires<=?').run(now());
 }
 function details(id){const value=display(id,view(id));return{...value,observation:{...observer.details(id,value),stable:value.counted}};}
 return{monitor,candidates,observe,display,denied,details,hint:observer.hint,forget:observer.forget,policy,save,batch,alertNode,accept,acceptProxy,nodeConnections,view,alert,admit,renew};
}
