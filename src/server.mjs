import{subscriptionResponse}from'./subscription-response.mjs';
import{recordDiagnostic,diagnosticEntries}from'./diagnostic-log.mjs';
import{randomUUID as diagnosticId}from'node:crypto';
import{sendStaticAsset}from'./static-assets.mjs';
import{createPortChanges}from'./port-change.mjs';
import{createAttCommunication,attIdentityPath}from'./att-communication.mjs';
import{saveLineOrder}from'./line-catalog.mjs';
import{controllerHealth}from'../apps/controller/src/health.mjs';
import{createControllerHost}from'../apps/controller/src/host.mjs';
import{createControllerService}from'../apps/controller/src/service.mjs';
import{createControlNextService}from'../apps/control-next/src/service.mjs';
import{createControllerNode}from'../apps/controller/src/node.mjs';
import{controllerPath,controllerReportPath}from'../apps/controller/src/transport.mjs';
import{controllerManaged}from'./controller-mode.mjs';
import{createManagementServer,hardenHttpServer,drainOnClose}from'./management-server.mjs';
import{createPairingChannel}from'./pairing-channel.mjs';
import{savePeerOrder}from'./peer-order.mjs';
import{createLoginProtection}from'./login-protection.mjs';
import{updateActive,updatePage,updatePageCss}from'./update-page.mjs';
import{delegateNotification,notificationRelayStatus}from'./notification-relay.mjs';
import{createNodeHealth,publicProbeIPv4}from'./node-health.mjs';
import{networkInterfaces}from'node:os';
import{isIP}from'node:net';
import{compareVersions,parseVersion}from'./versions.mjs';
import{observeUpdateNotices,emitUpdateNotice}from'./update-notices.mjs';
import http from 'node:http';
import https from 'node:https';
import { readFileSync,writeFileSync,unlinkSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { openStore } from './store.mjs';
import { RateLimiter, token, digest, verifyPassword, hashPassword } from './security.mjs';
import { HttpError, settings as validateSettings, user as validateUser, text } from './validation.mjs';
import { barkStatus,validateBark,configureBark,sendBark,dispatchEvents,enqueueEvent } from './bark.mjs';
import { exportBackup,previewBackup,importBackup,rollbackImport } from './backup.mjs';
import { agentRequest } from './agent-client.mjs';
import { networkView,relayView,saveNetwork,saveRelay,serviceAction,liveUsers,readSecret } from './deployment.mjs';
import { clientLinks } from './core-config.mjs';
import { switchRole } from './roles.mjs';
import { diagnostics } from './diagnostics.mjs';
import { appearanceView,configureAppearance,appearanceAsset } from './appearance.mjs';
import { indexSubscriptions,subscription,subscriptionAddress } from './subscriptions.mjs';
import QRCode from 'qrcode';
import { alertRules,configureAlertRules } from './metrics.mjs';
import { peerView } from './tunnel-stats.mjs';
import { lineUsage } from './line-usage.mjs';
import {createHistorySampler,readHistory}from'./history.mjs';
import { nodeSnapshot } from './controller-contract.mjs';
import{linePermissions,saveLines}from'./line-permissions.mjs';
import{catalog,subscriptionSettings,saveSubscriptionSettings,linkPresentation}from'./line-catalog.mjs';
import{deleteUser,userUsage,deletedUsage,monthlyUserUsage}from'./user-ledger.mjs';
import{createOnboarding,resumeSetup}from'./onboarding.mjs';
import{createPairing}from'./pairing.mjs';
import{pairingPath}from'./pairing-transport.mjs';
import{connectionStates}from'./line-state.mjs';
import{createLineActionQueue}from'./line-action-queue.mjs';
import{notificationSettingsView,saveNotificationProfile,setNotificationEnabled,notificationTestMessage}from'./alert-settings.mjs';
import{createPanelCertificateFlow}from'../apps/control-next/src/panel-certificate-flow.mjs';

const controllerAssets=new Set(['next-ui.js','next-ui.css','controller.js','controller.css','backup-ui.js','maintenance-ui.js','access-ui.js','alerts-ui.js','updates-ui.js']);
const publicDirectory = fileURLToPath(new URL('../public/', import.meta.url));
const assets = new Map([['', ['index.html','text/html; charset=utf-8']],...['ui-skeleton.mjs','ui-subscription-access.mjs','ui-access-change.mjs','ui-access-probe.mjs','ui-diagnostics.mjs','ui-startup.js','ui-dialog.mjs','ui-activation.mjs','ui-port-change.mjs','ui-communication.mjs','ui-order.mjs','app.js','ui-controller-link.mjs','ui-alert-settings.mjs','ui-updates.mjs','presence.mjs','ui-kit.mjs','ui-help.mjs','ui-pages.mjs','ui-peer-order.mjs','ui-config.mjs','ui-mobile.mjs','ui-monitor.mjs','ui-feedback.mjs','ui-health.mjs','ui-user-details.mjs','ui-first-user.mjs','ui-request.mjs','ui-onboarding.mjs','ui-pairing.mjs','ui-service-settings.mjs'].map(name=>[name,[name,'text/javascript; charset=utf-8']]),...['ui-dialog.css','ui-activation.css','style.css','ui-style.css','ui-mobile.css','ui-monitor.css','ui-feedback.css','ui-health.css'].map(name=>[name,[name,'text/css; charset=utf-8']]),['login-background.png',['login-background.png','image/png']]]);
assets.set('ui-clipboard.mjs',['ui-clipboard.mjs','text/javascript; charset=utf-8']);
assets.set('traffic-cycle.mjs',['traffic-cycle.mjs','text/javascript; charset=utf-8']);
assets.set('app.webmanifest',['app.webmanifest','application/manifest+json; charset=utf-8']);
assets.set('app-icon.png',['app-icon.png','image/png']);
assets.set('app-loader.svg',['app-loader.svg','image/svg+xml; charset=utf-8']);
assets.set('ui-brand.mjs',['ui-brand.mjs','text/javascript; charset=utf-8']);
assets.set('ui-messages.mjs',['ui-messages.mjs','text/javascript; charset=utf-8']);
assets.set('ui-notice-sound.mjs',['ui-notice-sound.mjs','text/javascript; charset=utf-8']);
for(const name of ['notice-success.wav','notice-processing.wav','notice-error.wav','notice-health.wav'])assets.set(name,[name,'audio/wav']);
assets.set('ui-user-proxy.mjs',['ui-user-proxy.mjs','text/javascript; charset=utf-8']);
const DAY = 86400_000;
const controllerVersion=JSON.parse(readFileSync(new URL('../apps/controller/package.json',import.meta.url),'utf8')).version;
const controlNextVersion=JSON.parse(readFileSync(new URL('../apps/control-next/package.json',import.meta.url),'utf8')).version;
const nodeVersion=JSON.parse(readFileSync(new URL('../package.json',import.meta.url),'utf8')).version;

export async function createApp(options = {}) {
  if(options.controlNext&&!options.controller)throw new Error('新总控功能只能由总控程序启用');
  const appVersion=options.controlNext?controlNextVersion:options.controller?controllerVersion:nodeVersion;
  const configuredOrigins=new Map();
  for(const value of [options.origin,...(options.allowedOrigins||[])].filter(Boolean)){
    const parsed=new URL(value);
    if(!['http:','https:'].includes(parsed.protocol)||parsed.origin!==value||options.origin&&parsed.protocol!==new URL(options.origin).protocol&&!(new URL(options.origin).protocol==='https:'&&parsed.protocol==='http:'&&isIP(parsed.hostname)===4&&options.allowIpAccess!==false))throw new Error('管理访问地址配置错误');
    configuredOrigins.set(parsed.protocol+'//'+parsed.host,parsed.origin);
  }
  if(!options.origin&&configuredOrigins.size)throw new Error('额外访问地址需要配置主管理地址');
  function requestOrigin(req){
    if(options.allowIpAccess===false){let host;try{host=new URL('http://'+req.headers.host).hostname.replace(/^\[|\]$/g,'');}catch{return null;}if(isIP(host))return null;}
    const scheme=req.socket.encrypted?'https:':!tls&&!options.production&&!options.httpFallback&&options.origin?new URL(options.origin).protocol:'http:';const configured=configuredOrigins.get(scheme+'//'+req.headers.host);if(configured)return configured;
    if(!options.origin)return null;
    // A changed host IP must work without accepting arbitrary Host headers or DNS.
    // Only literal, currently assigned public IPv4s on this actual listener qualify.
    const match=/^((?:\d{1,3}\.){3}\d{1,3})(?::([1-9]\d{0,4}))?$/.exec(req.headers.host||'');
    if(!match||!publicProbeIPv4(match[1]))return null;
    const protocol=new URL(options.origin).protocol;if(scheme!==protocol)return null;const port=Number(match[2]||(protocol==='https:'?443:80));
    if(port!==req.socket.localPort)return null;
    const addresses=Object.values((options.networkInterfaces||networkInterfaces)()).flat();
    if(!addresses.some(address=>address&&!address.internal&&address.family==='IPv4'&&address.address===match[1]))return null;
    return new URL(protocol+'//'+req.headers.host).origin;
  }
  const store = await openStore({ directory: options.directory || resolve('data'), password: options.password, clock: options.clock || Date.now });
  if(!options.controller&&store.get('settings').role==='controller'){store.close();throw new Error('此目录是总控数据，请使用总控程序启动');}
  if(options.controller){if(store.get('settings').role!=='controller'&&(store.get('onboarded')||store.get('relay-config')||store.get('network-config')||store.db.prepare('SELECT COUNT(*) n FROM users').get().n>0)){store.close();throw new Error('已有中转或出口配置，不能作为总控目录使用');}store.set('settings',{...store.get('settings'),role:'controller',uiVersion:2});}
  const browserLogLimiter=new RateLimiter({max:12,window:60000,capacity:256,clock:store.clock});
  const browserGlobalLimiter=new RateLimiter({max:120,window:60000,capacity:1,clock:store.clock});
  const loginLimiter = new RateLimiter({ clock: store.clock });
  const loginProtection=createLoginProtection(store);
  const subscriptionLimiter=new RateLimiter({max:30,window:60000,capacity:1024,clock:store.clock});
  const notificationTestLimiter=new RateLimiter({max:30,window:60000,capacity:16,clock:store.clock});
  indexSubscriptions(store);
  // Also bound password hashing work across source IPs.
  let pendingLogins = 0;
  const tls = options.tls;
  const systemRequest=options.systemRequest;
  const lineActions=createLineActionQueue({store,request:systemRequest,onComplete:()=>{void health.sample(true);}});
  const controller=options.controller?createControllerService({store,origin:options.origin,tls,transport:options.controllerTransport,allowLocal:!!options.allowLocalController,startupGrace:options.controlNext?120000:0,proxyEnabled:!!options.controlNext}):null;
  const controlOrigin=options.controlNext&&options.origin&&options.communicationPort?(()=>{const url=new URL(options.origin);url.port=String(options.communicationPort);return url.origin;})():options.origin;
  const controlNext=options.controlNext?createControlNextService({store,enablePublicWatch:options.enablePublicWatch,origin:controlOrigin,tls,fetch:options.fetchImpl,model:controller.model,request:systemRequest}):null;
  const certificateFlow=controlNext&&systemRequest?createPanelCertificateFlow({store,request:systemRequest}):null;
  const controllerNode=controller?null:createControllerNode({stop:systemRequest?()=>serviceAction(store,{action:'stop-all'},systemRequest):undefined,store,origin:options.origin,tls,endpoint:()=>pairingChannel.endpoint(),transport:options.controllerTransport,allowLocal:!!options.allowLocalController});
  const portChanges=createPortChanges({store,request:systemRequest,controllerNode,nodeTransport:options.controllerTransport,attTransport:options.pairingTransport,allowLocal:!!options.allowLocalController||!!options.allowLocalPairing});
  if(options.onboarding===true&&!store.get('onboarded')&&!store.get('onboarding')){store.set('onboarding',{version:2,step:'account',completed:[],draft:{}});store.set('settings',{...store.get('settings'),uiVersion:2});}
  const onboarding=createOnboarding({store,request:systemRequest,fetchImpl:options.fetchImpl,allowLocalBark:!!options.allowLocalBark,resolve:options.resolveDomain});
  const pairingMux=!options.controller&&!!(options.production&&systemRequest||options.pairingCertificateProvider),managementMux=pairingMux||!!(options.production&&systemRequest&&tls);
  let communicationServer=null;
  const pairingChannel=createPairingChannel({origin:options.origin,tls,material:pairingMux?options.pairingCertificateProvider||(()=>systemRequest('pairing-certificate')):undefined,ipMaterial:managementMux?()=>systemRequest('pairing-ip-certificate'):undefined,enable:material=>{server.addPairingCertificate(material);communicationServer?.addPairingCertificate(material);},inspect:()=>systemRequest('inspect'),resolveDomain:options.pairingResolveDomain,allowLocal:!!options.allowLocalPairing,clock:options.pairingClock});
  const communication=createAttCommunication({store,endpoint:()=>pairingChannel.endpoint(),request:options.attIdentityRequest,allowLocal:!!options.allowLocalPairing});
  const pairing=createPairing({store,channel:pairingChannel,request:systemRequest,origin:options.origin,tls,transport:options.pairingTransport,fetchImpl:options.fetchImpl,allowLocal:!!options.allowLocalPairing,applyServices:options=>onboarding.apply({},options)});
  const machineLimit=max=>new RateLimiter({max,window:60000,capacity:1024,clock:store.clock});
  const pairingLimiter=machineLimit(60),legacyReports=machineLimit(60);
  // Bound unauthenticated traffic by socket address, including behind NAT.
  // The coordinator separately charges verified identities and operations.
  const machineLimits=new Map([
    ['/machine/v2/exchange',machineLimit(1024)],
    ['/machine/v2/update',machineLimit(60)],
    ['/machine/v2/ip-admission',machineLimit(1440)]
  ]);
  if (options.httpFallback&&(!options.origin||new URL(options.origin).protocol!=='http:'||isIP(new URL(options.origin).hostname)!==4)) {store.close();throw new Error('临时HTTP入口仅支持明确的IPv4地址');}
  if (options.production && !tls&&!options.httpFallback) { store.close(); throw new Error('生产环境必须配置 HTTPS'); }
  const json = (res, status, payload, extra = {}) => {
    const data = Buffer.from(JSON.stringify(payload));
    res.writeHead(status, { 'Content-Type':'application/json; charset=utf-8', 'Content-Length': data.length, ...extra }); res.end(data);
  };
  async function body(req,limit=65536) {
    if (!String(req.headers['content-type']).startsWith('application/json')) throw new HttpError(415, '请求必须为 JSON');
    const parts = []; let size = 0;
    for await (const chunk of req) { size += chunk.length; if (size > limit) throw new HttpError(413, '请求过大'); parts.push(chunk); }
    try { const value = JSON.parse(Buffer.concat(parts)); if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(); return value; }
    catch { throw new HttpError(400, 'JSON格式错误'); }
  }
  let catalogPending=null,catalogCheckedAt=0;
  async function catalogView(){
    const job=store.get('onboarding')?.job,now=store.clock();
    if(systemRequest&&(job?.state==='running'||job?.state==='done'&&now-job.finished<60000)&&now-catalogCheckedAt>=1500){
      if(!catalogPending)catalogPending=systemRequest('status').then(status=>{store.set('service-status',{at:store.clock(),profiles:status.profiles,desired:status.desired});if(status.network)store.set('network-status',{at:store.clock(),...status.network});catalogCheckedAt=store.clock();}).catch(()=>{}).finally(()=>{catalogPending=null;});
      await catalogPending;
    }return catalog(store);
  }
  function userRows() {
    return liveUsers(store,store.db.prepare(`SELECT u.id,u.name,u.enabled,u.protocols,u.exits,u.quota,u.expires,u.created,
      COALESCE(t.up,0) AS up,COALESCE(t.down,0) AS down,t.last_activity,p.seen AS last_online FROM users u LEFT JOIN totals t ON t.user_id=u.id LEFT JOIN user_presence p ON p.user_id=u.id ORDER BY u.created DESC`).all().map(row => ({ ...row, enabled: !!row.enabled, protocols: JSON.parse(row.protocols), exits: JSON.parse(row.exits),lines:linePermissions(store,row.id), online: null, speedUp: null, speedDown: null, deployment:'未部署' })));
  }
  function metadata() {
    const config = store.get('settings');
    return { transport:{secure:!!tls,httpFallback:!!options.httpFallback,ipCertificate:store.get('ip-certificate-status')||null},version:appVersion,generation:options.controlNext?'next':'legacy',product:controller?'controller':'node',management:controllerNode?.view()||null,serverName: config.serverName, role: config.role, setupComplete: !!store.get('onboarded'),onboarding:{active:onboarding.view().active},uiVersion:config.uiVersion||1,systemChangesEnabled:!!systemRequest,appearance:appearanceView(store) };
  }
  let updateStatusCache=null,updateStatusAt=0,updateStatusPending=null;
  async function updateView(){if(!systemRequest)return null;if(Date.now()-updateStatusAt<500)return updateStatusCache;if(updateStatusPending)return updateStatusPending;updateStatusPending=systemRequest('update-status').then(value=>{updateStatusCache=value;updateStatusAt=Date.now();return value;}).catch(()=>null).finally(()=>{updateStatusPending=null;});return updateStatusPending;}
  function requiredUpdate(value){
    if(value){observeUpdateNotices(store,value);if(value.required&&value.hasUpdate&&value.available)store.set('required-update',{currentVersion:appVersion,hasUpdate:true,required:true,available:{version:value.available.version,requiredVersion:value.available.requiredVersion||value.available.version,notes:value.available.notes||''}});else if(value.required===false||value.hasUpdate===false)store.set('required-update',null);}
    const cached=store.get('required-update'),minimum=cached?.available?.requiredVersion;if(!parseVersion(minimum)||compareVersions(appVersion,minimum)>=0){if(cached)store.set('required-update',null);return null;}return cached;
  }
  const handler = async (req, res) => {
    // The shared listener can receive plain HTTP even when TLS is configured.
    // Separate names prevent an existing Secure cookie blocking an HTTP login.
    const sessionCookieName=!req.socket.encrypted&&tls?'vps_session_http':'vps_session';
    const entrance=store.get('entrance'),prefix=`/${entrance.value}/`,pathname=String(req.url||'').split('?')[0];
    const panelPath=pathname.startsWith(prefix)&&!/%|\\|\/\//.test(pathname)&&!pathname.split('/').some(part=>part==='.'||part==='..');
    const subscriptionMatch=/^\/sub\/([A-Za-z0-9_-]{24,128})$/.exec(pathname);
    const machinePath=pathname===pairingPath&&!controller||pathname===attIdentityPath&&!controller||pathname===controllerPath&&!!controllerNode||pathname===controllerReportPath&&!!controller||!!controlNext?.paths.has(pathname)||!!controlNext&&['/machine/v2/install','/machine/v2/package'].includes(pathname);
    if(!panelPath&&!(req.method==='GET'&&subscriptionMatch)&&!machinePath)return res.destroy();
    if(req.headers.expect){if(!panelPath)return res.destroy();if(req.headers.expect.toLowerCase()==='100-continue')res.writeContinue();else return res.writeHead(417).end();}
    const machineBody=async limit=>{try{const value=await body(req,limit);if(!value||typeof value!=='object'||Array.isArray(value))throw new HttpError(400,'通信请求格式不正确');return value;}catch(error){error.silent=true;throw error;}};
    const requestId=diagnosticId(),started=Date.now();let diagnosticResource=null,diagnosticFailure=null;
    res.setHeader('X-Request-Id',requestId);
    const logRequest=aborted=>{
      if(!diagnosticResource||diagnosticResource==='api/client-diagnostics')return;
      const durationMs=Date.now()-started;
      if(!aborted&&res.statusCode<500&&res.statusCode!==429&&durationMs<2000)return;
      try{recordDiagnostic(store,{category:'request',code:aborted?'http.aborted':res.statusCode>=500?'http.error':'http.slow',requestId,resource:diagnosticResource,method:req.method,status:aborted?undefined:res.statusCode,durationMs,...diagnosticFailure});}catch{}
    };
    res.once('finish',()=>logRequest(false));res.once('close',()=>{if(!res.writableFinished)logRequest(true);});
    res.setHeader('Cache-Control','no-store');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('X-Frame-Options','DENY');
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
    if (tls&&req.socket.encrypted&&!pairingChannel.accepts(req)) res.setHeader('Strict-Transport-Security','max-age=31536000');
    try {
      if(controlNext?.download(req,res,pathname))return;
      if(controlNext?.paths.has(pathname)){
        const address=req.socket.remoteAddress;
        if(req.method!=='POST'||!req.socket.encrypted||!(machineLimits.get(pathname)??pairingLimiter).allow(address))return res.destroy();
        const envelope=await machineBody(1024*1024);
        return json(res,200,await controlNext.machine(pathname,envelope,{deferFull:true,address:req.socket.remoteAddress}));
      }
      const diagnosticSuffix=pathname.startsWith(prefix)?pathname.slice(prefix.length):null;
      diagnosticResource=assets.has(diagnosticSuffix)?diagnosticSuffix||'index.html':controllerAssets.has(diagnosticSuffix)||['panel.css','appearance.css'].includes(diagnosticSuffix)?diagnosticSuffix:diagnosticSuffix?.startsWith('api/')?'api/'+(['meta','session','bootstrap','onboarding','diagnostics','diagnostic-log','client-diagnostics','services','certificate','panel-network','updates','controller','users','settings','health','logs','bark','network','relay','notification-settings','notification-test'].includes(diagnosticSuffix.split('/')[1])?diagnosticSuffix.split('/')[1]:'other'):null;
      const auxiliaryTls=pairingMux&&req.socket.encrypted&&(!tls||!requestOrigin(req));
      if(pairingMux&&!requestOrigin(req)&&((tls&&!req.socket.encrypted)||auxiliaryTls)&&pathname!==pairingPath&&pathname!==attIdentityPath&&pathname!==controllerPath)return res.destroy();
      if(pathname===controllerPath||pathname===controllerReportPath){
        if(req.method!=='POST'||!req.socket.encrypted||options.origin&&!requestOrigin(req)&&!(controllerNode&&pathname===controllerPath&&pairingChannel.accepts(req))||!legacyReports.allow(req.socket.remoteAddress))return res.destroy();
        const match=/^Bearer ([A-Za-z0-9_-]{32,128})$/.exec(req.headers.authorization||'');if(!match)return res.destroy();
        const input=await machineBody(1024*1024);
        if(controller&&pathname===controllerReportPath){controller.model.authorizeReport(input.nodeId,match[1]);const phase=(await updateView())?.job?.step;if(['installing','checking'].includes(phase))return json(res,503,{error:'总控正在完成升级自检，请保留报告稍后重试'});return json(res,200,input.action==='port-change'?controller.model.portChange(input.nodeId,match[1],input):controller.model.report(input.nodeId,match[1],input));}
        if(controllerNode&&pathname===controllerPath)return json(res,200,await controllerNode.machine(match[1],input));
        return res.destroy();
      }
      if(pathname===attIdentityPath){if(req.method!=='POST'||!req.socket.encrypted||!pairingLimiter.allow(req.socket.remoteAddress))return res.destroy();return json(res,200,await communication.receive(await machineBody(4096)));}
      if(pathname===pairingPath){
        if(req.method!=='POST'||options.origin&&!requestOrigin(req)&&!pairingChannel.accepts(req)||!pairingLimiter.allow(req.socket.remoteAddress))return res.destroy();
        const match=/^Bearer ([A-Za-z0-9_-]{32,128})$/.exec(req.headers.authorization||'');if(!match)return res.destroy();
        return json(res,200,await pairing.machine(match[1],await machineBody(16384),{secure:!!req.socket.encrypted}));
      }
      const internalUpdateProbe=pathname===prefix+'api/meta'&&['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress)&&req.headers['x-panel-update-probe']==='1';
      if(!internalUpdateProbe&&pathname.startsWith(prefix)&&(pathname===prefix||pathname===prefix+'index.html'||pathname===prefix+'maintenance.css'||pathname===prefix+'api/meta'||!['GET','HEAD'].includes(req.method)||updateActive(updateStatusCache?.job))&&!pathname.endsWith('/api/updates')&&!pathname.endsWith('/api/updates/logs')){
        const view=await updateView();if(updateActive(view?.job)){
          if(req.method==='GET'&&(pathname===prefix||pathname===prefix+'index.html'||pathname===prefix+'maintenance.css')){const css=pathname.endsWith('maintenance.css');res.writeHead(css?200:503,{'Content-Type':css?'text/css; charset=utf-8':'text/html; charset=utf-8','Retry-After':'3'});return res.end(css?updatePageCss:updatePage(entrance.value));}
          return json(res,503,{updating:true,error:'升级中，请等待'});
        }
      }
      if(req.method==='GET'&&subscriptionMatch){
        if(options.origin&&!requestOrigin(req))return res.destroy();
        const result=controller?controller.model.resolveSubscription(subscriptionMatch[1],{consume:true,hwid:req.headers['x-hwid'],allow:()=>subscriptionLimiter.allow(req.socket.remoteAddress)}):controllerManaged(store)?null:subscription(store,subscriptionMatch[1]);if(!result)return res.destroy();
        if(result.rateLimited||!controller&&!subscriptionLimiter.allow(req.socket.remoteAddress))return json(res,429,{error:'请求过于频繁'});
        const presentation=subscriptionResponse(result,req.headers['user-agent']);res.writeHead(200,presentation.headers);return res.end(presentation.body);
      }
      // Deliberately do not normalize or redirect malformed/escaped paths.
      if (!pathname.startsWith(prefix) || /%|\\|\/\//.test(pathname) || pathname.split('/').some(part => part === '.' || part === '..')) return res.destroy();
      const suffix = pathname.slice(prefix.length);
      const origin = options.origin ? requestOrigin(req) : `${tls ? 'https':'http'}://${req.headers.host}`;
      if (!options.origin) {
        let host; try { host = new URL(origin).hostname; } catch { throw new HttpError(400,'请求地址错误'); }
        if (!['127.0.0.1','localhost','[::1]'].includes(host)) throw new HttpError(421,'需要配置管理域名');
      } else if (!origin) throw new HttpError(421,'请求地址错误');
      if(req.method==='GET'&&['api/panel-network/probe-frame','api/panel-network/ready'].includes(suffix)){
        const query=new URL(req.url,origin).searchParams,probeToken=query.get('token')||'',probe=store.get('panel-access-probe');
        if(!probe||probe.expires<=store.clock()||digest(probeToken)!==probe.hash)return json(res,404,{error:'Not found'});
        if(suffix.endsWith('probe-frame')){
          if(origin!==probe.previousOrigin)return json(res,404,{error:'Not found'});
          const destination=probe.targetOrigin+prefix+'api/panel-network/ready?token='+encodeURIComponent(probeToken);
          res.setHeader('X-Frame-Options','SAMEORIGIN');res.setHeader('Content-Security-Policy',"default-src 'none'; script-src 'self'; connect-src 'self' "+probe.targetOrigin+"; frame-ancestors 'self'; base-uri 'none'");
          res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});return res.end('<!doctype html><meta charset="utf-8"><script type="module" src="'+prefix+'ui-access-probe.mjs"></script>');
        }
        if(![probe.previousOrigin,probe.targetOrigin].includes(origin)||req.headers.origin&&![probe.previousOrigin,probe.targetOrigin].includes(req.headers.origin))return json(res,404,{error:'Not found'});
        if(req.headers.origin)res.setHeader('Access-Control-Allow-Origin',req.headers.origin);res.setHeader('Vary','Origin');
        const status=await systemRequest('panel-status'),change=status.change;return json(res,200,{state:probe.state|| (change?.id===probe.changeId?change.state:'pending')});
      }
      if (req.headers.origin && req.headers.origin !== origin) throw new HttpError(403,'请求来源错误');
      if(suffix==='api/client-diagnostics'&&req.method==='POST'){
        if(req.headers.origin!==origin)throw new HttpError(403,'请求来源错误');
        if(!browserLogLimiter.allow(req.socket.remoteAddress)||!browserGlobalLimiter.allow('browser'))throw new HttpError(429,'诊断上报过于频繁');
        const entry=await body(req,2048),allowed=new Set(['page.timeout','page.script','page.resource','api.timeout','api.network','api.http']);
        if(!allowed.has(entry.code))throw new HttpError(400,'诊断类型无效');
        const resource=typeof entry.resource==='string'&&assets.has(entry.resource)?entry.resource:controllerAssets.has(entry.resource)||entry.resource==='panel.css'?entry.resource:undefined;
        recordDiagnostic(store,{category:'browser',code:entry.code,occurredAt:entry.at,resource,requestId:entry.requestId,status:entry.status,durationMs:entry.durationMs,errorName:entry.errorName,line:entry.line,column:entry.column});
        return json(res,202,{accepted:true});
      }
      if(req.method==='GET'&&suffix==='maintenance.css'){res.writeHead(200,{'Content-Type':'text/css; charset=utf-8'});return res.end(updatePageCss);}
      if(req.method==='GET'&&suffix==='panel.css'){
        const names=controller?['style.css','ui-style.css','ui-feedback.css','ui-mobile.css','ui-monitor.css','ui-health.css','controller.css','ui-activation.css','ui-dialog.css']:['style.css','ui-style.css','ui-mobile.css','ui-monitor.css','ui-feedback.css','ui-health.css','ui-activation.css','ui-dialog.css'];
        const css=names.map(name=>readFileSync(name==='controller.css'?new URL('../apps/controller/public/controller.css',import.meta.url):join(publicDirectory,name),'utf8')).join('\n');
        return sendStaticAsset(req,res,css,'text/css; charset=utf-8',controller?'controller-styles':'node-styles');
      }
      if(req.method==='GET'&&suffix==='appearance.css'){
        const value=appearanceView(store),css=value.hasBackground?`.login-page{background-image:linear-gradient(90deg,#14294a44,#14294a11),url('${prefix}appearance/background.png')}`:'';
        res.writeHead(200,{'Content-Type':'text/css; charset=utf-8'});return res.end(css);
      }
      if(req.method==='GET'&&/^appearance\/(logo|background)\.png$/.test(suffix)){
        const data=appearanceAsset(store,options.directory||resolve('data'),suffix.includes('logo')?'logo':'background');
        if(!data)return json(res,404,{error:'Not found'});res.writeHead(200,{'Content-Type':'image/png','Content-Length':data.length});return res.end(data);
      }
      if (req.method === 'GET' && assets.has(suffix)) {
        const [file, type] = assets.get(suffix);
        const data = readFileSync(controller&&file==='index.html'?new URL('../apps/controller/public/index.html',import.meta.url):join(publicDirectory,file));
        return sendStaticAsset(req,res,data,type,(controller?'controller:':'node:')+file);
      }
      if(controller&&req.method==='GET'&&controllerAssets.has(suffix)){const data=readFileSync(new URL((suffix.startsWith('next-ui.')?'../apps/control-next/public/':'../apps/controller/public/')+suffix,import.meta.url));return sendStaticAsset(req,res,data,suffix.endsWith('.js')?'text/javascript; charset=utf-8':'text/css; charset=utf-8','controller:'+suffix);}
      if (req.method === 'GET' && suffix === 'api/meta') return json(res,200,metadata());
      if(req.method==='POST'&&suffix==='api/bootstrap'){
        if(!loginLimiter.allow(req.socket.remoteAddress))throw new HttpError(429,'请求过于频繁，请稍后再试');
        const data=await body(req),access=store.get('bootstrap-access');
        if(!['welcome','account'].includes(onboarding.view().step)||!access||access.expires<=store.clock()||typeof data.token!=='string'||!/^[A-Za-z0-9_-]{32,128}$/.test(data.token)||digest(data.token)!==access.hash)throw new HttpError(401,'首次激活链接已失效，请在SSH输入llhh，选择查看入口重新获取');
        const raw=token(),csrf=token();store.transaction(()=>{store.set('bootstrap-access',null);store.db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(digest(raw),csrf,store.clock()+10*3600000);store.audit('使用首次设置链接');});
        return json(res,200,{csrf,...metadata()},{'Set-Cookie':`${sessionCookieName}=${raw}; Path=${prefix}; HttpOnly; SameSite=Strict; Max-Age=36000${req.socket.encrypted?'; Secure':''}`});
      }
      if (req.method === 'POST' && suffix === 'api/login') {
        const gate=loginProtection.check(req.socket.remoteAddress);
        if(gate.blocked)return json(res,429,{error:`该来源登录已暂时限制，请在${Math.ceil(gate.retryAfter/60)}分钟后重试。`,retryAfter:gate.retryAfter},{'Retry-After':String(gate.retryAfter)});
        if(pendingLogins>=4)throw new HttpError(429,'正在验证其他登录请求，请稍候再试');
        const rejectAttempt=(status,message)=>{store.audit('登录失败');const result=loginProtection.failure(req.socket.remoteAddress);if(result.rotated)return res.destroy();if(result.blocked)return json(res,429,{error:'连续登录失败，已限制该来源5分钟登录。',retryAfter:result.retryAfter},{'Retry-After':String(result.retryAfter)});throw new HttpError(status,message);};
        let data;try{data=await body(req);}catch(error){if(error instanceof HttpError&&[400,415].includes(error.status))return rejectAttempt(error.status,'登录请求格式错误');throw error;}
        if (typeof data.username !== 'string' || typeof data.password !== 'string' || data.username.length > 80 || data.password.length===0)return rejectAttempt(400,'账户格式错误');
        const admin = store.db.prepare('SELECT * FROM admin WHERE id=1').get();
        pendingLogins++;
        let valid;
        try { valid = await verifyPassword(data.password,admin.password); } finally { pendingLogins--; }
        if (!valid || data.username !== admin.username)return rejectAttempt(401,'用户名或密码不正确');
        loginProtection.success(req.socket.remoteAddress);
        try {unlinkSync(join(options.directory||resolve('data'),'.bootstrap.json'));} catch(error) {if(error.code!=='ENOENT')store.audit('首次凭证文件清理失败');}
        const raw = token(), csrf = token();
        const ttl = data.remember === true ? 7 * DAY : 10 * 3600000;
        store.db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(digest(raw),csrf,store.clock()+ttl);
        store.audit('登录成功');
        return json(res,200,{ csrf, ...metadata(),username:admin.username },{'Set-Cookie':`${sessionCookieName}=${raw}; Path=${prefix}; HttpOnly; SameSite=Strict; Max-Age=${Math.floor(ttl/1000)}${req.socket.encrypted ? '; Secure':''}`});
      }
      const cookies=String(req.headers.cookie||'').split(';').map(item=>item.trim());
      const cookie=cookies.find(item=>item.startsWith(sessionCookieName+'='))?.slice(sessionCookieName.length+1);
      const session = store.session(cookie);
      if (!session) throw new HttpError(401,'请先登录');
      if (!['GET','HEAD'].includes(req.method) && req.headers['x-csrf-token'] !== session.csrf) throw new HttpError(403,'操作验证失败，请刷新后重试');
      if(!['GET','HEAD'].includes(req.method)&&['api/network','api/relay','api/role','api/service-setup','api/services/port','api/backup/import','api/backup/rollback'].includes(suffix)&&lineActions.snapshot().some(job=>['queued','running'].includes(job.state)))throw new HttpError(409,'线路操作正在排队，请完成后再修改线路配置');
      if (req.method === 'GET' && suffix === 'api/session') return json(res,200,{ csrf:session.csrf,...metadata(),username:store.db.prepare('SELECT username FROM admin WHERE id=1').get().username });
      if(controlNext&&suffix.startsWith('api/control-next/')){
        if(!store.get('onboarded'))throw new HttpError(409,'请先完成总控首次设置');
        return json(res,200,await controlNext.api(suffix.slice(17),req.method,['GET','HEAD'].includes(req.method)?null:await body(req,65536)));
      }
      if(controller){
        if(controlNext&&(suffix.startsWith('api/controller/backup/')||['api/tcp-acceleration','api/controller-system/logs','api/updates','api/updates/logs'].includes(suffix)))throw new HttpError(404,'新总控不提供此功能');
        const shared=new Set(['api/diagnostic-log','api/diagnostics','api/audit','api/att-communication','api/health','api/onboarding','api/logout','api/entrance/rotate','api/settings','api/appearance','api/account','api/bark','api/bark/test','api/notification-settings','api/notification-settings/test','api/notification-settings/preview','api/notification-control','api/notification-test','api/alerts','api/tcp-acceleration','api/controller-system/logs','api/certificate','api/panel-network','api/updates','api/updates/logs']);
        if(suffix.startsWith('api/controller/')){if(!store.get('onboarded'))throw new HttpError(409,'请先完成总控首次设置');return json(res,200,await controller.api(suffix.slice(15),req.method,['GET','HEAD'].includes(req.method)?null:await body(req,12*1024*1024),origin,new URLSearchParams(req.url.split('?')[1]||'')));}
        if(!shared.has(suffix))throw new HttpError(404,'总控不提供该节点操作');
      }
      if(controller&&suffix==='api/controller-system/logs'&&req.method==='GET'){if(!systemRequest)throw new HttpError(501,'此实例未连接Linux系统管理器');return json(res,200,await systemRequest('logs',{target:'tcp-apply'}));}
      if(controllerNode&&suffix==='api/controller-link'){
        if(req.method==='GET')return json(res,200,controllerNode.view());
        if(req.method==='POST'){const input=await body(req);if(input.action==='detach'){if(input.confirmed!==true)throw new HttpError(409,'解除总控管理会停止业务线路，请确认');return json(res,200,await controllerNode.detach());}if(input.action==='cancel-enrollment')return json(res,200,controllerNode.cancelEnrollment());return json(res,200,await controllerNode.invite(input));}
      }
      if(controllerManaged(store)&&/^api\/(users(?:\/|$)|user-setup$|role$|backup\/)/.test(suffix))throw new HttpError(409,'此服务器的用户和订阅由总控管理，请前往总控操作');
      const mandatory=requiredUpdate(await updateView());
      if(mandatory&&!['api/updates','api/updates/logs','api/logout'].includes(suffix))return json(res,423,{error:'发现紧急安全更新，请先完成更新',mandatoryUpdate:true,update:mandatory});
      if(suffix==='api/onboarding'){
        if(req.method==='GET')return json(res,200,{...onboarding.view(),meta:metadata()});
        if(req.method==='POST'){
          const result=await onboarding.advance(await body(req)),issued=result.session;delete result.session;
          if(issued)try{unlinkSync(join(options.directory||resolve('data'),'.bootstrap.json'));}catch(error){if(error.code!=='ENOENT')store.audit('首次凭证文件清理失败');}
          return json(res,result.job?.state==='running'?202:200,{...result,meta:metadata(),...(issued?{csrf:issued.csrf}:{})},issued?{'Set-Cookie':`${sessionCookieName}=${issued.raw}; Path=${prefix}; HttpOnly; SameSite=Strict; Max-Age=36000${req.socket.encrypted?'; Secure':''}`}:{ });
        }
      }
      if(req.method==='POST'&&suffix==='api/service-setup'){
        if(!systemRequest)throw new HttpError(501,'服务配置需要连接服务器管理器');
        return json(res,202,await onboarding.apply(await body(req)));
      }
      if(suffix==='api/pairing'){
        if(req.method==='GET')return json(res,200,pairing.view());
        if(req.method==='POST'){if(!systemRequest)throw new HttpError(501,'配对需要连接服务器管理器');return json(res,200,await pairing.action(await body(req,8192)));}
      }
      if (req.method === 'POST' && suffix === 'api/logout') {
        store.db.prepare('DELETE FROM sessions WHERE token=?').run(session.token);
        return json(res,200,{ ok:true },{'Set-Cookie':`${sessionCookieName}=; Path=${prefix}; HttpOnly; SameSite=Strict; Max-Age=0${req.socket.encrypted ? '; Secure':''}`});
      }
      if(req.method==='POST'&&suffix==='api/entrance/rotate'){const data=await body(req);if(data.confirmed!==true)throw new HttpError(409,'请确认立即更换入口，当前登录将失效');if(updateActive((await updateView())?.job))throw new HttpError(409,'更新期间不能更换入口');const next=store.rotateEntrance();return json(res,200,{url:origin+'/'+next.value+'/'});}
      if (req.method === 'GET' && suffix === 'api/settings') return json(res,200,{ ...store.get('settings'), nextRotation: store.get('entrance').changed + store.get('settings').rotationDays*DAY });
      if(req.method==='GET'&&suffix==='api/appearance')return json(res,200,appearanceView(store));
      if(req.method==='PUT'&&suffix==='api/appearance')return json(res,200,configureAppearance(store,options.directory||resolve('data'),await body(req,4*1024*1024)));
      if (req.method === 'PATCH' && suffix === 'api/settings') {
        const next = validateSettings(await body(req),store.get('settings'));
        store.transaction(()=>{ store.set('settings',next); store.audit('修改面板设置'); });
        return json(res,200,next);
      }
      if (req.method === 'POST' && suffix === 'api/setup') {
        if(onboarding.view().active)throw new HttpError(409,'请继续完成首次引导');
        if (store.get('onboarded')) throw new HttpError(409,'初始配置已经完成');
        const data = await body(req);
        if (!['relay','exit'].includes(data.role) || Object.keys(data).some(key=>!['role','serverName'].includes(key))) throw new HttpError(400,'角色配置错误');
        const name = text(data.serverName,'服务器名称',{ max:48 });
        // The first-use role must also reach the privileged configuration before onboarding completes.
        if(systemRequest&&store.get('settings').role!==data.role)await switchRole(store,{role:data.role,confirmed:true},systemRequest);
        store.transaction(()=>{ store.set('settings',{...store.get('settings'),role:data.role,serverName:name}); store.set('onboarded',true); store.audit('完成初始化',{ role:data.role }); });
        return json(res,200,metadata());
      }
      if (req.method === 'POST' && suffix === 'api/account') {
        const data = await body(req);
        const admin = store.db.prepare('SELECT * FROM admin WHERE id=1').get();
        if (typeof data.currentPassword !== 'string' || !await verifyPassword(data.currentPassword,admin.password)) throw new HttpError(403,'当前密码不正确');
        const username = text(data.username,'管理员名称',{ max:48 });
        if (typeof data.password !== 'string' || data.password.length===0) throw new HttpError(400,'新密码不能为空');
        const password = await hashPassword(data.password);
        store.transaction(()=>{store.db.prepare('UPDATE admin SET username=?,password=? WHERE id=1').run(username,password);store.db.exec('DELETE FROM sessions');store.audit('管理员凭证已修改');});
        return json(res,200,{ ok:true, loginRequired:true });
      }
      if (req.method === 'GET' && suffix === 'api/overview') {
        const users = controllerManaged(store)?[]:userRows();
        const status=store.get('service-status'),fresh=status&&store.clock()-status.at<=20000;
        return json(res,200,{ ...metadata(), runtime:store.get('runtime'), users:users.length, activeUsers:users.some(user=>user.online!==null)?users.filter(user=>user.online).length:null,
          traffic:store.db.prepare('SELECT COALESCE(SUM(up+down),0) AS total FROM line_periods').get().total, speedUp:users.some(user=>user.speedUp!==null)?users.reduce((sum,user)=>sum+(user.speedUp||0),0):null,speedDown:users.some(user=>user.speedDown!==null)?users.reduce((sum,user)=>sum+(user.speedDown||0),0):null,
          cores:['vmess.att','vmess.direct','hy2.att','hy2.direct','trojan.att','trojan.direct'].map(id=>({id,name:`${id.startsWith('hy2')?'Hy2':'TCP'} · ${id.endsWith('att')?'ATT':'直出'}`,status:fresh?(status.profiles[id]?.active?'运行中':'已停止'):'状态未知'})),
          host:{ adapter:systemRequest?'Linux管理器':'本地开发',systemChangesEnabled:!!systemRequest }, deploymentReady:!!readSecret(store,'relay-config'),configuration:relayView(store),telemetry:store.get('host-telemetry')||null,trend:store.get('traffic-samples')||[] });
      }
      if(suffix==='api/user-setup'){
        const mode=store.get('first-user-mode'),count=store.db.prepare('SELECT COUNT(*) AS n FROM users').get().n;
        if(req.method==='GET')return json(res,200,{required:store.get('settings').role==='relay'&&!!store.get('onboarded')&&!mode&&count===0,mode:mode?.mode||null});
        if(req.method==='POST'){
          const data=await body(req);if(store.get('settings').role!=='relay'||!store.get('onboarded')||!['independent','controller'].includes(data.mode))throw new HttpError(400,'请选择有效的用户管理方式');
          if(data.mode==='controller'&&count>0)throw new HttpError(409,'已有本机用户，请先处理现有用户再切换管理方式');
          store.set('first-user-mode',{mode:data.mode,at:store.clock()});store.audit('选择用户管理方式',{mode:data.mode});return json(res,200,{ok:true,mode:data.mode});
        }
      }
      if (req.method === 'GET' && suffix === 'api/users') return json(res,200,{ users:userRows(),deleted:deletedUsage(store),monthlyUsage:monthlyUserUsage(store) });
      if(req.method==='GET'&&suffix==='api/line-catalog')return json(res,200,{lines:await catalogView()});
      if(suffix==='api/lines/order'&&req.method==='PUT')return json(res,200,saveLineOrder(store,await body(req)));
      if(suffix==='api/subscription-settings'){
        if(req.method==='GET')return json(res,200,subscriptionSettings(store));
        if(req.method==='PUT')return json(res,200,saveSubscriptionSettings(store,await body(req)));
      }
      if (req.method === 'GET' && suffix === 'api/line-usage') return json(res,200,lineUsage(store));
      if(req.method==='GET'&&suffix==='api/health')return json(res,200,controller?controllerHealth(store,controller.model.nodes()):health.view());
      if(req.method==='GET'&&suffix==='api/att-communication'){const info=systemRequest?await systemRequest('pairing-ip-certificate'):null;return json(res,200,{...communication.view(),preferred:await pairingChannel.endpoint(),ipCertificate:{state:info?.ip?'trusted':info?.retry?.state||'unknown',notAfter:info?.notAfter||null,nextAttemptAt:info?.retry?.nextAttemptAt||null,lastError:info?.retry?.lastError||null}});}
      if(req.method==='GET'&&suffix==='api/notification-relay')return json(res,200,notificationRelayStatus(store));
      if(req.method==='GET'&&suffix==='api/history')return json(res,200,readHistory(store,new URL(req.url,'http://localhost').searchParams.get('range')||'5m'));
      if (req.method === 'GET' && suffix === 'api/integration') return json(res,200,nodeSnapshot(store));
      if (req.method === 'POST' && suffix === 'api/users') {
        if (store.get('settings').role !== 'relay') throw new HttpError(409,'出口机不管理代理用户');
        if (!store.get('onboarded')) throw new HttpError(409,'请先完成初始配置');
        const value = validateUser(await body(req));
        const id = randomUUID();
        const credentials = store.seal(JSON.stringify({ vmess:randomUUID(),hy2:token(),trojan:token(),subscription:token() }));
        store.transaction(()=>{store.db.prepare('INSERT INTO users VALUES(?,?,?,?,?,?,?,?,?)').run(id,value.name,Number(value.enabled),JSON.stringify(value.protocols),JSON.stringify(value.exits),value.quota,value.expires,credentials,store.clock());saveLines(store,id,value.lines);store.set('first-user-mode',{mode:'independent',at:store.clock()});store.audit('添加用户',{ id });});
        indexSubscriptions(store);
        return json(res,201,{ user:userRows().find(user=>user.id===id), message:readSecret(store,'relay-config')?'用户已保存，运行线路的权限由后台同步':'用户已保存，请配置协议线路后再生成链接' });
      }
      const userMatch = /^api\/users\/([a-f0-9-]{36})$/.exec(suffix);
      if(userMatch&&req.method==='GET'){
        const user=userRows().find(user=>user.id===userMatch[1]);if(!user)throw new HttpError(404,'用户不存在');
        return json(res,200,{user,usage:userUsage(store,user.id),lines:catalog(store)});
      }
      if(userMatch&&req.method==='DELETE'){
        if(store.get('settings').role!=='relay')throw new HttpError(409,'出口机不管理代理用户');
        if((await body(req)).confirmed!==true)throw new HttpError(409,'删除后原订阅失效，请确认');
        return json(res,202,deleteUser(store,userMatch[1]));
      }
      if (userMatch && req.method === 'PATCH') {
        if (store.get('settings').role !== 'relay') throw new HttpError(409,'出口机不管理代理用户');
        const prior=store.db.prepare('SELECT * FROM users WHERE id=?').get(userMatch[1]);
        if (!prior) throw new HttpError(404,'用户不存在');
        const data=await body(req);
        const priorLines=linePermissions(store,prior.id),merged={name:prior.name,enabled:!!prior.enabled,protocols:JSON.parse(prior.protocols),exits:JSON.parse(prior.exits),quota:prior.quota,expires:prior.expires,...data};
        if(!('lines'in data)&&priorLines!==undefined)merged.lines=priorLines.filter(id=>merged.protocols.includes(id.split('.')[0])&&merged.exits.includes(id.split('.')[1]));
        const value=validateUser(merged);
        store.transaction(()=>{store.db.prepare('UPDATE users SET name=?,enabled=?,protocols=?,exits=?,quota=?,expires=? WHERE id=?').run(value.name,Number(value.enabled),JSON.stringify(value.protocols),JSON.stringify(value.exits),value.quota,value.expires,prior.id);saveLines(store,prior.id,value.lines);store.audit('修改用户',{id:prior.id});});
        return json(res,200,{ user:userRows().find(user=>user.id===prior.id) });
      }
      const linksMatch=/^api\/users\/([a-f0-9-]{36})\/links$/.exec(suffix);
      const resetMatch=/^api\/users\/([a-f0-9-]{36})\/reset-credentials$/.exec(suffix);
      if(req.method==='POST'&&resetMatch){
        const data=await body(req);if(data.confirmed!==true)throw new HttpError(409,'重置后旧线路和订阅立即失效，请确认');
        const user=store.db.prepare('SELECT id FROM users WHERE id=?').get(resetMatch[1]);if(!user)throw new HttpError(404,'用户不存在');
        store.db.prepare('UPDATE users SET credentials=? WHERE id=?').run(store.seal(JSON.stringify({vmess:randomUUID(),hy2:token(),trojan:token(),subscription:token()})),user.id);
        indexSubscriptions(store);store.audit('重置用户凭证',{id:user.id});return json(res,200,{ok:true});
      }
      if(req.method==='GET'&&linksMatch){
        const user=userRows().find(user=>user.id===linksMatch[1]),config=readSecret(store,'relay-config');
        if(!user)throw new HttpError(404,'用户不存在');if(!config)throw new HttpError(409,'请先配置线路');
        const row=store.db.prepare('SELECT credentials FROM users WHERE id=?').get(user.id);
        const credentials=JSON.parse(store.unseal(row.credentials)),origin=options.origin||`${tls?'https':'http'}://${req.headers.host}`;
        const links=await Promise.all(clientLinks(config,{...user,credentials},linkPresentation(store)).map(async link=>({...link,qr:await QRCode.toDataURL(link.url,{width:260,margin:1,errorCorrectionLevel:'M'})})));
        const title=subscriptionSettings(store).title;
        return json(res,200,{links,subscriptionName:title,subscriptionUrl:subscriptionAddress(origin,credentials.subscription,title),enabled:user.enabled});
      }
      if(req.method==='GET'&&suffix==='api/network')return json(res,200,networkView(store));
      if(req.method==='PUT'&&suffix==='api/peers/order')return json(res,200,savePeerOrder(store,await body(req)));
      if(req.method==='GET'&&suffix==='api/peers')return json(res,200,peerView(store));
      if(req.method==='GET'&&suffix==='api/relay')return json(res,200,relayView(store));
      if(req.method==='POST'&&suffix==='api/uninstall'){
        if(!systemRequest)throw new HttpError(501,'此实例没有系统卸载权限');
        const data=await body(req);if(data.confirmed!==true||typeof data.purgeData!=='boolean')throw new HttpError(409,'请确认卸载和数据保留方式');
        store.set('runtime',{maintenance:true,emergencyStop:true});store.audit('请求卸载面板',{purgeData:data.purgeData});
        return json(res,202,await systemRequest('uninstall',{confirmed:true,purgeData:data.purgeData}));
      }
      if(req.method==='GET'&&suffix==='api/updates/logs'){if(!systemRequest)throw new HttpError(501,'未连接系统管理器');return json(res,200,await systemRequest('update-logs'));}
      if(suffix==='api/updates'){
        if(!systemRequest)throw new HttpError(501,'更新功能需要Linux系统管理器');
        if(req.method==='GET'){let status;try{status=await systemRequest('update-status');}catch(error){if(mandatory)return json(res,200,mandatory);throw error;}const required=requiredUpdate(status);return json(res,200,required?{...status,...required}:status);}
        if(req.method==='PUT')throw new HttpError(405,'更新来源已内置，无需配置');
        if(req.method==='POST'){
          const data=await body(req);if(!['check','update','rollback','reserve','cancel'].includes(data.action))throw new HttpError(400,'更新操作错误');
          if(mandatory&&!['check','update'].includes(data.action))return json(res,423,{error:'紧急安全更新不能跳过或预约',mandatoryUpdate:true,update:mandatory});
          const result=await systemRequest(data.action==='check'?'update-status':data.action==='update'?'update-start':data.action==='reserve'?'update-reserve':data.action==='cancel'?'update-cancel':'update-rollback',{check:true,confirmed:data.confirmed,at:data.at});
          updateStatusAt=0;if(data.action==='update')updateStatusCache={job:{step:'queued'}};
          if(data.action==='check')requiredUpdate(result);else if(data.action==='update')emitUpdateNotice(store,'upcoming',result.at||Date.now(),{version:result.version||'',detail:controller?'总控即将短暂重启，节点沿用最后一次授权继续运行，恢复后自动补报统计。':'更新即将开始，线路会短暂暂停。'});else if(data.action==='reserve')emitUpdateNotice(store,'upcoming',data.at+':'+result.version,{version:result.version||'',at:data.at});
          store.audit('执行面板更新操作',{action:data.action});return json(res,data.action==='check'?200:202,result);
        }
      }
      if(suffix==='api/panel-network'){
        if(!systemRequest)throw new HttpError(501,'管理连接设置需要Linux系统管理器');
        if(req.method==='GET')return json(res,200,await systemRequest('panel-status'));
        if(req.method==='PUT'){
          if(certificateFlow?.active())throw new HttpError(409,'证书正在申请或应用，请稍后修改访问设置');
          const result=await systemRequest('panel-configure',await body(req));
          const probeToken=token(),targetOrigin=result.origin;store.set('panel-access-probe',{hash:digest(probeToken),previousOrigin:origin,targetOrigin,changeId:result.changeId,expires:store.clock()+300000});
          const destination=targetOrigin+prefix+'api/panel-network/ready?token='+encodeURIComponent(probeToken);
          store.audit('请求变更管理连接');return json(res,202,{...result,url:targetOrigin+prefix,probeToken,probeFrame:result.changeId?prefix+'api/panel-network/probe-frame?token='+encodeURIComponent(probeToken)+'&destination='+encodeURIComponent(destination):null});
        }
      }
      if(req.method==='POST'&&suffix==='api/role'){
        if(!systemRequest)throw new HttpError(501,'此实例未连接Linux系统管理器');
        const result=await switchRole(store,await body(req),systemRequest);
        if(result.changed&&store.get('settings').uiVersion>=2){
          if(store.get('relay-config'))store.set('relay-pending',store.get('relay-config'));
          for(const key of['relay-config','network-config','auth-services','access-applied','service-status','live-traffic'])store.set(key,null);
          resumeSetup(store);
        }
        indexSubscriptions(store);
        return json(res,200,{...result,...metadata()});
      }
      if(suffix==='api/certificate'){
        if(!systemRequest)throw new HttpError(501,'证书功能需要Linux系统管理器');
        if(req.method==='GET'){
          const status=await systemRequest('certificate-status'),saved=readSecret(store,'certificate-settings');
          const result=saved&&!status.configured?{...status,configured:true,importPending:true,domain:saved.domain,email:saved.email,zoneId:saved.zoneId,staging:saved.staging}:status;
          return json(res,200,certificateFlow?{...result,panelApplication:certificateFlow.view()}:result);
        }
        if(req.method==='PUT'){
          let data=await body(req);const saved=readSecret(store,'certificate-settings');
          if(controlNext)data=await controlNext.certificateSettings(data);
          data.domain=text(data.domain,'代理域名',{max:253}).toLowerCase();for(const key of['token','email','zoneId'])if(typeof data[key]==='string')data[key]=data[key].trim();
          if(!data.zoneId)data.zoneId=saved?.domain===data.domain?saved.zoneId:await onboarding.zone(data.domain,data.token||saved?.token);
          const result=await systemRequest('certificate-configure',{...data,token:data.token||saved?.token});
          // CF token remains encrypted on both sides and is never returned to the browser.
          const previous=readSecret(store,'certificate-settings')||{};
          store.set('certificate-settings',store.seal(JSON.stringify({...previous,...data,token:data.token||previous.token})));
          store.audit('保存自动证书设置');return json(res,200,result);
        }
        if(req.method==='POST'){
          const input=String(req.headers['content-type']).startsWith('application/json')?await body(req):{};store.audit('请求签发证书');
          if(certificateFlow&&input.autoApply===true){const saved=readSecret(store,'certificate-settings');if(!saved?.domain)throw new HttpError(409,'请先保存证书配置');const job=await certificateFlow.start({domain:saved.domain,ipAccess:input.ipAccess,previousOrigin:origin,prefix});void certificateFlow.tick();return json(res,202,{...job.result,application:job});}
          return json(res,202,await systemRequest('certificate-issue'));
        }
      }
      if(suffix==='api/tcp-acceleration'){
        if(!systemRequest)throw new HttpError(501,'此实例未连接Linux系统管理器');
        if(req.method==='GET')return json(res,200,await systemRequest('tcp-acceleration-status'));
        if(req.method==='PUT'){const data=await body(req);if(Object.keys(data).length!==1||!['off','bbr','bbrx'].includes(data.mode))throw new HttpError(400,'请选择关闭、BBR或BBRX');store.audit('切换TCP加速',{mode:data.mode});return json(res,202,await systemRequest('tcp-acceleration-set',data));}
      }
      if(suffix==='api/services/port'){
        if(!systemRequest)throw new HttpError(501,'此实例未连接系统管理器');
        if(req.method==='GET')return json(res,200,{job:portChanges.view(),ports:relayView(store).ports});
        const input=await body(req);
        if(req.method==='POST')return json(res,200,await systemRequest('line-port-plan',{stream:input.stream}));
        if(req.method==='PUT')return json(res,202,{job:portChanges.start(input)});
      }
      if(['api/network','api/relay','api/services','api/system/inspect'].includes(suffix)){
        if(!systemRequest)throw new HttpError(501,'此实例未连接Linux系统管理器');
        if(req.method==='GET'&&suffix==='api/system/inspect')return json(res,200,await systemRequest('inspect'));
        if(req.method==='GET'&&suffix==='api/services'){const status=await systemRequest('status');return json(res,200,{...status,actionQueue:lineActions.snapshot(),connections:connectionStates(store,status),runtime:store.get('runtime'),autoStart:store.get('settings').autoStart,autoRepair:store.get('settings').autoRepair});}
        if(req.method==='PUT'&&suffix==='api/network'){const result=await saveNetwork(store,await body(req),systemRequest);health.sample(true);return json(res,200,result);}
        if(req.method==='PUT'&&suffix==='api/relay'){if(portChanges.view()&&!['complete','failed'].includes(portChanges.view().state))throw new HttpError(409,'端口同步尚未完成');const result=await saveRelay(store,await body(req),systemRequest);health.sample(true);return json(res,200,result);}
        if(req.method==='POST'&&suffix==='api/services'){const input=await body(req);if(Object.hasOwn(input,'expectedAutomationToken'))throw new HttpError(400,'此字段仅供本机自动配置使用');if(input.queue===true)return json(res,202,{job:lineActions.enqueue(input),actionQueue:lineActions.snapshot()});const result=await serviceAction(store,input,systemRequest);health.sample(true);return json(res,200,result);}
      }
      if(req.method==='GET'&&suffix==='api/diagnostic-log')return json(res,200,{entries:diagnosticEntries(store)});
      if (req.method === 'GET' && suffix === 'api/audit') return json(res,200,{ entries:store.db.prepare('SELECT * FROM audit ORDER BY id DESC LIMIT 100').all().map(row=>({...row,detail:JSON.parse(row.detail)})) });
      if(req.method==='GET'&&suffix==='api/diagnostics'){
        return json(res,200,await diagnostics(store,systemRequest));
      }
      if (req.method==='GET'&&suffix==='api/bark') return json(res,200,barkStatus(store));
      if(req.method==='GET'&&suffix==='api/notification-settings')return json(res,200,notificationSettingsView(store));
      if(req.method==='PUT'&&suffix==='api/notification-settings')return json(res,200,saveNotificationProfile(store,await body(req)));
      if(req.method==='POST'&&suffix==='api/notification-control')return json(res,200,setNotificationEnabled(store,await body(req)));
      if(req.method==='POST'&&suffix==='api/notification-test'){
        const message=notificationTestMessage(store,await body(req)),encoded=store.get('bark');
        if(!notificationTestLimiter.allow('manual-tests'))throw new HttpError(429,'测试发送过于频繁，请稍后再试');if(!encoded)throw new HttpError(409,'请先保存上方Bark推送链接');
        try{await sendBark(JSON.parse(store.unseal(encoded)),message,{fetchImpl:options.fetchImpl});}catch{throw new HttpError(502,'测试通知未被Bark受理，请检查推送链接后重试');}
        store.audit('手动发送通知项目测试');return json(res,200,{accepted:true});
      }
      if(req.method==='GET'&&suffix==='api/alert-rules')return json(res,200,alertRules(store));
      if(req.method==='PUT'&&suffix==='api/alert-rules'){
        try{return json(res,200,configureAlertRules(store,await body(req)));}catch(error){if(error instanceof HttpError)throw error;throw new HttpError(400,error.message);}
      }
      if (req.method==='PUT'&&suffix==='api/bark') return json(res,200,configureBark(store,await body(req),{allowLocalHttp:!!options.allowLocalBark}));
      if (req.method==='POST'&&suffix==='api/bark/test') {
        const input=req.headers['content-type']?await body(req):{},encoded=store.get('bark');if(!input.pushUrl&&!encoded)throw new HttpError(409,'请先填写 Bark 推送链接');
        const config=input.pushUrl?validateBark({pushUrl:input.pushUrl},{allowLocalHttp:!!options.allowLocalBark}):JSON.parse(store.unseal(encoded));
        try {await sendBark(config,{title:'LLHH',body:'欢迎使用LLHH面板，推送通道已激活，您将获得即时的告警信息'},{fetchImpl:options.fetchImpl});}
        catch {throw new HttpError(502,'Bark 未受理测试消息，请检查配置');}
        store.audit('Bark 测试消息已受理');return json(res,200,{accepted:true});
      }
      if (req.method==='GET'&&suffix==='api/events') return json(res,200,{events:store.db.prepare('SELECT id,at,type,status,attempts FROM events ORDER BY at DESC LIMIT 100').all()});
      if(req.method==='POST'&&suffix==='api/backup/export') {
        const data=await body(req);return json(res,200,exportBackup(store,{full:data.full===true,password:data.password}));
      }
      if(req.method==='POST'&&suffix==='api/backup/preview') {
        const data=await body(req,8*1024*1024);return json(res,200,previewBackup(data.backup,{password:data.password}));
      }
      if(req.method==='POST'&&suffix==='api/backup/import') {
        const data=await body(req,8*1024*1024);
        const prepared=importBackup(store,data.backup,{password:data.password,mode:data.mode,confirmed:data.confirmed,allowLocalHttp:!!options.allowLocalBark,validateOnly:true});
        // Stop actual processes before the import transaction; a stopped intention alone is insufficient.
        if(systemRequest&&data.confirmed===true){
          store.set('runtime',{...store.get('runtime'),maintenance:true});await systemRequest('emergency-stop');
          if(prepared.role!==store.get('settings').role)await systemRequest('switch-role',{role:prepared.role,confirmed:true});
        }
        const result=importBackup(store,data.backup,{password:data.password,mode:data.mode,confirmed:data.confirmed,allowLocalHttp:!!options.allowLocalBark});
        if(systemRequest)store.set('runtime',{maintenance:true,emergencyStop:true});
        for(const key of['relay-config','relay-pending','network-config','auth-services','access-applied','service-status','live-traffic'])store.set(key,null);
        if(store.get('settings').uiVersion>=2)resumeSetup(store);
        indexSubscriptions(store);
        return json(res,200,{...result,...metadata()});
      }
      if(req.method==='POST'&&suffix==='api/backup/rollback'){
        const data=await body(req),prepared=rollbackImport(store,{confirmed:data.confirmed,validateOnly:true});
        if(systemRequest){await systemRequest('emergency-stop');if(prepared.role!==store.get('settings').role)await systemRequest('switch-role',{role:prepared.role,confirmed:true});}
        const result=rollbackImport(store,{confirmed:true});
        // Local root configuration may have changed since the import. Require fresh confirmation.
        for(const key of['relay-config','relay-pending','network-config','auth-services','access-applied','service-status','live-traffic'])store.set(key,null);
        if(store.get('settings').uiVersion>=2)resumeSetup(store);
        indexSubscriptions(store);return json(res,200,{...result,requiresPairing:true,...metadata()});
      }
      // Never fake successful deployment or system actions in development mode.
      if (['api/services','api/pairing','api/role'].some(path=>suffix===path || suffix.startsWith(path+'/'))) throw new HttpError(501,'此功能正在开发，尚未接入系统管理器');
      return json(res,404,{ error:'Not found' });
    } catch (error) {
      if(!panelPath&&(error.silent||error instanceof HttpError&&[401,404].includes(error.status)))return res.destroy();
      diagnosticFailure={failureClass:error.code==='AGENT_ERROR'?'unavailable':error instanceof HttpError?'validation':'internal',errorCode:typeof error.code==='string'&&/^[A-Z_]{1,32}$/.test(error.code)?error.code:undefined};
      if (res.headersSent) return res.destroy();
      json(res,error instanceof HttpError ? error.status : error.code==='AGENT_ERROR'?502:500,{ error:error instanceof HttpError||error.code==='AGENT_ERROR' ? error.message : '操作未完成，请查看诊断记录' });
    }
  };
  const server = managementMux?createManagementServer({tls,handler}):tls ? https.createServer(tls,handler) : http.createServer(handler);
  if(options.controlNext&&options.communicationPort){
    communicationServer=createManagementServer({tls,handler:(req,res)=>String(req.url||'').startsWith('/machine/v2/')?handler(req,res):res.destroy()});
    await new Promise((done,reject)=>{communicationServer.once('error',reject);communicationServer.listen(options.communicationPort,options.communicationHost||'127.0.0.1',()=>{communicationServer.off('error',reject);done();});});
  }
  if(!managementMux)drainOnClose(hardenHttpServer(server,handler));
  if(managementMux)await pairingChannel.refresh();
  server.requestTimeout=15000; server.headersTimeout=10000;
  function maintenance() {
    loginProtection.tick();
    const config = store.get('settings'), entrance=store.get('entrance');
    if (store.clock()>=entrance.changed+config.rotationDays*DAY) store.rotateEntrance();
    store.db.prepare('DELETE FROM sessions WHERE expires<=?').run(store.clock());
    store.db.prepare('DELETE FROM diagnostic_log WHERE at<?').run(store.clock()-config.logRetentionDays*DAY);
    store.db.prepare('DELETE FROM audit WHERE at<?').run(store.clock()-config.logRetentionDays*DAY);
  }
  let dispatching=false;
  function flushEvents(){if(dispatching)return;dispatching=true;return dispatchEvents(store,{fetchImpl:options.fetchImpl,origin:options.origin,...(options.notificationTransport?{delegate:event=>delegateNotification(store,event,{transport:options.notificationTransport,allowLocal:!!options.allowLocalPairing})}:{})}).catch(()=>{}).finally(()=>{dispatching=false;});}
  const timer=setInterval(()=>{
    try { maintenance(); } catch { /* Keep authentication fail-closed on maintenance errors. */ }
    void portChanges.tick().catch(()=>{});void communication.tick();onboarding.syncCertificate().catch(()=>{});if(managementMux)void pairingChannel.refresh();
    flushEvents();
  },30000);
  const controllerHost=controller?createControllerHost({store,request:systemRequest,enabled:options.production===true&&process.platform==='linux'&&!!systemRequest}):null;void controllerHost?.tick();
  const controllerTick=()=>{if(!controller)return;try{void controller.repair().catch(()=>{});controlNext?.tick();void certificateFlow?.tick();}catch{store.set('worker-health',{at:store.clock(),ok:false});}};const controllerTimer=controller?setInterval(controllerTick,options.controlNext?3000:5000):null;controllerTimer?.unref();controllerTick();
  timer.unref();void portChanges.tick().catch(()=>{});const history=createHistorySampler(store);const health=createNodeHealth({store,request:systemRequest,enabled:options.healthEnabled??(options.production===true&&!!systemRequest),...options.healthOptions});
  let closing;
  async function shutdown(){
    clearInterval(timer);if(controllerTimer)clearInterval(controllerTimer);
    history.close();
    // Refuse new work on both ports at once. Keep the store and request
    // dependencies available until already accepted requests have drained.
    await Promise.all([server,communicationServer].filter(s=>s?.listening).map(s=>
      new Promise((resolve,reject)=>s.close(error=>error?reject(error):resolve()))));
    await lineActions.close();await controllerHost?.close();await health.close();await portChanges.close();
    await pairingChannel.wait();await communication.close();
    while(dispatching)await new Promise(resolve=>setTimeout(resolve,20));
    await onboarding.wait();await controller?.wait();await controlNext?.close();await certificateFlow?.close();
    store.close();
  }
  return { server,store,maintenance,history,health,onboarding,pairing,communication,controller,controllerNode,
    close(){return closing??=shutdown();} };
}

if (process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  const cert=process.env.VPS_TLS_CERT, key=process.env.VPS_TLS_KEY;
  if (!!cert!==!!key) throw new Error('证书和私钥必须同时配置');
  const directory=resolve(process.env.VPS_DATA_DIR || 'data');
  const app=await createApp({ directory,httpFallback:process.env.VPS_HTTP_FALLBACK==='1',production:process.env.NODE_ENV==='production',origin:process.env.VPS_ORIGIN,
    allowedOrigins:process.env.VPS_ALLOWED_ORIGINS?process.env.VPS_ALLOWED_ORIGINS.split(','):[],
    allowIpAccess:process.env.VPS_ALLOW_IP_ACCESS!=='0',
    systemRequest:process.env.VPS_AGENT_ENABLED==='1'?agentRequest:undefined,
    tls:cert?{cert:readFileSync(cert),key:readFileSync(key)}:undefined });
  const host=process.env.VPS_HOST || '127.0.0.1', port=Number(process.env.VPS_PORT || 18443);
  if (!cert && process.env.VPS_HTTP_FALLBACK!=='1' && !['127.0.0.1','localhost','::1'].includes(host)) throw new Error('明文开发服务只能监听回环地址');
  app.server.listen(port,host,()=>{
    console.log(`管理服务已监听 ${cert?'https':'http'}://${host}:${app.server.address().port}；请通过本机应急命令查看完整入口。`);
    if (app.store.bootstrapPassword) {
      writeFileSync(join(directory,'.bootstrap.json'),JSON.stringify({username:'admin',password:app.store.bootstrapPassword}),{mode:0o600,flag:'wx'});
      console.log('首次凭证已保存到运行目录的 .bootstrap.json（仅本机账户可读），不会写入日志。');
      app.store.bootstrapPassword=undefined;
    }
  console.log(process.env.VPS_AGENT_ENABLED==='1'?'开发版本：系统管理已启用，代理默认停止；请完成网页配置后手动启动。':'开发预览：本机系统管理未启用。');
  });
  for (const signal of ['SIGTERM','SIGINT']) process.once(signal,()=>{app.close().then(()=>process.exit(0));});
}
