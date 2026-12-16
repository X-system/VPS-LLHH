import test from 'node:test';
import assert from 'node:assert/strict';
import {Readable} from 'node:stream';
import {boundedLines} from '../src/journal-rows.mjs';
import {hy2SourceJournal} from '../src/hy2-sources.mjs';
import {pairedProbes} from '../src/online-ip-collector.mjs';

test('日志分块解析保留跨块 UTF-8、尾行并拒绝过长单行',async()=>{
 const read=async(chunks,limit)=>Array.fromAsync(boundedLines(Readable.from(chunks),limit));
 const raw=Buffer.from('第一条\n第二条\n\n尾行');
 assert.deepEqual(await read([...raw].map(n=>Buffer.from([n])),3),['第一条','第二条','尾行']);
 await assert.rejects(read(['123','45'],4),/过长/);
});
test('读取中途失败不能提交部分来源或游标，并发读取只启动一次',async()=>{
 let calls=0;
 const epoch='a'.repeat(32),id='00000000-0000-4000-8000-000000000001';
 const collect=hy2SourceJournal({status:async s=>({active:s==='hy2.att',epoch}),unitFor:s=>s,
  rows:async function*(args){
   assert.ok(!args.some(a=>a.startsWith('--after-cursor')));
   calls++;
   yield JSON.stringify({_SYSTEMD_INVOCATION_ID:epoch,__CURSOR:'a',MESSAGE:'client connected '+JSON.stringify({id,addr:'203.0.113.1:42'})});
   if(calls===1)throw Error('timeout');
  }});
 const [a,b]=await Promise.all([collect(),collect()]);
 assert.equal(calls,1);assert.deepEqual(a,b);assert.equal(a[0].complete,false);assert.deepEqual(a[0].users,[]);
 const [line]=await collect();assert.equal(line.complete,true);assert.equal(line.users[0].connections,1);
});
test('四条TCP线路最多同时启动两个IP查询，失败释放名额',async()=>{
 let peak=0,active=0;
 const probe=pairedProbes(async i=>{
  peak=Math.max(peak,++active);
  await new Promise(resolve=>setImmediate(resolve));active--;
  if(i===1)throw Error('timeout');return i;
 });
 const results=await Promise.allSettled([1,2,3,4].map(probe));
 assert.equal(peak,2);assert.equal(results[0].status,'rejected');
 assert.deepEqual(results.slice(1).map(r=>r.value),[2,3,4]);
});

import {memoryBudget} from '../src/resource-budget.mjs';
test('按主机及容器中较小的容量分档，给系统预留空间，960档无采集排队',async()=>{
 for(const [host,limit,tier,probes] of [[512,0,512,2],[702,0,768,3],[889,0,960,4],[960,0,960,4],[4096,512,512,2],[4096,768,768,3],[4096,0,960,4]]){
  const b=memoryBudget(host*1048576,limit*1048576);
  assert.equal(b.tier,tier);assert.equal(b.probes,probes);
  let active=0,peak=0;
  const probe=pairedProbes(async()=>{peak=Math.max(peak,++active);await new Promise(resolve=>setImmediate(resolve));active--;},b.probes);
  await Promise.all(Array.from({length:4},()=>probe()));
  assert.equal(peak,probes);
 }
 assert.ok(memoryBudget(4096*1048576).cacheKiB>memoryBudget(960*1048576).cacheKiB);
});

import {queryQueue} from '../src/resource-budget.mjs';
test('IP采集和流量统计共用名额，记账优先且异常后释放',async()=>{
 const slot=queryQueue(2),order=[];
 const query=i=>async()=>{
  order.push(i);await new Promise(resolve=>setImmediate(resolve));
  if(i===1)throw Error('failed');
 };
 const results=await Promise.allSettled([1,2,3,4,5].map(i=>slot(query(i),i===5)));
 assert.deepEqual(order,[1,2,5,3,4]);
 assert.equal(results.filter(x=>x.status==='fulfilled').length,4);
});
