import{HttpError,text}from'../../../src/validation.mjs';
import{enqueueEvent}from'../../../src/bark.mjs';

// Pause user authorization through the existing signed grant channel. The node
// keeps reporting, and acknowledges only after live connections are revoked.
export function serverControls({store,model,coordinator}){
 const key='next-service-controls',all=()=>store.get(key)||{};
 function node(id){const value=model.nodes().find(n=>n.id===id);if(!value)throw new HttpError(404,'服务器不存在');return value;}
 function view(id){const value=all()[id];if(!value)return{paused:false,desiredPaused:false,pending:false,state:'ready'};
  const nodes=model.nodes(),waiting=value.targets.filter(t=>(nodes.find(n=>n.id===t.id)?.appliedRevision||0)<t.revision),pending=waiting.length>0;
  return{paused:value.effectivePaused,desiredPaused:value.desiredPaused,pending,state:pending?(waiting.some(t=>!nodes.find(n=>n.id===t.id)?.online)?'waiting':'running'):'ready',at:value.at};
 }
 function reconcile(){const values=all();let changed=false;for(const[id,value]of Object.entries(values)){if(!value.pending||view(id).pending)continue;value.pending=false;value.effectivePaused=value.desiredPaused;changed=true;
   const n=node(id);if(store.clock()-(store.get('next-joined-'+id)||0)>=300000)enqueueEvent(store,value.desiredPaused?'service.stopped':'service.recovered',{line:n.name,body:`服务器“${n.name}”的用户服务已${value.desiredPaused?'暂停':'恢复'}。`},{key:'next-server-service:'+id+':'+value.at,cooldown:0});
  }if(changed)store.set(key,values);}
 function pause(id,paused){if(typeof paused!=='boolean')throw new HttpError(400,'请选择暂停或恢复服务');const n=node(id);reconcile();const old=all()[id];if(!old&&!paused)return view(id);if(old?.desiredPaused===paused)return view(id);if(old?.pending)throw new HttpError(409,'上一项服务操作尚未完成，请等待服务器确认');
  const targets=model.nodes().filter(value=>value.id===id||n.role==='exit'&&store.get('next-job-'+value.id)?.exitNodeId===id);
  if(targets.some(value=>store.get('next-job-'+value.id)?.state==='running'))throw new HttpError(409,'线路仍在配置，请等待完成后再操作');
  return store.transaction(()=>{for(const target of targets)store.db.prepare('UPDATE cc_nodes SET revision=revision+1 WHERE id=?').run(target.id);
   const latest=model.nodes();store.set(key,{...all(),[id]:{desiredPaused:paused,effectivePaused:true,pending:true,at:store.clock(),targets:targets.map(value=>({id:value.id,revision:latest.find(n=>n.id===value.id).revision}))}});store.audit(paused?'暂停服务器用户服务':'恢复服务器用户服务',{id,affected:targets.length});return view(id);});
 }
 function rename(id,input){node(id);const name=text(input,'服务器名称',{max:48});return store.transaction(()=>{coordinator.rename(id,name);model.renameNode(id,name);store.audit('重命名服务器',{id});return{name};});}
 return{view,pause,rename,reconcile};
}
