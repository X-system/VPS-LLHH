import{readFileSync}from'node:fs';
import{join}from'node:path';
import net from'node:net';
import dgram from'node:dgram';
import{proxyTypes,usesTLS,usesMTProto}from'./proxy-types.mjs';
export{proxyTypes}from'./proxy-types.mjs';
import{randomBytes,randomInt,createHash,timingSafeEqual,X509Certificate,createPrivateKey}from'node:crypto';
import{rootCertificates}from'node:tls';
import{HttpError}from'../../../src/validation.mjs';
const identifier=value=>typeof value==='string'&&/^[a-f0-9-]{36}$/.test(value);

export function proxySchema(store){store.transaction(()=>{store.db.exec(`CREATE TABLE IF NOT EXISTS cc_proxy(user_id TEXT PRIMARY KEY REFERENCES cc_users(id),enabled INTEGER NOT NULL,type TEXT NOT NULL,node_id TEXT,stream TEXT,port INTEGER NOT NULL UNIQUE,credentials TEXT NOT NULL,revision INTEGER NOT NULL,updated INTEGER NOT NULL);CREATE TABLE IF NOT EXISTS cc_proxy_config_changes(user_id TEXT PRIMARY KEY,revision INTEGER NOT NULL,state TEXT NOT NULL,previous TEXT,at INTEGER NOT NULL,error TEXT);CREATE TABLE IF NOT EXISTS cc_proxy_checks(user_id TEXT PRIMARY KEY,revision INTEGER NOT NULL,result TEXT NOT NULL,at INTEGER NOT NULL);CREATE TABLE IF NOT EXISTS cc_proxy_port_changes(user_id TEXT PRIMARY KEY,port INTEGER NOT NULL UNIQUE,revision INTEGER NOT NULL,state TEXT NOT NULL,error TEXT,at INTEGER NOT NULL);CREATE TABLE IF NOT EXISTS cc_proxy_draft(user_id TEXT PRIMARY KEY REFERENCES cc_users(id),port INTEGER NOT NULL UNIQUE,credentials TEXT NOT NULL);CREATE TABLE IF NOT EXISTS cc_proxy_runtime(user_id TEXT PRIMARY KEY,revision INTEGER NOT NULL,state TEXT NOT NULL,message TEXT NOT NULL,at INTEGER NOT NULL);`);if(!store.db.prepare('PRAGMA table_info(cc_proxy)').all().some(c=>c.name==='required_revision'))store.db.exec('ALTER TABLE cc_proxy ADD COLUMN required_revision INTEGER NOT NULL DEFAULT 0');});}
export function proxyCertificate(material,host,{clock=Date.now,roots=rootCertificates}={}){
 try{
  if(!material?.cert||!material?.key)return{valid:false,message:'请先为总控配置有效的域名证书'};
  const certs=String(material.cert).match(/-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/g)?.map(p=>new X509Certificate(p));if(!certs?.length)throw Error();
  const leaf=certs[0];if(!leaf.checkPrivateKey(createPrivateKey(material.key))||!(net.isIP(host)?leaf.checkIP(host):leaf.checkHost(host))||certs.some(c=>Date.parse(c.validFrom)>clock()||Date.parse(c.validTo)<=clock()))throw Error();
  for(let i=0;i<certs.length-1;i++)if(!certs[i+1].ca||!certs[i].checkIssued(certs[i+1])||!certs[i].verify(certs[i+1].publicKey))throw Error();
  const tail=certs.at(-1),trusted=roots.some(p=>{try{const root=new X509Certificate(p);return root.ca&&Date.parse(root.validTo)>clock()&&tail.checkIssued(root)&&tail.verify(root.publicKey);}catch{return false;}});if(!trusted)throw Error();
  return{valid:true,message:'证书有效',notAfter:Date.parse(leaf.validTo)};
 }catch{return{valid:false,message:'总控证书无效、已过期或与访问地址不匹配'};}
}
export function proxyUrl(type,host,port,credentials){if(usesMTProto(type)&&credentials&&host&&port){const secret=credentials.mtSecret||createHash('sha256').update(credentials.password).digest('hex').slice(0,32);return'tg://proxy?'+new URLSearchParams({server:host,port:String(port),secret:type==='mtproto'?'dd'+secret:'ee'+secret+Buffer.from(host).toString('hex')});}if(!proxyTypes.includes(type)||!host||!port||!credentials)return'';const url=new URL((type==='socks5-tls'?'socks5+tls':type)+'://'+(net.isIP(host)===6?'['+host+']':host)+':'+port);url.username=credentials.username;url.password=credentials.password;return url.href.replace(/\/$/,'');}
export function proxyAuth(credentials,username,password){const equal=(a,b)=>{const x=Buffer.from(String(a)),y=Buffer.from(String(b));return x.length===y.length&&timingSafeEqual(x,y);};return typeof username==='string'&&typeof password==='string'&&equal(username,credentials.username)&&equal(password,credentials.password);}
export async function freeProxyPort(excluded=[]){
 const reserved=new Set([...excluded,1080,3128,3306,5432,6379,8080,8443,18443,18444,18445]);
 for(let attempt=0;attempt<128;attempt++){
  const port=randomInt(1025,65531);if(reserved.has(port))continue;const server=net.createServer(),udp=dgram.createSocket('udp4');
  try{await new Promise((ok,no)=>{server.once('error',no);server.listen({port,host:'0.0.0.0',exclusive:true},ok);});await new Promise((ok,no)=>{udp.once('error',no);udp.bind({port,address:'0.0.0.0',exclusive:true},ok);});return port;}
  catch(error){if(!['EADDRINUSE','EACCES','EPERM'].includes(error.code))throw error;}
  finally{try{udp.close();}catch{}if(server.listening)await new Promise(ok=>server.close(ok));}
 }throw new HttpError(409,'暂时无法分配代理端口，请重试');
}
export function createProxySettings({store,model,origin,tls,certificateOptions}){
 proxySchema(store);
 if(origin){const u=new URL(origin);store.set('cc-proxy-origin',u.origin);store.set('cc-proxy-tls',tls?.cert&&tls?.key?store.seal(JSON.stringify({cert:String(tls.cert),key:String(tls.key)})):null);}
 const withMT=credentials=>({...credentials,mtSecret:createHash('sha256').update(credentials.password).digest('hex').slice(0,32)});
 const readAccount=id=>{const user=store.db.prepare('SELECT id,name,enabled,quota,expires FROM cc_users WHERE id=? AND deleted IS NULL').get(id);return user?{...user,enabled:!!user.enabled,grants:store.db.prepare('SELECT node_id nodeId,stream FROM cc_grants WHERE user_id=? AND enabled=1').all(id)}:null;};
 const account=id=>{const user=readAccount(id);if(!user)throw new HttpError(404,'用户不存在');return user;};
 const draft=id=>store.db.prepare('SELECT * FROM cc_proxy_draft WHERE user_id=?').get(id);
 const config=id=>store.db.prepare('SELECT * FROM cc_proxy WHERE user_id=?').get(id);
 function material(){const value=store.get('cc-proxy-tls');return value?JSON.parse(store.unseal(value)):null;}
 function host(){try{return new URL(store.get('cc-proxy-origin')).hostname.replace(/^\[|\]$/g,'');}catch{return'';}}
 function view(id){const applying=store.db.prepare('SELECT revision,state,at,error FROM cc_proxy_config_changes WHERE user_id=?').get(id);const check=store.db.prepare('SELECT revision,result FROM cc_proxy_checks WHERE user_id=?').get(id),change=store.db.prepare('SELECT state,error,at FROM cc_proxy_port_changes WHERE user_id=?').get(id);let environment=null;try{const info=JSON.parse(readFileSync(join(store.directory,'proxy-environment.json'),'utf8'));if(['preparing','failed','ready'].includes(info.state)&&Number.isFinite(info.at)&&typeof info.message==='string'&&info.message.length<=100)environment=info;}catch{}const user=account(id),row=config(id),identity=row||draft(id),credentials=identity?withMT(JSON.parse(store.unseal(identity.credentials))):null,certificate=proxyCertificate(material(),host(),certificateOptions),runtime=store.db.prepare('SELECT * FROM cc_proxy_runtime WHERE user_id=?').get(id);return{configChange:applying||null,urls:Object.fromEntries(proxyTypes.map(type=>[type,proxyUrl(type,host(),identity?.port,credentials)])),checks:check&&row&&check.revision===row.revision?JSON.parse(check.result):null,portChange:change||null,enabled:!!row?.enabled,type:row?.type||'socks5',nodeId:row?.node_id||'',stream:row?.stream||'',port:identity?.port||null,credentials,url:row?proxyUrl(row.type,host(),row.port,credentials):'',host:host(),revision:row?.revision||0,status:!row?.enabled?'disabled':environment&&environment.state!=='ready'&&environment.at>=(runtime?.at||0)?environment.state==='failed'?'failed':'pending':runtime?.revision===row.revision&&store.clock()-runtime.at<10000?runtime.state:'pending',message:!row?.enabled?'代理已关闭':environment&&environment.state!=='ready'&&environment.at>=(runtime?.at||0)?environment.message:runtime?.revision===row.revision&&store.clock()-runtime.at<10000?runtime.message:'正在后台配置',httpsAvailable:certificate.valid,httpsMessage:certificate.message,choices:model.nodes().flatMap(n=>n.lines.filter(l=>user.grants.some(g=>g.nodeId===n.id&&g.stream===l.id)).map(l=>({nodeId:n.id,stream:l.id,name:l.name,available:n.online&&l.state==='available'&&!l.paused})))};}
 function excludedPorts(){const ports=store.db.prepare('SELECT port FROM cc_proxy UNION SELECT port FROM cc_proxy_draft UNION SELECT port FROM cc_proxy_port_changes').all().map(r=>r.port);if(store.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='cc_proxy_edits'").get())for(const row of store.db.prepare("SELECT baseline FROM cc_proxy_edits WHERE state IN ('open','rolling_back')").all()){const before=JSON.parse(store.unseal(row.baseline));if(before.proxy)ports.push(before.proxy.port);if(before.draft)ports.push(before.draft.port);}ports.push(...model.nodes().flatMap(n=>n.lines.map(l=>l.port)));try{ports.push(Number(new URL(store.get('cc-proxy-origin')).port));}catch{}return ports;}
 async function preview(id){
  account(id);if(!config(id)&&!draft(id)){
   const port=await freeProxyPort(excludedPorts()),credentials=store.seal(JSON.stringify({username:'p_'+randomBytes(8).toString('hex'),password:randomBytes(24).toString('base64url')}));
   store.transaction(()=>{account(id);if(!config(id)&&!draft(id))store.db.prepare('INSERT INTO cc_proxy_draft VALUES(?,?,?)').run(id,port,credentials);});
  }return view(id);
 }
 async function prepare(id,input,{grants}={}){
  if(grants!==undefined&&!Array.isArray(grants))throw new HttpError(400,'用户线路列表不正确');
  const user=account(id);if(input?.type==='mtproto-faketls'&&net.isIP(host()))throw new HttpError(409,'请先为总控选择域名地址，再使用Fake TLS伪装');if(!input||Object.keys(input).some(k=>!['enabled','type','nodeId','stream'].includes(k))||typeof input.enabled!=='boolean'||!proxyTypes.includes(input.type))throw new HttpError(400,'代理设置格式不正确');
  if(input.enabled){if(!identifier(input.nodeId)||!(grants||user.grants).some(g=>g.nodeId===input.nodeId&&g.stream===input.stream))throw new HttpError(400,'请选择该用户已获授权的线路');const node=model.nodes().find(n=>n.id===input.nodeId),line=node?.lines.find(l=>l.id===input.stream);if(!line||line.state==='stopped')throw new HttpError(409,'所选线路未启用，请先启用线路');if(usesTLS(input.type)){const cert=proxyCertificate(material(),host(),certificateOptions);if(!cert.valid)throw new HttpError(409,cert.message);}}
  const old=config(id)||draft(id),runtime=store.db.prepare('SELECT state,message FROM cc_proxy_runtime WHERE user_id=?').get(id),replace=runtime?.state==='failed'&&runtime.message==='代理端口已被占用，请重新保存';
  return{...input,port:old&&!replace?old.port:await freeProxyPort(excludedPorts())};
 }
 function save(id,input){account(id);const previous=config(id),credentials=previous?.credentials||draft(id)?.credentials||store.seal(JSON.stringify({username:'p_'+randomBytes(8).toString('hex'),password:randomBytes(24).toString('base64url')})),required=model.nodes().find(n=>n.id===input.nodeId)?.revision||0;store.db.prepare('INSERT INTO cc_proxy(user_id,enabled,type,node_id,stream,port,credentials,revision,updated,required_revision) VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET enabled=excluded.enabled,type=excluded.type,port=excluded.port,node_id=excluded.node_id,stream=excluded.stream,revision=excluded.revision,updated=excluded.updated,required_revision=excluded.required_revision').run(id,Number(input.enabled),input.type,input.nodeId||null,input.stream||null,input.port,credentials,Math.max(previous?.revision||0,store.db.prepare('SELECT revision FROM cc_proxy_config_changes WHERE user_id=?').get(id)?.revision||0,store.db.prepare('SELECT revision FROM cc_proxy_runtime WHERE user_id=?').get(id)?.revision||0)+1,store.clock(),required);store.db.prepare('DELETE FROM cc_proxy_draft WHERE user_id=?').run(id);store.audit('保存用户代理设置',{id,enabled:input.enabled,type:input.type});return view(id);}
 function beginApply(id,input){
  if(['queued','running'].includes(store.db.prepare('SELECT state FROM cc_proxy_config_changes WHERE user_id=?').get(id)?.state)||['queued','running'].includes(store.db.prepare('SELECT state FROM cc_proxy_port_changes WHERE user_id=?').get(id)?.state))throw new HttpError(409,'正在配置，请完成后再修改');
  const previous=config(id);save(id,input);const revision=config(id).revision;
  store.db.prepare("INSERT INTO cc_proxy_config_changes VALUES(?,?,'queued',?,?,NULL) ON CONFLICT(user_id) DO UPDATE SET revision=excluded.revision,state='queued',previous=excluded.previous,at=excluded.at,error=NULL").run(id,revision,previous?JSON.stringify(previous):null,store.clock());return view(id);
 }
 function finishApply(id,revision,passed){
  const job=store.db.prepare('SELECT * FROM cc_proxy_config_changes WHERE user_id=?').get(id);if(job?.revision!==revision||!['queued','running'].includes(job.state)||config(id)?.revision!==revision)return;
  store.transaction(()=>{
   if(!passed){if(job.previous){const old=JSON.parse(job.previous);store.db.prepare('INSERT OR REPLACE INTO cc_proxy(user_id,enabled,type,node_id,stream,port,credentials,revision,updated,required_revision) VALUES(?,?,?,?,?,?,?,?,?,?)').run(old.user_id,old.enabled,old.type,old.node_id,old.stream,old.port,old.credentials,old.revision,old.updated,old.required_revision);}else store.db.prepare('DELETE FROM cc_proxy WHERE user_id=?').run(id);}
   store.db.prepare('UPDATE cc_proxy_config_changes SET state=?,previous=NULL,error=?,at=? WHERE user_id=?').run(passed?'completed':'failed',passed?null:'配置失败，已恢复原配置',store.clock(),id);
  });
 }
 async function changePort(id,{guard=()=>{}}={}){
  if(['queued','running'].includes(store.db.prepare('SELECT state FROM cc_proxy_config_changes WHERE user_id=?').get(id)?.state))throw new HttpError(409,'正在变更配置，请稍后');const before=config(id);if(!before?.enabled||!resolve(id))throw new HttpError(409,'请先启用代理并确认线路可用');
  if(['queued','running'].includes(store.db.prepare('SELECT state FROM cc_proxy_port_changes WHERE user_id=?').get(id)?.state))throw new HttpError(409,'正在更换端口，请稍后');
  const port=await freeProxyPort(excludedPorts());store.transaction(()=>{
   guard();const current=config(id),pending=store.db.prepare('SELECT state FROM cc_proxy_port_changes WHERE user_id=?').get(id);if(current?.revision!==before.revision||['queued','running'].includes(pending?.state))throw new HttpError(409,'配置已变更，请刷新后重试');
   store.db.prepare("INSERT INTO cc_proxy_port_changes VALUES(?,?,?,'queued',NULL,?) ON CONFLICT(user_id) DO UPDATE SET port=excluded.port,revision=excluded.revision,state='queued',error=NULL,at=excluded.at").run(id,port,before.revision,store.clock());store.audit('提交代理端口更换',{id});
  });return view(id);
 }
 function touch(id){store.db.prepare('UPDATE cc_proxy SET required_revision=COALESCE((SELECT revision FROM cc_nodes WHERE id=cc_proxy.node_id),required_revision) WHERE user_id=?').run(id);}
 function resolve(id){const row=config(id);if(!row?.enabled)return null;const user=readAccount(id),usage=user?(model.usage(id).quota||model.usage(id).month):null,used=usage?(usage.used??usage.up+usage.down):0;if(!user?.enabled||user.expires!==null&&user.expires<=store.clock()||user.quota!==null&&used>=user.quota||!user.grants.some(g=>g.nodeId===row.node_id&&g.stream===row.stream))return null;const node=model.nodes().find(n=>n.id===row.node_id),line=node?.lines.find(l=>l.id===row.stream),controls=store.get('next-service-controls')||{},exitId=store.get('next-job-'+row.node_id)?.exitNodeId;const cached=store.db.prepare('SELECT snapshot FROM cc_nodes WHERE id=?').get(row.node_id),lastLine=cached?JSON.parse(cached.snapshot).lines.find(l=>l.id===row.stream):null,usable=line?.state==='available'||line?.state==='unknown'&&lastLine?.state==='available';if(!node||node.awaitingEnrollment||node.appliedRevision<row.required_revision||!usable||line.paused||controls[node.id]?.desiredPaused||row.stream.endsWith('.att')&&controls[exitId]?.desiredPaused)return null;const record=store.db.prepare('SELECT credentials FROM cc_users WHERE id=? AND deleted IS NULL').get(id);return{userId:id,revision:row.revision,type:row.type,port:row.port,host:host(),credentials:withMT(JSON.parse(store.unseal(row.credentials))),line:{...line,nodeId:node.id},nodeCredentials:JSON.parse(store.unseal(record.credentials))};}
 return{view,preview,prepare,save,beginApply,finishApply,changePort,resolve,touch,material,host,rows:()=>store.db.prepare('SELECT user_id FROM cc_proxy').all().map(r=>r.user_id)};
}
