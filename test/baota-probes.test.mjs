import test from 'node:test';
import assert from 'node:assert/strict';
import {createBaota, baotaResult, baotaTarget, mergeBaotaFrame} from '../src/baota-probes.mjs';
import {createProbeRegistry} from '../src/external-probes.mjs';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openStore} from '../src/store.mjs';
import {createPortMonitor} from '../src/port-monitor.mjs';
import {portMonitorRows} from '../src/port-monitor-view.mjs';

const NOW = 1800000000000, ID = 'v2-11111111-2222-4333-8444-555555555555';
const target = {kind: 'hy2', protocol: 'udp', domain: 'relay.example.test', address: '11.0.0.2', port: 8443};
function result() {
  return {schema_version: 1, run_id: ID, probe_type: 1, status: 'final', stream_version: 20, progress: {selected: 6, requested: 6, completed: 6, failed: 0, pending: 0}, nodes: ['CN', 'CN', 'CN', 'US', 'DE', 'JP'].map((country, i) => ({slot_no: i + 1, status: 'succeeded', location: {country_code: country, region_code: country + ':' + i, region_name: '地区' + i}, network: {isp_code: i % 2 ? 'telecom' : 'unicom'}, completed_at: NOW / 1000, response_ip: target.address, http: {http_version: 'HTTP/3.0', status_code: 200}}))};
}
const classify = run => baotaResult(run, target, {started: NOW, now: NOW});
function timeoutNode(node) {return {...node, status: 'failed', http: null, response_ip: null, error: {code: 'HTTP_TIMEOUT', message_v1: 'deadline exceeded'}};}
function certificateNode(node, crypto = true) {return {...node, status: 'failed', http: null, response_ip: null, error: {code: 'HTTP_TLS_CERT_UNTRUSTED', message_v1: `Get "${baotaTarget(target)}": ${crypto ? 'CRYPTO_ERROR 0x12a (local): ' : ''}tls: certificate signed by unknown authority`}};}
const startResponse = () => Response.json({run_id: ID, created_at: NOW / 1000, wss_url: '/probe-runs/' + ID + '/ws', ticket: 'f'.repeat(64)}, {status: 202});
test('HTTP428人机验证明确显示真实原因，后续一小时不重复提交，不泄露响应原文',async()=>{
 let now=NOW,calls=0;const registry=createProbeRegistry([createBaota({clock:()=>now,fetchImpl:async()=>{calls++;return Response.json({error:{code:'HUMAN_VERIFICATION_REQUIRED',request_id:'private-response'}},{status:428});}})]);
 const first=await registry.probe(target);assert.equal(first.state,'unavailable');assert.equal(first.reason,'检测网站要求人工验证，未取得检测结果');assert.ok(!JSON.stringify(first).includes('private-response'));
 now+=300000;assert.equal((await registry.probe(target)).reason,first.reason);assert.equal(calls,1);now+=3300000;await registry.probe(target);assert.equal(calls,2);
});
class FixtureSocket extends EventTarget {
  readyState = 0;closed = false;
  constructor(frames = [], {disconnect = false} = {}) {
    super();queueMicrotask(() => {if (this.closed) return;this.readyState = 1;this.dispatchEvent(new Event('open'));for (const frame of frames) {if (this.closed) break;this.dispatchEvent(new MessageEvent('message', {data: JSON.stringify(frame)}));}if (disconnect && !this.closed) this.close();});
  }
  send() {}
  close() {if (this.closed) return;this.closed = true;this.readyState = 3;this.dispatchEvent(new Event('close'));}
}

test('宝塔严格限定Hy2域名与公网目标，强制解析真实IP，不把WG或任意UDP伪装成可检测', async () => {
  assert.equal(baotaTarget(target), 'https://relay.example.test:8443/');
  for (const change of [{address: '127.0.0.1'}, {domain: 'a.example.test/private'}, {domain: '11.0.0.2'}, {domain: 'a.example.test@attacker.invalid'}, {port: 65536}, {kind: 'wg'}, {protocol: 'tcp'}]) assert.throws(() => baotaTarget({...target, ...change}));
  assert.equal((await createProbeRegistry([createBaota()]).probe({...target, kind: 'wg'})).state, 'unsupported');
});

