import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openStore} from '../src/store.mjs';
import {createPortMonitor} from '../src/port-monitor.mjs';
import {createProbeRegistry, classifyTcpResults} from '../src/external-probes.mjs';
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

test('外部检测失败原因仅保存白名单并显示，任意响应和敏感内容不进入监控',async t=>{
 const f=await fixture(t);let reason='检测网站要求人工验证，未取得检测结果';
 const registry=createProbeRegistry([{id:'fixture',protocols:['tcp'],probe:async()=>({state:'unavailable',reason})}]);
 const monitor=createPortMonitor({store:f.store,request:async()=>f.info,registry,intervalMs:1e9});t.after(()=>monitor.close());
 await monitor.tick();assert.equal(f.store.get('port-monitor')['vmess.direct'].reason,reason);assert.match(portMonitorRows(f.store).find(r=>r.id==='port-vmess.direct').detail,/原因：检测网站要求人工验证/);assert.deepEqual(f.events(),[]);
 reason='secret-token-from-remote-response';f.advance(3600000);await monitor.tick();assert.equal(f.store.get('port-monitor')['vmess.direct'].reason,null);assert.ok(!portMonitorRows(f.store).find(r=>r.id==='port-vmess.direct').detail.includes('secret-token'));assert.deepEqual(f.events(),[]);
});
test('检测服务短暂失败五分钟后重试，不缓存一小时；成功后恢复每小时检查',async t=>{
 const f=await fixture(t);let calls=0;const registry=createProbeRegistry([{id:'baota-tcp',protocols:['tcp'],probe:async()=>++calls===1?{state:'unavailable'}:{state:'normal'}}]);
 const monitor=createPortMonitor({store:f.store,request:async()=>f.info,registry,intervalMs:1e9});t.after(()=>monitor.close());await monitor.tick();assert.equal(calls,1);
 f.advance(299999);await monitor.tick();assert.equal(calls,1);f.advance(1);await monitor.tick();assert.equal(calls,2);assert.equal(f.store.get('port-monitor')['vmess.direct'].state,'normal');assert.deepEqual(f.events(),[]);
 f.advance(300000);await monitor.tick();assert.equal(calls,2);
});

test('节点检测分批发起且不阻塞停用处理，不在同一分钟集中请求所有端口',async t=>{
 const f=await fixture(t);let calls=0;const registry=createProbeRegistry([{id:'fixture',protocols:['tcp','udp'],probe:async()=>{calls++;return{state:'normal'};}}]);
 const monitor=createPortMonitor({store:f.store,request:async()=>f.info,registry,intervalMs:1e9,maxPerTick:1,notify:false});t.after(()=>monitor.close());
 await monitor.tick();assert.equal(calls,1);assert.equal(Object.keys(f.store.get('port-monitor')).length,1);
 f.advance(60000);await monitor.tick();assert.equal(calls,2);assert.equal(Object.keys(f.store.get('port-monitor')).length,2);
 f.info.profiles['hy2.direct'].active=false;await monitor.tick();assert.equal(f.store.get('port-monitor')['hy2.direct'].state,'stopped');assert.equal(calls,2);assert.deepEqual(f.events(),[]);
});
