import{portMonitorRows}from'../../../src/port-monitor-view.mjs';
import{nodePortRows}from'../../control-next/src/port-reports.mjs';
import{serverHealthGroup}from'../../control-next/src/health-groups.mjs';
// Controller health is based on actual worker and enrolled-server reports.
export function controllerHealth(store,nodes){
 const now=store.clock(),rows=[],fresh=v=>v&&Number.isFinite(v.at)&&v.at<=now&&now-v.at<40000;
 const add=(id,name,state,status,detail,critical=false)=>rows.push({id,name,state,status,detail,critical});
 add('web','总控管理网页','green','运行中','本次请求已由总控管理服务正常响应。',true);
 for(const [key,name,id]of [['worker-health','用户与线路同步','worker'],['controller-host-health','本机资源采集','collector']]){
  const value=store.get(key),ok=fresh(value)&&value.ok===true;
  add(id,name,ok?'green':value?'red':'grey',ok?'正常':value?'采集或同步异常':'等待首次检查',id==='worker'?'检查总控同步任务是否持续运行；具体服务器的通信状态见下方。':'检查总控本机CPU、内存、磁盘和网卡采集任务。',true);
 }
 const host=store.get('host-telemetry');
 if(fresh(host))for(const[key,name,threshold]of[['cpuPercent','CPU使用',95],['memoryPercent','内存使用',92],['diskPercent','磁盘使用',90]])if(Number.isFinite(host[key]))add('resource-'+key,name,host[key]>=threshold?'yellow':'green',host[key].toFixed(1)+'%',`达到${threshold}%时提醒关注；瞬间占用不等于服务已经停止。`);
 if(!nodes.length)add('nodes','服务器通信','grey','尚未接入','接入中转端或出口端后，自动检查上报与配置同步状态。');
 for(const node of nodes){if(store.get('cc-user-perspective'))rows.push(serverHealthGroup(store,node));else add('node-'+node.id,node.name,node.awaitingEnrollment?'grey':!node.lastContact?'yellow':!node.online?'red':node.syncing?'yellow':'green',node.awaitingEnrollment?'等待重新接入':!node.lastContact?'等待首次上报':!node.online?'通信中断':node.syncing?'正在同步':'正常','按服务器最近上报及配置确认判断；断线时已下发的授权继续执行。',!node.awaitingEnrollment);}
 rows.push(...portMonitorRows(store));
 if(!store.get('cc-user-perspective'))for(const node of nodes)rows.push(...nodePortRows(store,node));
 const state=rows.some(r=>r.state==='red'&&r.critical)?'red':rows.some(r=>r.state==='yellow'||r.state==='grey'&&r.critical)?'yellow':'green';
 return{at:now,observedAt:store.get('worker-health')?.at||null,state,label:state==='green'?'服务正常':state==='red'?'关键项目异常':'部分项目需关注',reason:state==='green'?'总控任务与已接入服务器的通信正常。':rows.filter(r=>r.state!=='green'&&r.state!=='grey'||r.state==='grey'&&r.critical).map(r=>r.name+'：'+r.status).join('；'),rows,readOnly:true};
}
