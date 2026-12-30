import{HttpError}from'../../../src/validation.mjs';
import{observeIncident}from'../../../src/incidents.mjs';
import{historyRanges}from'../../../src/history.mjs';
import{lineIds}from'../../../src/line-permissions.mjs';

const FRESH=20000,finite=v=>typeof v==='number'&&Number.isFinite(v)&&v>=0&&v<=1e12;
function resources(h){
 const out={};
 if(finite(h.stealPercent)&&h.stealPercent<=100)out.stealPercent=Math.round(h.stealPercent*10)/10;
 if(Number.isSafeInteger(h.availableMiB)&&finite(h.availableMiB))out.availableMiB=h.availableMiB;
 return out;
}
export function nodeMeasurements(store){
 const now=store.clock(),host=store.get('host-telemetry'),status=store.get('service-status'),live=store.get('live-traffic')||{};
 const connections=store.db.prepare('SELECT id FROM users WHERE enabled=1').all().flatMap(({id})=>{
  const lines=Object.entries(live[id]||{}).filter(([stream,s])=>lineIds.includes(stream)&&status?.profiles?.[stream]?.active&&store.get('collector-health.'+stream)?.ok&&now>=s.at&&now-s.at<15000&&s.connections>0).map(([stream])=>stream);
  return lines.length?[{userId:id,lines}]:[];
 });
 return{at:now,host:host&&now>=host.at&&now-host.at<=FRESH&&finite(host.physical?.up)&&finite(host.physical?.down)?{at:host.at,up:host.physical.up,down:host.physical.down,...resources(host)}:null,connections};
}
export function serverMetrics({store,model}){
 store.db.exec('CREATE TABLE IF NOT EXISTS next_network_history(at INTEGER PRIMARY KEY,data TEXT NOT NULL)');
 const config=id=>store.get('next-bandwidth-'+id)||{enabled:false,bandwidthMbps:null,thresholdPercent:90,durationMinutes:5};
 function accept(id,report){
  const raw=report.next?.measurements,now=store.clock();if(!raw||!Number.isSafeInteger(raw.at)||raw.at>now+60000||raw.at<0)return;
  const at=Math.min(raw.at,report.sampledAt??now,now),h=raw.host;
  const allowed=store.db.prepare('SELECT 1 FROM cc_grants WHERE node_id=? AND user_id=? AND stream=? AND enabled=1');
  const online=new Set(report.presence.filter(p=>p.online).map(p=>p.userId)),seen=new Set(),connections=[];
  for(const r of Array.isArray(raw.connections)?raw.connections.slice(0,10000):[]){if(!online.has(r?.userId)||seen.has(r.userId)||!Array.isArray(r.lines))continue;seen.add(r.userId);const lines=[...new Set(r.lines)].filter(s=>lineIds.includes(s)&&allowed.get(id,r.userId,s)&&report.snapshot.lines.some(l=>l.id===s&&l.state==='available'));if(lines.length)connections.push({userId:r.userId,lines});}
  store.set('next-measurements-'+id,{at,host:h&&Number.isSafeInteger(h.at)&&h.at<=raw.at&&h.at>=0&&finite(h.up)&&finite(h.down)?{at:Math.min(h.at,at),up:h.up,down:h.down,...resources(h)}:null,connections});
 }
 const fresh=value=>value&&store.clock()>=value.at&&store.clock()-value.at<=FRESH;
 const currentUsers=id=>store.db.prepare('SELECT DISTINCT p.user_id FROM cc_presence p JOIN cc_users u ON u.id=p.user_id JOIN cc_nodes n ON n.id=p.node_id WHERE p.node_id=? AND u.deleted IS NULL AND u.enabled=1 AND (u.expires IS NULL OR u.expires>?) AND p.online=1 AND p.at>? AND p.at<=? AND n.removed IS NULL AND n.contact>? AND EXISTS(SELECT 1 FROM cc_grants g WHERE g.node_id=p.node_id AND g.user_id=p.user_id AND g.enabled=1)').all(id,store.clock(),store.clock()-15000,store.clock(),store.clock()-20000);
 function view(id,nodes=model.nodes()){
  const node=nodes.find(n=>n.id===id),sample=store.get('next-measurements-'+id),h=fresh(sample)&&fresh(sample.host)?sample.host:null,cfg=config(id);let connectedUsers=null;
  if(node?.online&&node.role==='relay'){
   const source=model.onlineIPs?.nodeConnections(id);connectedUsers=source?source.complete?source.connections.length:null:currentUsers(id).length;
  }else if(node?.online&&node.role==='exit'){
   const relays=nodes.filter(n=>n.role==='relay'&&(store.get('next-exit-attachments')?.[n.id]||store.get('next-job-'+n.id)?.exitNodeId)===id),ids=new Set();let complete=true;
   for(const relay of relays){const source=model.onlineIPs?.nodeConnections(relay.id);if(source){if(!relay.online||!source.complete)complete=false;for(const item of source.connections)if(item.lines.some(s=>s.endsWith('.att')))ids.add(item.userId);continue;}const r=store.get('next-measurements-'+relay.id);if(!relay.online){complete=false;continue;}if(!fresh(r)){
    // An older, unchanged node can still prove zero users or an ATT-only user.
    // Never count a mixed direct/ATT user's connection twice or guess its route.
    for(const p of currentUsers(relay.id)){const grants=store.db.prepare('SELECT stream FROM cc_grants WHERE node_id=? AND user_id=? AND enabled=1').all(relay.id,p.user_id);if(grants.some(g=>g.stream.endsWith('.att'))){if(grants.every(g=>g.stream.endsWith('.att')))ids.add(p.user_id);else complete=false;}}
    if(r)complete=false;continue;
   }const online=new Set(currentUsers(relay.id).map(p=>p.user_id));for(const c of r.connections)if(online.has(c.userId)&&c.lines.some(s=>s.endsWith('.att')))ids.add(c.userId);}
   connectedUsers=complete?ids.size:null;
  }
  return{at:h?.at??null,upload:h?.up??null,download:h?.down??null,connectedUsers,bandwidth:cfg,utilizationPercent:h&&cfg.bandwidthMbps?Math.max(h.up,h.down)*8/1e4/cfg.bandwidthMbps:null};
 }
 function aggregate(){const now=store.clock(),nodes=model.nodes().filter(n=>!n.awaitingEnrollment&&!store.get('next-disconnected-'+n.id));let up=0,down=0,sampled=0;for(const n of nodes){const sample=store.get('next-measurements-'+n.id),h=sample?.host;if(!n.online||!fresh(sample)||!fresh(h)||!finite(h.up)||!finite(h.down))continue;up+=h.up;down+=h.down;sampled++;}const complete=nodes.length>0&&sampled===nodes.length;return{at:now,networkUp:complete?up:null,networkDown:complete?down:null,complete,servers:nodes.length,sampled};}
 function captureNetwork(){const value=aggregate(),at=Math.floor(value.at/5000)*5000,oldRow=store.db.prepare('SELECT data FROM next_network_history WHERE at=?').get(at),old=oldRow?JSON.parse(oldRow.data):null;const data={...value,peakUp:value.complete?Math.max(value.networkUp,old?.peakUp??0):old?.peakUp??null,peakDown:value.complete?Math.max(value.networkDown,old?.peakDown??0):old?.peakDown??null};store.db.prepare('INSERT INTO next_network_history VALUES(?,?) ON CONFLICT(at) DO UPDATE SET data=excluded.data').run(at,JSON.stringify(data));store.db.prepare('DELETE FROM next_network_history WHERE at<?').run(value.at-2*86400000);}
 function networkHistory(range='5m'){if(!Object.hasOwn(historyRanges,range))throw new HttpError(400,'请选择5分钟、1小时或24小时');const {span,step}=historyRanges[range],now=store.clock(),buckets=new Map(),peaks={networkUp:null,networkDown:null};for(const row of store.db.prepare('SELECT at,data FROM next_network_history WHERE at>=? AND at<=? ORDER BY at').all(now-span,now)){const data=JSON.parse(row.data),key=Math.floor(row.at/step);let b=buckets.get(key);if(!b){b={at:0,samples:0,up:0,down:0,complete:true};buckets.set(key,b);}b.at+=row.at;b.samples++;if(!data.complete)b.complete=false;else{b.up+=data.networkUp;b.down+=data.networkDown;}for(const [metric,key]of[['networkUp','peakUp'],['networkDown','peakDown']])if(data[key]!==null&&data[key]!==undefined)peaks[metric]=Math.max(peaks[metric]??0,data[key]);}const latest=aggregate(),points=[...buckets.values()].map(b=>({at:Math.round(b.at/b.samples),samples:b.samples,networkUp:b.complete?b.up/b.samples:null,networkDown:b.complete?b.down/b.samples:null}));return{range,from:now-span,to:now,stepMs:step,points,peaks,latest,fresh:latest.complete,scope:'all-servers'};}
 function save(id,input){
  if(!model.nodes().some(n=>n.id===id))throw new HttpError(404,'服务器不存在');
  if(!input||Object.keys(input).some(k=>!['enabled','bandwidthMbps','thresholdPercent','durationMinutes'].includes(k))||typeof input.enabled!=='boolean'||typeof input.bandwidthMbps!=='number'||!Number.isFinite(input.bandwidthMbps)||input.bandwidthMbps<0.1||input.bandwidthMbps>1e6||!Number.isFinite(input.thresholdPercent)||input.thresholdPercent<1||input.thresholdPercent>100||!Number.isInteger(input.durationMinutes)||input.durationMinutes<1||input.durationMinutes>1440)throw new HttpError(400,'请填写有效带宽、1–100%阈值及1–1440分钟持续时间');
  store.set('next-bandwidth-'+id,input);store.set('next-bandwidth-window-'+id,null);store.audit('设置服务器带宽告警',{nodeId:id,...input});return input;
 }
 function tick(){captureNetwork();const nodes=model.nodes();for(const n of nodes){
  const m=view(n.id,nodes),cfg=m.bandwidth,key='server-bandwidth:'+n.id,windowKey='next-bandwidth-window-'+n.id,old=store.get(windowKey),now=store.clock();
  if(!cfg.enabled){store.set(windowKey,null);observeIncident(store,key,{failed:false,recoveryType:'monitor.closed',line:n.name,recoveryBody:`“${n.name}”带宽提醒已关闭。`});continue;}
  if(m.at===null||!n.online){store.set(windowKey,null);continue;}
  if(old?.at===m.at)continue;
  const over=m.utilizationPercent>=cfg.thresholdPercent;
  const since=over&&old?.over&&m.at-old.at<=FRESH?old.since:m.at;
  store.set(windowKey,{at:m.at,since,over});
  if(now-(store.get('next-joined-'+n.id)||0)<300000)continue;
  if(!over)observeIncident(store,key,{failed:false,line:n.name,recoveryBody:`“${n.name}”带宽占用已恢复正常。`});
  else if(m.at-since>=cfg.durationMinutes*60000)observeIncident(store,key,{failed:true,type:'host.bandwidth',line:n.name,body:`“${n.name}”带宽占用达到${m.utilizationPercent.toFixed(1)}%，当前${Number((Math.max(m.upload,m.download)/1e6).toFixed(3))} MB/s，已连续至少${cfg.durationMinutes}分钟不低于${cfg.thresholdPercent}%（服务器带宽${cfg.bandwidthMbps/8} MB/s），请检查。`});
 }}
 return{accept,view,save,tick,aggregate,captureNetwork,networkHistory};
}
