import {overviewPage} from './overview-page.mjs';
import{subscriptionAddress}from'../../../src/subscriptions.mjs';
import{createControllerBackup}from'./backup.mjs';
import QRCode from'qrcode';
import{createProxySettings}from'../../control-next/src/proxy-settings.mjs';
import{createProxyEdits}from'../../control-next/src/proxy-edit.mjs';
import{observeIncident}from'../../../src/incidents.mjs';
import {token,digest} from '../../../src/security.mjs';
import {HttpError,text} from '../../../src/validation.mjs';
import {createControllerModel,checkedSnapshot} from './model.mjs';
import {decodeControllerInvite,controllerRequest,controllerReportPath,tlsFingerprint} from './transport.mjs';

export function createControllerService({store,origin,tls,transport=controllerRequest,allowLocal=false,startupGrace=0,proxyEnabled=false}){
 const model=createControllerModel(store),backup=createControllerBackup(store),startedAt=store.clock();let connecting=false,repairing=null,releaseCursor=0,confirmCursor=0;
 const proxy=proxyEnabled?createProxySettings({store,model,origin,tls}):null;
 const proxyEdits=proxy?createProxyEdits({store,model,proxy}):null;
 async function connect(input){
  if(connecting)throw new HttpError(409,'正在接入服务器，请等待检查结果');
  if(!origin?.startsWith('https://')||!tls?.cert)throw new HttpError(409,'总控面板当前仍使用HTTP，请先在总控的“面板设置 → 访问地址”启用HTTPS，再接入服务器；仅中转端启用HTTPS还不够');
  const invite=decodeControllerInvite(input.invite);connecting=true;
  try{
   const inspect=await transport(invite,{action:'inspect'},{allowLocal});inspect.snapshot=checkedSnapshot(inspect.snapshot);
   const key='cc-pending-'+inspect.snapshot?.nodeId;let pending=store.get(key);
   if(!pending){pending={reportToken:token()};store.set(key,store.seal(JSON.stringify(pending)));}else pending=JSON.parse(store.unseal(pending));
   const finish=async node=>{try{await transport(model.nodeTarget(node.id),{action:'confirm',controllerId:store.get('identity')},{allowLocal});store.set(key,null);return{node};}catch{return{node,confirmationPending:true,message:'已接入，正在后台完成通信配置。'};}};
   if(pending.registered&&pending.inviteDigest===digest(input.invite)){const node=model.nodes().find(n=>n.id===inspect.snapshot.nodeId);if(node)return await finish(node);}
   let replaceNodeId=input.replaceNodeId;
   if(pending.registered&&!replaceNodeId&&model.nodes().some(n=>n.id===inspect.snapshot.nodeId&&n.lastContact===null)){store.set('cc-awaiting-enrollment',{...store.get('cc-awaiting-enrollment'),[inspect.snapshot.nodeId]:true});replaceNodeId=inspect.snapshot.nodeId;}
   const replacement=model.enrollmentPlan(inspect.snapshot,replaceNodeId);
   const bound=await transport(invite,{action:'bind',controllerId:store.get('identity'),reportTarget:{url:new URL(controllerReportPath,origin).href,fingerprint:tlsFingerprint(tls.cert),token:pending.reportToken}},{allowLocal});
   const node=model.addNode({snapshot:bound.snapshot,target:bound.target,reportToken:pending.reportToken,replaceNodeId:replacement});store.set(key,store.seal(JSON.stringify({...pending,registered:true,inviteDigest:digest(input.invite)})));const releases=store.get('cc-releases')||{};delete releases[node.id];store.set('cc-releases',releases);return await finish(node);
  }finally{connecting=false;}
 }
 async function api(path,method,input,requestOrigin,query){
  if(path==='overview'&&method==='GET'&&query?.has('page'))return overviewPage(store,model,query);
  if(path==='backup/export'&&method==='POST')return backup.exportFile(input);
  if(path==='backup/preview'&&method==='POST')return backup.preview(input.backup,{password:input.password});
  if(path==='backup/import'&&method==='POST'){if(connecting)throw new HttpError(409,'请等待服务器接入完成');return backup.importFile(input.backup,{password:input.password,previewToken:input.previewToken,confirmed:input.confirmed});}
  if(path==='overview'&&method==='GET'){const nodes=model.nodes(),users=model.users(),deleted=model.deletedUsage();return{nodes,users,deleted,totals:{users:users.length,online:users.filter(u=>u.online).length,up:users.reduce((s,u)=>s+u.usage.month.up,deleted.up),down:users.reduce((s,u)=>s+u.usage.month.down,deleted.down),speedUp:users.reduce((s,u)=>s+u.speedUp,0),speedDown:users.reduce((s,u)=>s+u.speedDown,0)}};}
  if(path.startsWith('history/')&&method==='GET')return model.history(path.slice(8));
  if(path==='order'&&method==='PUT')return model.saveOrder(input);
  if(path==='lines/names'&&method==='PUT')return model.renameLines(input.lines);
  if(path==='lines/name'&&method==='PUT')return model.renameLine(input.nodeId,input.id,input.name);
  const remove=/^nodes\/([A-Za-z0-9_-]{1,80})$/.exec(path);if(remove&&method==='DELETE'){if(input.confirmed!==true)throw new HttpError(409,'移除后将撤销该服务器的用户线路，请确认');const id=remove[1],pending=model.nodes().find(n=>n.id===id)?.awaitingEnrollment;model.removeNode(id);if(!pending)store.set('cc-releases',{...store.get('cc-releases'),[id]:store.seal(JSON.stringify(model.nodeTarget(id)))});observeIncident(store,'controller-node:'+id,{failed:false,recoveryType:'monitor.closed',recoveryBody:'服务器已从总控移除，已结束该服务器的异常监控。'});void repair();return{ok:true};}
  if(path==='nodes'&&method==='GET')return{nodes:model.nodes()};
  if(path==='nodes'&&method==='POST')return connect(input);
  if(path==='users'&&method==='GET')return{users:model.users(),deleted:model.deletedUsage()};
  if(path==='users'&&method==='POST')return{user:model.saveUser(input)};
  const ipDetails=/^users\/([a-f0-9-]{36})\/online-ips$/.exec(path);if(ipDetails&&method==='GET'){if(!store.db.prepare('SELECT 1 FROM cc_users WHERE id=? AND deleted IS NULL').get(ipDetails[1]))throw new HttpError(404,'用户不存在');return model.onlineIPs.details(ipDetails[1]);}
  const reset=/^users\/([a-f0-9-]{36})\/subscription\/reset$/.exec(path);
  if(reset&&method==='POST'){if(input.confirmed!==true)throw new HttpError(409,'重置后旧订阅链接立即失效，请确认');return model.resetSubscription(reset[1]);}
  const access=/^users\/([a-f0-9-]{36})\/subscription-access$/.exec(path);if(access&&method==='PUT'){proxyEdits?.locked(access[1]);return{subscriptionAccess:model.setSubscriptionAccess(access[1],input)};}
  const proxyEdit=/^users\/([a-f0-9-]{36})\/proxy\/edit(?:\/(apply|port|commit|cancel|status))?$/.exec(path);
  if(proxyEdit&&proxyEdits&&method==='POST'){const id=proxyEdit[1],operation=proxyEdit[2];if(!operation)return proxyEdits.begin(id);if(operation==='status'){proxyEdits.tick();return proxyEdits.read(id,input.session);}if(operation==='cancel')return proxyEdits.cancel(id,input.session);return proxyEdits[operation](id,input);}
  const proxyPort=/^users\/([a-f0-9-]{36})\/proxy\/port$/.exec(path);if(proxyPort&&proxy&&method==='POST'){proxyEdits.locked(proxyPort[1]);return proxy.changePort(proxyPort[1]);}
  const proxyPreview=/^users\/([a-f0-9-]{36})\/proxy\/preview$/.exec(path);if(proxyPreview&&proxy&&method==='POST')return proxy.preview(proxyPreview[1]);
  const proxyPath=/^users\/([a-f0-9-]{36})\/proxy$/.exec(path);
  if(proxyPath&&proxy){if(method==='GET')return proxy.view(proxyPath[1]);if(method==='PUT'){proxyEdits.locked(proxyPath[1]);const prepared=await proxy.prepare(proxyPath[1],input);return store.transaction(()=>{proxyEdits.locked(proxyPath[1]);return proxy.beginApply(proxyPath[1],prepared);});}}
  const user=/^users\/([a-f0-9-]{36})$/.exec(path),subscription=/^users\/([a-f0-9-]{36})\/subscription$/.exec(path);
  if(user&&method==='PUT'){
   proxyEdits?.locked(user[1]);
   const{proxy:proxyInput,...basic}=input;
   if(proxyInput!==undefined&&!proxy)throw new HttpError(400,'当前面板不支持用户代理');
   const prepared=proxyInput===undefined?null:await proxy.prepare(user[1],proxyInput,{grants:basic.grants});
   const wasEligible=proxy?.resolve(user[1]);
   return store.transaction(()=>{proxyEdits?.locked(user[1]);const saved=model.saveUser(basic,user[1]);if(proxy&&!wasEligible)proxy.touch(user[1]);return{user:saved,...(prepared?{proxy:proxy.beginApply(user[1],prepared)}:{})};});
  }
  if(user&&method==='DELETE'){if(input.confirmed!==true)throw new HttpError(409,'删除后订阅立即失效，请确认');const result=model.deleteUser(user[1]);observeIncident(store,'controller-quota:'+user[1],{failed:false,recoveryType:'monitor.closed',recoveryBody:'用户已删除，已结束该用户的流量额度监控。'});return result;}
  if(subscription&&method==='GET'){const sub=model.subscription(subscription[1]),user=model.user(subscription[1]),url=subscriptionAddress(requestOrigin,sub.token,store.get('cc-settings')?.subscriptionTitle||store.get('settings').serverName);return{userName:user.name,url,qr:await QRCode.toDataURL(url,{width:280,margin:4,errorCorrectionLevel:'M'}),subscriptionAccess:user.subscriptionAccess};}
  if(path==='settings'&&method==='GET')return{subscriptionTitle:store.get('cc-settings')?.subscriptionTitle||store.get('settings').serverName};
  if(path==='settings'&&method==='PUT'){const subscriptionTitle=text(input.subscriptionTitle,'订阅名称',{max:64});store.set('cc-settings',{subscriptionTitle});store.audit('修改总控订阅名称');return{subscriptionTitle};}
  throw new HttpError(404,'该总控功能不存在');
 }
 function monitor(){for(const node of model.nodes())if(!(store.get('next-joined-'+node.id)>store.clock()-300000)&&(!startupGrace||node.online||store.clock()-startedAt>=startupGrace))observeIncident(store,'controller-node:'+node.id,{failed:node.lastContact!==null&&!node.online,type:'service.failed',line:node.name,body:`服务器“${node.name}”与总控通信中断，请检查服务器网络和后台服务。`,recoveryBody:`服务器“${node.name}”已恢复与总控通信。`});model.refreshQuotas();
  model.onlineIPs.monitor();
  const incidents=store.get('notification-incidents')||{};
  for(const user of store.db.prepare('SELECT u.id,u.name,u.enabled,u.quota,q.used FROM cc_users u LEFT JOIN cc_quota_index q ON q.id=u.id WHERE u.deleted IS NULL').iterate()){
   const used=user.used??0;
   if(!(user.enabled&&user.quota>0&&used>=user.quota*.9)&&!incidents['controller-quota:'+user.id])continue;
   observeIncident(store,'controller-quota:'+user.id,{failed:user.enabled&&user.quota!==null&&user.quota>0&&used>=user.quota*.9,type:'user.quota',line:`用户“${user.name}”的流量额度`,user:user.name,body:`用户“${user.name}”本周期已使用${Math.floor(user.quota?used/user.quota*100:0)}%的流量额度。`,recoveryBody:`用户“${user.name}”的流量额度提醒已解除。`});}store.set('worker-health',{at:store.clock(),ok:true});}
 function repair(){proxyEdits?.tick();monitor();if(repairing)return repairing;repairing=(async()=>{const releases=Object.entries(store.get('cc-releases')||{}),offset=releases.length?releaseCursor%releases.length:0;releaseCursor+=3;for(const [id,encoded] of releases.slice(offset).concat(releases.slice(0,offset)).slice(0,3)){try{await transport(JSON.parse(store.unseal(encoded)),{action:'release',controllerId:store.get('identity'),confirmed:true},{allowLocal});const pending=store.get('cc-releases')||{};if(pending[id]===encoded)delete pending[id];store.set('cc-releases',pending);}catch{}}const waiting=model.nodes().filter(n=>n.lastContact===null&&!n.awaitingEnrollment),start=waiting.length?confirmCursor%waiting.length:0;confirmCursor+=3;for(const node of waiting.slice(start).concat(waiting.slice(0,start)).slice(0,3)){try{await transport(model.nodeTarget(node.id),{action:'confirm',controllerId:store.get('identity')},{allowLocal});store.set('cc-pending-'+node.id,null);}catch{}}})().finally(()=>{repairing=null;});return repairing;}
 return{model,api,repair,wait:()=>repairing||Promise.resolve()};
}
