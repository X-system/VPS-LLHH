import{publicSourceIP}from'../../../src/online-ip.mjs';
import{createHash}from'node:crypto';
import{mkdtemp,mkdir,rm,access}from'node:fs/promises';
import{constants}from'node:fs';
import{join,resolve}from'node:path';
import{fileURLToPath}from'node:url';
import{openStore}from'../../../src/store.mjs';
import{layout}from'../../../src/component.mjs';
import{agentRequest}from'../../../src/agent-client.mjs';
import{createControllerModel}from'../../controller/src/model.mjs';
import{recordDiagnostic}from'../../../src/diagnostic-log.mjs';
import{createProxySettings,proxyCertificate}from'./proxy-settings.mjs';
import{createProxyListener}from'./proxy-transport.mjs';
import{createProxyBackend}from'./proxy-backend.mjs';
import{usesTLS,usesMTProto}from'./proxy-types.mjs';
import{createMTProtoListener}from'./proxy-mtproto.mjs';
import{checkProxy}from'./proxy-check.mjs';
import{applyProxyPortChange}from'./proxy-port-change.mjs';
export function createProxyWorker({store,model=createControllerModel(store),directory,base=layout.base,listenHost='0.0.0.0',syncFirewall=ports=>agentRequest('proxy-gateway-firewall',{ports}),backendFactory=createProxyBackend,certificateOptions,checker=backendFactory===createProxyBackend?checkProxy:null}){
 const settings=createProxySettings({store,model}),entries=new Map(),candidates=new Map(),ipSources=new Map(),disconnect=new Map();let busy=false,stopped=false,firewallKey=null,firewallAt=0;
 const status=(id,revision,state,message)=>store.db.prepare('INSERT INTO cc_proxy_runtime VALUES(?,?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET revision=excluded.revision,state=excluded.state,message=excluded.message,at=excluded.at').run(id,revision,state,message,store.clock());
 const backend=(entry,config)=>backendFactory(config,{directory,base,onReady:()=>{entry.failed=false;},onExit:detail=>{entry.listener?.revoke();if(detail?.unexpected){entry.failed=true;try{recordDiagnostic(store,{category:'system',code:'agent.failed',operation:'proxy.backend',errorName:detail.errorName,errorCode:detail.errorCode,status:detail.status});}catch{}}}});
 async function drop(id){const entry=entries.get(id);if(!entry)return;entries.delete(id);await entry.listener?.close();await entry.backend?.close();}
 function enforce(){if(stopped)return;let secure=null;try{for(const[id,entry]of [...entries,...candidates]){const current=settings.resolve(id);if(usesTLS(current?.type)&&secure===null)secure=proxyCertificate(settings.material(),settings.host(),certificateOptions).valid;if(!current||current.revision!==entry.config?.revision||current.line.host!==entry.config?.line.host||current.line.port!==entry.config?.line.port||usesTLS(current.type)&&!secure)entry.listener?.revoke();}}catch{for(const entry of entries.values())entry.listener?.revoke();}}
 const fingerprint=config=>createHash('sha256').update(JSON.stringify([config.userId,config.revision,config.type,config.port,config.credentials,config.nodeCredentials,config.line.id,config.line.nodeId,config.line.host,config.line.port])).digest('hex');
 const check=config=>checker(config,{certificateOptions});
 const syncIPs=()=>{try{model.onlineIPs.acceptProxy([...ipSources.values()]);model.onlineIPs.renew('@proxy',[...ipSources.values()],store.clock());
  for(const id of model.onlineIPs.denied('@proxy',[...ipSources.values()]))disconnect.get(id)?.();}catch{}};
 const createListener=entry=>(usesMTProto(entry.config.type)?createMTProtoListener:createProxyListener)({directory,base,config:entry.config,tls:usesTLS(entry.config.type)?settings.material():null,host:listenHost,authorize:()=>{const current=settings.resolve(entry.config.userId);return !!current&&current.revision===entry.config.revision&&current.line.host===entry.config.line.host&&current.line.port===entry.config.line.port;},connect:target=>entry.backend.connect(target),admit:value=>{const ip=publicSourceIP(value.ip);if(!ip)return Promise.resolve({allowed:true});try{return Promise.resolve(model.onlineIPs.admit({...value,ip,userId:entry.config.userId,nodeId:'@proxy',stream:entry.config.line.id}));}catch{return Promise.resolve({allowed:true});}},onConnection:(value,close)=>{const ip=publicSourceIP(value.ip);if(!ip)return()=>{};const source={...value,ip,userId:entry.config.userId,nodeId:entry.config.line.nodeId,stream:entry.config.line.id,seen:store.clock()};disconnect.set(value.connection,close);ipSources.set(value.connection,source);syncIPs();return()=>{ipSources.delete(value.connection);disconnect.delete(value.connection);try{model.onlineIPs.admit({...source,nodeId:'@proxy',release:true});}catch{}syncIPs();};}});
 function autoCheck(id,entry){if(!checker||entry.checkedRevision===entry.config.revision)return;entry.checkedRevision=entry.config.revision;const revision=entry.config.revision;void check(entry.config).then(result=>{if(stopped)return;if(settings.resolve(id)?.revision===revision){settings.finishApply(id,revision,result.passed);store.db.prepare('INSERT INTO cc_proxy_checks VALUES(?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET revision=excluded.revision,result=excluded.result,at=excluded.at').run(id,revision,JSON.stringify(result),store.clock());}}).catch(()=>{if(!stopped)settings.finishApply(id,revision,false);});}
 let lastIPSync=0;const enforcementTimer=setInterval(()=>{enforce();if(store.clock()-lastIPSync>=5000){lastIPSync=store.clock();syncIPs();}},500);enforcementTimer.unref();
 async function tick(){if(busy||stopped)return;busy=true;try{syncIPs();
  const ids=settings.rows(),desired=new Map(ids.map(id=>[id,settings.resolve(id)]));for(const id of [...entries.keys()])if(!desired.get(id))await drop(id);
  const ports=[...new Set([...desired.values()].filter(Boolean).map(c=>c.port).concat(store.db.prepare("SELECT port FROM cc_proxy_port_changes WHERE state IN ('queued','running')").all().map(r=>r.port)))].sort((a,b)=>a-b),key=ports.join(',');let firewallReady=true,firewallError;
  if(key!==firewallKey||Date.now()-firewallAt>=60000)try{await syncFirewall(ports);firewallKey=key;firewallAt=Date.now();}catch(error){firewallReady=false;firewallError=error;}
  for(const id of ids){const config=settings.resolve(id),row=store.db.prepare('SELECT enabled,revision,required_revision,node_id FROM cc_proxy WHERE user_id=?').get(id);if(!config){store.db.prepare("UPDATE cc_proxy_port_changes SET state='failed',error='用户或线路已停用，已保留原端口',at=? WHERE user_id=? AND state IN ('queued','running')").run(store.clock(),id);await drop(id);const waiting=row.enabled&&(model.nodes().find(n=>n.id===row.node_id)?.appliedRevision??0)<row.required_revision;if(!waiting)settings.finishApply(id,row.revision,!row.enabled);status(id,row.revision,waiting?'pending':row.enabled?'blocked':'disabled',waiting?'等待线路权限同步':row.enabled?'用户或线路当前不可用':'代理已关闭');continue;}
   try{
    if(backendFactory===createProxyBackend)await access(join(base,config.line.id.startsWith('hy2.')?'hysteria':'xray'),constants.X_OK);
    const material=usesTLS(config.type)?settings.material():null;if(usesTLS(config.type)){const cert=proxyCertificate(material,config.host,certificateOptions);if(!cert.valid)throw Error(cert.message);}
    const key=fingerprint(config);let entry=entries.get(id);
    if(entry?.fingerprint!==key){await drop(id);if(!firewallReady){status(id,config.revision,firewallError?.statusCode===409?'pending':'failed',firewallError?.statusCode===409?'等待环境配置':'代理端口配置失败，请查看诊断记录');continue;}entry={fingerprint:key,config,lastActive:Date.now()};entries.set(id,entry);entry.backend=backend(entry,config);entry.listener=await createListener(entry);}
    autoCheck(id,entry);if(firewallReady)await applyProxyPortChange({store,settings,id,entry,createListener,check,fingerprint,candidates});
    if(entry.listener.healthy&&!entry.listener.healthy())throw Error('MTProto进程意外退出，请重试');
    if(entry.listener.connections())entry.lastActive=Date.now();else if(Date.now()-entry.lastActive>60000){await entry.backend.close();entry.backend=backend(entry,config);entry.lastActive=Date.now();}
    if(material){const tlsHash=createHash('sha256').update(JSON.stringify(material)).digest('hex');if(entry.tlsHash!==tlsHash){entry.listener.updateTLS(material);entry.tlsHash=tlsHash;}}
    status(id,config.revision,entry.failed?'failed':'ready',entry.failed?'线路客户端启动失败，请查看诊断记录':'代理已启用');
   }catch(error){settings.finishApply(id,row.revision,false);await drop(id);status(id,row.revision,'failed',error.code==='EADDRINUSE'?'代理端口已被占用，请重新保存':/[\u4e00-\u9fff]/.test(error.message||'')?error.message:'代理启动失败，请查看诊断记录');try{recordDiagnostic(store,{category:'system',code:'agent.failed',operation:'proxy.listener',errorCode:error.code,errorName:error.name});}catch{}}
  }
 }catch(error){for(const id of settings.rows()){await drop(id);const row=store.db.prepare('SELECT revision FROM cc_proxy WHERE user_id=?').get(id);if(row)status(id,row.revision,'failed','代理环境配置失败，请查看诊断记录');}try{recordDiagnostic(store,{category:'system',code:'agent.failed',operation:'proxy.worker',errorName:error.name,errorCode:error.code});}catch{}}finally{busy=false;}}
 return{tick,settings,enforce,async close(){stopped=true;clearInterval(enforcementTimer);while(busy)await new Promise(r=>setTimeout(r,20));for(const id of [...entries.keys()])await drop(id);}};
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const store=await openStore({directory:process.env.VPS_DATA_DIR||layout.data}),runtime=layout.run+'-proxy';await mkdir(runtime,{recursive:true,mode:0o700});const directory=await mkdtemp(join(runtime,'clients-')),worker=createProxyWorker({store,directory});
 await worker.tick();const timer=setInterval(()=>void worker.tick(),1000);for(const signal of['SIGTERM','SIGINT'])process.once(signal,async()=>{clearInterval(timer);await worker.close();store.close();await rm(directory,{recursive:true,force:true});process.exit(0);});
}
