import{ordered,checkedOrder}from'./display-order.mjs';
import{lineIds}from'./line-permissions.mjs';
import{HttpError,text}from'./validation.mjs';

export const defaultLineName=(server,id)=>`${server}|${id.startsWith('hy2')?'Hy2':id.startsWith('trojan')?'Trojan':'TCP'}|${id.endsWith('att')?'家宽':'直出'}`;
export function subscriptionSettings(store){
 const saved=store.get('subscription-settings')||{},server=store.get('settings').serverName;
 const raw=store.get('relay-config'),config=raw?JSON.parse(store.unseal(raw)):null,ids=lineIds.filter(id=>!id.startsWith('trojan.')||config?.ports?.trojan);
 return{order:ordered(ids,store.get('line-display-order')||[],x=>x),title:saved.title||server,names:Object.fromEntries(ids.map(id=>[id,saved.names?.[id]||defaultLineName(server,id)]))};
}
export function saveSubscriptionSettings(store,input){
 if(!input||Object.keys(input).some(k=>!['title','names','order'].includes(k))||!input.names||Array.isArray(input.names)||Object.keys(input.names).some(k=>!lineIds.includes(k)))throw new HttpError(400,'订阅名称或线路名称格式错误');
 const current=subscriptionSettings(store),next={title:text(input.title,'订阅名称',{max:64}),names:{...current.names}};
 for(const[id,name]of Object.entries(input.names))next.names[id]=text(name,'线路名称',{max:64});
 if(input.order!==undefined){if(!Array.isArray(input.order))throw new HttpError(400,'线路排序格式错误');const ids=input.order.some(id=>id.startsWith('trojan.'))?lineIds:lineIds.filter(id=>!id.startsWith('trojan.'));const order=checkedOrder(input.order,ids);next.order=ordered([...new Set([...order,...current.order])],order,x=>x);store.set('line-display-order',next.order);}
 store.set('subscription-settings',next);store.audit('修改订阅和线路名称');return next;
}
export function catalog(store){
 const settings=subscriptionSettings(store),now=store.clock(),status=store.get('service-status'),runtime=store.get('runtime'),network=store.get('network-status');
 const job=store.get('onboarding')?.job;
 const fresh=status&&now>=status.at&&now-status.at<=20000;
 const changing=job?.state==='running'||job?.state==='done'&&now-job.finished<60000&&(!status||status.at<job.finished);
 const encoded=store.get('relay-config'),config=encoded?JSON.parse(store.unseal(encoded)):null;
 return settings.order.filter(id=>!id.startsWith('trojan.')||config?.ports?.trojan).map(id=>{
  const[protocol,exit]=id.split('.');let state='unknown',reason='暂未取得最新状态';
  if(!config||config.enabledProtocols&&!config.enabledProtocols.includes(protocol)||exit==='att'&&config.attEnabled===false){state='stopped';reason='未启用';}
  else if(!runtime?.emergencyStop&&(changing||fresh&&['activating','reloading'].includes(status.profiles[id]?.state))&&!status?.profiles[id]?.active){state='configuring';reason='正在配置中';}
  else if(runtime?.maintenance||runtime?.emergencyStop){state='stopped';reason=runtime.emergencyStop?'已急停':'已停止服务';}
  else if((store.get('protective-stops')||[]).some(f=>f.stream===id)){state='unavailable';reason='保护性停止，等待安全恢复';}
  else if(fresh&&!status.profiles[id]?.active){state=status.desired?.[id]===true?'unavailable':'stopped';reason=state==='stopped'?'未启用':'线路启动异常';}
  else if(fresh){
   state='available';reason='服务运行中';
   if(exit==='att'){
    if(!network||now<network.at||now-network.at>20000){state='unknown';reason='尚未确认隧道状态';}
    else if(!network.up||network.protected===false){state='unavailable';reason='出口隧道不可用';}
   }
  }
  return{id,protocol,exit,name:settings.names[id],state,reason};
 });
}
export function linkPresentation(store){const cfg=subscriptionSettings(store);return{...cfg,serverName:store.get('settings').serverName,states:Object.fromEntries(catalog(store).map(line=>[line.id,line.state]))};}

export function saveLineOrder(store,input){if(store.get('settings').role!=='relay')throw new HttpError(409,'线路排序请在中转端设置');const order=checkedOrder(input?.order,subscriptionSettings(store).order);store.set('line-display-order',order);store.audit('调整线路顺序');return{order};}
