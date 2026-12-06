import{componentValue,layout}from'./component.mjs';
import{readFile,writeFile,rename,unlink,lstat}from'node:fs/promises';
import{join}from'node:path';
import{release}from'node:os';
import{randomBytes,randomUUID}from'node:crypto';

const keys=['net.ipv4.tcp_congestion_control','net.core.default_qdisc','net.ipv4.tcp_mtu_probing'];
const modes=['off','bbr','bbrx'];
const legacy='/etc/sysctl.d/99-bbrx-manager.conf';
export function tcpFailureReason(error){const detail=String(error?.stderr||'')+' '+String(error?.stdout||'')+' '+String(error?.message||'');if(/BBRX.*仅支持/.test(detail))return{code:'UNSUPPORTED_KERNEL',message:'BBRX仅支持Debian 12与Linux 6.1内核，当前系统不兼容'};if(/lock-frontend|Could not get lock|dpkg.*lock/i.test(detail))return{code:'PACKAGE_BUSY',message:'系统软件安装仍在进行，等待结束后可再次选择'};if(/No space left|ENOSPC/i.test(detail))return{code:'DISK_FULL',message:'系统磁盘空间不足，请先清理空间'};if(/linux-headers|build\/Makefile|历史.*headers|编译头文件/i.test(detail))return{code:'KERNEL_HEADERS',message:'当前内核的匹配编译头文件无法取得，已保留原算法；请查看配置日志'};if(/Operation not permitted|Permission denied|EACCES|EPERM/i.test(detail))return{code:'KERNEL_PERMISSION',message:'当前虚拟化环境限制修改内核参数或加载模块'};if(/modprobe|Module .*not found|Invalid module format/i.test(detail))return{code:'KERNEL_MODULE',message:'运行内核不支持所需模块，已保留原算法'};return{code:'APPLY_FAILED',message:'配置未通过生效检查，请查看TCP加速日志'};}

