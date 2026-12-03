import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openStore} from '../src/store.mjs';
import {createPortMonitor} from '../src/port-monitor.mjs';
import {createProbeRegistry, createPingPe, classifyTcpResults, parsePingPePage} from '../src/external-probes.mjs';
import {portMonitorRows} from '../src/port-monitor-view.mjs';

async function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'llhh-port-monitor-'));let now = 1800000000000;
  const store = await openStore({directory, password: 'local-test-only', clock: () => now});
  t.after(() => {store.close();rmSync(directory, {recursive: true, force: true});});
  const config = {publicIPv4: '11.0.0.2', enabledProtocols: ['vmess', 'hy2'], attEnabled: false, ports: {vmess: {direct: 18002}, hy2: {direct: 8443}}};
  const persist = () => store.set('relay-config', store.seal(JSON.stringify(config)));persist();
  const info = {publicIPv4: '11.0.0.2', sshPorts: [], listeners: [{port: 18002, protocol: 'tcp'}, {port: 8443, protocol: 'udp'}], profiles: {'vmess.direct': {active: true}, 'hy2.direct': {active: true}}};
  return {store, config, info, persist, advance: ms => {now += ms;}, events: () => store.db.prepare('SELECT type FROM events ORDER BY at').all().map(e => e.type)};
}

test('TCP必须海外可达且大陆多地区多网络全失败；网站故障不判阻断，UDP预留接口不伪报成功', async () => {
  const samples = ['北京', '上海', '广州'].map((location, i) => ({country: 'CN', location, network: i % 2 ? '电信' : '联通', ok: false}));
  samples.push(...['US', 'DE', 'JP'].map(country => ({country, ok: true})));
  assert.equal(classifyTcpResults(samples), 'suspect');assert.equal(classifyTcpResults(samples.slice(0, 3)), 'unavailable');
  samples[0].ok = true;assert.equal(classifyTcpResults(samples), 'normal');
  assert.equal(classifyTcpResults(samples.slice(0, 3)), 'normal');
  assert.equal((await createProbeRegistry().probe({address: '11.0.0.2', port: 8443, protocol: 'udp'})).state, 'unsupported');
  let called = false;const registry = createProbeRegistry([{id: 'future-udp', protocols: ['udp'], probe: async () => {called = true;return {state: 'normal'};}}]);
  assert.equal((await registry.probe({address: '11.0.0.2', port: 8443, protocol: 'udp'})).state, 'normal');assert.ok(called);
  await assert.rejects(registry.probe({address: '127.0.0.1', port: 22, protocol: 'tcp'}));
});

test('一小时一次，异常连续三轮间隔5分钟才报警，恢复闭环、持续一小时提醒，不发送真实Bark', async t => {
  const f = await fixture(t);let verdict = 'suspect', calls = 0;
  const registry = createProbeRegistry([{id: 'fixture', protocols: ['tcp'], probe: async () => {calls++;return {state: verdict};}}]);
  const monitor = createPortMonitor({store: f.store, request: async () => f.info, registry, intervalMs: 1e9});t.after(() => monitor.close());
  await monitor.tick();assert.equal(calls, 1);assert.deepEqual(f.events(), []);
  f.advance(299999);await monitor.tick();assert.equal(calls, 1);f.advance(1);await monitor.tick();assert.equal(calls, 2);
  f.advance(300000);await monitor.tick();assert.deepEqual(f.events(), ['port.blocked']);
  assert.equal(portMonitorRows(f.store).find(r => r.id === 'port-vmess.direct').status, '疑似被阻断');
  assert.equal(portMonitorRows(f.store).find(r => r.id === 'port-hy2.direct').status, '检测待接入');
  f.advance(3600000);await monitor.tick();assert.deepEqual(f.events(), ['port.blocked', 'monitor.unresolved']);
  verdict = 'normal';f.advance(3600000);await monitor.tick();assert.deepEqual(f.events(), ['port.blocked', 'monitor.unresolved', 'monitor.recovered']);
});

test('复测中恢复静默解除，网站失败打断连续计数；修改端口或停止时丢弃旧任务结果', async t => {
  const f = await fixture(t);let verdict = 'suspect', afterProbe = () => {};
  const registry = createProbeRegistry([{id: 'fixture', protocols: ['tcp'], probe: async () => {afterProbe();return {state: verdict};}}]);
  const monitor = createPortMonitor({store: f.store, request: async () => f.info, registry, intervalMs: 1e9});t.after(() => monitor.close());
  await monitor.tick();verdict = 'normal';f.advance(300000);await monitor.tick();assert.deepEqual(f.events(), []);
  verdict = 'suspect';f.advance(3600000);await monitor.tick();verdict = 'unavailable';f.advance(300000);await monitor.tick();
  assert.equal(f.store.get('port-monitor')['vmess.direct'].rounds, 0);
  f.advance(3600000);verdict = 'suspect';afterProbe = () => {f.config.ports.vmess.direct = 23456;f.persist();f.info.listeners[0].port = 23456;};await monitor.tick();
  assert.notEqual(f.store.get('port-monitor')['vmess.direct'].state, 'blocked');assert.deepEqual(f.events(), []);
  afterProbe = () => {};await monitor.tick();assert.equal(f.store.get('port-monitor')['vmess.direct'].port, 23456);
  f.info.profiles['vmess.direct'].active = false;f.advance(3600000);await monitor.tick();assert.equal(f.store.get('port-monitor')['vmess.direct'].state, 'stopped');
});

