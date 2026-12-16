import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {randomUUID} from 'node:crypto';
import net from 'node:net';
import dgram from 'node:dgram';
import {setTimeout as delay} from 'node:timers/promises';
import {createIPGateway,proxySourceHeader,gatewayCredential} from '../src/ip-gateway.mjs';
import {socketReader} from '../apps/control-next/src/proxy-transport.mjs';

async function fixture(t,slow){
 const udp=dgram.createSocket('udp4'),id=randomUUID(),secret=randomUUID(),stream='trojan.att';
 udp.bind(0,'127.0.0.1');await once(udp,'listening');
 const sockets=new Set(),ready=Promise.withResolvers(),resume=Promise.withResolvers();
 const server=net.createServer(async s=>{
  sockets.add(s);s.once('close',()=>sockets.delete(s));
  const r=socketReader(s);
  try{
   await r.read(3);s.write(Buffer.from([5,2]));
   await r.read(5);s.write(Buffer.from([1,0]));
   await r.read(10);ready.resolve();if(slow)await resume.promise;
   const p=udp.address().port;
   s.write(Buffer.from([5,0,0,1,127,0,0,1,p>>8,p&255]));
  }finally{r.release();s.resume();}
 });
 server.listen(0,'127.0.0.1');await once(server,'listening');
 const gateway=createIPGateway({secret,authenticate:async()=>true,
  returnProfile:()=>({port:server.address().port,credentials:{username:'u',password:'p'}})});
 const port=await gateway.listen(),client=net.connect(port,'127.0.0.1'),reader=socketReader(client);
 t.after(async()=>{resume.resolve();client.destroy();await gateway.close();for(const s of sockets)s.destroy();server.close();udp.close();});
 await once(client,'connect');client.write(proxySourceHeader('203.0.113.9'));client.write(Buffer.from([5,1,2]));
 await reader.read(2);
 const name=Buffer.from(id+'/'+stream),pass=Buffer.from(gatewayCredential(secret,id,stream));
 client.write(Buffer.concat([Buffer.from([1,name.length]),name,Buffer.from([pass.length]),pass]));
 await reader.read(2);client.write(Buffer.from([5,3,0,1,0,0,0,0,0,0]));
 await ready.promise;
 async function check(){
  for(let i=0;i<100&&(sockets.size||gateway.sources().length);i++)await delay(10);
  assert.equal(sockets.size,0);assert.deepEqual(gateway.sources(),[]);
  assert.deepEqual(gateway.activeLeases(),[]);assert.deepEqual(gateway.udpEndpoints(),[]);
 }
 return {client,reader,gateway,udp,resume,check};
}
test('client leaves before UDP backend replies: release IP and close return leg',{timeout:6000},async t=>{
 const {client,reader,resume,check}=await fixture(t,true);
 reader.release();client.destroy();await delay(60);resume.resolve();await check();
});
test('UDP bursts through gateway with delayed and lost replies, same session recovers',{timeout:10000},async t=>{
 const {client,reader,gateway,udp,check}=await fixture(t,false);
 const addr=await reader.read(10);reader.release();client.resume();
 assert.equal(gateway.udpEndpoints().length,1);
 const sender=dgram.createSocket('udp4'),seen=new Set();
 t.after(()=>sender.close());
 sender.on('message',b=>seen.add(b.readUInt32BE(10)));
 udp.on('message',(b,peer)=>{
  const i=b.readUInt32BE(10);
  if(i<32)return;
  if(i%5===0)setTimeout(()=>udp.send(b,peer.port,peer.address),15);
  else udp.send(b,peer.port,peer.address);
 });
 for(let i=0;i<1056;i++){
  const packet=Buffer.alloc(1200);packet.set([0,0,0,1,203,0,113,5,0,53]);packet.writeUInt32BE(i,10);
  sender.send(packet,addr.readUInt16BE(8),addr.subarray(4,8).join('.'));
  if(i%16===15)await delay(4);
 }
 for(let i=0;i<100&&seen.size<1024;i++)await delay(10);
 assert.equal(seen.size,1024);assert.ok(seen.has(1055));client.destroy();await check();
});
