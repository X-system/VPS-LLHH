import{notificationHeading,notificationData,eventAllowed,notificationStatus}from'./notification-policy.mjs';
import{delegateNotification,relayEventTypes}from'./notification-relay.mjs';
import { createCipheriv,randomBytes,randomUUID } from 'node:crypto';
import { HttpError } from './validation.mjs';
import{renderNotification}from'./alert-settings.mjs';
import{notificationIcon}from'./branding.mjs';

export const eventTypes = {
  'monitor.recovered':'监控项目已恢复','monitor.unresolved':'异常超过一小时未恢复','monitor.closed':'异常监控已结束',
  'entrance.rotated':'安全入口已更新','panel.changed':'管理连接已变更','login.failures':'登录失败过于频繁','user.quota':'用户流量接近额度',
  'user.online-ip':'在线 IP 异常提醒','user.spike':'用户流量异常消耗','user.bandwidth':'用户长期占用带宽','host.bandwidth':'线路持续高占用',
  'host.cpu':'CPU 持续高占用','host.memory':'内存持续高占用','host.disk':'磁盘空间不足',
  'service.failed':'服务异常','tunnel.failed':'隧道异常','certificate.failed':'证书续签失败',
  'repair.started':'正在尝试修复','repair.succeeded':'修复成功','repair.failed':'自动修复失败',
  'maintenance.failed':'维护操作失败','service.started':'线路已启动','service.stopped':'线路已停止','service.recovered':'线路已恢复',
  'upstream.disconnected':'中转机连接断开','upstream.connected':'中转机恢复连接','update.status':'更新状态提醒','bark.test':'推送通道测试'
};
export function parseBarkLink(value){
  if(typeof value!=='string'||value.trim().length>4096)throw new HttpError(400,'请粘贴Bark提供的完整推送链接');
  let link;try{link=new URL(value.trim());}catch{throw new HttpError(400,'Bark推送链接格式不正确');}
  if(link.username||link.password)throw new HttpError(400,'Bark推送链接不能包含登录凭证');
  const path=link.pathname.split('/').filter(Boolean);let deviceKey;
  try{deviceKey=decodeURIComponent(path[0]||'');}catch{throw new HttpError(400,'Bark推送链接格式不正确');}
  if(!/^[A-Za-z0-9_-]{8,256}$/.test(deviceKey))throw new HttpError(400,'链接中没有有效推送Key，请复制 https://服务地址/推送Key 形式的链接');
  return{server:link.origin,deviceKey};
}
export function validateBark(input,{allowLocalHttp=false}={}) {
  if (!input || typeof input!=='object' || Array.isArray(input)) throw new HttpError(400,'Bark 配置格式不正确');
  if(input.pushUrl!==undefined&&typeof input.pushUrl!=='string')throw new HttpError(400,'Bark推送链接格式不正确');
  if(input.pushUrl?.trim())input={...input,...parseBarkLink(input.pushUrl)};
  let endpoint;try {endpoint=new URL(input.server);}catch{throw new HttpError(400,'Bark 服务地址不正确');}
  const local=['127.0.0.1','localhost','[::1]'].includes(endpoint.hostname);
  if ((endpoint.protocol!=='https:' && !(allowLocalHttp&&local&&endpoint.protocol==='http:')) || endpoint.username || endpoint.password || endpoint.search || endpoint.hash) throw new HttpError(400,'Bark 必须使用无附加凭证的 HTTPS 地址');
  if (!/^[A-Za-z0-9_-]{8,256}$/.test(input.deviceKey||'')) throw new HttpError(400,'Bark 设备 Key 格式不正确');
  const encryptionKey=input.encryptionKey||'';
  if (encryptionKey && ![16,32].includes(Buffer.byteLength(encryptionKey))) throw new HttpError(400,'Bark 加密密钥必须为16或32字节');
  const events=input.events??Object.keys(eventTypes).filter(event=>event!=='bark.test');
  if (!Array.isArray(events) || events.some(event=>!Object.hasOwn(eventTypes,event))) throw new HttpError(400,'事件配置不正确');
  return {server:endpoint.href.replace(/\/$/,''),deviceKey:input.deviceKey,encryptionKey,events:[...new Set(events)]};
}
export function barkPayload(config,message) {
  const payload={title:message.title,body:message.body,group:message.group||'服务器管理',icon:notificationIcon,...(message.url?{url:message.url}:{})};
  if (!config.encryptionKey) {
    if (message.sensitive) throw new Error('包含安全入口的通知必须配置 Bark 加密');
    return {url:config.server+'/push',body:{device_key:config.deviceKey,...payload}};
  }
  // Bark interprets iv as a 16-byte UTF-8 string, not a hexadecimal byte array.
  const iv=randomBytes(12).toString('base64url');
  const cipher=createCipheriv(`aes-${Buffer.byteLength(config.encryptionKey)*8}-cbc`,Buffer.from(config.encryptionKey),Buffer.from(iv));
  const ciphertext=Buffer.concat([cipher.update(JSON.stringify(payload),'utf8'),cipher.final()]).toString('base64');
  return {url:config.server+'/'+encodeURIComponent(config.deviceKey),body:{ciphertext,iv}};
}
export async function sendBark(config,message,{fetchImpl=fetch}={}) {
  const request=barkPayload(config,message);
  const response=await fetchImpl(request.url,{method:'POST',redirect:'error',signal:AbortSignal.timeout(8000),headers:{'Content-Type':'application/json'},body:JSON.stringify(request.body)});
  if (!response.ok) throw new Error('Bark 服务未接受请求');
  const data=await response.json();
  if (data.code!==200) throw new Error('Bark 服务返回失败');
  return {accepted:true}; // Server acceptance is not proof of delivery to a phone.
}

