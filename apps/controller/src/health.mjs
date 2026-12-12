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
 const time=at=>Number.isFinite(at)?new Date(at).toLocaleString('zh-CN',{hour12:false,timeZone:'Asia/Shanghai'}):'尚未取得';
 for(const row of rows){
  if(row.children)continue;
  row.facts=[{label:'当前状态',value:row.status}];
  if(row.id==='web'){row.explanation='检查你现在打开的管理网页能不能正常响应。';row.facts.push({label:'本次响应时间',value:time(now)});}
  else if(['worker','collector'].includes(row.id)){const record=store.get(row.id==='worker'?'worker-health':'controller-host-health');row.explanation=row.id==='worker'?'检查给服务器同步用户和线路设置的后台任务有没有正常工作。':'检查这台总控能不能正常读取自己的CPU、内存、磁盘和网速。';row.facts.push({label:'最近检查',value:time(record?.at)},{label:'检查结果',value:!record?'尚无记录':record.ok===true?'任务执行成功':'任务执行失败'},{label:'数据状态',value:fresh(record)?'近期数据':'等待新数据'});}
  else if(row.id.startsWith('resource-')){const key=row.id.slice(9),threshold={cpuPercent:95,memoryPercent:92,diskPercent:90}[key];row.explanation={cpuPercent:'查看这台总控的CPU有多忙，占用太高可能让服务变慢。',memoryPercent:'查看这台总控的内存用了多少，接近用满时需要关注。',diskPercent:'查看这台总控的磁盘用了多少，接近用满时需要清理。'}[key];row.facts.push({label:'当前占用',value:row.status},{label:'提醒阈值',value:threshold+'%'},{label:'采样时间',value:time(host?.at)});}
  else if(row.id.startsWith('node-')){const node=nodes.find(n=>'node-'+n.id===row.id);row.explanation='检查这台服务器最近有没有向总控报到，以及是否收到最新设置。';row.facts.push({label:'最近上报',value:time(node?.lastContact)});if(Number.isFinite(node?.revision))row.facts.push({label:'总控配置版本',value:String(node.revision)});if(Number.isFinite(node?.appliedRevision))row.facts.push({label:'服务器已应用版本',value:String(node.appliedRevision)});}
  else row.explanation='检查接入的服务器有没有向总控发送运行状态。';
 }
 const state=rows.some(r=>r.state==='red'&&r.critical)?'red':rows.some(r=>r.state==='yellow'||r.state==='grey'&&r.critical)?'yellow':'green';
 return{at:now,observedAt:store.get('worker-health')?.at||null,state,label:state==='green'?'服务正常':state==='red'?'关键项目异常':'部分项目需关注',reason:state==='green'?'总控任务与已接入服务器的通信正常。':rows.filter(r=>r.state!=='green'&&r.state!=='grey'||r.state==='grey'&&r.critical).map(r=>r.name+'：'+r.status).join('；'),rows,readOnly:true};
}
