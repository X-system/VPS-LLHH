export async function applyProxyPortChange({store,settings,id,entry,createListener,check,fingerprint,candidates}){
 const job=store.db.prepare('SELECT * FROM cc_proxy_port_changes WHERE user_id=?').get(id);if(!job||!['queued','running'].includes(job.state))return;
 let listener;
 try{
  const current=settings.resolve(id);if(!current||current.revision!==job.revision)throw Error();
  store.db.prepare("UPDATE cc_proxy_port_changes SET state='running',at=? WHERE user_id=?").run(store.clock(),id);
  const holder={config:{...current,port:job.port}};Object.defineProperty(holder,'backend',{get:()=>entry.backend});listener=await createListener(holder);candidates.set(id,holder);holder.listener=listener;
  const result=await check(holder.config);if(!result.passed)throw Error();
  store.transaction(()=>{
   if(settings.resolve(id)?.revision!==job.revision)throw Error();
   store.db.prepare('UPDATE cc_proxy SET port=?,revision=revision+1,updated=? WHERE user_id=? AND revision=?').run(job.port,store.clock(),id,job.revision);
   store.db.prepare("UPDATE cc_proxy_port_changes SET state='completed',error=NULL,at=? WHERE user_id=?").run(store.clock(),id);
   holder.config=settings.resolve(id);if(!holder.config)throw Error();
   store.db.prepare('INSERT INTO cc_proxy_checks VALUES(?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET revision=excluded.revision,result=excluded.result,at=excluded.at').run(id,holder.config.revision,JSON.stringify(result),store.clock());
   store.audit('代理端口更换完成',{id});
  });
  const previous=entry.listener;entry.listener=listener;entry.config=holder.config;entry.fingerprint=fingerprint(holder.config);entry.checkedRevision=holder.config.revision;listener=null;await previous.close();
 }catch{
  store.db.prepare("UPDATE cc_proxy_port_changes SET state='failed',error='更换失败，已保留原端口',at=? WHERE user_id=?").run(store.clock(),id);
 }finally{candidates.delete(id);await listener?.close();}
}
