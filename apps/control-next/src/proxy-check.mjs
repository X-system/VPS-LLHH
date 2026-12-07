import net from'node:net';
import{checkMTProto}from'./proxy-mtproto-check.mjs';
import tls from'node:tls';
import{connectSocks,socketReader}from'./proxy-transport.mjs';
import{usesTLS,usesMTProto}from'./proxy-types.mjs';

const item=(state,label)=>({state,label});
export async function checkProxy(config,{certificateOptions,host='127.0.0.1',target={host:'example.com',port:80},mtCheck=checkMTProto}={}){
 const result={at:Date.now(),listener:item('pending','检查监听'),authentication:item('pending','检查认证'),forwarding:item('pending','检查转发'),tls:item(usesTLS(config.type)?'pending':'off',usesTLS(config.type)?'检查TLS':'未启用TLS'),external:item('unknown','外部可达性未验证')};
 let socket,stage='listener';
 const secure=usesTLS(config.type),tlsOptions=secure?{servername:net.isIP(config.host)?undefined:config.host,checkServerIdentity:(_,cert)=>tls.checkServerIdentity(config.host,cert),...(certificateOptions?.roots?{ca:certificateOptions.roots}:{})}:undefined;
 try{
  if(usesMTProto(config.type)){if(!mtCheck)throw Error('MTProto检测组件尚未就绪');return await mtCheck(config,result,{host,target});}
  socket=secure?tls.connect({host,port:config.port,...tlsOptions}):net.connect({host,port:config.port});socket.setTimeout(10000,()=>socket.destroy(Error('检测超时')));
  await new Promise((ok,no)=>{socket.once(secure?'secureConnect':'connect',ok);socket.once('error',no);});result.listener=item('passed','监听正常');if(secure)result.tls=item('passed','TLS已验证');socket.destroy();socket=null;stage='authentication';
  if(config.type==='socks5'||config.type==='socks5-tls')socket=await connectSocks({host,port:config.port,credentials:config.credentials,tls:tlsOptions,onAuthenticated:()=>{result.authentication=item('passed','认证通过');stage='forwarding';}},target);
  else{
   socket=secure?tls.connect({host,port:config.port,...tlsOptions}):net.connect({host,port:config.port});const reader=socketReader(socket);try{await new Promise((ok,no)=>{socket.once(secure?'secureConnect':'connect',ok);socket.once('error',no);});socket.write(`CONNECT ${target.host}:${target.port} HTTP/1.1\r\nHost: ${target.host}:${target.port}\r\nProxy-Authorization: Basic ${Buffer.from(config.credentials.username+':'+config.credentials.password).toString('base64')}\r\n\r\n`);let head='';while(!head.endsWith('\r\n\r\n')){head+=(await reader.read(1)).toString();if(head.length>8192)throw Error('检测响应异常');}if(!/^HTTP\/1\.[01] 200\b/.test(head))throw Error('认证或目标连接失败');result.authentication=item('passed','认证通过');stage='forwarding';}finally{const rest=reader.release();if(rest.length)socket.unshift(rest);}
  }
  const reader=socketReader(socket,{timeout:10000});try{socket.write(`HEAD / HTTP/1.1\r\nHost: ${target.host}\r\nConnection: close\r\n\r\n`);const start=(await reader.read(12)).toString();if(!/^HTTP\/1\.[01] [23]\d\d/.test(start))throw Error('目标响应不正确');result.forwarding=item('passed','转发通过');}finally{reader.release();}
 }catch{result[stage]=item('failed',stage==='listener'?'监听或加密连接失败':stage==='authentication'?'认证或连接失败':'转发失败');if(secure&&result.tls.state==='pending')result.tls=item('failed','TLS验证失败');}
 finally{socket?.destroy();}
 for(const key of['listener','authentication','forwarding','tls'])if(result[key].state==='pending')result[key]=item('unknown','未完成检测');
 result.passed=['listener','authentication','forwarding'].every(k=>result[k].state==='passed')&&(!secure||result.tls.state==='passed');return result;
}