export function createTcpAcceleration({directory=componentValue('/etc/vps-panel'),coreDirectory=componentValue('/usr/local/lib/vps-panel'),runner,kernel=release,read=readFile,write=writeFile,move=rename,remove=unlink,stat=lstat}={}){
 const shared=directory===layout.etc;
 if(shared)directory='/etc/llhh-host';
 const unitPrefix=shared?'llhh-host':layout.unit;
 const config=shared?'/etc/sysctl.d/99-llhh-host-tcp.conf':componentValue('/etc/sysctl.d/99-vps-panel-tcp.conf');
 const path=join(directory,'tcp-acceleration.json');
 const call=(binary,args,timeout=30000)=>runner(binary,args,{timeout,maxBuffer:1024*1024,windowsHide:true});
 async function state(){try{return JSON.parse(await read(path,'utf8'));}catch(e){if(e.code==='ENOENT')return{mode:'off'};throw e;}}
 async function save(value){const tmp=path+'.'+randomBytes(8).toString('hex')+'.tmp';try{await write(tmp,JSON.stringify(value),{mode:0o600,flag:'wx'});await move(tmp,path);}finally{await remove(tmp).catch(e=>{if(e.code!=='ENOENT')throw e;});}}
 async function sysctl(key){return(await call('/usr/sbin/sysctl',['-n',key])).stdout.trim();}
 async function support(){let os='';try{os=await read('/etc/os-release','utf8');}catch{}return /^ID=debian$/m.test(os)&&/^VERSION_ID="?12"?$/m.test(os)&&/^6\.1\./.test(kernel());}
 async function status(){let current=await state();if(current.job?.state==='running'&&Date.now()-current.job.started>5000){try{await call('/usr/bin/systemctl',['is-active','--quiet',unitPrefix+'-tcp-apply.service']);}catch{const fresh=await state();if(fresh.job?.id===current.job.id&&fresh.job?.state==='running'){current={...fresh,job:{...fresh.job,state:'failed',phase:'failed',reason:'INTERRUPTED',message:'配置任务已中断，请重新选择；当前生效算法见下方',finished:Date.now()}};await save(current);}else current=fresh;}}const effective=await sysctl(keys[0]);return{mode:current.baseline?current.mode||'off':['bbr','bbrx'].includes(effective)?effective:'off',effective,available:(await sysctl('net.ipv4.tcp_available_congestion_control')).split(/\s+/),bbrxSupported:await support(),job:current.job||null,experimental:true};}
 async function owned(file,marker){try{const s=await stat(file);if(!s.isFile()||s.isSymbolicLink()||s.uid!==0||(s.mode&0o022)||!(await read(file,'utf8')).split('\n').includes(marker))throw new Error('发现其他程序的同名加速配置，未覆盖，请查看诊断');return true;}catch(e){if(e.code==='ENOENT')return false;throw e;}}
 async function baseline(current){if(current.baseline)return current;const values={};for(const key of keys)values[key]=await sysctl(key);return{...current,baseline:values};}
 async function disableVendor(){if(await owned('/usr/local/sbin/bbrx','# managed-by: bbrx-oneclick'))await call('/usr/local/sbin/bbrx',['disable-boot']);if(await owned(legacy,'# managed-by: bbrx-manager'))await remove(legacy);}
 async function apply(mode,current,{boot=false,progress=async()=>{}}={}){
  await progress('checking','检查内核与原有设置');
  await owned(config,'# managed-by: vps-panel-tcp');await owned(legacy,'# managed-by: bbrx-manager');
  await progress('module','准备并加载算法模块');
  if(mode==='bbrx'&&!boot){
   if(!await support())throw new Error('BBRX实验版仅支持Debian 12与Linux 6.1内核');
   const available=(await sysctl('net.ipv4.tcp_available_congestion_control')).split(/\s+/);
   if(!available.includes('bbrx')){await progress('module','安装匹配依赖并编译BBRX模块');await call('/bin/bash',[join(coreDirectory,'app/scripts/bbrx-oneclick.sh'),'install'],1800000);}
  }
  await disableVendor();
  if(mode!=='off'&&!(await sysctl('net.ipv4.tcp_available_congestion_control')).split(/\s+/).includes('bbr'))await call('/usr/sbin/modprobe',['tcp_bbr']);let selected=mode==='off'?'cubic':mode;
  if(mode==='bbrx')try{await call('/usr/sbin/modprobe',['tcp_bbrx']);}catch(e){if(!boot)throw e;selected='bbr';}
  await progress('applying','应用内核参数');
  const values={[keys[0]]:selected,[keys[1]]:mode==='off'?current.baseline?.[keys[1]]||'fq_codel':'fq',[keys[2]]:mode==='bbrx'?'1':current.baseline?.[keys[2]]||'0'};
  await write(config,'# managed-by: vps-panel-tcp\n'+keys.map(key=>key+' = '+values[key]).join('\n')+'\n',{mode:0o644});
  for(const key of keys)await call('/usr/sbin/sysctl',['-w',key+'='+values[key]]);
  await progress('boot','设置开机生效');
  await call('/usr/bin/systemctl',['enable',unitPrefix+'-tcp-acceleration.service']);
  await progress('verifying','验证实际生效结果');
  for(const key of keys)if(await sysctl(key)!==values[key])throw new Error('TCP加速未通过生效检查');
 }
 async function configureInner(mode,{requestId}={}){
  if(!modes.includes(mode))throw new Error('请选择关闭、BBR或BBRX');
  const current=await state();if(current.job?.state==='running')throw new Error('TCP加速正在配置，请等待完成');
  if(mode==='bbrx'&&!await support())throw new Error('BBRX实验版仅支持Debian 12与Linux 6.1内核');
  await save({...current,job:{id:requestId||randomUUID(),state:'running',target:mode,started:Date.now(),phase:'checking',label:'等待系统任务开始',completed:[]}});
  try{await call('/usr/bin/systemctl',['enable',unitPrefix+'-tcp-acceleration.service']);await call('/usr/bin/systemd-run',['--unit='+unitPrefix+'-tcp-apply','--collect','--property=RuntimeMaxSec=1900','--property=UMask=0077','--property=StandardOutput=journal','--property=StandardError=journal','--','/usr/bin/flock','--exclusive','--nonblock',join(directory,'tcp-acceleration.lock'),join(coreDirectory,'runtime/bin/node'),join(coreDirectory,'app/src/tcp-acceleration-cli.mjs'),mode]);}
  catch(e){await save({...current,job:{...((await state()).job||{}),state:'failed',phase:'failed',message:'无法启动TCP加速配置任务'}});throw e;}
  return status();
 }
 async function execute(mode,{boot=false}={}){
  if(!modes.includes(mode))throw new Error('TCP加速模式错误');
  let current=await state();const interrupted=boot&&current.job?.state==='running';
  if(boot){if(current.job?.state==='running'){current={...current,job:{...current.job,state:'failed',message:'上次配置被中断，请重新选择'}};await save(current);}mode=current.mode||'off';}
  if(boot&&mode==='off'&&!current.baseline){await save({...current,mode:'off',job:null});return status();}
  const previouslyManaged=!!current.baseline;current=await baseline(current);await save(current);
  const requestJob={id:current.job?.state==='running'?current.job.id:randomUUID(),target:mode,started:current.job?.state==='running'?current.job.started:Date.now(),state:'running',completed:[]};
  const progress=async(phase,label)=>{if(boot)return;const previous=current.job||requestJob,completed=[...(previous.completed||[])];if(phase!=='rollback'&&previous.phase&&previous.phase!==phase&&previous.phase!=='rollback'&&!completed.includes(previous.phase))completed.push(previous.phase);current={...current,job:{...requestJob,completed,phase,label}};await save(current);};
  try{await apply(mode,current,{boot,progress});await save({...current,mode,job:interrupted?{...current.job,state:'failed',phase:'failed',message:'上次配置被中断，已恢复上次选择',finished:Date.now()}:{...requestJob,completed:['checking','module','applying','boot','verifying'],phase:'done',label:'配置成功',state:'done',finished:Date.now()}});}
  catch(e){if(!boot)await progress('rollback','正在恢复上次设置');let restored=true;try{if(previouslyManaged)await apply(current.mode||'off',current,{boot:true});else{await restore();current.mode=['bbr','bbrx'].includes(current.baseline[keys[0]])?current.baseline[keys[0]]:'off';}}catch{restored=false;}
   const reason=tcpFailureReason(e);await save({...current,job:{...current.job,state:'failed',phase:'failed',reason:reason.code,message:reason.message+(restored?'；已恢复上次设置':'；恢复未完成，请检查配置日志'),finished:Date.now()}});throw e;}
  return status();
 }
 async function restore(){const current=await state();if(!current.baseline)return;await owned(config,'# managed-by: vps-panel-tcp');await disableVendor();for(const key of keys){const value=current.baseline[key];if(typeof value!=='string'||!/^[a-zA-Z0-9_ ]{1,128}$/.test(value))throw new Error('加速恢复参数错误');await call('/usr/sbin/sysctl',['-w',key+'='+value]);}if(await owned(config,'# managed-by: vps-panel-tcp'))await remove(config);await call('/usr/bin/systemctl',['disable',unitPrefix+'-tcp-acceleration.service']);await save({mode:'off'});}
 async function configure(mode,options={}){
  if(!shared)return configureInner(mode,options);
  const lock=join(directory,'tcp-request.lock');let owned=false;
  try{
   try{await write(lock,JSON.stringify({pid:process.pid}),{mode:0o600,flag:'wx'});}
   catch(e){if(e.code!=='EEXIST')throw e;const owner=JSON.parse(await read(lock,'utf8'));if(!Number.isSafeInteger(owner.pid)||owner.pid<1)throw e;try{process.kill(owner.pid,0);throw e;}catch(alive){if(alive.code!=='ESRCH')throw alive;}await remove(lock);await write(lock,JSON.stringify({pid:process.pid}),{mode:0o600,flag:'wx'});}
   owned=true;return await configureInner(mode,options);
  }
  catch(e){if(e.code==='EEXIST')throw new Error('另一套面板正在配置TCP加速，请等待完成');throw e;}
  finally{if(owned)await remove(lock);}
 }
 return{status,configure,execute,restore};
}