test('真实HTTP/3回应和QUIC证书错误均证明UDP可达；证书错误不会冒充证书正常', () => {
  assert.equal(classify(result()).state, 'normal');
  const run = result();run.nodes = run.nodes.map(n => certificateNode(n));run.progress.completed = 0;run.progress.failed = 6;
  assert.equal(classify(run).state, 'normal');assert.equal(classify(run).certificateWarnings, 6);assert.equal(classify(run).evidence, 'quic');
  run.nodes[0] = certificateNode(run.nodes[0], false);assert.equal(classify(run).state, 'unavailable');
});

test('大陆全超时且海外可达才疑似阻断，全球超时、HTTP2降级、错IP、缺测及过期不判阻断', () => {
  const run = result();run.nodes = run.nodes.map(n => n.location.country_code === 'CN' ? timeoutNode(n) : n);run.progress.completed = 3;run.progress.failed = 3;
  assert.equal(classify(run).state, 'suspect');
  const all = structuredClone(run);all.nodes = all.nodes.map(timeoutNode);all.progress.completed = 0;all.progress.failed = 6;assert.equal(classify(all).state, 'unavailable');
  for (const mutate of [r => {r.nodes[0].http.http_version = 'HTTP/2.0';}, r => {r.nodes[0].response_ip = '11.0.0.3';}, r => {r.nodes[0].completed_at -= 100;}, r => {r.progress.pending = 1;}, r => {r.nodes[1].slot_no = r.nodes[0].slot_no;}, r => {r.nodes[0].status = 'pending';}, r => {r.nodes[0].location.country_code = 'HK';}]) {const r = result();mutate(r);assert.equal(classify(r).state, 'unavailable');}
});

test('只合并同任务的新版本增量，拒绝串任务和格式变化，不复用旧任务的结果', () => {
  const run = result();run.status = 'streaming';
  const newer = mergeBaotaFrame(run, {type: 'probe_delta', run_meta: {run_id: ID, stream_version: 21, status: 'final'}, node_updates: [timeoutNode(run.nodes[0])]}, ID);
  assert.equal(newer.nodes[0].status, 'failed');assert.equal(newer.stream_version, 21);
  assert.equal(mergeBaotaFrame(newer, {type: 'probe_delta', run_meta: {run_id: ID, stream_version: 20}, node_updates: []}, ID), newer);
  assert.throws(() => mergeBaotaFrame(run, {type: 'run_final', public_run: {...run, run_id: 'other'}}, ID));
  assert.throws(() => mergeBaotaFrame(run, {type: 'probe_delta', run_meta: {run_id: ID, stream_version: 22}, node_updates: [{slot_no: 99999}]}, ID));
});

test('原生后台接入匿名任务和结果通道，不安装浏览器、不提交面板口令，结束后关闭连接', async () => {
  let socket;
  const provider = createBaota({clock: () => NOW, fetchImpl: async (url, options) => {
    assert.equal(url, 'https://t.bt.cn/api/v2/probe-runs');assert.equal(options.redirect, 'error');assert.equal(options.headers.Origin, 'https://t.bt.cn');
    const body = JSON.parse(options.body);assert.equal(body.target.url, baotaTarget(target));assert.equal(body.probe_config.http_version, 'http3');assert.equal(body.probe_config.force_resolve, target.address);assert.equal(body.probe_config.follow_redirect, false);
    assert.ok(!/password|Authorization|Cookie/.test(JSON.stringify(options.headers)));return startResponse();
  }, socketFactory: (url, options) => {
    assert.equal(new URL(url).origin, 'wss://t.bt.cn');assert.equal(options.headers.Origin, 'https://t.bt.cn');
    socket = new FixtureSocket([{type: 'run_snapshot', public_run: {...result(), status: 'streaming'}}, {type: 'run_final', public_run: {...result(), stream_version: 21}}]);return socket;
  }});
  assert.equal((await provider.probe(target)).state, 'normal');assert.equal(socket.closed, true);
});

