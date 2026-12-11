import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync, readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openControlState} from '../apps/control-next/src/state.mjs';
import {createCoordinator} from '../apps/control-next/src/coordinator.mjs';
import {createWorker} from '../apps/control-next/src/worker.mjs';
import {signed, identity} from '../apps/control-next/src/protocol.mjs';
import{nodeIPAdmission}from'../apps/control-next/src/ip-admission.mjs';
import {cloudflareDomains} from '../apps/control-next/src/cloudflare.mjs';
import {fixedExecutor} from '../apps/control-next/src/executor.mjs';

function fixture(t, options = {}) {
  const root = mkdtempSync(join(tmpdir(), 'llhh-next-'));
  let at = 1800000000000;
  const controller = openControlState(join(root, 'controller'), {clock: () => at});
  let agent = openControlState(join(root, 'agent'), {clock: () => at});
  let count = 0;
  const execute = options.execute || (async () => { count++; return {ok: true}; });
  const coordinator = createCoordinator(controller);
  let worker = createWorker(agent, {execute});
  t.after(() => { agent.close(); controller.close(); rmSync(root, {recursive: true, force: true}); });
  const invite = coordinator.createInvite({name: '测试中转', role: 'relay'});
  const enrollment = worker.beginEnrollment(invite, '1.1.1.1');
  const enrolled = coordinator.enroll(enrollment);
  worker.acceptEnrollment(enrolled);
  return {
    coordinator, controller, invite, enrollment, enrolled, root,
    get worker() { return worker; }, get agent() { return agent; }, get count() { return count; },
    advance(ms) { at += ms; },
    restart() { agent.close(); agent = openControlState(join(root, 'agent'), {clock: () => at}); worker = createWorker(agent, {execute}); },
    async tick() { return worker.acceptResponse(coordinator.exchange(worker.request())); }
  };
}

test('新架构：接入无节点网页，任务仅在实际执行和回执后显示成功', async t => {
  const f = fixture(t), id = f.worker.nodeId;
  assert.equal(f.coordinator.nodes()[0].id, id);
  const task = f.coordinator.queue(id, 'line.set-enabled', {line: 'hy2.att', enabled: true});
  assert.equal(task.status, 'queued');
  await f.tick();
  assert.equal(f.count, 1);
  assert.equal(f.coordinator.taskView(task.id).status, 'running');
  await f.tick();
  assert.equal(f.coordinator.taskView(task.id).status, 'succeeded');
  assert.equal(f.coordinator.taskView(task.id).result.code, 'APPLIED');
});

test('新架构：接入响应丢失可由同一节点重传，其他节点不能重复使用接入码', t => {
  const f = fixture(t);
  assert.deepEqual(f.coordinator.enroll(f.enrollment), f.enrolled);
  const other = identity();
  const duplicate = {...f.enrollment.value, nodeId: 'other-node', publicKey: other.publicKey};
  assert.throws(() => f.coordinator.enroll(signed('enroll', duplicate, other.privateKey)), /已被使用/);
});

test('新架构：过期安装码不创建节点', t => {
  const f = fixture(t), pair = identity();
  const invite = f.coordinator.createInvite({name: '过期', role: 'exit'}, 60000);
  f.advance(60001);
  assert.throws(() => f.coordinator.enroll(signed('enroll', {inviteId: invite.id, secret: invite.secret, nodeId: 'node-expired', publicKey: pair.publicKey, ipv4: '2.2.2.2'}, pair.privateKey)), /失效/);
  assert.equal(f.coordinator.nodes().length, 1);
});

test('新架构：身份、任务参数和返回结果不能在中途被篡改', async t => {
  const f = fixture(t), request = f.worker.request();
  const bad = structuredClone(request); bad.value.nodeId = 'unknown';
  assert.throws(() => f.coordinator.exchange(bad), /未接入/);
  const badSequence = structuredClone(request); badSequence.value.sequence++;
  assert.throws(() => f.coordinator.exchange(badSequence), /验证失败/);
  f.coordinator.queue(f.worker.nodeId, 'line.set-enabled', {line: 'hy2.direct', enabled: false});
  const response = f.coordinator.exchange(request);
  const changed = structuredClone(response); changed.value.command.value.args.enabled = true;
  await assert.rejects(f.worker.acceptResponse(changed), /验证失败/);
  assert.equal(f.count, 0);
  await f.worker.acceptResponse(response);
  assert.equal(f.count, 1);
});

