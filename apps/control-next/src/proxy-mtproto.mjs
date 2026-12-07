import net from'node:net';
import{spawn}from'node:child_process';
import{randomBytes}from'node:crypto';
import{mkdir,mkdtemp,writeFile,rm}from'node:fs/promises';
import{join}from'node:path';
import{fileURLToPath}from'node:url';
import{createProxyListener}from'./proxy-transport.mjs';

export async function createMTProtoListener({config,connect,authorize,host='0.0.0.0',directory,base,python='/usr/bin/python3',engine=join(base,'mtprotoproxy.py')}){
 await mkdir(directory,{recursive:true,mode:0o700});const privateDir=await mkdtemp(join(directory,'mt-')),sockets=new Set(),credentials={username:randomBytes(12).toString('hex'),password:randomBytes(24).toString('hex')};let bridge,child,server,closed=false;
 const close=async()=>{if(closed)return;closed=true;for(const s of sockets)s.destroy();if(server?.listening)await new Promise(ok=>server.close(ok));if(child&&!child.killed){child.kill();await new Promise(ok=>{if(child.exitCode!==null)return ok();const timer=setTimeout(()=>{child.kill('SIGKILL');ok();},2000);child.once('exit',()=>{clearTimeout(timer);ok();});});}await bridge?.close();await rm(privateDir,{recursive:true,force:true});};
 try{
  bridge=await createProxyListener({config:{type:'socks5',port:0,credentials},host:'127.0.0.1',authorize,connect});
  const reserve=net.createServer();await new Promise((ok,no)=>{reserve.once('error',no);reserve.listen(0,'127.0.0.1',ok);});const port=reserve.address().port;await new Promise(ok=>reserve.close(ok));
  const file=join(privateDir,'config.json');await writeFile(file,JSON.stringify({engine,port,secret:config.credentials.mtSecret,domain:config.host,fakeTLS:config.type==='mtproto-faketls',upstreamPort:bridge.port,...credentials}),{mode:0o600});
  child=spawn(python,[fileURLToPath(new URL('./mtproto-runner.py',import.meta.url)),file],{stdio:'ignore',windowsHide:true});let spawnError;child.on('error',e=>{spawnError=e;});child.on('exit',()=>{for(const s of sockets)s.destroy();});
  let ready=false;for(let i=0;i<60;i++){if(spawnError||child.exitCode!==null)throw Error('MTProto运行组件启动失败');ready=await new Promise(ok=>{const s=net.connect({host:'127.0.0.1',port});s.setTimeout(100);s.once('connect',()=>{s.destroy();ok(true);});s.once('error',()=>ok(false));s.once('timeout',()=>{s.destroy();ok(false);});});if(ready)break;await new Promise(ok=>setTimeout(ok,100));}if(!ready)throw Error('MTProto启动超时');
  server=net.createServer(front=>{if(closed||!authorize()||sockets.size>=256){front.destroy();return;}const back=net.connect({host:'127.0.0.1',port});for(const s of[front,back]){sockets.add(s);s.on('error',()=>{});s.once('close',()=>{sockets.delete(s);front.destroy();back.destroy();});}front.pipe(back);back.pipe(front);});server.maxConnections=128;await new Promise((ok,no)=>{server.once('error',no);server.listen(config.port,host,()=>{server.off('error',no);ok();});});server.on('error',()=>{});
  return{port:server.address().port,connections:()=>sockets.size/2,revoke(){for(const s of sockets)s.destroy();bridge.revoke();},close,healthy:()=>!closed&&child.exitCode===null&&!child.killed};
 }catch(error){await close();throw error;}
}
