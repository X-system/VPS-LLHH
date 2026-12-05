import{observeIncident}from'../../../src/incidents.mjs';
import{lineIds}from'../../../src/line-permissions.mjs';
import{safeProbeReason}from'../../../src/external-probes.mjs';
const states=new Set(['normal','blocked','checking','stopped','unsupported','unavailable']);
export function nodePortReport(store){return Object.values(store.get('port-monitor')||{}).slice(0,32).map(({id,port,protocol,state,at,domain,rounds,lastResult,reason})=>({id,port,protocol,state,at:at??store.clock(),domain,rounds:rounds||0,lastResult,reason:safeProbeReason(reason)}));}
export function acceptPortReport(store,id,report){
 if(!Array.isArray(report.next?.ports))return;
 const now=store.clock(),seen=new Set(),rows=[];
 for(const r of report.next.ports.slice(0,32)){
  if(!r||seen.has(r.id)||!states.has(r.state)||!Number.isInteger(r.port)||r.port<1||r.port>65535||!Number.isSafeInteger(r.at)||r.at>now+60000||r.at<0||r.at>(report.sampledAt??now)+60000)continue;
  const ssh=r.id==='ssh:'+r.port,udp=r.protocol==='udp';
  if(ssh&&r.protocol!=='tcp'||!ssh&&(!lineIds.includes(r.id)||r.protocol!==(r.id.startsWith('hy2')?'udp':'tcp')||!report.snapshot.lines.some(l=>l.id===r.id&&l.port===r.port&&(!udp||l.host===r.domain))))continue;
  seen.add(r.id);rows.push({id:r.id,port:r.port,protocol:r.protocol,state:r.state,at:Math.min(r.at,now),rounds:Number.isInteger(r.rounds)&&r.rounds>=0&&r.rounds<=1000?r.rounds:0,lastResult:['normal','suspect','unavailable'].includes(r.lastResult)?r.lastResult:null,reason:safeProbeReason(r.reason)});
 }
 store.set('next-ports-'+id,{receivedAt:now,rows});
}
export function nodePortRows(store,node){
 const report=store.get('next-ports-'+node.id),now=store.clock();
 return(report?.rows||[]).flatMap(r=>{
  const ssh=r.id.startsWith('ssh:'),line=node.lines.find(l=>l.id===r.id);if(!ssh&&(!line||line.port!==r.port))return[];
  const stopped=!ssh&&(line.state==='stopped'||line.paused),fresh=node.online&&now>=r.at&&now-r.at<=80*60000,state=stopped?'stopped':fresh?r.state:'unavailable';
  return[{id:'remote-port:'+node.id+':'+r.id,name:(ssh?node.name+' · SSH':line.name)+' · '+r.protocol.toUpperCase()+' '+r.port,state:({normal:'green',blocked:'red',checking:'yellow',stopped:'black'})[state]||'grey',status:state==='unavailable'&&r.reason==='检测网站要求人工验证，未取得检测结果'?'需人工验证':({normal:'正常',blocked:'疑似被阻断',checking:'正在复测',stopped:'未启用',unsupported:'检测待接入'})[state]||'检测暂不可用',detail:state==='unavailable'&&r.reason?r.reason:'每小时检测一次；异常后每隔5分钟复测，连续三轮确认后提醒。',critical:state==='blocked',port:r.port,probeState:state,sampledAt:r.at,rounds:r.rounds,lastResult:r.lastResult}];
 });
}
export function observePortReports(store,nodes){for(const node of nodes){
 const current=nodePortRows(store,node),keys=new Set(current.map(r=>r.id+':'+r.port));
 for(const key of Object.keys(store.get('notification-incidents')||{}))if(key.startsWith('remote-port:'+node.id+':')&&!keys.has(key))observeIncident(store,key,{failed:false,recoveryType:'monitor.closed',line:node.name,recoveryBody:'端口配置已更换，旧端口检测已结束。'});
 if(store.clock()-(store.get('next-joined-'+node.id)||0)<300000)continue;
 for(const r of current){const key=r.id+':'+r.port;
  if(r.probeState==='blocked'&&r.rounds>=3&&r.lastResult==='suspect')observeIncident(store,key,{failed:true,type:'port.blocked',line:r.name,port:r.port,body:`${r.name}，连续三轮检测疑似被阻断，请立即查看。`});
  else if(r.probeState==='normal'||r.probeState==='stopped')observeIncident(store,key,{failed:false,recoveryType:r.probeState==='stopped'?'monitor.closed':'monitor.recovered',line:r.name,port:r.port,recoveryBody:r.probeState==='stopped'?`${r.name}已停用，端口检测已结束。`:`${r.name}已恢复可达。`});
 }
}}
