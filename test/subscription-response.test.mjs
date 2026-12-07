import test from'node:test';import assert from'node:assert/strict';
import{subscriptionResponse}from'../src/subscription-response.mjs';import{subscriptionAddress}from'../src/subscriptions.mjs';
test('长期订阅为小火箭提供可读状态，其他客户端保留机器统计，名称支持中文且不触发下载',()=>{
 const nodes='hysteria2://fixture@node.example.com:443#测试',base={body:Buffer.from(nodes).toString('base64'),title:'测试订阅 中文',userinfo:'upload=3813; download=16857; total=10737418240'};
 const sr=subscriptionResponse(base,'Shadowrocket/2.2.75');assert.equal(sr.headers['subscription-userinfo'],undefined);const decoded=Buffer.from(sr.body,'base64').toString();assert.match(decoded,/^STATUS=↑ .*↓ .*总流量 10.00 GB.*长期有效\n/);assert.ok(decoded.endsWith(nodes));assert.match(sr.headers['Content-Disposition'],/^inline;/);assert.ok(sr.headers['Content-Disposition'].includes(encodeURIComponent(base.title)));assert.equal(Buffer.from(sr.headers['profile-title'].slice(7),'base64').toString(),base.title);
 const other=subscriptionResponse(base,'v2rayN');assert.equal(other.body,base.body);assert.equal(other.headers['subscription-userinfo'],base.userinfo);
 for(const origin of['https://panel.example.com:18445','http://192.0.2.1:18445']){const link=new URL(subscriptionAddress(origin,'test-token',base.title));assert.equal(link.searchParams.get('remarks'),base.title);assert.equal(decodeURIComponent(link.hash.slice(1)),base.title);}
 const timed=subscriptionResponse({...base,userinfo:base.userinfo+'; expire=1798732800'},'Shadowrocket');assert.equal(timed.body,base.body);assert.match(timed.headers['subscription-userinfo'],/expire=1798732800/);
});
