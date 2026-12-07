import net from'node:net';
import{randomBytes,createHash,createHmac,createCipheriv,createDecipheriv,timingSafeEqual}from'node:crypto';
import{socketReader}from'./proxy-transport.mjs';
const u16=n=>{const b=Buffer.alloc(2);b.writeUInt16BE(n);return b;};
const u24=n=>Buffer.from([n>>16,n>>8&255,n&255]);
const extension=(type,data)=>Buffer.concat([u16(type),u16(data.length),data]);
export function fakeClientHello(secret,domain){
 const name=Buffer.from(domain),sni=Buffer.concat([u16(name.length+3),Buffer.from([0]),u16(name.length),name]);
 const extensions=Buffer.concat([extension(0,sni),extension(43,Buffer.from([4,3,4,3,3])),extension(10,Buffer.from([0,2,0,29])),extension(13,Buffer.from([0,4,4,3,8,4])),extension(51,Buffer.concat([u16(36),u16(29),u16(32),randomBytes(32)])),extension(21,Buffer.alloc(400))]);
 const body=Buffer.concat([Buffer.from([3,3]),Buffer.alloc(32),Buffer.from([32]),randomBytes(32),Buffer.from([0,4,19,1,19,2,1,0]),u16(extensions.length),extensions]),handshake=Buffer.concat([Buffer.from([1]),u24(body.length),body]),record=Buffer.concat([Buffer.from([22,3,1]),u16(handshake.length),handshake]);
 const digest=createHmac('sha256',secret).update(record).digest(),timestamp=Buffer.alloc(4);timestamp.writeUInt32LE(Math.floor(Date.now()/1000));for(let i=0;i<4;i++)digest[28+i]^=timestamp[i];digest.copy(record,11);return record;
}
export async function checkMTProto(config,result,{host='127.0.0.1',keepOpen=false}={}){
 const secret=Buffer.from(config.credentials.mtSecret,'hex'),socket=net.connect({host,port:config.port}),reader=socketReader(socket,{timeout:18000});let stage='listener',fake=config.type==='mtproto-faketls',input=Buffer.alloc(0),closed=true;
 const read=async size=>{if(!fake)return reader.read(size);while(input.length<size){const head=await reader.read(5),length=head.readUInt16BE(3);if(length>18432)throw Error('伪装响应异常');const data=await reader.read(length);if(head[0]===23)input=Buffer.concat([input,data]);else if(head[0]!==20)throw Error('伪装记录异常');}const value=input.subarray(0,size);input=input.subarray(size);return value;};
 const write=data=>socket.write(fake?Buffer.concat([Buffer.from([23,3,3]),u16(data.length),data]):data);
 try{
  await new Promise((ok,no)=>{socket.once('connect',ok);socket.once('error',no);});result.listener={state:'passed',label:'监听正常'};stage='authentication';
  if(fake){const hello=fakeClientHello(secret,config.host);socket.write(hello);const h=await reader.read(5),helloBody=await reader.read(h.readUInt16BE(3)),ccs=await reader.read(6),app=await reader.read(5),noise=await reader.read(app.readUInt16BE(3)),packet=Buffer.concat([h,helloBody,ccs,app,noise]),received=Buffer.from(packet.subarray(11,43));packet.fill(0,11,43);const expected=createHmac('sha256',secret).update(Buffer.concat([hello.subarray(11,43),packet])).digest();if(!timingSafeEqual(received,expected))throw Error('伪装认证失败');result.tls={state:'passed',label:'伪装检查通过'};result.authentication={state:'passed',label:'认证通过'};}
  const header=randomBytes(64);header[0]=0xa1;header.fill(0xdd,56,60);header.writeInt16LE(2,60);const seed=header.subarray(8,56),reverse=Buffer.from(seed).reverse(),hash=b=>createHash('sha256').update(Buffer.concat([b,secret])).digest(),encrypt=createCipheriv('aes-256-ctr',hash(seed.subarray(0,32)),seed.subarray(32)),decrypt=createDecipheriv('aes-256-ctr',hash(reverse.subarray(0,32)),reverse.subarray(32)),encrypted=encrypt.update(header);write(Buffer.concat([header.subarray(0,56),encrypted.subarray(56)]));
  stage='forwarding';const nonce=randomBytes(16),payload=Buffer.alloc(40);payload.writeBigUInt64LE(BigInt(Date.now())*4294967296n/1000n&~3n,8);payload.writeUInt32LE(20,16);payload.writeUInt32LE(0xbe7e8ef1,20);nonce.copy(payload,24);const size=Buffer.alloc(4);size.writeUInt32LE(payload.length);write(encrypt.update(Buffer.concat([size,payload])));
  const length=decrypt.update(await read(4)).readUInt32LE();if(length<40||length>8192)throw Error('Telegram响应无效');const response=decrypt.update(await read(length));if(response.readBigUInt64LE()!==0n||response.readUInt32LE(20)!==0x05162463||!response.subarray(24,40).equals(nonce))throw Error('Telegram响应验证失败');result.authentication={state:'passed',label:'认证通过'};result.forwarding={state:'passed',label:'Telegram转发通过'};result.passed=true;if(keepOpen){closed=false;reader.release();return{...result,socket};}
 }catch{result[stage]={state:'failed',label:stage==='listener'?'监听失败':stage==='authentication'?'认证失败':'Telegram转发失败'};if(fake&&result.tls.state!=='passed')result.tls={state:'failed',label:'伪装检查失败'};result.passed=false;}
 finally{if(closed){reader.release();socket.destroy();}}
 for(const key of['listener','authentication','forwarding'])if(result[key].state==='pending')result[key]={state:'unknown',label:'未完成检测'};return result;
}
