import net from 'node:net';
import {proxySourceHeader} from '../src/ip-gateway.mjs';
import {join} from 'node:path';
import {writeFileSync} from 'node:fs';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {setTimeout as delay} from 'node:timers/promises';
import {connectSocks} from '../apps/control-next/src/proxy-transport.mjs';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {querySlot} from '../src/resource-budget.mjs';
import {normalizeXrayIPs} from '../src/online-ip-collector.mjs';
import {readXray} from '../src/collectors.mjs';

// Local test only. The sole outbound is pinned to the loopback echo service.
export async function mixedTCP({directory,users,unusedPort,children,clients,echoPort,relays}){
 const binary=process.env.XRAY_TEST_BINARY,listen='127.0.0.1',groups=[];
 const cert=join(directory,'cert.pem'),key=join(directory,'key.pem');
 const client={inbounds:[],outbounds:[],routing:{rules:[]}};
 async function launch(name,config){
  const path=join(directory,name+'.json');
  writeFileSync(path,JSON.stringify(config),{mode:0o600});
  if(name==='tcp-client'&&process.env.LAB_WAIT_FOR_CLIENTS==='1'){
   console.log(JSON.stringify({path,xray:true}));process.stdin.resume();
   await once(process.stdin,'data');process.stdin.pause();return;
  }
  const child=spawn(binary,['run','-config',path],{windowsHide:true,stdio:'ignore'});
  children.push(child);await once(child,'spawn');
 }
 for(const [i,protocol] of ['vmess','trojan'].entries()){
  const members=users.slice(i*5,i*5+5),port=await unusedPort(),api=await unusedPort();
  const tls=protocol==='trojan',streamSettings={network:'tcp',tcpSettings:{acceptProxyProtocol:true}};
  if(tls)Object.assign(streamSettings,{security:'tls',tlsSettings:{minVersion:'1.3',certificates:[{certificateFile:cert,keyFile:key}]}});
  await launch(protocol,{
   stats:{},api:{tag:'api',listen:listen+':'+api,services:['StatsService']},
   policy:{levels:{0:{statsUserUplink:true,statsUserDownlink:true,statsUserOnline:true}}},
   inbounds:[{tag:'proxy',listen,port,protocol,streamSettings,settings:{clients:members.map(({id})=>({email:id,...(tls?{password:id}:{id})}))}}],
   outbounds:[{protocol:'freedom',settings:{redirect:listen+':'+echoPort,finalRules:[{action:'allow',ip:['127.0.0.1/32']}]}}]
  });
  groups.push({stream:protocol+'.direct',read:()=>readXray({binary,port:api}),
   addresses:()=>querySlot(async()=>{
    const {stdout}=await promisify(execFile)(binary,['api','statsonlineiplist','--server=127.0.0.1:'+api,'-all'],{timeout:3000,windowsHide:true});
    return normalizeXrayIPs(JSON.parse(stdout),Date.now());
   })});
  const relay=net.createServer(front=>{
   const back=net.connect(port,listen);
   for(const s of [front,back]){
    s.on('error',()=>{});s.once('close',()=>{front.destroy();back.destroy();});
   }
   back.once('connect',()=>{back.write(proxySourceHeader('203.0.113.1'));front.pipe(back);back.pipe(front);});
  });
  relays.push(relay);relay.listen(0,listen);await once(relay,'listening');
  for(const {id} of members){
   client.inbounds.push({listen,port:await unusedPort(),protocol:'socks',tag:id});
   const target={address:listen,port:relay.address().port};
   client.outbounds.push({tag:id,protocol,mux:{enabled:false},settings:tls?
    {servers:[{...target,password:id}]}:{vnext:[{...target,users:[{id,security:'auto'}]}]},
    streamSettings:tls?{network:'tcp',security:'tls',tlsSettings:{serverName:'localhost',certificates:[{certificateFile:cert,usage:'verify'}]}}:{network:'tcp'}});
   client.routing.rules.push({type:'field',inboundTag:[id],outboundTag:id});
  }
 }
 await launch('tcp-client',client);
 for(const {port} of client.inbounds){
  for(let i=0;;i++){
   try{
    const s=await connectSocks({port},{host:listen,port:echoPort});
    s.on('error',()=>{});clients.push(s);break;
   }catch(error){if(i>=50||error.code!=='ECONNREFUSED')throw error;await delay(75);}
  }
 }
 return groups;
}
