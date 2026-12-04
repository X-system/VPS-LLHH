import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync, writeFileSync, readFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {randomUUID} from 'node:crypto';
import {openStore} from '../src/store.mjs';
import {atomicWrite} from '../src/system-driver.mjs';
import {createLinePortDriver} from '../src/line-port-driver.mjs';
import {createPortChanges} from '../src/port-change.mjs';
import {receivePortChange, reportedPort} from '../src/port-transaction.mjs';
import {createControllerModel} from '../apps/controller/src/model.mjs';
import {tripFuse} from '../src/safety-fuses.mjs';
import {listenPorts} from '../src/listen-ports.mjs';

async function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'llhh-port-change-'));
  const store = await openStore({directory, password: 'local-test-only'});
  t.after(() => {store.close();rmSync(directory, {recursive: true, force: true});});
  const config = {publicIPv4: '11.0.0.2', domain: 'relay.example.test', ports: {vmess: {att: 18001, direct: 18002}, hy2: {att: 443, direct: 8443}}, stats: {}, authServices: {port: 18444}};
  store.set('relay-config', store.seal(JSON.stringify(config)));
  return {directory, store, config};
}
function driverFixture(f, {running = true, guard = async () => {}} = {}) {
  let current = {relay: structuredClone(f.config), desired: {'vmess.direct': running}, networkDesired: true}, active = running, calls = [];
  writeFileSync(join(f.directory, 'vmess.direct.json'), JSON.stringify({inbounds: [{tag: 'proxy', protocol: 'vmess', port: 18002, settings: {clients: [{id: 'test-unchanged'}]}}]}));
  const driver = createLinePortDriver({directory: f.directory, coreDirectory: f.directory, state: async () => current, save: async next => {current = next;}, atomicWrite,
    unitFor: stream => {if (!['vmess.direct', 'hy2.direct'].includes(stream)) throw new Error('bad stream');return 'vps-panel-' + stream.replace('.', '-') + '.service';},
    call: async (_binary, args) => {calls.push(args);if (args[0] === 'stop') active = false;if (args[0] === 'start') active = true;},
    runner: async (_binary,args) => {const staged=args[args.indexOf('-config')+1];assert.ok(staged.endsWith('.json'),'真实Xray按扩展名选择配置格式');assert.equal(JSON.parse(readFileSync(staged)).inbounds[0].protocol,'vmess');return {};}, firewall: {allowPort: async () => {}, removeOwned: async () => {}}, guard,
    inspect: async () => ({panelPort: 18443, panelPorts: [18443, 18445]}), status: async () => ({active}), validate: v => v, bind: async () => {}});
  return {driver, calls, current: () => current, active: () => active};
}

test('候选端口严格在范围内且不占保留端口；只重启目标线路，回滚保留用户与隧道，停止优先', async t => {
  const f = await fixture(t), d = driverFixture(f), change = {id: randomUUID(), stream: 'vmess.direct', oldPort: 18002, port: 23456};
  for (let n = 0; n < 15; n++) {const {port} = await d.driver.plan(change.stream);assert.ok(port > 1024 && port < 65530);assert.ok(![18443, 18444, 18445, 18001, 18002, 443, 8443].includes(port));}
  await assert.rejects(d.driver.action({...change, phase: 'prepare', port: 18445}));
  await d.driver.action({...change, phase: 'prepare'});await d.driver.action({...change, phase: 'commit'});
  assert.equal(d.current().relay.ports.vmess.direct, 23456);assert.ok(d.active());assert.ok(d.calls.every(args => args[1] === 'vps-panel-vmess-direct.service'));
  tripFuse(f.directory, 'vmess.direct');d.current().desired['vmess.direct'] = false;
  await d.driver.action({...change, phase: 'abort'});assert.equal(d.current().relay.ports.vmess.direct, 18002);assert.equal(d.active(), false);assert.equal(d.current().networkDesired, true);
  assert.equal(JSON.parse(readFileSync(join(f.directory, 'vmess.direct.json'))).inbounds[0].settings.clients[0].id, 'test-unchanged');
});

