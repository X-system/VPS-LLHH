import {readNoticeHistory} from './node-notices.mjs';
import {watchPhases,watchEvents} from './line-watch-inbox.mjs';

const delivery={accepted:'Bark 已受理',received:'总控已接收',failed:'发送失败',disabled:'通知已关闭',expired:'已过期',superseded:'已合并或失效',unconfigured:'未配置 Bark'};
const scopes={guard:'出口保护',transport:'传输',line:'线路',peer:'上游连接',wg:'家宽隧道',certificate:'域名证书','panel-certificate':'面板证书',maintenance:'维护',metric:'资源'};
function diagnostics(store,node,time){
 const rows=[],now=store.clock(),job=store.get('next-job-'+node.id);
 const host=node.online&&store.get('next-measurements-'+node.id)?.host;
 if(host&&now>=host.at&&now-host.at<=20000){
  if(Number.isSafeInteger(host.availableMiB)&&host.availableMiB>=0)rows.push({label:'可用内存',value:host.availableMiB+' MiB'});
  if(Number.isFinite(host.stealPercent)&&host.stealPercent>=0&&host.stealPercent<=100)rows.push({label:'CPU 等待宿主调度',value:host.stealPercent+'%'});
 }
 if(job?.renewOnly&&job.state==='failed')rows.push({label:'证书续期失败',value:job.retryAt>now?time(job.retryAt)+' 重试':'等待重试'});
 if(job?.renewOnly&&job.lastSuccessAt)rows.push({label:'最近配置成功',value:time(job.lastSuccessAt)});
 if(store.db)for(const event of readNoticeHistory(store,node.id,3)){
  const line=node.lines.find(l=>l.id===event.stream)?.name;
  const action=({'monitor.recovered':'恢复','upstream.connected':'恢复','service.recovered':'恢复','monitor.closed':'关闭','service.stopped':'停止','repair.failed':'修复失败','monitor.unresolved':'未恢复'})[event.type]||'告警';
  const title=event.scope==='watch'?(event.type==='bootTimeout'?'重启未确认':watchEvents[event.type]||'巡检'):action;
  rows.push({label:[line,scopes[event.scope],title].filter(Boolean).join(' · '),value:time(event.occurred)+' · '+(delivery[event.status]||'待确认')});
 }
 return rows;
}
export function serverHealthGroup(store,node){
 const time=at=>Number.isFinite(at)?new Date(at).toLocaleString('zh-CN',{hour12:false,timeZone:'Asia/Shanghai'}):'尚未取得',contactFacts=[{label:'最近上报',value:time(node.lastContact)}];
 const lines=node.lines.filter(l=>l.state!=='stopped'&&!l.paused),children=[];
 for(const line of lines){
  const unconfirmed=!node.online||!['available','unavailable'].includes(line.state);
  let state=unconfirmed?'grey':line.state==='unavailable'?'red':'green';
  const service=unconfirmed?'状态待确认':line.state==='unavailable'?'线路异常':'运行正常';
  const watch=node.lineWatch?.[line.id],facts=[];
  let status=service;
  if(watch){
   const phase=node.online?watch.phase:'unknown',label=watchPhases[phase]||'待确认';
   facts.push({label:'自动巡检',value:label},{label:'最近检测',value:time(watch.checkedAt)});
   facts.push({label:'总控探测公网入口',value:watch.publicOk===true?'已连通':watch.publicOk===false?'未连通':'待确认'});
   if(watch.reason)facts.push({label:'诊断结果',value:watch.reason});
   if(watch.action)facts.push({label:'处理记录',value:watch.action});
   if(watch.nextAt)facts.push({label:phase==='waiting'?'重启前复检':'下次检测',value:time(watch.nextAt)});
   if(watch.stableSince)facts.push({label:'稳定开始',value:time(watch.stableSince)});
   if(phase==='manual'||state==='green'&&phase!=='healthy'){
    status=label;
    state=phase==='manual'?'red':phase==='stabilizing'?'green':['unknown','paused'].includes(phase)?'grey':'yellow';
   }
  }
  children.push({id:'group-line:'+node.id+':'+line.id,name:line.name+' · '+(line.id.startsWith('hy2.')?'UDP':'TCP')+' '+line.port,state,status,
   detail:watch?'服务器报告为'+service+'，最近一次自动巡检为'+facts[0].value+'。':unconfirmed?'尚未取得有效的近期线路状态。':line.state==='unavailable'?'服务器报告此线路不可用。':'服务器报告线路运行正常。',
   explanation:watch?'巡检覆盖节点服务与总控到入口的连接。未模拟用户登录或访问目标网站。':'查看服务器最近上报的这条线路是否在运行；这不是替你实际访问网站的测试。',
   facts:[{label:'服务器报告',value:service},...facts,{label:'线路协议',value:line.id.startsWith('hy2.')?'HY2 / UDP':line.id.startsWith('trojan.')?'Trojan / TCP':'VMess / TCP'},{label:'监听端口',value:String(line.port)},...contactFacts],critical:state==='red'});
 }
 const normal=children.filter(r=>r.state==='green').length,abnormal=children.filter(r=>['red','yellow'].includes(r.state)).length,unknown=children.length-normal-abnormal;
 const state=!node.online?'grey':abnormal===children.length&&abnormal>0?'red':abnormal?'yellow':unknown?'grey':children.length?'green':node.role==='exit'?'green':'black';
 const status=children.length?`${normal}条正常 · ${abnormal}条异常${unknown?' · '+unknown+'条待确认':''}`:node.role==='exit'?(node.online?'出口已连接':'状态待确认'):'未启用线路';
 const facts=[{label:'当前通信',value:node.online?'正常':'状态待确认'},...contactFacts];if(Number.isFinite(node.revision))facts.push({label:'总控配置版本',value:String(node.revision)});if(Number.isFinite(node.appliedRevision))facts.push({label:'服务器已应用版本',value:String(node.appliedRevision)});
 children.push({id:'group-contact:'+node.id,name:'服务器通信',state:node.online?'green':'grey',status:node.online?'正常':'状态待确认',detail:'按最近有效上报判断，断线期间保留最后一次用户授权。',explanation:'检查这台服务器最近有没有向总控报到，以及是否收到最新设置。',facts:[...facts,...diagnostics(store,node,time)],critical:false});
 return{id:'server-group:'+node.id,name:node.name,state,status,detail:'展开查看线路、端口与服务器通信。',explanation:'汇总这台服务器已启用线路的运行情况，展开可以查看每条线路。',facts,critical:!node.awaitingEnrollment&&(lines.length>0||node.role==='exit'),children,counts:{normal,abnormal,unknown}};
}