test('限流按Retry-After等待，错误任务地址不连接，不完整断流和主动取消均显示不可用', async () => {
  let calls = 0, now = NOW;
  const limited = createBaota({clock: () => now, fetchImpl: async () => {calls++;return new Response('', {status: 429, headers: {'Retry-After': '7200'}});}});
  await assert.rejects(limited.probe(target));assert.equal((await limited.probe(target)).state, 'unavailable');assert.equal(calls, 1);
  now += 3600000;assert.equal((await limited.probe(target)).state, 'unavailable');assert.equal(calls, 1);
  const bad = createBaota({clock: () => NOW, fetchImpl: async () => Response.json({run_id: ID, created_at: NOW / 1000, wss_url: 'wss://untrusted.invalid/', ticket: 'f'.repeat(64)}), socketFactory: () => {throw new Error('不应连接');}});
  await assert.rejects(bad.probe(target), /校验/);
  const sockets = [];
  const registry = createProbeRegistry([createBaota({clock: () => NOW, fetchImpl: async () => startResponse(), socketFactory: () => {const ws = new FixtureSocket([], {disconnect: true});sockets.push(ws);return ws;}})]);
  assert.equal((await registry.probe(target)).state, 'unavailable');assert.ok(sockets.every(ws => ws.closed));
  const controller = new AbortController(), provider = createBaota({clock: () => NOW, fetchImpl: async () => startResponse(), socketFactory: () => {const ws = new FixtureSocket();sockets.push(ws);queueMicrotask(() => controller.abort());return ws;}});
  await assert.rejects(provider.probe(target, {signal: controller.signal}), /取消/);assert.equal(sockets.at(-1).closed, true);
});

test('宝塔UDP接入完整监控闭环：每小时一次、五分钟三轮、小时提醒、恢复、停止及新端口即时检测', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'llhh-baota-monitor-'));let now = NOW, verdict = 'normal', calls = 0;
  const store = await openStore({directory, password: 'local-fixture-only', clock: () => now});
  const config = {domain: target.domain, publicIPv4: target.address, enabledProtocols: ['hy2'], attEnabled: false, ports: {hy2: {direct: target.port}}};
  const save = () => store.set('relay-config', store.seal(JSON.stringify(config)));save();
  const info = {publicIPv4: target.address, sshPorts: [], listeners: [{port: target.port, protocol: 'udp'}], profiles: {'hy2.direct': {active: true}}};
  const provider = createBaota({clock: () => now, fetchImpl: async (_url, options) => {
    calls++;const payload = JSON.parse(options.body);assert.equal(payload.probe_config.force_resolve, target.address);assert.equal(new URL(payload.target.url).port, String(config.ports.hy2.direct));
    return Response.json({run_id: ID, created_at: now / 1000, wss_url: '/probe-runs/' + ID + '/ws', ticket: 'f'.repeat(64)}, {status: 202});
  }, socketFactory: () => {
    const run = result();run.nodes.forEach(n => {n.completed_at = now / 1000;});
    if (verdict === 'suspect') {run.nodes = run.nodes.map(n => n.location.country_code === 'CN' ? timeoutNode(n) : n);run.progress.completed = 3;run.progress.failed = 3;}
    return new FixtureSocket([{type: 'run_final', public_run: run}]);
  }});
  const monitor = createPortMonitor({store, request: async () => info, registry: createProbeRegistry([provider]), intervalMs: 1e9});
  t.after(async () => {await monitor.close();store.close();rmSync(directory, {recursive: true, force: true});});
  const events = () => store.db.prepare('SELECT type FROM events ORDER BY at').all().map(e => e.type);
  await monitor.tick();assert.equal(calls, 1);assert.equal(portMonitorRows(store)[0].status, '正常');
  verdict = 'suspect';now += 3599000;await monitor.tick();assert.equal(calls, 1);now += 1000;await monitor.tick();assert.deepEqual(events(), []);
  now += 300000;await monitor.tick();assert.deepEqual(events(), []);now += 300000;await monitor.tick();assert.deepEqual(events(), ['port.blocked']);
  now += 3600000;await monitor.tick();assert.deepEqual(events(), ['port.blocked', 'monitor.unresolved']);
  verdict = 'normal';now += 3600000;await monitor.tick();assert.deepEqual(events(), ['port.blocked', 'monitor.unresolved', 'monitor.recovered']);
  info.profiles['hy2.direct'].active = false;await monitor.tick();const stoppedCalls = calls;assert.equal(portMonitorRows(store)[0].status, '已停止');
  info.profiles['hy2.direct'].active = true;await monitor.tick();assert.equal(calls, stoppedCalls + 1);
  config.ports.hy2.direct = 23456;info.listeners[0].port = 23456;save();await monitor.tick();assert.equal(calls, stoppedCalls + 2);assert.match(portMonitorRows(store)[0].name, /23456/);
});
