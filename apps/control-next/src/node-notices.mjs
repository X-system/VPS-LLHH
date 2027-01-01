import {enqueueEvent,incidentNoticeLifetime} from '../../../src/bark.mjs';
import {observeIncident} from '../../../src/incidents.mjs';
import {lineIds} from '../../../src/line-permissions.mjs';
import {validWatchEvent,routeWatchEvent,watchHandling} from './line-watch-inbox.mjs';
import {randomUUID} from 'node:crypto';

// This projection is intentionally smaller than a local event. Never send its
// text, URL, peer key, address, task arguments, username or Bark configuration.
const topics={
 'service.failed':{guard:'线路访问与出口保护',transport:'传输检查',line:'线路服务'},
 'upstream.disconnected':{peer:'出口到上游中转的连接'},
 'tunnel.failed':{wg:'家宽加密隧道'},
 'certificate.failed':{certificate:'域名证书','panel-certificate':'面板证书'},
 'maintenance.failed':{maintenance:'节点维护'},
 'host.memory':{metric:'内存用量'},
 'host.cpu':{metric:'CPU 占用'},
 'host.disk':{metric:'磁盘用量'}
};
const followup=new Set(['monitor.recovered','monitor.closed','monitor.unresolved','upstream.connected','service.recovered','service.stopped','repair.failed']);
const outcomes=new Set(['received','accepted','expired','disabled','failed','superseded','unconfigured']);
const uuid=value=>typeof value==='string'&&/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(value);
const limit=16;
const day=86400000;

function valid(item){
 if(!uuid(item?.id)||!uuid(item.incident)||!Number.isSafeInteger(item.at)||item.at<0)return false;
 const {type,source,scope,stream}=item;
 if(typeof source!=='string'||typeof scope!=='string'||!Object.hasOwn(topics,source)||!Object.hasOwn(topics[source],scope))return false;
 if(type!==source&&!followup.has(type))return false;
 if(type==='upstream.connected'&&scope!=='peer'||['service.recovered','service.stopped'].includes(type)&&scope!=='line')return false;
 return ['transport','line'].includes(scope)?lineIds.includes(stream):stream===undefined;
}

export function createNodeNotices(store){
 const db=store.db;
 db.exec("CREATE INDEX IF NOT EXISTS next_notice_outbox ON events(status,at) WHERE status IN ('pending','received')");
 // Pre-upgrade rows have no incident identity. Never replay them on the first
 // successful heartbeat, even if an upgrade followed the incident immediately.
 if(!store.get('next-notices-initialized'))store.transaction(()=>{
  db.prepare("UPDATE events SET status=CASE WHEN at<=? THEN 'expired' ELSE 'superseded' END WHERE status='pending'").run(store.clock()-incidentNoticeLifetime);
  store.set('next-notices-initialized',true);
 });
 const rows=db.prepare("SELECT id,type,at,payload,status FROM events WHERE status IN ('pending','received') ORDER BY status,at,rowid LIMIT ?");
 const set=db.prepare("UPDATE events SET status=? WHERE id=? AND status IN ('pending','received') AND status<>?");
 function collect(){
  const batch=[];
  for(const row of rows.all(limit)){
   if(store.clock()-row.at>=(row.status==='received'?day:incidentNoticeLifetime)){
    set.run('expired',row.id,'expired');continue;
   }
   let data;
   try{data=JSON.parse(store.unseal(row.payload));}
   catch{set.run('failed',row.id,'failed');continue;}
   const incident=data?.incident;
   const item={id:row.id,at:row.at,type:row.type,source:data?.sourceType||row.type,
    incident:incident?.id,scope:incident?.scope,...(incident?.stream?{stream:incident.stream}:{})};
   if(valid(item))batch.push(item);
   else set.run('superseded',row.id,'superseded');
  }
  return batch;
 }
 function request(worker,report){
  let nodeEvents;
  try{nodeEvents=collect();}catch{/* Retry optional events on the next heartbeat. */}
  if(nodeEvents?.length){
   try{return worker.request({...report,nodeEvents});}
   catch(error){if(error.status!==413)throw error;}
  }
  return worker.request(report);
 }
 function acknowledge(sent,acks){
  if(!Array.isArray(sent)||!Array.isArray(acks)||acks.length>limit)return;
  const ids=new Set(sent.map(item=>item.id));
  // Once verified, an exchange must never be replayed because of optional receipts.
  try{for(const a of acks)if(ids.delete(a?.id)&&outcomes.has(a.status))set.run(a.status,a.id,a.status);}
  catch{/* Pending ids will be matched against the controller's durable receipts. */}
 }
 return {collect,acknowledge,request};
}

