import{nodePortRows}from'./port-reports.mjs';
export function serverHealthGroup(store,node){
 const ports=nodePortRows(store,node),lines=node.lines.filter(l=>l.state!=='stopped'&&!l.paused),children=[];
 for(const line of lines){
  const probe=ports.find(r=>r.id==='remote-port:'+node.id+':'+line.id),unconfirmed=!node.online||!['available','unavailable'].includes(line.state);
  const state=unconfirmed?'grey':line.state==='unavailable'?'red':probe?.state||'green';
  children.push({id:'group-line:'+node.id+':'+line.id,name:line.name+' · '+(line.id.startsWith('hy2.')?'UDP':'TCP')+' '+line.port,state,status:unconfirmed?'状态待确认':line.state==='unavailable'?'线路异常':probe?.status||'运行正常',detail:unconfirmed?'尚未取得有效的近期线路状态。':line.state==='unavailable'?'服务器报告此线路不可用。':probe?.detail||'服务器报告线路运行正常，外部端口检测尚未上报。',critical:state==='red'});
 }
 const normal=children.filter(r=>r.state==='green').length,abnormal=children.filter(r=>['red','yellow'].includes(r.state)).length,unknown=children.length-normal-abnormal;
 const state=!node.online?'grey':abnormal===children.length&&abnormal>0?'red':abnormal?'yellow':unknown?'grey':children.length?'green':node.role==='exit'?'green':'black';
 const status=children.length?`${normal}条正常 · ${abnormal}条异常${unknown?' · '+unknown+'条待确认':''}`:node.role==='exit'?(node.online?'出口已连接':'状态待确认'):'未启用线路';
 children.push(...ports.filter(r=>r.id.endsWith(':ssh:'+r.port)));
 children.push({id:'group-contact:'+node.id,name:'服务器通信',state:node.online?'green':'grey',status:node.online?'正常':'状态待确认',detail:'按最近有效上报判断；断线期间保留最后一次用户授权。',critical:false});
 return{id:'server-group:'+node.id,name:node.name,state,status,detail:'展开查看线路、端口与服务器通信。',critical:!node.awaitingEnrollment&&(lines.length>0||node.role==='exit'),children,counts:{normal,abnormal,unknown}};
}
