import{componentValue}from'./component.mjs';
import{openStore}from'./store.mjs';import{enqueueEvent}from'./bark.mjs';
const value=JSON.parse(process.argv[2]);if(!['waiting','exhausted','trusted'].includes(value.state))throw Error('IP证书状态错误');
const store=await openStore({directory:componentValue('/var/lib/vps-panel')});
try{store.set('ip-certificate-status',{state:value.state,attempts:value.attempts,nextAttemptAt:value.nextAttemptAt,ip:value.ip});if(value.state==='exhausted')enqueueEvent(store,'certificate.failed',{body:'受信任IP证书已完成3次每日重试，均未成功，已停止自动申请；仍可使用HTTP的IP入口。',line:'面板IP证书'});store.audit('面板IP证书状态',{state:value.state,attempts:value.attempts});}finally{store.close();}
