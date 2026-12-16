import test from'node:test';
import assert from'node:assert/strict';
import{mkdtempSync,rmSync}from'node:fs';
import{tmpdir}from'node:os';
import{join}from'node:path';
import{openStore}from'../src/store.mjs';
import{captureHistory,readHistory,createHistorySampler}from'../src/history.mjs';
async function fixture(t){const directory=mkdtempSync(join(tmpdir(),'vps-panel-history-'));let now=1800000000000;let store=await openStore({directory,password:'history-test-password',clock:()=>now});t.after(()=>{store.db.close();rmSync(directory,{recursive:true,force:true});});return{get store(){return store;},setTime(at){now=at;},get now(){return now;},async reopen(){store.db.close();store=await openStore({directory,clock:()=>now});}};}
test('监控按实际帧去重、拒绝陈旧和未来数据，缺测指标留空',async t=>{const f=await fixture(t),s=f.store;assert.equal(captureHistory(s).recorded,false);s.set('host-telemetry',{at:f.now,physical:{up:1024,down:2048},cpuPercent:NaN,memoryPercent:41});s.set('traffic-samples',[{at:f.now-21000,up:500,down:300}]);assert.equal(captureHistory(s).recorded,true);assert.equal(captureHistory(s).recorded,false);let h=readHistory(s);assert.equal(h.points.length,1);assert.equal(h.latest.cpu,null);assert.equal(h.latest.userUp,null);assert.equal(h.latest.memory,41);assert.equal(h.latest.networkUp,1024);assert.equal(h.fresh,true);f.setTime(f.now+21000);assert.equal(captureHistory(s).recorded,false);assert.equal(readHistory(s).fresh,false);s.set('host-telemetry',{at:f.now+1,cpuPercent:10});assert.equal(captureHistory(s).recorded,false);assert.throws(()=>readHistory(s,'7d'),/请选择/);});
test('监控降采样保持原始峰值、空缺不补零，数据库重开保留记录',async t=>{const f=await fixture(t),start=f.now;for(let i=0;i<6;i++){f.setTime(start+i*5000);f.store.set('host-telemetry',{at:f.now,cpuPercent:i===2?90:0,physical:{up:i===2?900:0}});captureHistory(f.store);}let h=readHistory(f.store,'1h');assert.equal(h.points.length,2);assert.equal(h.points[0].samples,3);assert.equal(h.points[0].cpu,30);assert.equal(h.peaks.cpu,90);assert.equal(h.peaks.networkUp,900);assert.equal(h.points[0].memory,null);await f.reopen();h=readHistory(f.store,'24h');assert.equal(h.points.length,1);assert.equal(h.recordedSince,start);assert.equal(h.points[0].samples,6);f.setTime(start+3*86400000);f.store.set('host-telemetry',{at:f.now,cpuPercent:12});captureHistory(f.store);assert.equal(f.store.db.prepare('SELECT count(*) AS n FROM monitor_history').get().n,1);assert.equal(readHistory(f.store,'24h').points.length,1);});
test('后台采样器无需浏览器，关闭后不再采集',async t=>{const f=await fixture(t);f.store.set('host-telemetry',{at:f.now,cpuPercent:12});const sampler=createHistorySampler(f.store,{intervalMs:15});assert.equal(readHistory(f.store).points.length,1);f.setTime(f.now+5000);f.store.set('host-telemetry',{at:f.now,cpuPercent:25});await new Promise(r=>setTimeout(r,40));sampler.close();assert.equal(readHistory(f.store).points.length,2);f.setTime(f.now+5000);f.store.set('host-telemetry',{at:f.now,cpuPercent:35});await new Promise(r=>setTimeout(r,40));assert.equal(readHistory(f.store).points.length,2);});

test('一天17280条历史按行聚合，保留峰值和全部样本',async t=>{
 const f=await fixture(t),s=f.store;
 const put=s.db.prepare('INSERT INTO monitor_history VALUES(?,?)');
 s.transaction(()=>{for(let n=0;n<17280;n++)put.run(f.now-n*5000,JSON.stringify({cpu:n===13456?99:10}));});
 const h=readHistory(s,'24h');
 assert.equal(h.peaks.cpu,99);assert.equal(h.latest.cpu,10);
 assert.equal(h.points.reduce((n,p)=>n+p.samples,0),17280);
});
