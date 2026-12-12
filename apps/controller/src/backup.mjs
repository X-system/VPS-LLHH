import{createTrafficQuota,checkedQuotaState}from'./traffic-quota.mjs';
import{trafficCycles,trafficPeriod}from'../../../public/traffic-cycle.mjs';
import{ordered,checkedOrder}from'../../../src/display-order.mjs';
import{randomBytes,randomUUID,scrypt,createCipheriv,createDecipheriv}from'node:crypto';
import{promisify}from'node:util';
import{HttpError,text,settings as checkedSettings}from'../../../src/validation.mjs';
import{token,digest}from'../../../src/security.mjs';
import{lineIds}from'../../../src/line-permissions.mjs';
import{usageDay}from'../../../src/user-ledger.mjs';
import{validateBark}from'../../../src/bark.mjs';
import{notificationProfiles,validateNotificationProfiles}from'../../../src/alert-settings.mjs';
import{checkedSnapshot}from'./model.mjs';

const MAGIC='llhh-controller-backup',MAX=8*1024*1024,derive=promisify(scrypt),UUID=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const fail=message=>{throw new HttpError(400,message);};
const natural=v=>Number.isSafeInteger(v)&&v>=0;
const nullable=v=>v===null||natural(v);
const validDay=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v+'T00:00:00+08:00'))&&usageDay(Date.parse(v+'T00:00:00+08:00'))===v;
function list(value,max,name){if(!Array.isArray(value)||value.length>max)fail(name+'数量或格式不正确');return value;}
function unique(rows,key,name){const seen=new Set();for(const row of rows){const id=key(row);if(seen.has(id))fail(name+'包含重复记录');seen.add(id);}return seen;}
async function key(password,salt){if(typeof password!=='string'||!password.length)fail('完整备份需要设置独立的备份密码');return derive(password,salt,32,{N:32768,r:8,p:1,maxmem:64*1024*1024});}
function binary(value,size){if(typeof value!=='string'||!/^[A-Za-z0-9+/]+={0,2}$/.test(value))fail('备份加密数据格式不正确');const b=Buffer.from(value,'base64');if(b.length!==size||b.toString('base64')!==value)fail('备份加密数据格式不正确');return b;}
async function decode(envelope,password){
 if(!envelope||envelope.format!==MAGIC||![1,2].includes(envelope.version)||!['full','config'].includes(envelope.kind)||Buffer.byteLength(JSON.stringify(envelope))>MAX)fail('请选择受支持的LLHH总控备份文件（最大8MB）');
 let data;if(envelope.encrypted===true){
  if(envelope.kdf!=='scrypt-32768-8-1'||typeof envelope.body!=='string'||!/^[A-Za-z0-9+/]+={0,2}$/.test(envelope.body))fail('不支持的备份加密格式');
  const salt=binary(envelope.salt,16),iv=binary(envelope.iv,12),tag=binary(envelope.tag,16),secret=await key(password,salt);
  try{const decipher=createDecipheriv('aes-256-gcm',secret,iv);decipher.setAAD(Buffer.from(MAGIC+'/'+envelope.version));decipher.setAuthTag(tag);data=JSON.parse(Buffer.concat([decipher.update(Buffer.from(envelope.body,'base64')),decipher.final()]));}catch{fail('备份密码不正确或文件已损坏');}finally{secret.fill(0);}
 }else{if(envelope.encrypted!==false||envelope.kind!=='config')fail('完整备份必须加密');data=envelope.data;}
 if(!data||data.kind!==envelope.kind)fail('备份类型与内容不一致');return data;
}
function validate(data,store){
 const full=data.kind==='full';if(!['full','config'].includes(data.kind))fail('备份类型不正确');
 const settings=checkedSettings(data.settings,store.get('settings')),subscriptionTitle=text(data.subscriptionTitle,'订阅名称',{max:64});
 const nodes=list(data.nodes,1000,'服务器').map(n=>{const s=checkedSnapshot(n);return{...s,lines:s.lines.map(l=>({...l,state:'unknown'}))};});
 const nodeIds=unique(nodes,n=>n.nodeId,'服务器'),nodeNames=unique(nodes,n=>n.serverName,'服务器名称');void nodeNames;
 const users=list(data.users,10000,'用户').map(u=>{
  if(!u||!UUID.test(u.id)||typeof u.enabled!=='boolean'||!nullable(u.quota)||!nullable(u.expires)||!natural(u.created)||!nullable(u.deleted))fail('备份用户格式不正确');
  const trafficCycle=u.trafficCycle??'monthly';if(!trafficCycles.some(([id])=>id===trafficCycle))fail('流量周期配置错误');const quotaState=full&&u.quotaState!==undefined?checkedQuotaState(u.quotaState):null;if(quotaState&&quotaState.cycle!==trafficCycle)fail('流量周期配置不一致');
  const row={trafficCycle,...(quotaState?{quotaState}:{}),id:u.id,name:text(u.name,'用户名称',{max:u.deleted===null?48:80}),enabled:u.enabled,quota:u.quota,expires:u.expires,created:u.created,deleted:u.deleted};
  if(full){if(u.credentials?.trojan!==undefined&&!/^[A-Za-z0-9_-]{32,128}$/.test(u.credentials.trojan)||!UUID.test(u.credentials?.vmess)||!/^[A-Za-z0-9_-]{32,128}$/.test(u.credentials?.hy2)||!/^[A-Za-z0-9_-]{32,128}$/.test(u.subscription))fail('备份用户凭证格式不正确');row.credentials={vmess:u.credentials.vmess,hy2:u.credentials.hy2,...(u.credentials.trojan?{trojan:u.credentials.trojan}:{})};row.subscription=u.subscription;}
  else if(u.deleted!==null||u.credentials!==undefined||u.subscription!==undefined)fail('普通配置不能包含用户凭证或删除记录');return row;
 });
 const userIds=unique(users,u=>u.id,'用户');unique(users,u=>u.name,'用户名称');if(full)unique(users,u=>u.subscription,'订阅密钥');
 const grants=list(data.grants,40000,'线路分配').map(g=>{if(!g||!userIds.has(g.userId)||!nodeIds.has(g.nodeId)||!lineIds.includes(g.stream)||typeof g.enabled!=='boolean')fail('线路分配引用了无效用户或服务器');const n=nodes.find(n=>n.nodeId===g.nodeId);if(n.role!=='relay'||!n.lines.some(l=>l.id===g.stream))fail('线路分配引用了不存在的线路');return{userId:g.userId,nodeId:g.nodeId,stream:g.stream,enabled:g.enabled};});unique(grants,g=>g.userId+':'+g.nodeId+':'+g.stream,'线路分配');
 const days=list(data.days??[],100000,'每日统计').map(d=>{if(!full||!d||!userIds.has(d.userId)||!validDay(d.day)||![d.up,d.down,d.up+d.down,d.onlineMs].every(natural)||d.onlineMs>86400000)fail('每日统计格式不正确');return{userId:d.userId,day:d.day,up:d.up,down:d.down,onlineMs:d.onlineMs};});unique(days,d=>d.userId+':'+d.day,'每日统计');const sums=new Map();for(const d of days){const id=d.userId+':'+d.day.slice(0,7),sum=(sums.get(id)||0)+d.up+d.down;if(!Number.isSafeInteger(sum))fail('月度流量超出精确计数范围');sums.set(id,sum);}
 const seen=list(data.lastSeen??[],10000,'最后在线记录').map(s=>{if(!full||!s||!userIds.has(s.userId)||!natural(s.at))fail('最后在线记录格式不正确');return{userId:s.userId,at:s.at};});unique(seen,s=>s.userId,'最后在线记录');
 const lineNames={};if(!data.lineNames||typeof data.lineNames!=='object'||Array.isArray(data.lineNames)||Object.keys(data.lineNames).length>4000)fail('线路名称格式不正确');
 for(const [id,name]of Object.entries(data.lineNames)){const [nodeId,stream]=id.split(':');if(!nodeIds.has(nodeId)||!lineIds.includes(stream)||id!==nodeId+':'+stream)fail('线路名称引用了无效服务器');lineNames[id]=text(name,'线路名称',{max:64});}
 const notifications=validateNotificationProfiles(data.notifications);const bark=full&&data.bark?validateBark(data.bark):null;if(!full&&data.bark)fail('普通配置不能包含Bark密钥');
 if(data.nodeOrder!==undefined&&!Array.isArray(data.nodeOrder))fail('服务器排序格式错误');if(data.lineOrder!==undefined&&(!data.lineOrder||typeof data.lineOrder!=='object'||Array.isArray(data.lineOrder)))fail('线路排序格式错误');const nodeOrder=checkedOrder(data.nodeOrder?.length?data.nodeOrder:nodes.map(n=>n.nodeId),nodes.map(n=>n.nodeId)),lineOrder={};if(data.lineOrder&&Object.keys(data.lineOrder).some(id=>!nodeIds.has(id)))fail('排序引用了无效服务器');for(const n of nodes)lineOrder[n.nodeId]=checkedOrder(data.lineOrder?.[n.nodeId]??n.lines.map(l=>l.id),n.lines.map(l=>l.id));
 return{full,settings,subscriptionTitle,nodes,users,grants,days,lastSeen:seen,lineNames,notifications,bark,nodeOrder,lineOrder};
}
export function createControllerBackup(store){
 const trafficQuota=createTrafficQuota(store);
 let busy=false;
 async function exclusive(fn){if(busy)throw new HttpError(409,'正在处理备份文件，请稍候');busy=true;try{return await fn();}finally{busy=false;}}
 async function exportFile({full=false,password}={}){return exclusive(async()=>{
  if(typeof full!=='boolean')fail('请选择导出类型');
  const data=store.transaction(()=>{
   const nodes=store.db.prepare('SELECT snapshot FROM cc_nodes WHERE removed IS NULL').all().map(n=>checkedSnapshot(JSON.parse(n.snapshot))),nodeIds=new Set(nodes.map(n=>n.nodeId));
   const users=store.db.prepare('SELECT * FROM cc_users'+(full?'':' WHERE deleted IS NULL')).all().map(u=>({id:u.id,name:u.name,enabled:!!u.enabled,quota:u.quota,expires:u.expires,created:u.created,deleted:u.deleted,trafficCycle:trafficQuota.state(u.id).cycle,...(full?{quotaState:trafficQuota.state(u.id)}:{}),...(full?{credentials:JSON.parse(store.unseal(u.credentials)),subscription:u.subscription}:{})})),ids=new Set(users.map(u=>u.id));
   const grants=store.db.prepare('SELECT * FROM cc_grants').all().filter(g=>nodeIds.has(g.node_id)&&ids.has(g.user_id)).map(g=>({userId:g.user_id,nodeId:g.node_id,stream:g.stream,enabled:!!g.enabled}));
   const cfg=store.get('settings'),settings=Object.fromEntries(['serverName','rotationDays','bandwidthMbps','logRetentionDays'].map(k=>[k,cfg[k]]));
   const lastSeen=full?users.map(u=>({userId:u.id,at:Math.max(store.db.prepare('SELECT MAX(last_seen) at FROM cc_presence WHERE user_id=?').get(u.id).at||0,store.db.prepare('SELECT at FROM cc_last_seen WHERE user_id=?').get(u.id)?.at||0)})).filter(s=>s.at>0):[];
   return{nodeOrder:ordered(nodes,store.get('cc-node-order')||[],n=>n.nodeId).map(n=>n.nodeId),lineOrder:Object.fromEntries(nodes.map(n=>[n.nodeId,ordered(n.lines,store.get('cc-line-order')?.[n.nodeId]||[]).map(l=>l.id)])),kind:full?'full':'config',settings,subscriptionTitle:store.get('cc-settings')?.subscriptionTitle||cfg.serverName,nodes,users,grants,lineNames:Object.fromEntries(Object.entries(store.get('cc-line-names')||{}).filter(([id])=>nodeIds.has(id.split(':')[0]))),notifications:notificationProfiles(store),...(full?{days:store.db.prepare('SELECT user_id userId,day,up,down,online_ms onlineMs FROM cc_days').all(),lastSeen,bark:store.get('bark')?JSON.parse(store.unseal(store.get('bark'))):null}:{})};
  });
  const header={format:MAGIC,version:2,kind:data.kind,createdAt:store.clock()};let result;
  if(!full)result={...header,encrypted:false,data};else{const salt=randomBytes(16),iv=randomBytes(12),secret=await key(password,salt);try{const cipher=createCipheriv('aes-256-gcm',secret,iv);cipher.setAAD(Buffer.from(MAGIC+'/2'));const body=Buffer.concat([cipher.update(JSON.stringify(data)),cipher.final()]);result={...header,encrypted:true,kdf:'scrypt-32768-8-1',salt:salt.toString('base64'),iv:iv.toString('base64'),tag:cipher.getAuthTag().toString('base64'),body:body.toString('base64')};}finally{secret.fill(0);}}
  if(Buffer.byteLength(JSON.stringify(result))>MAX)fail('备份超过8MB，请联系开发者处理较大备份');store.audit('导出总控配置',{full});return result;
 });}
 async function preview(envelope,{password}={}){return exclusive(async()=>{const data=validate(await decode(envelope,password),store),previewToken=token();store.set('cc-import-preview',{hash:digest(previewToken),fileHash:digest(JSON.stringify(envelope)),expires:store.clock()+10*60000});return{previewToken,full:data.full,users:data.users.filter(u=>u.deleted===null).length,servers:data.nodes.length,days:data.days.length,requiresReconnect:true,credentials:data.full?'保留用户凭证和订阅密钥':'重新生成用户凭证和订阅密钥'};});}
 async function importFile(envelope,{password,confirmed=false,previewToken}={}){return exclusive(async()=>{
  const p=store.get('cc-import-preview');if(!confirmed||typeof previewToken!=='string'||!p||p.expires<=store.clock()||p.hash!==digest(previewToken)||p.fileHash!==digest(JSON.stringify(envelope)))throw new HttpError(409,'请先预览这份备份并确认导入');
  const data=validate(await decode(envelope,password),store);
  return store.transaction(()=>{
   if(store.get('cc-import-preview')?.hash!==p.hash||p.expires<=store.clock())throw new HttpError(409,'导入预览已失效，请重新预览');
   if(store.db.prepare('SELECT COUNT(*) n FROM cc_nodes').get().n||store.db.prepare('SELECT COUNT(*) n FROM cc_users').get().n)throw new HttpError(409,'请在全新总控导入；已有用户和服务器不会被覆盖');
   const ids=new Map(data.users.map(u=>[u.id,data.full?u.id:randomUUID()]));
   for(const n of data.nodes)store.db.prepare('INSERT INTO cc_nodes(id,name,role,target,report_hash,snapshot,created) VALUES(?,?,?,?,?,?,?)').run(n.nodeId,n.serverName,n.role,store.seal('null'),digest(token()),JSON.stringify(n),store.clock());
   for(const u of data.users)store.db.prepare('INSERT INTO cc_users VALUES(?,?,?,?,?,?,?,?,?)').run(ids.get(u.id),u.name,Number(u.enabled),u.quota,u.expires,store.seal(JSON.stringify(data.full?u.credentials:{vmess:randomUUID(),hy2:token(),trojan:token()})),data.full?u.subscription:digest(token()),u.deleted,u.created);
   for(const g of data.grants)store.db.prepare('INSERT INTO cc_grants VALUES(?,?,?,?)').run(ids.get(g.userId),g.nodeId,g.stream,Number(g.enabled));
   for(const d of data.days)store.db.prepare('INSERT INTO cc_days VALUES(?,?,?,?,?)').run(ids.get(d.userId),d.day,d.up,d.down,d.onlineMs);
   for(const u of data.users)trafficQuota.restore(ids.get(u.id),data.full&&u.quotaState?u.quotaState:{cycle:u.trafficCycle,period:trafficPeriod(u.trafficCycle,store.clock()).id,upAdjustment:0,downAdjustment:0});
   for(const s of data.lastSeen)store.db.prepare('INSERT INTO cc_last_seen VALUES(?,?)').run(ids.get(s.userId),s.at);
   store.set('settings',data.settings);store.set('cc-settings',{subscriptionTitle:data.subscriptionTitle});store.set('cc-line-names',data.lineNames);store.set('cc-node-order',data.nodeOrder);store.set('cc-line-order',data.lineOrder);store.set('notification-profiles',data.notifications);store.set('alert-rules',data.notifications[data.notifications.active].rules);if(data.bark)store.set('bark',store.seal(JSON.stringify(data.bark)));
   store.set('cc-awaiting-enrollment',Object.fromEntries(data.nodes.map(n=>[n.nodeId,true])));store.set('cc-import-preview',null);store.audit('导入总控配置，服务器等待重新接入',{full:data.full,users:data.users.length,servers:data.nodes.length});return{ok:true,requiresReconnect:true};
  });
 });}
 return{exportFile,preview,importFile};
}
