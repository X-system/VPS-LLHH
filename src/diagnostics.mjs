import{diagnosticEntries}from'./diagnostic-log.mjs';
import{componentValue}from'./component.mjs';
import{readSecret}from'./deployment.mjs';

export function diagnosticRedactor(store){
 const secrets=new Set([store.get('entrance')?.value]);
 const collect=value=>{
  if(typeof value==='string'&&value.length>=8)secrets.add(value);
  else if(Array.isArray(value))value.forEach(collect);
  else if(value&&typeof value==='object')Object.values(value).forEach(collect);
 };
 for(const key of['relay-config','relay-pending','network-config','wg-identity','certificate-settings','bark','notification-peers','att-binding']){const value=readSecret(store,key);if(value)collect(value);}
 for(const row of store.db.prepare('SELECT credentials FROM users').all())collect(JSON.parse(store.unseal(row.credentials)));
 if(store.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='cc_users'").get())for(const row of store.db.prepare('SELECT credentials FROM cc_users').all())collect(JSON.parse(store.unseal(row.credentials)));
 if(store.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='cc_nodes'").get())for(const row of store.db.prepare('SELECT target FROM cc_nodes').all())collect(JSON.parse(store.unseal(row.target)));
 const binding=store.get('controller-binding');for(const field of['controlTarget','reportTarget'])if(binding?.[field])collect(JSON.parse(store.unseal(binding[field])));
 const ordered=[...secrets].filter(Boolean).sort((a,b)=>b.length-a.length);
 return value=>{
  let text=typeof value==='string'?value:JSON.stringify(value);
  for(const secret of ordered)text=text.split(secret).join('[已隐藏]');
  return text.replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,'[私钥已隐藏]').replace(/(?:hysteria2|hy2|vmess|trojan):\/\/[^\s"<>]+/g,'[导入链接已隐藏]').replace(/\/sub\/[A-Za-z0-9_-]{24,128}/g,'/sub/[已隐藏]').replace(/#setup=[A-Za-z0-9_-]+/g,'#setup=[已隐藏]').replace(/(?:ATT1|LLHH1)\.[A-Za-z0-9_-]+/g,'[配对密钥已隐藏]').replace(/Bearer\s+[A-Za-z0-9_-]+/gi,'Bearer [已隐藏]');
 };
}
export async function diagnostics(store,request,target='all'){
 const runtime=store.get('runtime'),settings=store.get('settings'),serviceErrors=[];let redact;
 try{redact=diagnosticRedactor(store);}catch{serviceErrors.push('敏感信息检查失败，已省略原始日志内容');redact=()=> '[敏感信息检查未完成，已省略]';}
 let statuses={},logs={text:''};
 try{statuses=await request('status');}catch{serviceErrors.push('系统管理器状态读取失败');}
 try{logs=await request('logs',{target:settings.role==='controller'?'web':target});}catch{serviceErrors.push('系统服务日志读取失败');}
 return{format:componentValue('vps-panel-diagnostics'),version:2,requestDiagnostics:diagnosticEntries(store,5000),serviceErrors,at:store.clock(),serverName:settings.serverName,role:settings.role,runtime,
  services:statuses?.profiles||{},worker:store.get('worker-health'),telemetry:store.get('host-telemetry'),
  audit:store.db.prepare('SELECT at,event,detail FROM audit ORDER BY id DESC LIMIT 5000').all().map(row=>({...row,detail:redact(row.detail)})),
  logs:redact(typeof logs==='string'?logs:logs?.text||''),notes:['敏感凭证和导入链接已做脱敏；分享前仍请检查主机IP、域名及自定义日志内容。']};
}