test('ping.pe适配器按真实页面任务凭据发起独立任务，合并结果，尊重限流，不执行网站脚本', async () => {
  const nodes = [['CN_1', 'China, Beijing', 'A'], ['CN_2', 'China, Shanghai', 'B'], ['CN_3', 'China, Guangzhou', 'A'], ['US_1', 'USA', 'C'], ['DE_1', 'Germany', 'D'], ['JP_1', 'Japan', 'E']];
  const html = 'var taskStartQuery = "11.0.0.2:22"; var taskStartToken = "fixture-token";' + nodes.map(([id, location, provider]) => `<tr data-pinger-id="${id}" data-location="${location}" data-provider="${provider}">`).join('');
  assert.equal(parsePingPePage(html, '11.0.0.2:22').nodes.size, 6);assert.throws(() => parsePingPePage(html, '11.0.0.3:22'));
  let now = 1800000000000, rateLimit = false, calls = [];
  const provider = createPingPe({clock: () => now, delay: async ms => {now += ms;}, fetchImpl: async (url, options) => {
    calls.push(url);assert.ok(url.startsWith('https://tcp.ping.pe/'));assert.equal(options.redirect, 'manual');
    if (rateLimit) return new Response('', {status: 429, headers: {'retry-after': '7200'}});
    if (url.includes('startTask')) {assert.equal(options.headers.Origin,'https://tcp.ping.pe');assert.equal(options.headers['X-Requested-With'],'XMLHttpRequest');assert.equal(new URLSearchParams(options.body).get('query'), '11.0.0.2:22');return Response.json({ok: true, data: {stream_id: 'test-job', interval_s: 2}});}
    if (url.includes('getPingResults')) return Response.json({state: {outstandingNodeCount: 0}, data: nodes.map(([node_id]) => ({node_id, timestamp_ms: now, result: node_id.startsWith('CN') ? 1 : 0}))});
    return new Response(html);
  }});
  assert.equal((await provider.probe({address: '11.0.0.2', port: 22})).state, 'suspect');assert.ok(calls.at(-1).includes('stopTask'));
  rateLimit = true;const limited=await provider.probe({address: '11.0.0.2', port: 22});assert.equal(limited.state,'unavailable');assert.match(limited.reason,/限流/);const count = calls.length;
  assert.equal((await provider.probe({address: '11.0.0.2', port: 22})).state, 'unavailable');assert.equal(calls.length, count);
});


test('ping.pe人工验证、拒绝请求和缺测均明确不可用，不伪报TCP正常',async()=>{
 for(const [response,reason]of [[()=>new Response('<h1>captcha verify you are human</h1>'),/人工验证/],[()=>new Response('',{status:403}),/拒绝自动请求/],[()=>new Response('<html>new page</html>'),/页面格式/]]){
  const p=createPingPe({fetchImpl:async()=>response()});const result=await p.probe({address:'11.0.0.2',port:22});assert.equal(result.state,'unavailable');assert.match(result.reason,reason);
 }
});

test('ping.pe兼容网站数字字符串剩余节点数，完整任务缺少大陆节点仍不报正常',async()=>{
 const nodes=[['CN_1','Beijing','A'],['CN_2','Shanghai','B'],['CN_3','Guangzhou','A'],['US_1','USA','C'],['DE_1','Germany','D'],['JP_1','Japan','E']];
 const html='var taskStartQuery = "11.0.0.2:22"; var taskStartToken = "fixture-token";'+nodes.map(([id,location,provider])=>`<tr data-pinger-id="${id}" data-location="${location}" data-provider="${provider}">`).join('');
 let missing=false;const provider=createPingPe({delay:async()=>{},fetchImpl:async url=>{
  if(url.includes('startTask'))return Response.json({ok:true,data:{stream_id:'own-fixture',interval_s:2}});
  if(url.includes('getPingResults'))return Response.json({state:{outstandingNodeCount:'0'},data:nodes.filter(([id])=>!missing||id!=='CN_3').map(([node_id])=>({node_id,timestamp_ms:Date.now(),result:0}))});
  return new Response(html);
 }});
 assert.equal((await provider.probe({address:'11.0.0.2',port:22})).state,'normal');missing=true;const result=await provider.probe({address:'11.0.0.2',port:22});assert.equal(result.state,'unavailable');assert.match(result.reason,/不完整/);
});


test('外部检测失败原因仅保存白名单并显示，任意响应和敏感内容不进入监控',async t=>{
 const f=await fixture(t);let reason='检测网站要求人工验证，未取得检测结果';
 const registry=createProbeRegistry([{id:'fixture',protocols:['tcp'],probe:async()=>({state:'unavailable',reason})}]);
 const monitor=createPortMonitor({store:f.store,request:async()=>f.info,registry,intervalMs:1e9});t.after(()=>monitor.close());
 await monitor.tick();assert.equal(f.store.get('port-monitor')['vmess.direct'].reason,reason);assert.match(portMonitorRows(f.store).find(r=>r.id==='port-vmess.direct').detail,/原因：检测网站要求人工验证/);assert.deepEqual(f.events(),[]);
 reason='secret-token-from-remote-response';f.advance(3600000);await monitor.tick();assert.equal(f.store.get('port-monitor')['vmess.direct'].reason,null);assert.ok(!portMonitorRows(f.store).find(r=>r.id==='port-vmess.direct').detail.includes('secret-token'));assert.deepEqual(f.events(),[]);
});