const view=`SELECT r.id,r.incident,r.type,r.scope,r.stream,r.occurred,r.received,r.delivery,
 CASE WHEN d.status='pending' THEN 'received' ELSE COALESCE(d.status,r.status) END status
 FROM next_notice_receipts r LEFT JOIN events d ON d.id=r.delivery WHERE r.node_id=?`;
export function readNoticeHistory(store,nodeId,limit=50){
 if(!Number.isSafeInteger(limit)||limit<=0)return [];
 if(!store.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='next_notice_receipts'").get())return [];
 return store.db.prepare(view+' ORDER BY r.received DESC,r.rowid DESC LIMIT ?').all(nodeId,Math.min(50,limit));
}

// Only called from the authenticated exchange handler. Acknowledging receipt
// does not mean Bark accepted the notification or a phone displayed it.
export function createNoticeInbox(store){
 const db=store.db;
 db.exec(`CREATE TABLE IF NOT EXISTS next_notice_receipts (
  node_id TEXT NOT NULL,id TEXT NOT NULL,incident TEXT NOT NULL,phase TEXT NOT NULL,
  type TEXT NOT NULL,scope TEXT NOT NULL,stream TEXT,occurred INTEGER NOT NULL,
  received INTEGER NOT NULL,status TEXT NOT NULL,delivery TEXT,PRIMARY KEY(node_id,id));
  CREATE UNIQUE INDEX IF NOT EXISTS next_notice_phase ON next_notice_receipts(node_id,incident,phase);
  CREATE INDEX IF NOT EXISTS next_notice_node_time ON next_notice_receipts(node_id,received DESC);
  CREATE INDEX IF NOT EXISTS next_notice_time ON next_notice_receipts(received);
  CREATE TABLE IF NOT EXISTS next_watch_boots(
   node_id TEXT PRIMARY KEY,stream TEXT NOT NULL,request TEXT NOT NULL,received INTEGER NOT NULL);`);
 const byId=db.prepare(view+' AND r.id=?'),byPhase=db.prepare(view+' AND r.incident=? AND r.phase=?');
 const save=db.prepare('INSERT INTO next_notice_receipts VALUES(?,?,?,?,?,?,?,?,?,?,?)');
 const active=db.prepare('SELECT 1 FROM events WHERE id=?');
 const schedule=db.prepare('INSERT OR REPLACE INTO next_watch_boots VALUES(?,?,?,?)');
 const finish=db.prepare('DELETE FROM next_watch_boots WHERE node_id=? AND (? OR stream=?)');
 const overdue=db.prepare('SELECT * FROM next_watch_boots WHERE received<=?');
 const forget=db.prepare('DELETE FROM next_watch_boots WHERE node_id=? AND request=?');
 // A host that never boots again cannot report its own failure. Time this
 // separately from the pre-reboot wait, using only controller timestamps.
 function checkBoots(nodes){
  const now=store.clock(),cutoff=now-10*60000;
  for(const pending of overdue.all(cutoff)){
   const node=nodes.find(n=>n.id===pending.node_id),line=node?.lines.find(l=>l.id===pending.stream);
   if(node&&!node.online&&node.lastContact>cutoff)continue;
   store.transaction(()=>{
    if(!forget.run(pending.node_id,pending.request).changes||!node||node.online||!line||line.paused||line.state==='stopped')return;
    const body='服务器“'+node.name+'”请求重启后已失联 10 分钟，未收到“'+line.name+'”的重启完成确认。请人工检查服务器与管理网络，恢复前不会再次自动重启。';
    const delivery=store.get('bark')&&enqueueEvent(store,'service.failed',{line:line.name,body,status:'重启未确认'},
     {key:'boot-timeout:'+node.id,cooldown:0});
    save.run(node.id,randomUUID(),pending.request,'boot-timeout','bootTimeout','watch',line.id,now,now,
     delivery?'received':store.get('bark')?'disabled':'unconfigured',delivery||null);
   });
  }
 }
 function route(node,item,phase,lineChanges,items,paired){
  const {type,scope,stream,source}=item,now=store.clock();
  if(now-item.at>=incidentNoticeLifetime||item.at>now+60000)return {status:'expired'};
  const line=stream&&node.lines.find(l=>l.id===stream);
  if(stream&&!line||scope==='peer'&&node.role!=='exit')return {status:'superseded'};
  // The controller already owns per-line incidents. Use its event if a
  // protective stop or the status observer has already opened/closed one.
  if(scope==='line'&&type!=='repair.failed'){
   const key='next-line:'+node.id+':'+stream;
   const change=lineChanges?.get(stream);
   if(change&&change.open===(phase==='open'))return {delivery:change.delivery};
   if(watchHandling(node,stream)&&!line.stopReason)return {status:'superseded'};
   if(phase==='close'&&paired.has(item.id))return paired.get(item.id);
   if(phase==='open'&&!change&&!line.paused&&line.state==='available'&&!store.get('notification-incidents')?.[key]?.notified){
    const close=items.find(r=>valid(r)&&r.id!==item.id&&r.incident===item.incident&&r.scope===scope&&r.stream===stream&&
     ['service.recovered','monitor.recovered'].includes(r.type)&&r.at>=item.at&&r.at<=now+60000);
    if(close&&!byId.get(node.id,close.id)&&!byPhase.get(node.id,item.incident,'close')){
     const outcome=store.get('bark')?{delivery:enqueueEvent(store,'service.failed',{line:line.name,
      body:'服务器「'+node.name+'」的「'+line.name+'」曾短暂异常，现已恢复运行。'},
      {key:'node-notice:'+node.id+':'+item.id,cooldown:0}),status:'disabled'}:{status:'unconfigured'};
     paired.set(close.id,outcome);
     return outcome;
    }
   }
   if(phase!=='open'||line.paused||line.state!=='unavailable')return {status:'superseded'};
   const old=store.get('notification-incidents')?.[key];
   if(old?.notified)return {delivery:old.openEvent,status:'superseded'};
   if(!store.get('bark'))return {status:'unconfigured'};
   const delivery=observeIncident(store,key,{failed:true,type:'service.failed',line:line.name,
     body:'服务器「'+node.name+'」的「'+line.name+'」运行异常，请检查线路。'});
   return {delivery,status:'disabled'};
  }
  if(!store.get('bark'))return {status:'unconfigured'};
  const open=phase==='open'?null:byPhase.get(node.id,item.incident,'open');
  if(phase!=='open'&&(!open||!['received','accepted','failed'].includes(open.status)))return {status:'superseded'};
  const primary=source.startsWith('host.')||['maintenance.failed','certificate.failed'].includes(source)?source:'service.failed';
  const event=phase==='open'?primary:type==='monitor.unresolved'?type:type==='repair.failed'?'service.failed':
    ['service.stopped','monitor.closed'].includes(type)?'monitor.closed':'monitor.recovered';
  const label=(line?'「'+line.name+'」':'')+topics[source][scope];
  const detail=type==='repair.failed'?'自动修复失败，请检查节点。':phase==='open'?
    (source.startsWith('host.')?'持续超过告警阈值。':scope==='peer'?'已断开，请检查两端服务与网络。':'异常，请检查节点。'):
    event==='monitor.closed'?'已结束监控。':event==='monitor.unresolved'?'异常超过一小时，仍未恢复。':'已恢复正常。';
  const delivery=enqueueEvent(store,event,{line:node.name+' · '+label,body:'服务器「'+node.name+'」的'+label+detail,
   ...(phase==='open'?{}:{sourceType:primary})},{key:'node-notice:'+node.id+':'+item.id,cooldown:0});
  return {delivery,status:'disabled'};
 }
 let lastCleanup;
 function cleanup(now){
  if(lastCleanup===undefined||now-lastCleanup>=day){
   db.prepare('DELETE FROM next_notice_receipts WHERE received<?').run(now-30*day);lastCleanup=now;
  }
 }
 // Event ids are acknowledged on durable receipt, even with Bark disabled.
 // Dispatch and retries belong to the controller, never to the reboot timer.
 function receiveWatch(node,items,changes){
  if(!node||!Array.isArray(items)||!items.length||items.length>limit)return [];
  const now=store.clock(),acks=new Set();
  cleanup(now);
  for(const item of items){
   if(!validWatchEvent(item)||acks.has(item.id))continue;
   const prior=byId.get(node.id,item.id);
   if(prior){
    if(prior.scope!=='watch'||prior.type!==item.type||prior.stream!==item.stream||prior.occurred!==item.at)continue;
   }else{
    const {delivery,status}=routeWatchEvent(store,node,item,changes);
    save.run(node.id,item.id,item.id,'watch',item.type,'watch',item.stream,item.at,now,status,delivery||null);
    if(item.type==='rebooting'&&!['expired','superseded'].includes(status))schedule.run(node.id,item.stream,item.id,now);
    if(['rebooted','failed','recovered','rearmed'].includes(item.type))finish.run(node.id,Number(item.type==='rebooted'),item.stream);
   }
   acks.add(item.id);
  }
  return [...acks];
 }
 function receive(node,items,lineChanges){
  if(!node||!Array.isArray(items)||!items.length||items.length>limit)return [];
  const now=store.clock(),acks=[],paired=new Map();
  cleanup(now);
  for(const item of items){
   if(!valid(item))continue;
   const phase=item.source===item.type?'open':item.type==='repair.failed'?'repair-failed':
    item.type==='monitor.unresolved'?'reminder-'+Math.floor(item.at/3600000):'close';
   let row=byId.get(node.id,item.id)||byPhase.get(node.id,item.incident,phase);
   if(!row){
    const outcome=route(node,item,phase,lineChanges,items,paired);
    const delivery=outcome.delivery&&active.get(outcome.delivery)?outcome.delivery:null;
    const status=delivery?'received':outcome.status||'superseded';
    save.run(node.id,item.id,item.incident,phase,item.type,item.scope,item.stream??null,item.at,now,status,delivery);
    row=byId.get(node.id,item.id);
   }
   acks.push({id:item.id,status:row.status});
  }
  return acks;
 }
 function permits(node,items,acks){
  if(!node?.online||store.get('next-job-'+node.id)?.state==='running'||store.get('next-service-controls')?.[node.id]?.desiredPaused)return [];
  const pending=db.prepare('SELECT * FROM next_watch_boots WHERE node_id=?').get(node.id);
  return items.filter(e=>e?.type==='rebooting'&&acks.includes(e.id)&&pending?.request===e.id&&
   node.lineWatch?.[e.stream]?.phase==='scheduled'&&store.clock()-e.at<=60000&&store.clock()>=e.at-30000&&
   node.lines.some(l=>l.id===e.stream&&!l.paused&&l.state!=='stopped'&&!l.stopReason)).map(e=>e.id);
 }
 return {receive,receiveWatch,checkBoots,permits,history:id=>readNoticeHistory(store,id)};
}
