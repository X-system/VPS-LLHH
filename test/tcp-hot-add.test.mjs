import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {tcpAddition,applyTcpAddition} from '../src/tcp-hot-add.mjs';
import {tuneGatewayQueue} from '../src/ip-gateway.mjs';

function config(ids){
 return {api:{services:['RoutingService']},dns:{servers:['a','b']},
 inbounds:[{tag:'proxy',port:8080,protocol:'trojan',settings:{clients:ids.map(email=>({email,password:email}))}},
 {tag:'api-in',listen:'127.0.0.1',port:5001}],outbounds:ids.map(id=>({tag:'ip-limit-'+id})),
 routing:{rules:ids.map(id=>({user:[id],outboundTag:'ip-limit-'+id}))}};
}
test('热添加只允许纯新增及对应的 IP 路由，不混入撤权、换密、DNS 变更或缺失的规则',()=>{
 const a=config(['a']),b=config(['a','b']);
 assert.ok(tcpAddition(a,b,['b']));
 assert.equal(tcpAddition(a,b,['a']),null);
 assert.equal(tcpAddition(a,config(['b']),['b']),null);
 for(const mutate of [c=>c.dns.servers.pop(),c=>c.inbounds[0].settings.clients[0].password='changed',c=>c.routing.rules.pop(),c=>c.api.services.pop()]){
  const bad=structuredClone(b);mutate(bad);assert.equal(tcpAddition(a,bad,['b']),null);
 }
});
test('先添加路由，再授权。中途停线和 CLI 部分成功不能误报成功，临时配置清理',async t=>{
 const root=await mkdtemp(join(tmpdir(),'tcp-add-'));t.after(()=>rm(root,{recursive:true,force:true}));
 const path=join(root,'delta.json'),plan=tcpAddition(config(['a']),config(['a','b']),['b']);
 for(const stopped of [true,false]){
  const calls=[];
  const result=applyTcpAddition({plan,path,write:writeFile,current:async()=>!stopped||calls.length<2,
   run:async args=>{calls.push(args[1]);return{stdout:{ado:'adding: ip-limit-b\n{}',adrules:'{}',adu:'Added 0 user(s) in total.'}[args[1]]};}});
  if(stopped)await assert.rejects(result,/变更/);else assert.equal(await result,false);
  assert.deepEqual(calls,stopped?['ado','adrules']:['ado','adrules','adu']);
  await assert.rejects(readFile(path),{code:'ENOENT'});
 }
});
test('UDP 队列遵守档位、内核上限及更大的原有默认值',()=>{
 for(const [tier,kib]of [[512,512],[768,768],[960,1024]])for(const platform of ['linux','win32']){
  let bytes=65536;
  const sock={getRecvBufferSize:()=>bytes,setRecvBufferSize:n=>bytes=n*(platform==='linux'?2:1)};
  assert.equal(tuneGatewayQueue(sock,tier,platform),kib*1024);
  bytes=2048*1024;assert.equal(tuneGatewayQueue(sock,tier,platform),bytes);
 }
 assert.equal(tuneGatewayQueue({getRecvBufferSize:()=>212992,setRecvBufferSize:()=>{}},960,'linux'),212992);
 assert.equal(tuneGatewayQueue({},512),null);
});
