import net from'node:net';
import{spawn}from'node:child_process';
import{randomBytes}from'node:crypto';
import{writeFile,unlink,mkdir}from'node:fs/promises';
import{join}from'node:path';
import{connectSocks}from'./proxy-transport.mjs';
export function backendConfig(config,port,credentials){
 const{line,nodeCredentials,userId}=config;
 if(line.id.startsWith('hy2.'))return{server:line.host+':'+line.port,auth:userId+':'+nodeCredentials.hy2,tls:{sni:line.host,insecure:false},lazy:true,socks5:{listen:'127.0.0.1:'+port,...credentials,disableUDP:true}};
 if(!line.id.startsWith('vmess.')&&!line.id.startsWith('trojan.'))throw Error('线路协议不受支持');
 if(line.id.startsWith('trojan.'))return{log:{loglevel:'none'},inbounds:[{listen:'127.0.0.1',port,protocol:'socks',settings:{auth:'password',accounts:[{user:credentials.username,pass:credentials.password}],udp:false}}],outbounds:[{protocol:'trojan',settings:{servers:[{address:line.host,port:line.port,password:nodeCredentials.trojan}]},streamSettings:{network:'tcp',security:'tls',tlsSettings:{serverName:line.host,allowInsecure:false,minVersion:'1.3',alpn:['http/1.1']}},mux:{enabled:false}}]};
 return{log:{loglevel:'none'},inbounds:[{listen:'127.0.0.1',port,protocol:'socks',settings:{auth:'password',accounts:[{user:credentials.username,pass:credentials.password}],udp:false}}],outbounds:[{protocol:'vmess',settings:{vnext:[{address:line.host,port:line.port,users:[{id:nodeCredentials.vmess,alterId:0,security:'auto'}]}]},streamSettings:{network:'tcp',security:'none'}}]};
}
export function createProxyBackend(config,{directory,base,spawnImpl=spawn,onExit=()=>{},onReady=()=>{}}){
 let process=null,pending=null,closed=false,file=null,lastStart=0;const credentials={username:randomBytes(12).toString('hex'),password:randomBytes(24).toString('hex')};
 async function start(){
  if(closed)throw Error('代理已关闭');if(pending)return pending;if(process?.exitCode===null&&!process.killed)return process.endpoint;
  if(Date.now()-lastStart<2000)throw Error('线路客户端暂时不可用，请稍后重试');lastStart=Date.now();
  pending=(async()=>{
   const probe=net.createServer();await new Promise((ok,no)=>{probe.once('error',no);probe.listen(0,'127.0.0.1',ok);});const port=probe.address().port;await new Promise(ok=>probe.close(ok));
   await mkdir(directory,{recursive:true,mode:0o700});file=join(directory,config.userId+'.json');await writeFile(file,JSON.stringify(backendConfig(config,port,credentials)),{mode:0o600});
   const hy2=config.line.id.startsWith('hy2.'),child=spawnImpl(join(base,hy2?'hysteria':'xray'),hy2?['client','--config',file]:['run','-config',file],{stdio:'ignore',windowsHide:true});process=child;child.endpoint={port,credentials};child.once('error',error=>{if(process===child)process=null;onExit({unexpected:!closed,errorName:error.name,errorCode:error.code});});child.once('exit',(code,signal)=>{if(process===child)process=null;onExit({unexpected:!closed,errorCode:'CORE_EXIT',status:code,signal});});
   for(let attempt=0;attempt<40;attempt++){
    if(closed||child.exitCode!==null||child.killed)throw Error('线路客户端启动失败');
    const ready=await new Promise(ok=>{const socket=net.connect({host:'127.0.0.1',port});socket.setTimeout(100);socket.once('connect',()=>{socket.destroy();ok(true);});socket.once('error',()=>ok(false));socket.once('timeout',()=>{socket.destroy();ok(false);});});if(ready){onReady();return child.endpoint;}await new Promise(r=>setTimeout(r,100));
   }
   child.kill();throw Error('线路客户端启动超时');
  })().finally(()=>pending=null);return pending;
 }
 return{async connect(target){const endpoint=await start();if(closed)throw Error('代理已关闭');return connectSocks(endpoint,target);},async close(){closed=true;const child=process;if(child){child.kill();await new Promise(ok=>{if(child.exitCode!==null)return ok();const timer=setTimeout(()=>{child.kill('SIGKILL');ok();},2000);child.once('exit',()=>{clearTimeout(timer);ok();});});}await pending?.catch(()=>{});if(file)await unlink(file).catch(e=>{if(e.code!=='ENOENT')throw e;});}};
}