test('停止线路重置后仍停止；变更途中急停不重启；中断事务可从持久记录回滚', async t => {
  const f = await fixture(t), d = driverFixture(f, {running: false}), change = {id: randomUUID(), stream: 'vmess.direct', oldPort: 18002, port: 23456};
  await d.driver.action({...change, phase: 'prepare'});await d.driver.action({...change, phase: 'commit'});assert.equal(d.active(), false);assert.equal(d.current().desired['vmess.direct'], false);
  assert.equal((await d.driver.pending()).state, 'committed');
  await d.driver.action({...change, phase: 'abort'});assert.equal(d.current().relay.ports.vmess.direct, 18002);
  const f2 = await fixture(t), d2 = driverFixture(f2, {guard: async () => {tripFuse(f2.directory, 'emergency');}});
  await d2.driver.action({...change, phase: 'prepare'});await d2.driver.action({...change, phase: 'commit'});assert.equal(d2.active(), false);assert.ok(!d2.calls.some(args => args[0] === 'start'));
});

test('远端同步回执幂等、拒绝篡改和复活；总控订阅端口不会被旧上报覆盖', async t => {
  const f = await fixture(t), model = createControllerModel(f.store), id = randomUUID(), secret = 'f'.repeat(48);
  const snapshot = {nodeId: id, role: 'relay', serverName: '测试中转', lines: [{id: 'vmess.direct', name: '1号线路', host: 'relay.example.test', port: 18002, state: 'available'}]};
  model.addNode({snapshot, target: {url: 'https://relay.example.test/node-link/controller', token: secret, fingerprint: 'a'.repeat(64)}, reportToken: secret});
  const change = {id: randomUUID(), stream: 'vmess.direct', oldPort: 18002, port: 23456};
  // Use the real model authorization path; the machine transport itself is mocked.
  assert.throws(() => model.portChange(id, 'wrong', {...change, phase: 'prepare'}));
  model.portChange(id, secret, {...change, phase: 'prepare'});model.portChange(id, secret, {...change, phase: 'commit'});
  assert.equal(model.nodes()[0].lines[0].port, 23456);
  model.report(id, secret, {sequence: 1, sampledAt: f.store.clock(), appliedRevision: 0, snapshot, counters: [], presence: []});
  assert.equal(model.nodes()[0].lines[0].port, 23456);
  model.portChange(id, secret, {...change, phase: 'abort'});assert.equal(model.nodes()[0].lines[0].port, 18002);
  assert.equal(model.portChange(id, secret, {...change, phase: 'abort'}).state, 'aborted');
  assert.throws(() => model.portChange(id, secret, {...change, phase: 'commit'}));assert.equal(reportedPort(f.store, id, change.stream, 23456), 18002);
});

test('总控同步失败则本机旧端口不变；丢失提交响应持久补偿；成功同步后才更新本地订阅', async t => {
  const f = await fixture(t), peer = await fixture(t), b = {confirmed: true, generation: 'fixture', reportTarget: f.store.seal(JSON.stringify({url: 'https://controller.example.test/node-link/node-report', token: 'f'.repeat(48), fingerprint: 'a'.repeat(64)}))};
  f.store.set('controller-binding', b);let port = 18002, remotePort = 18002, fail = true, failAbort = true;
  const hooks = {getPort: () => remotePort, setPort: (_stream, value) => {remotePort = value;}};
  const changes = createPortChanges({store: f.store, controllerNode: {sync: async () => f.store.set('controller-sync-health', {ok: true})},
    request: async (_action, value) => {if (value.phase === 'commit') port = value.port;if (value.phase === 'abort') port = value.oldPort;return {id: value.id, state: value.phase};},
    nodeTransport: async (_target, payload) => {if (payload.phase === 'abort' && failAbort) throw new Error('offline');const result = receivePortChange(peer.store, 'test-node', payload, hooks);if (payload.phase === 'commit' && fail) throw new Error('response lost');return result;}});
  t.after(() => changes.close());
  changes.start({stream: 'vmess.direct', port: 23456});await changes.close();assert.equal(port, 18002);assert.equal(changes.view().state, 'rolling-back');assert.equal(remotePort, 23456);
  assert.equal(JSON.parse(f.store.unseal(f.store.get('relay-config'))).ports.vmess.direct, 18002);
  failAbort = false;await changes.tick();assert.equal(remotePort, 18002);assert.equal(changes.view().state, 'failed');
  fail = false;changes.start({stream: 'vmess.direct', port: 23457});await changes.close();assert.equal(changes.view().state, 'complete');assert.equal(port, 23457);assert.equal(remotePort, 23457);assert.equal(JSON.parse(f.store.unseal(f.store.get('relay-config'))).ports.vmess.direct, 23457);
});

