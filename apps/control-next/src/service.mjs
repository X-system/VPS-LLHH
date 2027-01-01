import {createPublicWatch} from './line-watch-public.mjs';
import{lineIds}from'../../../src/line-permissions.mjs';
import{tcpJobs}from'./tcp-jobs.mjs';
import{notificationProfiles}from'../../../src/alert-settings.mjs';
import {createCoordinator} from './coordinator.mjs';
import {cloudflareDomains} from './cloudflare.mjs';
import {machinePath, enrollmentPath} from './protocol.mjs';
import {HttpError} from '../../../src/validation.mjs';
import {token} from '../../../src/security.mjs';
import {digest} from '../../../src/security.mjs';
import {configurationJobs} from './configuration.mjs';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {enqueueEvent} from '../../../src/bark.mjs';
import {observeIncident} from '../../../src/incidents.mjs';
import {isIP} from 'node:net';
import{serverControls}from'./server-controls.mjs';
import{serverMetrics}from'./server-metrics.mjs';
import{enableUserPerspective}from'./traffic-perspective.mjs';
import {createNoticeInbox} from './node-notices.mjs';
import {saveWatch,watchHandling} from './line-watch-inbox.mjs';

// Mounted only in the new controller, behind the existing admin session and CSRF gate.
export function createControlNextService({store, origin, tls, fetch,model,request,enablePublicWatch=false}) {
  if(model)enableUserPerspective(store);
  const observer=createPublicWatch({store,enabled:enablePublicWatch});
  const notices=model?createNoticeInbox(store):null;
  let origins=origin?.startsWith('https://')?[origin]:[],lastAddressCheck=0,checkingAddress=null;
  function internalAddresses(){const addresses=[...new Set([...coordinator.nodes().map(n=>n.ipv4),store.get('online-ip-controller-address')].filter(ip=>isIP(ip)===4))].sort();if(JSON.stringify(addresses)!==JSON.stringify(store.get('online-ip-server-addresses')||[]))store.transaction(()=>{store.set('online-ip-server-addresses',addresses);store.db.exec('UPDATE cc_nodes SET revision=revision+1');});}
  const coordinator = createCoordinator(store,{
    onEnroll(node){if(!model)return;const secret=token();store.set('next-report-'+node.id,store.seal(secret));store.set('next-joined-'+node.id,store.clock());model.addNode({snapshot:{nodeId:node.id,serverName:node.name,role:node.role,lines:[]},reportToken:secret,pull:true});store.db.prepare('UPDATE cc_nodes SET contact=? WHERE id=?').run(store.clock(),node.id);},
    onReport(id,input){
      if(model)internalAddresses();
      if(store.get('next-disconnected-'+id))return{disconnected:true};
      if(!model)return null;
      const encoded=store.get('next-report-'+id);
      if(!encoded)throw new HttpError(401,'服务器报告身份缺失');
      const {nodeEvents,...report}=input;
      const result=model.report(id,store.unseal(encoded),report);
      // A newer transport envelope can carry a delayed runtime sample.
      // Preserve the model's acknowledgement without rolling back side data.
      if(result.ack>report.sequence)return {...result,origins,serverName:coordinator.nodes().find(n=>n.id===id)?.name};
      const watch=input.next?.lineWatch;
      if(input.next&&typeof input.next==='object'){
        const{measurements,ports,lineWatch,...info}=input.next;store.set('next-info-'+id,info);
      }
      // The two three-minute clocks are independent. Project the controller's
      // latest sample directly, without waiting for the next node probe.
      const lineWatchPublic=enablePublicWatch&&watch?observer.report(id,input.snapshot.lines):undefined;
      saveWatch(store,id,input.snapshot.lines,watch,lineWatchPublic);
      metrics?.accept(id,input);
      const node=model.nodes().find(n=>n.id===id);
      const changes=protectionAlerts(id,input,node);
      controls?.reconcile();
      let eventAcks,lineWatchAcks;
      if(Array.isArray(watch?.events)&&watch.events.length){
        try{lineWatchAcks=store.transaction(()=>notices.receiveWatch(node,watch.events,changes));}
        catch{lineWatchAcks=[];}
      }
      if(Array.isArray(nodeEvents)&&nodeEvents.length){
        // A notification problem must never block permission and usage sync.
        // Missing acknowledgements are retried in the next signed exchange.
        try{
          eventAcks=store.transaction(()=>notices.receive(node,nodeEvents,changes));
        }catch{eventAcks=[];}
      }
      const lineWatchPermits=lineWatchAcks?.length?notices.permits(node,watch.events,lineWatchAcks):[];
      return{...result,origins,...(lineWatchPublic?{lineWatchPublic}:{}),...(lineWatchPermits.length?{lineWatchPermits}:{}),serverName:coordinator.nodes().find(n=>n.id===id)?.name,...(eventAcks?{eventAcks}:{}),...(lineWatchAcks?{lineWatchAcks}:{})};
    },
    onResult(task,receipt){
      if(task.operation==='node.disconnect'&&receipt.status==='succeeded'){store.set('next-disconnected-'+task.node_id,true);if(model){const values=store.get('next-service-controls')||{};values[task.node_id]={desiredPaused:true,effectivePaused:true,pending:false,at:store.clock(),targets:[]};store.set('next-service-controls',values);for(const n of model.nodes())if(store.get('next-job-'+n.id)?.exitNodeId===task.node_id)store.db.prepare('UPDATE cc_nodes SET revision=revision+1 WHERE id=?').run(n.id);model.removeNode(task.node_id);}coordinator.revoke(task.node_id);store.audit('服务器已断开并确认停服',{id:task.node_id});return;}
      if(!model||!task.operation.startsWith('line.')||store.clock()-(store.get('next-joined-'+task.node_id)||0)<300000)return;
      const node=model.nodes().find(n=>n.id===task.node_id),line=node?.lines.find(l=>l.id===task.args.line)?.name||node?.name||'线路';
      observeIncident(store,'next-operation:'+task.node_id+':'+task.args.line,{failed:receipt.status==='failed',type:'service.failed',line,body:`“${line}”操作失败：${receipt.message}`,recoveryBody:`“${line}”操作已完成，之前的操作异常已解除。`});
      if(receipt.status==='succeeded'&&task.operation==='line.set-enabled')enqueueEvent(store,task.args.enabled?'service.started':'service.stopped',{line,body:`“${line}”已${task.args.enabled?'启动':'停止'}。`},{key:'next-task:'+task.id,cooldown:0});
    }
  });
  const controls=model?serverControls({store,model,coordinator}):null;
  const metrics=model?serverMetrics({store,model}):null;
  function protectionAlerts(id,input,node){
    const faults=input.next?.protectiveStops;
    if(!Array.isArray(faults)||faults.length>lineIds.length||faults.some(f=>!lineIds.includes(f?.stream)||!['guard','access','metering'].includes(f.reason)||!Number.isSafeInteger(f.at)))return;
    if(!node)return;
    const changes=new Map();
    for(const line of node.lines){
      const fault=faults.find(f=>f.stream===line.id),key='next-line:'+id+':'+line.id;
      let delivery;
      if(fault)delivery=observeIncident(store,key,{failed:true,type:'service.failed',line:line.name,body:`服务器「${node.name}」的「${line.name}」因${fault.reason==='access'?'用户权限同步失败':fault.reason==='metering'?'流量统计异常':'出口保护异常'}已保护性停止。`});
      else if(['available','stopped'].includes(line.state))delivery=observeIncident(store,key,{failed:false,line:line.name,recoveryType:line.state==='stopped'?'monitor.closed':'monitor.recovered',recoveryBody:line.state==='stopped'?`「${line.name}」已主动停止，自动恢复已取消。`:`「${line.name}」已确认恢复运行。`});
      if(delivery)changes.set(line.id,{open:!!fault,delivery});
    }
    return changes;
  }
  const paths = new Set([machinePath, enrollmentPath,'/machine/v2/update','/machine/v2/ip-admission']);
  const tcp=tcpJobs({store,coordinator});
  const jobs=configurationJobs({store,coordinator,fetch,tcp});
  function download(req,res,path){
    if(!['/machine/v2/install','/machine/v2/package'].includes(path))return false;
    if(req.method!=='GET'||!req.socket.encrypted){res.destroy();return true;}
    const match=/^Bearer ([a-f0-9-]{36})\.([A-Za-z0-9_-]{32,128})$/.exec(req.headers.authorization||'');
    const invite=match&&store.db.prepare('SELECT * FROM next_invites WHERE id=?').get(match[1]);
    if(!invite||invite.expires<=store.clock()||invite.node_id||invite.secret_hash!==digest(match[2])){res.destroy();return true;}
    const bundle=readFileSync(process.env.LLHH_NEXT_PACKAGE||new URL('../../../data/control-next-package.tar.gz',import.meta.url));
    if(path.endsWith('/package')){res.writeHead(200,{'Content-Type':'application/gzip','Content-Length':bundle.length});res.end(bundle);return true;}
    const join={origin,invite:{id:invite.id,secret:match[2],controllerId:coordinator.publicIdentity.id,controllerKey:coordinator.publicIdentity.publicKey},role:invite.role};
    const script=readFileSync(new URL('../bootstrap-node.sh',import.meta.url),'utf8').replace('@@JOIN@@',Buffer.from(JSON.stringify(join)).toString('base64')).replace('@@CHECKSUM@@',createHash('sha256').update(bundle).digest('hex'));
    res.writeHead(200,{'Content-Type':'text/x-shellscript; charset=utf-8'});res.end(script);return true;
  }
  function machine(path, envelope, {deferFull=false,address}={}) {
    try {
      if(path==='/machine/v2/ip-admission')return coordinator.ipAdmission(envelope,input=>{if(!model)throw new HttpError(501,'当前实例不支持在线IP监控');if(input.operation==='snapshot'){const previous=model.onlineIPs.accept(input.nodeId,{sampledAt:input.at,onlineIps:input.snapshot});model.onlineIPs.renew(input.nodeId,input.leases||[],input.at);model.onlineIPs.alertNode(input.nodeId,previous);return{allowed:true,blocked:model.onlineIPs.denied(input.nodeId,input.leases)};}const granted=store.db.prepare('SELECT 1 FROM cc_grants g JOIN cc_users u ON u.id=g.user_id WHERE g.node_id=? AND g.user_id=? AND g.stream=? AND g.enabled=1 AND u.deleted IS NULL AND u.enabled=1').get(input.nodeId,input.userId,input.stream);if(!granted&&!input.release)return{allowed:false,reason:'用户或线路未授权'};return model.onlineIPs.admit(input);});
      if(path==='/machine/v2/update'){
        let bundle;
        // Authenticate before accessing the installation cache, including when it is missing.
        const metadata=coordinator.packageResponse(envelope,()=>{
          bundle=readFileSync(process.env.LLHH_NEXT_PACKAGE||new URL('../../../data/control-next-package.tar.gz',import.meta.url));
          return{sha256:createHash('sha256').update(bundle).digest('hex'),version:'0.1.0-test2'};
        });
        return{metadata,archive:bundle.toString('base64')};
      }
      if(path===enrollmentPath)return coordinator.enroll(envelope);
      const result=coordinator.exchange(envelope,deferFull);
      const observed=reply=>{
        if(enablePublicWatch&&address&&envelope.value.report)observer.observe(envelope.value.nodeId,address);
        return reply;
      };
      return result?.then?result.then(observed):observed(result);
    }catch(error){if([400,401].includes(error.status))error.silent=true;throw error;}
  }
  function disconnectView(id){const task=store.db.prepare("SELECT id FROM next_tasks WHERE node_id=? AND operation='node.disconnect' ORDER BY created DESC,rowid DESC LIMIT 1").get(id);return task?coordinator.taskView(task.id):null;}
  function withWatch(nodes){
    const watches=new Map(nodes.filter(node=>node.lineWatch).map(node=>[node.id,node.lineWatch]));
    return coordinator.nodes().map(n=>watches.has(n.id)?{...n,lineWatch:watches.get(n.id)}:n);
  }
  async function api(path, method, input) {
    if(path.startsWith('network-history/')&&method==='GET'&&metrics)return metrics.networkHistory(path.slice(16));
    if(path==='panel/domains'&&method==='GET'){
      if(!request)throw new HttpError(501,'当前实例未连接系统执行器');
      const secret=store.get('next-cf-token');if(!secret)throw new HttpError(409,'请先保存 CF 令牌');
      const info=await request('inspect'),cert=await request('certificate-status');
      return{domains:await cloudflareDomains({token:store.unseal(secret),fetch}).matching(info.publicIPv4),currentDomain:cert.certificateDomain||cert.domain||null};
    }
    if (path === 'nodes' && method === 'GET') return {nodes: withWatch(model?.nodes()||[])};
    const noticeHistory=/^nodes\/([A-Za-z0-9_-]{1,80})\/notifications$/.exec(path);
    if(notices&&noticeHistory&&method==='GET'){
      if(!coordinator.nodes().some(n=>n.id===noticeHistory[1]))throw new HttpError(404,'服务器不存在');
      return {events:notices.history(noticeHistory[1])};
    }
    if(path==='state'&&method==='GET'){
     const nodes=metrics?model.nodes():[];
     return{nodes:withWatch(nodes).map(n=>({...n,info:store.get('next-info-'+n.id)||null,disconnect:disconnectView(n.id),job:store.get('next-job-'+n.id)||null,tcpJob:tcp.view(n.id),service:controls?.view(n.id),metrics:metrics?.view(n.id,nodes)})),cloudflare:!!store.get('next-cf-token'),bandwidthNotifications:{configured:!!store.get('bark'),enabled:notificationProfiles(store).enabled!==false&&notificationProfiles(store)[notificationProfiles(store).active].events.includes('host.bandwidth')},communication:{preferred:origins[0]||null,origins}};
    }
    const disconnect=/^nodes\/([A-Za-z0-9_-]{1,80})\/disconnect$/.exec(path);
    if(disconnect&&method==='POST'){
      if(input.confirmed!==true)throw new HttpError(400,'请确认断开服务器');
      const id=disconnect[1],n=coordinator.nodes().find(n=>n.id===id);if(!n)throw new HttpError(404,'服务器不存在');
      if(store.get('next-job-'+id)?.state==='running'||['queued','running'].includes(tcp.view(id)?.state))throw new HttpError(409,'请等待当前配置完成后再断开');
      const pending=store.db.prepare("SELECT id FROM next_tasks WHERE node_id=? AND operation='node.disconnect' AND status IN ('queued','running')").get(id);
      return pending?coordinator.taskView(pending.id):coordinator.queue(id,'node.disconnect',{}, {ttl:3600000});
    }
    const tcpRoute=/^nodes\/([A-Za-z0-9_-]{1,80})\/tcp$/.exec(path);
    if(tcpRoute&&method==='POST'){const id=tcpRoute[1];if(['queued','running'].includes(disconnectView(id)?.status))throw new HttpError(409,'服务器正在断开');if(store.get('next-job-'+id)?.state==='running')throw new HttpError(409,'请等待线路配置完成');return tcp.start(id,input.mode);}
    const bandwidth=/^nodes\/([A-Za-z0-9_-]{1,80})\/bandwidth$/.exec(path);
    if(bandwidth&&metrics&&method==='PUT')return metrics.save(bandwidth[1],input);
    const server=/^nodes\/([A-Za-z0-9_-]{1,80})(?:\/(service))?$/.exec(path);
    if(server&&controls&&method==='PUT'){if(['queued','running'].includes(disconnectView(server[1])?.status))throw new HttpError(409,'服务器正在断开');if(server[2])return controls.pause(server[1],input.paused);return controls.rename(server[1],input.name);}
    const nodeCert=/^nodes\/([A-Za-z0-9_-]{1,80})\/certificate$/.exec(path);if(nodeCert&&method==='POST'){if(input.termsAccepted!==true)throw new HttpError(400,'请先同意证书服务条款');const old=store.get('next-job-'+nodeCert[1]);return jobs.start({nodeId:nodeCert[1],domain:input.domain,protocols:old?.protocols||['hy2'],exitNodeId:old?.exitNodeId||null,renewOnly:true,termsAccepted:true});}
    if(path==='configure'&&method==='POST'){if(['queued','running'].includes(disconnectView(input.nodeId)?.status)||input.exitNodeId&&['queued','running'].includes(disconnectView(input.exitNodeId)?.status))throw new HttpError(409,'服务器正在断开，请等待完成');if(controls?.view(input.nodeId).paused||model?.nodes().find(n=>n.id===input.nodeId)?.lines.some(l=>l.paused)||input.exitNodeId&&controls?.view(input.exitNodeId).paused)throw new HttpError(409,'请先恢复相关服务器服务');return jobs.start(input);}
    if (path === 'invites' && method === 'POST') {
      if (!tls?.cert || !origin?.startsWith('https://')) throw new HttpError(409, '请先为总控启用有效 HTTPS，再生成服务器安装接入信息');
      const invite=coordinator.createInvite(input),auth=invite.id+'.'+invite.secret;
      const command=`apt-get -qq -o DPkg::Lock::Timeout=180 update && apt-get -qq -y -o DPkg::Lock::Timeout=180 install curl ca-certificates && f=$(mktemp) && curl -fsSL --retry 2 -H 'Authorization: Bearer ${auth}' '${origin}/machine/v2/install' -o "$f" && bash "$f"`;
      return {...invite,command};
    }
    if(path==='tasks'&&method==='POST'){if(input.operation==='node.disconnect')throw new HttpError(400,'请使用确认断开的操作入口');if(input.operation==='tcp.configure')throw new HttpError(400,'请使用服务器TCP加速配置入口');if(['queued','running'].includes(disconnectView(input.nodeId)?.status))throw new HttpError(409,'服务器正在断开');if(model?.nodes().find(n=>n.id===input.nodeId)?.lines.some(l=>l.id===input.args?.line&&l.paused))throw new HttpError(409,'请先恢复服务器服务');return coordinator.queue(input.nodeId,input.operation,input.args);}
    const task = /^tasks\/([a-f0-9-]{36})$/.exec(path);
    if (task && method === 'GET') return coordinator.taskView(task[1]);
    if (path === 'cloudflare' && method === 'GET') return {configured: !!store.get('next-cf-token')};
    if (path === 'cloudflare' && method === 'PUT') {
      await cloudflareDomains({token: input.token, fetch}).matching('0.0.0.0');
      store.set('next-cf-token', store.seal(input.token));
      return {configured: true};
    }
    const domain = /^nodes\/([A-Za-z0-9_-]{1,80})\/domains$/.exec(path);
    if (domain && method === 'GET') {
      const node = coordinator.nodes().find(row => row.id === domain[1]);
      if (!node) throw new HttpError(404, '服务器不存在');
      const encoded = store.get('next-cf-token');
      if (!encoded) throw new HttpError(409, '请先配置 CF 令牌');
      return {domains: await cloudflareDomains({token: store.unseal(encoded), fetch}).matching(node.ipv4)};
    }
    throw new HttpError(404, '此项新总控功能尚未接通');
  }
  async function certificateSettings(data){
    const current=new URL(origin),usingIp=origins.some(value=>isIP(new URL(value).hostname)===4);
    if(coordinator.nodes().length&&!isIP(current.hostname)&&data.domain!==current.hostname&&!usingIp)throw new HttpError(409,'当前节点使用此域名通信，IP证书尚未就绪；为避免中断，暂不能更换总控域名');
    const secret=store.get('next-cf-token');if(!secret)throw new HttpError(409,'请先在域名授权中保存 CF 令牌');
    const info=await request('inspect'),records=await cloudflareDomains({token:store.unseal(secret),fetch}).matching(info.publicIPv4),record=records.find(r=>r.domain===data.domain);
    if(!record||record.proxied)throw new HttpError(409,'请选择指向本机且未开启代理的域名');
    let email=store.get('next-certificate-email');
    if(typeof email!=='string'||!email){email='llhh-'+token().slice(0,12)+'@'+record.domain;store.set('next-certificate-email',email);}
    return{...data,token:store.unseal(secret),zoneId:record.zoneId,email};
  }
  function tick(){
    controls?.reconcile();tcp.tick();jobs.tick();metrics?.tick();
    if(request&&!checkingAddress&&store.clock()-lastAddressCheck>60000){lastAddressCheck=store.clock();checkingAddress=Promise.allSettled([request('inspect').then(info=>{if(model&&isIP(info?.publicIPv4)===4){store.set('online-ip-controller-address',info.publicIPv4);internalAddresses();}}),request('pairing-ip-certificate').then(value=>{const candidates=[];if(value?.ip&&isIP(value.ip)===4&&value.notAfter>store.clock()){const url=new URL(origin);url.hostname=value.ip;url.protocol='https:';candidates.push(url.origin);}if(origin?.startsWith('https://'))candidates.push(origin);origins=[...new Set(candidates)];})]).finally(()=>{checkingAddress=null;});}
    const nodes=model?.nodes()||[];
    notices?.checkBoots(nodes);
    if(enablePublicWatch)observer.tick(nodes,coordinator.nodes());
    for(const node of nodes){
      if(!node.online||store.clock()-(store.get('next-joined-'+node.id)||0)<300000||store.get('next-job-'+node.id)?.state==='running')continue;
      for(const line of node.lines.filter(l=>!watchHandling(node,l.id)&&!(store.get('next-info-'+node.id)?.protectiveStops||[]).some(f=>f.stream===l.id)))observeIncident(store,'next-line:'+node.id+':'+line.id,{failed:line.state==='unavailable'&&!line.paused,type:'service.failed',line:line.name,body:`“${line.name}”运行异常，请检查线路。`,recoveryType:line.state==='stopped'||line.paused?'monitor.closed':'monitor.recovered',recoveryBody:line.paused?`“${line.name}”服务已暂停，本次异常监控结束。`:line.state==='stopped'?`“${line.name}”已主动停止，本次异常监控结束。`:`“${line.name}”已恢复正常。`,graceMs:15000});
    }
  }
  return {coordinator, paths, machine, api,download,certificateSettings,tick,async close(){await observer.close();await jobs.close();await checkingAddress;}};
}