test('新架构：请求断线重传、节点重启和重复回执都不重复执行任务', async t => {
  const f = fixture(t);
  const task = f.coordinator.queue(f.worker.nodeId, 'line.set-enabled', {line: 'vmess.direct', enabled: true});
  const request = f.worker.request(), response = f.coordinator.exchange(request);
  f.restart();
  assert.deepEqual(f.worker.request(), request);
  assert.deepEqual(f.coordinator.exchange(f.worker.request()), response);
  await f.worker.acceptResponse(response);
  assert.equal(f.count, 1);
  const receipt = f.worker.request();
  const acknowledgement = f.coordinator.exchange(receipt);
  f.restart();
  assert.deepEqual(f.worker.request(), receipt);
  await f.worker.acceptResponse(f.coordinator.exchange(f.worker.request()));
  assert.deepEqual(f.coordinator.exchange(receipt), acknowledgement);
  await f.tick();
  assert.equal(f.count, 1);
  assert.equal(f.coordinator.taskView(task.id).status, 'succeeded');
});

test('新架构：队列按提交顺序逐项执行，四次点击不用等待上一次完成', async t => {
  const calls = [];
  const f = fixture(t, {execute: async (_, args) => { calls.push(args.line); return {ok: true}; }});
  const lines = ['hy2.att', 'hy2.direct', 'vmess.att', 'vmess.direct'];
  const tasks = lines.map(line => f.coordinator.queue(f.worker.nodeId, 'line.set-enabled', {line, enabled: true}));
  for (let i = 0; i < 5; i++) await f.tick();
  assert.deepEqual(calls, lines);
  assert.ok(tasks.every(task => f.coordinator.taskView(task.id).status === 'succeeded'));
});

test('新架构：未接通驱动、驱动未确认生效和执行失败不会假报成功', async t => {
  const f = fixture(t, {execute: async () => ({ok: false})});
  const task = f.coordinator.queue(f.worker.nodeId, 'line.set-enabled', {line: 'hy2.att', enabled: true});
  await f.tick(); await f.tick();
  assert.equal(f.coordinator.taskView(task.id).status, 'failed');
  assert.equal(f.coordinator.taskView(task.id).result.code, 'NOT_CONFIRMED');
  f.restart();
  const worker = createWorker(f.agent);
  const other = f.coordinator.queue(worker.nodeId, 'line.set-enabled', {line: 'hy2.att', enabled: true});
  await worker.acceptResponse(f.coordinator.exchange(worker.request()));
  await worker.acceptResponse(f.coordinator.exchange(worker.request()));
  assert.equal(f.coordinator.taskView(other.id).result.code, 'NOT_SUPPORTED');
});

test('新架构：过期任务不执行，断线120秒不向系统执行器发送停线操作', async t => {
  const f = fixture(t);
  const task = f.coordinator.queue(f.worker.nodeId, 'system.inspect', {}, {ttl: 1000});
  f.advance(121000);
  assert.equal(f.coordinator.nodes()[0].online, false);
  await f.tick();
  assert.equal(f.coordinator.taskView(task.id).status, 'expired');
  assert.equal(f.count, 0);
});

test('新架构：运行中重启明确回报中断，不能盲目重复执行', async t => {
  const f = fixture(t);
  const task = f.coordinator.queue(f.worker.nodeId, 'line.set-enabled', {line: 'hy2.att', enabled: true});
  const response = f.coordinator.exchange(f.worker.request());
  // The durable journal is written immediately before dispatching to the system driver.
  const command = response.value.command.value;
  const {digest} = await import('../src/security.mjs');
  f.agent.db.prepare("INSERT INTO next_receipts VALUES(?,?,'running',NULL,0)").run(command.taskId, digest(JSON.stringify(command)));
  f.restart();
  await f.worker.acceptResponse(response); await f.tick();
  assert.equal(f.count, 0);
  assert.equal(f.coordinator.taskView(task.id).result.code, 'INTERRUPTED');
});

test('新架构：拒绝任意命令、额外参数和已经撤销的节点', t => {
  const f = fixture(t);
  assert.throws(() => f.coordinator.queue(f.worker.nodeId, 'shell', {command: 'whoami'}), /不支持/);
  assert.throws(() => f.coordinator.queue(f.worker.nodeId, 'line.set-enabled', {line: 'hy2.att', enabled: true, path: '/tmp/file'}), /不支持/);
  f.coordinator.revoke(f.worker.nodeId);
  assert.throws(() => f.coordinator.exchange(f.worker.request()), /已移除/);
});

test('新架构：安装密钥和节点私钥不明文存入数据库', t => {
  const f = fixture(t);
  const bytes = Buffer.concat([readFileSync(join(f.root, 'controller', 'control.sqlite')), readFileSync(join(f.root, 'controller', 'control.sqlite-wal'))]);
  assert.equal(bytes.includes(Buffer.from(f.invite.secret)), false);
  const agent = Buffer.concat([readFileSync(join(f.root, 'agent', 'control.sqlite')), readFileSync(join(f.root, 'agent', 'control.sqlite-wal'))]);
  assert.equal(agent.includes(Buffer.from('BEGIN PRIVATE KEY')), false);
});