test('ATT线路同时协调总控与出口元数据，任意一端准备失败不更换入口或WG端点', async t => {
  const f = await fixture(t), cc = await fixture(t), att = await fixture(t);let actual = 18001, ccPort = 18001, attPort = 18001, fail = true;
  f.store.set('controller-binding', {confirmed: true, reportTarget: f.store.seal(JSON.stringify({url: 'https://controller.example.test/node-report/controller'}))});
  const network = {listenPort: 51820, peers: [{publicKey: 'fixture-public-key', endpointIPv4: '11.0.0.3', endpointPort: 51874}]};
  f.store.set('network-config', f.store.seal(JSON.stringify(network)));f.store.set('notification-peers', f.store.seal(JSON.stringify([{publicKey: 'fixture-public-key', target: {url: 'https://att.example.test/node-link/att'}}])));
  const changes = createPortChanges({store: f.store, controllerNode: {sync: async () => f.store.set('controller-sync-health', {ok: true})}, request: async (_action, data) => {if (data.phase === 'commit') actual = data.port;if (data.phase === 'abort') actual = data.oldPort;return {};},
    nodeTransport: async (_target, data) => receivePortChange(cc.store, 'node', data, {getPort: () => ccPort, setPort: (_stream, value) => {ccPort = value;}}),
    attTransport: async (_target, data) => {if (fail && data.phase === 'prepare') throw new Error('ATT unavailable');return receivePortChange(att.store, 'node', data, {getPort: () => attPort, setPort: (_stream, value) => {attPort = value;}});}});
  t.after(() => changes.close());
  changes.start({stream: 'vmess.att', port: 23456});await changes.close();assert.equal(changes.view().state, 'failed');assert.equal(actual, 18001);assert.equal(ccPort, 18001);assert.equal(attPort, 18001);
  fail = false;changes.start({stream: 'vmess.att', port: 23457});await changes.close();assert.equal(changes.view().state, 'complete');assert.equal(actual, 23457);assert.equal(ccPort, 23457);assert.equal(attPort, 23457);
  assert.deepEqual(JSON.parse(f.store.unseal(f.store.get('network-config'))), network);
});

test('SSH端口来自实际ss监听进程，支持非22和IPv6，忽略本地监听及其他服务', () => {
  const rows = listenPorts('tcp LISTEN 0 128 0.0.0.0:2222 0.0.0.0:* users:(("sshd",pid=321,fd=4))\nudp UNCONN 0 0 0.0.0.0:8443 0.0.0.0:* users:(("hysteria",pid=654,fd=4))\ntcp LISTEN 0 128 [::]:2222 [::]:* users:(("sshd",pid=321,fd=5))\ntcp LISTEN 0 128 127.0.0.1:19001 0.0.0.0:* users:(("xray",pid=123,fd=3))');
  assert.deepEqual([...new Set(rows.filter(row => row.ssh).map(row => row.port))], [2222]);assert.equal(rows.length, 3);assert.ok(rows.find(row => row.port === 8443).pids.includes(654));
});
