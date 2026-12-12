import{randomBytes}from'node:crypto';
import{HttpError}from'../../../src/validation.mjs';

// Applying a proxy is a preview transaction. Only commit makes it permanent.
// The encrypted baseline survives web restarts; traffic and pull counters never roll back.
export function createProxyEdits({store,model,proxy}){
 const db=store.db,ttl=30*60000;
 store.transaction(()=>db.exec(`CREATE TABLE IF NOT EXISTS cc_proxy_edits(user_id TEXT PRIMARY KEY,token TEXT NOT NULL UNIQUE,state TEXT NOT NULL,baseline TEXT,revision INTEGER,expires INTEGER NOT NULL,at INTEGER NOT NULL,error TEXT);`));
 const row=id=>db.prepare('SELECT * FROM cc_proxy_edits WHERE user_id=?').get(id);
 const config=id=>db.prepare('SELECT * FROM cc_proxy WHERE user_id=?').get(id);
 const active=r=>r&&['open','rolling_back'].includes(r.state);
 const pending=id=>['cc_proxy_config_changes','cc_proxy_port_changes'].some(table=>['queued','running'].includes(db.prepare('SELECT state FROM '+table+' WHERE user_id=?').get(id)?.state));
 const decode=r=>JSON.parse(store.unseal(r.baseline));
 function locked(id){if(active(row(id)))throw new HttpError(409,'该用户有尚未保存的代理配置，请先保存或取消');}
 function session(id,token,{open=false}={}){const r=row(id);if(!r||typeof token!=='string'||r.token!==token)throw new HttpError(409,'编辑已失效，请重新打开用户设置');if(open&&r.state!=='open')throw new HttpError(409,'本次编辑已结束，请重新打开用户设置');return r;}
 function status(r){return{session:r.token,state:r.state,error:r.error||null};}
 async function begin(id){
  locked(id);if(pending(id))throw new HttpError(409,'代理正在配置，请完成后再编辑');
  const view=await proxy.preview(id);
  return store.transaction(()=>{locked(id);if(pending(id))throw new HttpError(409,'代理正在配置，请完成后再编辑');const token=randomBytes(32).toString('hex'),baseline=store.seal(JSON.stringify({proxy:config(id)||null,draft:db.prepare('SELECT * FROM cc_proxy_draft WHERE user_id=?').get(id)||null,grants:[]}));db.prepare("INSERT OR REPLACE INTO cc_proxy_edits VALUES(?,?,'open',?,NULL,?,?,NULL)").run(id,token,baseline,store.clock()+ttl,store.clock());return{...view,edit:status(row(id))};});
 }
 function read(id,token){const r=session(id,token);if(r.state==='open')db.prepare('UPDATE cc_proxy_edits SET expires=? WHERE user_id=?').run(store.clock()+ttl,id);return{...proxy.view(id),edit:status(row(id))};}
 async function apply(id,input){
  session(id,input.session,{open:true});const prepared=await proxy.prepare(id,input.proxy,{grants:input.grants});
  return store.transaction(()=>{const r=session(id,input.session,{open:true}),baseline=decode(r);if(pending(id))throw new HttpError(409,'正在配置，请完成后再修改');
   if(prepared.enabled){const grant=db.prepare('SELECT enabled FROM cc_grants WHERE user_id=? AND node_id=? AND stream=?').get(id,prepared.nodeId,prepared.stream);if(!grant?.enabled){if(!baseline.grants.some(g=>g.nodeId===prepared.nodeId&&g.stream===prepared.stream))baseline.grants.push({nodeId:prepared.nodeId,stream:prepared.stream,enabled:grant?.enabled??null,suspended:!!db.prepare('SELECT 1 FROM cc_suspended_grants WHERE user_id=? AND node_id=? AND stream=?').get(id,prepared.nodeId,prepared.stream)});db.prepare('INSERT INTO cc_grants VALUES(?,?,?,1) ON CONFLICT(user_id,node_id,stream) DO UPDATE SET enabled=1').run(id,prepared.nodeId,prepared.stream);db.prepare('UPDATE cc_nodes SET revision=revision+1 WHERE id=?').run(prepared.nodeId);}}
   const view=proxy.beginApply(id,prepared);db.prepare('UPDATE cc_proxy_edits SET baseline=?,expires=?,at=? WHERE user_id=?').run(store.seal(JSON.stringify(baseline)),store.clock()+ttl,store.clock(),id);return{...view,edit:status(row(id))};
  });
 }
 async function port(id,input){session(id,input.session,{open:true});return proxy.changePort(id,{guard:()=>session(id,input.session,{open:true})});}
 function commit(id,input){return store.transaction(()=>{const r=session(id,input.session);if(r.state==='committed')return{ok:true};session(id,input.session,{open:true});if(pending(id))throw new HttpError(409,'代理仍在配置，请完成后再保存');
  const current=model.users().find(u=>u.id===id),value=input.user,keys=['name','enabled','quota','expires','grants','subscriptionAccess','onlineIpPolicy','trafficCycle','usedTraffic'];if(!current||!value||Object.keys(value).some(k=>!keys.includes(k)))throw new HttpError(400,'用户设置格式不正确');
  const grantKey=grants=>JSON.stringify(grants.map(g=>g.nodeId+':'+g.stream).sort()),same=['name','enabled','quota','expires'].every(k=>current[k]===value[k])&&Array.isArray(value.grants)&&value.grants.every(g=>g&&Object.keys(g).every(k=>['nodeId','stream'].includes(k)))&&grantKey(current.grants)===grantKey(value.grants);
  const trafficChanged=value.usedTraffic!==undefined||value.trafficCycle!==undefined&&value.trafficCycle!==current.usage.quota.cycle;const eligible=proxy.resolve(id);let user=current;if(!same||trafficChanged){user=model.saveUser(value,id);if(!eligible)proxy.touch(id);}else{if(value.subscriptionAccess!==undefined)model.setSubscriptionAccess(id,value.subscriptionAccess);if(value.onlineIpPolicy!==undefined)model.onlineIPs.save(id,value.onlineIpPolicy);}
  db.prepare("UPDATE cc_proxy_edits SET state='committed',baseline=NULL,at=? WHERE user_id=?").run(store.clock(),id);store.audit('确认保存用户代理配置',{id});return{user,ok:true};});}
 function cancel(id,token){return store.transaction(()=>{const r=session(id,token);if(r.state!=='open')return status(r);const before=decode(r),current=config(id),now=store.clock();
  for(const g of before.grants){if(g.enabled===null)db.prepare('DELETE FROM cc_grants WHERE user_id=? AND node_id=? AND stream=?').run(id,g.nodeId,g.stream);else db.prepare('UPDATE cc_grants SET enabled=? WHERE user_id=? AND node_id=? AND stream=?').run(g.enabled,id,g.nodeId,g.stream);if(!g.suspended)db.prepare('DELETE FROM cc_suspended_grants WHERE user_id=? AND node_id=? AND stream=?').run(id,g.nodeId,g.stream);db.prepare('UPDATE cc_nodes SET revision=revision+1 WHERE id=?').run(g.nodeId);}
  const changed=JSON.stringify(current||null)!==JSON.stringify(before.proxy);
  if(!changed&&!pending(id)){db.prepare("UPDATE cc_proxy_edits SET state='rolled_back',baseline=NULL,at=? WHERE user_id=?").run(now,id);return status(row(id));}
  // Invalidate in-flight checks/port swaps before scheduling the original identity.
  const old=before.proxy||current,revision=Math.max(current?.revision||0,before.proxy?.revision||0,db.prepare('SELECT revision FROM cc_proxy_config_changes WHERE user_id=?').get(id)?.revision||0)+1;
  db.prepare('DELETE FROM cc_proxy_port_changes WHERE user_id=?').run(id);
  db.prepare('DELETE FROM cc_proxy_checks WHERE user_id=?').run(id);
  if(old){const required=before.proxy?model.nodes().find(n=>n.id===old.node_id)?.revision||old.required_revision:0;db.prepare('INSERT OR REPLACE INTO cc_proxy(user_id,enabled,type,node_id,stream,port,credentials,revision,updated,required_revision) VALUES(?,?,?,?,?,?,?,?,?,?)').run(id,before.proxy?old.enabled:0,old.type,old.node_id,old.stream,old.port,old.credentials,revision,now,required);
   // A failed rollback must close the canceled configuration, never restore it.
   db.prepare("INSERT OR REPLACE INTO cc_proxy_config_changes VALUES(?,?,'queued',NULL,?,NULL)").run(id,revision,now);
   db.prepare("UPDATE cc_proxy_edits SET state='rolling_back',revision=?,at=? WHERE user_id=?").run(revision,now,id);
  }else db.prepare("UPDATE cc_proxy_edits SET state='rolled_back',baseline=NULL,at=? WHERE user_id=?").run(now,id);
  store.audit('取消用户代理配置，恢复原设置',{id});return status(row(id));
 });}
 function tick(){
  for(const r of db.prepare("SELECT * FROM cc_proxy_edits WHERE state IN ('open','rolling_back')").all()){
   if(r.state==='open'){if(r.expires<=store.clock())cancel(r.user_id,r.token);continue;}
   const job=db.prepare('SELECT * FROM cc_proxy_config_changes WHERE user_id=?').get(r.user_id),runtime=db.prepare('SELECT * FROM cc_proxy_runtime WHERE user_id=?').get(r.user_id);
   const passed=job?.revision===r.revision&&job.state==='completed'&&runtime?.revision===r.revision&&['ready','disabled'].includes(runtime.state);
   const failed=job?.revision===r.revision&&job.state==='failed'||store.clock()-r.at>120000;
   if(!passed&&!failed)continue;
   store.transaction(()=>{if(row(r.user_id)?.state!=='rolling_back')return;const before=decode(r);if(failed){db.prepare('DELETE FROM cc_proxy WHERE user_id=?').run(r.user_id);db.prepare("UPDATE cc_proxy_config_changes SET state='failed',previous=NULL,error='回滚失败，代理已关闭' WHERE user_id=?").run(r.user_id);}else if(!before.proxy){db.prepare('DELETE FROM cc_proxy WHERE user_id=?').run(r.user_id);if(before.draft)db.prepare('INSERT OR REPLACE INTO cc_proxy_draft VALUES(?,?,?)').run(r.user_id,before.draft.port,before.draft.credentials);}
    db.prepare('UPDATE cc_proxy_edits SET state=?,error=?,baseline=NULL,at=? WHERE user_id=?').run(passed?'rolled_back':'rollback_failed',passed?null:'回滚失败，代理已关闭，请重新配置',store.clock(),r.user_id);
   });
  }
 }
 return{begin,read,apply,port,commit,cancel,tick,locked};
}
