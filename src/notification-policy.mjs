import{subscriptionSettings}from'./line-catalog.mjs';
export function notificationHeading(type){
 if(type==='update.status')return'更新状态提醒';
 if(type==='monitor.unresolved')return'异常未恢复提醒';
 if(type==='monitor.closed')return'监控结束提醒';
 if(type==='repair.started')return'修复提醒';
 if(type==='repair.succeeded')return'修复完成提醒';
 if(type==='repair.failed')return'修复失败提醒';
 if(type==='service.started')return'线路启动提醒';
 if(type==='service.stopped')return'线路停止提醒';
 if(type.endsWith('.recovered')||type==='upstream.connected')return'恢复提醒';
 if(type==='entrance.rotated')return'安全入口更新提醒';
 if(type==='login.failures')return'登录安全提醒';
 if(type==='panel.changed')return'面板设置变更提醒';
 if(type==='bark.test')return'推送测试';
 return'异常提醒';
}
export function notificationData(store,data){
 const names=subscriptionSettings(store).names,stream=data.stream||data.line;
 const body=String(data.body||'请打开面板查看详情。').replace(/\b(?:hy2|vmess|trojan)\.(?:direct|att)\b/g,id=>'“'+names[id]+'”');
 return{...data,body,...(names[stream]?{line:names[stream]}:{})};
}
export function eventAllowed(config,type,data={}){const followup=type.startsWith('monitor.')||['service.recovered','upstream.connected','service.stopped'].includes(type);return!config||config.events.includes(followup&&data.sourceType?data.sourceType:type)||type==='bark.test';}

export function notificationStatus(type){return({'repair.started':'修复中','repair.succeeded':'已修复','repair.failed':'修复失败','service.started':'运行中','service.stopped':'已停止','service.recovered':'已恢复','upstream.connected':'已恢复','monitor.recovered':'已恢复','monitor.unresolved':'未恢复','monitor.closed':'已结束','entrance.rotated':'已更换','panel.changed':'已变更','login.failures':'已限制登录'})[type]||'异常';}
