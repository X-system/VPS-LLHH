export function serverHealthGroup(store,node){
 const time=at=>Number.isFinite(at)?new Date(at).toLocaleString('zh-CN',{hour12:false,timeZone:'Asia/Shanghai'}):'尚未取得',contactFacts=[{label:'最近上报',value:time(node.lastContact)}];
 const lines=node.lines.filter(l=>l.state!=='stopped'&&!l.paused),children=[];
 for(const line of lines){
  const unconfirmed=!node.online||!['available','unavailable'].includes(line.state);
  const state=unconfirmed?'grey':line.state==='unavailable'?'red':'green';
  const status=unconfirmed?'状态待确认':line.state==='unavailable'?'线路异常':'运行正常';
  children.push({id:'group-line:'+node.id+':'+line.id,name:line.name+' · '+(line.id.startsWith('hy2.')?'UDP':'TCP')+' '+line.port,state,status,detail:unconfirmed?'尚未取得有效的近期线路状态。':line.state==='unavailable'?'服务器报告此线路不可用。':'服务器报告线路运行正常。',explanation:'查看服务器最近上报的这条线路是否在运行；这不是替你实际访问网站的测试。',facts:[{label:'服务器报告',value:status},{label:'线路协议',value:line.id.startsWith('hy2.')?'HY2 / UDP':line.id.startsWith('trojan.')?'Trojan / TCP':'VMess / TCP'},{label:'监听端口',value:String(line.port)},...contactFacts],critical:state==='red'});
 }
 const normal=children.filter(r=>r.state==='green').length,abnormal=children.filter(r=>['red','yellow'].includes(r.state)).length,unknown=children.length-normal-abnormal;
 const state=!node.online?'grey':abnormal===children.length&&abnormal>0?'red':abnormal?'yellow':unknown?'grey':children.length?'green':node.role==='exit'?'green':'black';
 const status=children.length?`${normal}条正常 · ${abnormal}条异常${unknown?' · '+unknown+'条待确认':''}`:node.role==='exit'?(node.online?'出口已连接':'状态待确认'):'未启用线路';
 const facts=[{label:'当前通信',value:node.online?'正常':'状态待确认'},...contactFacts];if(Number.isFinite(node.revision))facts.push({label:'总控配置版本',value:String(node.revision)});if(Number.isFinite(node.appliedRevision))facts.push({label:'服务器已应用版本',value:String(node.appliedRevision)});
 children.push({id:'group-contact:'+node.id,name:'服务器通信',state:node.online?'green':'grey',status:node.online?'正常':'状态待确认',detail:'按最近有效上报判断；断线期间保留最后一次用户授权。',explanation:'检查这台服务器最近有没有向总控报到，以及是否收到最新设置。',facts,critical:false});
 return{id:'server-group:'+node.id,name:node.name,state,status,detail:'展开查看线路、端口与服务器通信。',explanation:'汇总这台服务器已启用线路的运行情况，展开可以查看每条线路。',facts,critical:!node.awaitingEnrollment&&(lines.length>0||node.role==='exit'),children,counts:{normal,abnormal,unknown}};
}