export function configureBark(store,input,options={}) {
  const current=store.get('bark');
  const prior=current?JSON.parse(store.unseal(current)):{};
  const next=validateBark({...prior,...input,deviceKey:input.deviceKey||prior.deviceKey,encryptionKey:input.encryptionKey===undefined?prior.encryptionKey:input.encryptionKey},options);
  const profiles=store.get('notification-profiles');if(profiles)next.events=profiles[profiles.active].events;
  store.set('bark',store.seal(JSON.stringify(next)));store.audit('更新 Bark 配置');
  return barkStatus(store);
}
export function barkStatus(store) {
  const encoded=store.get('bark');
  if (!encoded) return {initializationUntil:store.get('notification-ready-at')||0,configured:false,encrypted:false,events:[],availableEvents:eventTypes};
  const config=JSON.parse(store.unseal(encoded));
  return {initializationUntil:store.get('notification-ready-at')||0,configured:true,server:config.server,encrypted:!!config.encryptionKey,events:config.events,availableEvents:eventTypes};
}
export function enqueueEvent(store,type,data,{cooldown=30*60000,key=type}={}) {
  if(type!=='user.online-ip'&&store.clock()<(store.get('notification-ready-at')||0))return null;
  if (!Object.hasOwn(eventTypes,type)) throw new Error('未知事件类型');
  data=notificationData(store,{status:notificationStatus(type),...data});
  if(store.get('notification-profiles')?.enabled===false)return null;
  const encoded=store.get('bark');
  const config=encoded?JSON.parse(store.unseal(encoded)):null;
  if (!eventAllowed(config,type,data)) return null;
  const now=store.clock();
  const last=store.get('event-cooldowns')||{};
  if (last[key]!==undefined && now-last[key]<cooldown) return null;
  return store.transaction(()=>{
    const id=randomUUID();
    store.db.prepare('INSERT INTO events(id,at,type,payload) VALUES(?,?,?,?)').run(id,now,type,store.seal(JSON.stringify(data)));
    last[key]=now;
    // Bound diagnostic cooldown entries independently from event retention.
    const cutoff=now-7*86400000;
    const recent=Object.entries(last).filter(([,at])=>at>=cutoff).slice(-4096);
    store.set('event-cooldowns',Object.fromEntries(recent));return id;
  });
}
export const incidentNoticeLifetime=15*60000;
const cleanupAt=new WeakMap();
function expireOldNotices(store,now){
  // Dispatch can be idle for weeks before Bark is configured. Keep the records
  // for diagnosis, but never present an old failure as a current incident.
  const prior=cleanupAt.get(store);
  if(prior!==undefined&&now>=prior&&now-prior<60000)return;
  if(prior===undefined)store.db.exec("CREATE INDEX IF NOT EXISTS events_pending_time ON events(at) WHERE status='pending'");
  store.db.prepare(`UPDATE events SET status='expired' WHERE status='pending' AND at<=?
    AND type NOT IN ('entrance.rotated','panel.changed') AND (attempts=0 OR at<=?)`).run(now-incidentNoticeLifetime,now-86400000);
  cleanupAt.set(store,now);
}
export async function dispatchEvents(store,{fetchImpl=fetch,origin,max=5,eventId,delegate=event=>delegateNotification(store,event)}={}) {
  const initializing=store.clock()<(store.get('notification-ready-at')||0);
  if(store.get('notification-profiles')?.enabled===false)return;
  const encoded=store.get('bark');if(!encoded)return;
  expireOldNotices(store,store.clock());
  const config=JSON.parse(store.unseal(encoded));
  const rows=eventId?store.db.prepare("SELECT * FROM events WHERE id=? AND status='pending' AND attempts<5 AND next_at<=? AND (?=0 OR type='user.online-ip') LIMIT 1").all(eventId,store.clock(),Number(initializing)):store.db.prepare("SELECT * FROM events WHERE status='pending' AND attempts<5 AND next_at<=? AND (?=0 OR type='user.online-ip') ORDER BY at LIMIT ?").all(store.clock(),Number(initializing),max);
  for (const row of rows) {
    if(store.get('notification-profiles')?.enabled===false)break;
    if(!['entrance.rotated','panel.changed'].includes(row.type)&&store.clock()-row.at>=(row.attempts?86400000:incidentNoticeLifetime)){
      store.db.prepare("UPDATE events SET status='expired' WHERE id=? AND status='pending'").run(row.id);
      continue;
    }
    const rawData=JSON.parse(store.unseal(row.payload));
    if (!eventAllowed(config,row.type,rawData)) {store.db.prepare("UPDATE events SET status='disabled' WHERE id=?").run(row.id);continue;}
    const data=notificationData(store,{status:notificationStatus(row.type),...rawData});
    const sensitive=row.type==='entrance.rotated'||row.type==='panel.changed'&&typeof data.url==='string';
    if(row.type==='entrance.rotated'&&data.entrance!==store.get('entrance').value||row.type==='panel.changed'&&data.origin&&origin&&data.origin!==origin){store.db.prepare("UPDATE events SET status='superseded' WHERE id=?").run(row.id);continue;}
    const includeAddress=sensitive&&!!config.encryptionKey&&!!origin;
    const name=store.get('settings').serverName;
    const message=renderNotification(store,row.type,data,{title:row.type==='user.online-ip'?'LLHH':`【${name}】${notificationHeading(row.type)}`,body:sensitive?(includeAddress?(data.reason==='repeated-login-failures'?'解封后再次检测到异常登录，已自动更换安全入口并注销旧会话。点击打开新入口。':'管理入口已更新，点击打开新入口。'):(data.reason==='repeated-login-failures'?'解封后再次检测到异常登录，已自动更换安全入口。请通过SSH应急菜单查看新入口；配置Bark加密后可接收入口链接。':'管理入口已更新，请通过SSH应急菜单查看当前地址。')):String(data.body||'请登录面板查看详情。'),group:name,sensitive:includeAddress,
      ...(includeAddress?{url:row.type==='entrance.rotated'?new URL('/'+data.entrance+'/',origin).href:new URL('/'+store.get('entrance').value+'/',data.origin).href}:{})});
    try {
      await sendBark(config,message,{fetchImpl});
      store.db.prepare("UPDATE events SET status='accepted',attempts=attempts+1 WHERE id=?").run(row.id);
    } catch {
      if(store.get('notification-profiles')?.enabled===false){store.db.prepare("UPDATE events SET status='disabled' WHERE id=?").run(row.id);continue;}
      if(relayEventTypes.has(row.type)){
        let accepted=false;try{accepted=(await delegate({eventId:row.id,type:row.type,request:barkPayload(config,message)}))?.accepted===true;}catch{}
        if(!accepted&&store.get('notification-profiles')?.enabled===false){store.db.prepare("UPDATE events SET status='disabled' WHERE id=?").run(row.id);continue;}
        store.db.prepare("UPDATE events SET status=?,attempts=attempts+1 WHERE id=?").run(accepted?'accepted':'failed',row.id);
        if(!accepted)store.audit('故障告警直发与全部代发均失败，仅保留记录',{eventId:row.id,type:row.type});
        continue;
      }
      const attempts=row.attempts+1;
      store.db.prepare('UPDATE events SET attempts=?,status=?,next_at=? WHERE id=?').run(attempts,attempts>=5?'failed':'pending',store.clock()+[60000,300000,1800000,3600000,3600000][attempts-1],row.id);
      store.audit('Bark 推送未受理',{type:row.type,attempts});
    }
  }
}
