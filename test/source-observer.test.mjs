import test from 'node:test';
import assert from 'node:assert/strict';
import {createSourceObserver} from '../apps/controller/src/source-observer.mjs';
function fixture(){
 let now=0;
 const observer=createSourceObserver(()=>now);
 return (seconds,ips,stamp=seconds)=>{
  now=seconds*1000;
  const value={state:ips?'known':'unknown',threshold:2,count:ips?.length??null,
   ips:(ips??[]).map(ip=>({ip,sampledAt:stamp*1000}))};
  observer.sample('u',value);
  return observer.details('u',value);
 };
}
test('短暂重叠后旧来源消失才提示疑似切换，长期并存分别计数',()=>{
 const s=fixture();for(let t=-285;t<=15;t+=15)s(t,['A']);
 assert.equal(s(18,['A','B']).stable,1);
 assert.equal(s(21,['B']).swaps,1);
 s(27,['B','C']);s(36,['B','C']);
 assert.equal(s(42,['B','C']).stable,0);
 for(let t=47;t<=327;t+=5)s(t,['B','C']);
 assert.equal(s(327,['B','C']).stable,2);
});
test('连续短连第三轮只记录重复，1分钟后重新判断',()=>{
 const s=fixture();s(0,['A']);s(3,[]);s(6,['A']);s(9,[]);
 assert.equal(s(12,['A']).repeated,1);
 assert.equal(s(14,['A']).stable,0);
 s(16,[]);assert.equal(s(80,['A']).stable,0);
});
test('断报、时钟回拨、过期样本和缺失来源不累加在线时长',()=>{
 const s=fixture();s(0,['A','B']);
 for(let t=3;t<=15;t+=3)assert.equal(s(t,['A','B'],0).stable,0);
 assert.equal(s(16,null).status,'pending');
 assert.equal(s(17,['A','B']).stable,0);
 assert.equal(s(180,['A','B']).stable,0);
 assert.equal(s(170,['A','B']).stable,0);
});
test('短暂断开后新来源只匹配一次，超时不关联',()=>{
 const s=fixture();s(0,['A']);s(15,['A']);s(18,[]);
 assert.equal(s(22,['B']).swaps,1);
 assert.equal(s(25,['B','C']).swaps,1);
 s(40,['B','C']);s(43,[]);s(55,[]);
 assert.equal(s(60,['D']).swaps,1);
});
test('仅一个持久在线的来源不判共享，超大样本单独提示',()=>{
 const s=fixture();
 for(let t=0;t<=150;t+=5)assert.notEqual(s(t,['A']).status,'review');
 assert.equal(s(155,Array.from({length:129},(_,i)=>String(i))).status,'overflow');
});
