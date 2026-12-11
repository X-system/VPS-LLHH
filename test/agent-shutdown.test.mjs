import test from'node:test';
import assert from'node:assert/strict';
import http from'node:http';
import{once}from'node:events';
import{createAgent}from'../src/agent.mjs';
test('管理器计划退出时限内等待请求，挂起请求在宽限后断开，不等systemd强杀',async()=>{
 let enter;const entered=new Promise(r=>enter=r),agent=createAgent({driver:{action:async()=>{enter();return new Promise(()=>{});}}});
 agent.server.listen(0,'127.0.0.1');await once(agent.server,'listening');
 const req=http.request({host:'127.0.0.1',port:agent.server.address().port,method:'POST',path:'/'},()=>assert.fail('挂起请求不应返回成功'));
 const closed=new Promise(resolve=>req.once('error',error=>resolve(error.code)));req.end(JSON.stringify({action:'status',data:{}}));await entered;
 await agent.close({timeout:30});assert.equal(await closed,'ECONNRESET');assert.equal(agent.server.listening,false);
});