test('新架构：A记录按服务器IP匹配，支持分页，不返回其他服务器或通配记录', async () => {
  const zone = 'a'.repeat(32), calls = [];
  const api = cloudflareDomains({token: 'test-only-token-not-a-real-secret', fetch: async (url, options) => {
    calls.push(url.href);
    assert.equal(options.redirect, 'error');
    let result;
    if (url.pathname.endsWith('/zones')) result = [{id: zone}];
    else if (url.searchParams.get('page') === '1') result = [
      {id: '1', type: 'A', name: 'ps.example.com', content: '1.1.1.1', proxied: false},
      {id: '2', type: 'A', name: 'att.example.com', content: '2.2.2.2'},
      {id: '3', type: 'A', name: '*.example.com', content: '1.1.1.1'}
    ];
    else result = [{id: '4', type: 'A', name: 'node.example.com', content: '1.1.1.1', proxied: true}];
    return {ok: true, status: 200, json: async () => ({success: true, result, result_info: {total_pages: url.pathname.endsWith('/zones') ? 1 : 2}})};
  }});
  const matches = await api.matching('1.1.1.1');
  assert.deepEqual(matches.map(x => x.domain), ['node.example.com', 'ps.example.com']);
  assert.equal(matches[0].proxied, true);
  assert.equal(calls.length, 3);
  assert.ok(calls.slice(1).every(url => new URL(url).searchParams.get('content') === '1.1.1.1'));
});

test('新架构：CF权限不足、网络失败与没有匹配记录是不同结果', async () => {
  const token = 'test-only-token-not-a-real-secret';
  await assert.rejects(cloudflareDomains({token, fetch: async () => ({status: 403})}).matching('1.1.1.1'), /权限不足/);
  await assert.rejects(cloudflareDomains({token, fetch: async () => { throw Error('network'); }}).matching('1.1.1.1'), /网络连接失败/);
  assert.deepEqual(await cloudflareDomains({token, fetch: async () => ({ok: true, status: 200, json: async () => ({success: true, result: []})})}).matching('1.1.1.1'), []);
});

test('新架构：复用本机固定启停操作，维护跳过或服务未生效不能视为成功', async () => {
  const calls = [];
  let actual = {active: true};
  const execute = fixedExecutor({request: async (action, data) => { calls.push({action, data}); return actual; }});
  assert.deepEqual(await execute('line.set-enabled', {line: 'hy2.att', enabled: true}), {ok: true});
  actual = {active: false};
  assert.deepEqual(await execute('line.set-enabled', {line: 'hy2.att', enabled: true}), {ok: false});
  assert.deepEqual(await execute('line.set-enabled', {line: 'hy2.att', enabled: false}), {ok: true});
  actual = {active: true, skipped: true};
  assert.deepEqual(await execute('line.set-enabled', {line: 'hy2.att', enabled: true}), {ok: false});
  await assert.rejects(execute('shell', {command: 'whoami'}), /不支持/);
  assert.equal(calls.length, 4);
  assert.deepEqual(calls[0], {action: 'start', data: {stream: 'hy2.att'}});
});


test('断开请求离线超过一小时仍排队，重新上线时领取新有效期并执行',async t=>{
 const f=fixture(t),task=f.coordinator.queue(f.worker.nodeId,'node.disconnect',{}, {ttl:3600000});
 f.advance(7200000);await f.tick();await f.tick();assert.equal(f.coordinator.taskView(task.id).status,'succeeded');assert.equal(f.count,1);
});

test('在线IP请求签名、身份与时效校验；重复请求仅执行一次，失联不影响数据面',async t=>{const f=fixture(t),self=f.agent.get('agent-identity'),input={nodeId:f.worker.nodeId,at:f.agent.clock(),nonce:'11111111-1111-4111-8111-111111111111',userId:'fixture',ip:'203.0.113.1',connection:'fixture'};let decisions=0;const envelope=signed('ip-admission-request',input,f.agent.unseal(self.secret)),decide=()=>{decisions++;return{allowed:false};};const first=f.coordinator.ipAdmission(envelope,decide);assert.equal(first.value.allowed,false);assert.deepEqual(f.coordinator.ipAdmission(envelope,decide),first);assert.equal(decisions,1);assert.throws(()=>f.coordinator.ipAdmission({...envelope,value:{...input,ip:'203.0.113.2'}},decide),/验证失败/);f.advance(60001);assert.throws(()=>f.coordinator.ipAdmission(envelope,decide),/已失效/);f.agent.set('next-origin','https://controller.example.com');const admit=nodeIPAdmission({store:f.agent,transport:async()=>{throw Error('offline');}});assert.equal((await admit({userId:'fixture',ip:'203.0.113.1'})).allowed,true);});
