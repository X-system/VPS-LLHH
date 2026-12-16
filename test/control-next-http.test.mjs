import {nodeIPAdmission} from '../apps/control-next/src/ip-admission.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import https from 'node:https';
import net from 'node:net';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createApp} from '../src/server.mjs';
import {certificate} from './tls-fixture.mjs';
import {openControlState} from '../apps/control-next/src/state.mjs';
import {createWorker} from '../apps/control-next/src/worker.mjs';
import {controlTransport, exchangeOnce} from '../apps/control-next/src/transport.mjs';
import {enrollmentPath,machinePath,identity,signed,verified} from '../apps/control-next/src/protocol.mjs';
import {randomUUID,createPrivateKey} from 'node:crypto';
import {startControlNext} from '../apps/control-next/src/server.mjs';

const tls = certificate();
async function fixture(t, next = true,communicationPort,clock) {
  const directory = mkdtempSync(join(tmpdir(), 'llhh-next-http-'));
  const app = await createApp({directory: join(directory, 'controller'), controller: true, controlNext: next,communicationPort,clock, password: 'fixture-only', origin: 'https://127.0.0.1', tls, healthEnabled: false});
  const state = openControlState(join(directory, 'agent'));
  app.store.set('onboarded', true);
  await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
  t.after(async () => { state.close(); await app.close(); rmSync(directory, {recursive: true, force: true}); });
  const base = 'https://127.0.0.1:' + app.server.address().port;
  const prefix = '/' + app.store.get('entrance').value + '/api/';
  function call(path, {method = 'GET', value, headers = {}} = {}) {
    return new Promise((resolve, reject) => {
      const raw = value === undefined ? null : Buffer.from(JSON.stringify(value));
      const req = https.request(base + path, {method, ca: tls.cert, agent: false, headers: {Host: '127.0.0.1', Origin: 'https://127.0.0.1', ...(raw ? {'Content-Type': 'application/json', 'Content-Length': raw.length} : {}), ...headers}}, response => {
        const chunks = [];
        response.on('data', chunk => chunks.push(chunk)); response.on('error', reject);
        response.on('end', () => resolve({status: response.statusCode, headers: response.headers, data: JSON.parse(Buffer.concat(chunks))}));
      });
      req.on('error', reject); req.end(raw);
    });
  }
  async function login() {
    const result = await call(prefix + 'login', {method: 'POST', value: {username: 'admin', password: 'fixture-only'}});
    assert.equal(result.status, 200);
    return {Cookie: result.headers['set-cookie'][0].split(';')[0], 'X-CSRF-Token': result.data.csrf};
  }
  return {app, state, base, prefix, call, login};
}

test('新总控真实HTTPS：复用管理员登录与CSRF，接入、排队、执行、回执完整连通', async t => {
  const f = await fixture(t);
  assert.equal((await f.call(f.prefix + 'control-next/nodes')).status, 401);
  const headers = await f.login();
  assert.equal((await f.call(f.prefix + 'control-next/invites', {method: 'POST', value: {name: '中转', role: 'relay'}, headers: {Cookie: headers.Cookie}})).status, 403);
  const invite = await f.call(f.prefix + 'control-next/invites', {method: 'POST', value: {name: '中转', role: 'relay'}, headers});
  assert.equal(invite.status, 200);
  const worker = createWorker(f.state);
  const transport = controlTransport(f.base, {ca: tls.cert});
  worker.acceptEnrollment(await transport(enrollmentPath, worker.beginEnrollment(invite.data, '1.1.1.1')));
  const queued = await f.call(f.prefix + 'control-next/tasks', {method: 'POST', value: {nodeId: worker.nodeId, operation: 'system.inspect', args: {}}, headers});
  assert.equal(queued.status, 200);
  assert.equal(queued.data.status, 'queued');
  await exchangeOnce(worker, transport); await exchangeOnce(worker, transport);
  const finished = await f.call(f.prefix + 'control-next/tasks/' + queued.data.id, {headers});
  assert.equal(finished.data.status, 'succeeded');
  const nodes = await f.call(f.prefix + 'control-next/nodes', {headers});
  assert.equal(nodes.data.nodes[0].online, true);
  assert.equal(f.state.get('agent-inventory').platform, process.platform);
  assert.equal(f.app.store.db.prepare('SELECT COUNT(*) n FROM users').get().n, 0);
});

test('新总控真实HTTPS：错误身份静默断开，不返回可探测的错误页面', async t => {
  const f = await fixture(t);
  await assert.rejects(f.call(enrollmentPath, {method: 'POST', value: {value: {nodeId: 'unknown'}, signature: 'bad'}}), /socket hang up|ECONNRESET/);
  await assert.rejects(f.call('/'), /socket hang up|ECONNRESET/);
});

test('新总控真实HTTPS：不信任的证书不能发送接入凭据，拒绝HTTP通信', async t => {
  const f = await fixture(t);
  let received = 0;
  f.app.server.on('request', () => received++);
  await assert.rejects(controlTransport(f.base)(enrollmentPath, {secret: 'fixture-only'}), /证书/);
  assert.equal(received, 0);
  assert.throws(() => controlTransport(f.base.replace('https:', 'http:')), /HTTPS/);
});

test('旧总控默认不开放新架构的接入或任务接口', async t => {
  const f = await fixture(t, false), headers = await f.login();
  assert.equal((await f.call(f.prefix + 'control-next/nodes', {headers})).status, 404);
  await assert.rejects(f.call(enrollmentPath, {method: 'POST', value: {}}), /socket hang up|ECONNRESET/);
  assert.equal(f.app.store.db.prepare("SELECT name FROM sqlite_master WHERE name='next_nodes'").get(), undefined);
});

test('新总控独立启动使用独立数据，端口占用明确报错，不覆盖其他实例', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'llhh-next-entry-'));
  const app = await startControlNext({directory: join(directory, 'first'), port: 0});
  t.after(async () => { await app.close(); rmSync(directory, {recursive: true, force: true}); });
  const port = app.server.address().port;
  await assert.rejects(startControlNext({directory: join(directory, 'second'), port}), {code: 'EADDRINUSE'});
  assert.equal(app.server.listening, true);
  assert.equal(app.store.get('settings').role, 'controller');
  await assert.rejects(startControlNext({directory: join(directory, 'public'), host: '0.0.0.0', port: 0}), /HTTPS/);
});

test('后台通信使用独立端口，不开放网页；安装命令不依赖网页端口',async t=>{
 const reserve=net.createServer();await new Promise(r=>reserve.listen(0,'127.0.0.1',r));const port=reserve.address().port;await new Promise(r=>reserve.close(r));
 const f=await fixture(t,true,port),headers=await f.login();
 const invite=await f.call(f.prefix+'control-next/invites',{method:'POST',value:{name:'独立通道',role:'relay'},headers});
 assert.ok(invite.data.command.includes('https://127.0.0.1:'+port+'/machine/v2/install'));
 const worker=createWorker(f.state),transport=controlTransport('https://127.0.0.1:'+port,{ca:tls.cert});
 worker.acceptEnrollment(await transport(enrollmentPath,worker.beginEnrollment(invite.data,'1.1.1.1')));
 await exchangeOnce(worker,transport);
 await assert.rejects(new Promise((resolve,reject)=>{const req=https.get('https://127.0.0.1:'+port+'/',{ca:tls.cert},resolve);req.on('error',reject);}),/socket hang up|ECONNRESET/);
});

test('同一来源连续 100 次准入后，独立快照与心跳仍可完成',async t=>{
 const f=await fixture(t),headers=await f.login();
 const invite=await f.call(f.prefix+'control-next/invites',{method:'POST',value:{name:'中转',role:'relay'},headers});
 const worker=createWorker(f.state),transport=controlTransport(f.base,{ca:tls.cert});
 worker.acceptEnrollment(await transport(enrollmentPath,worker.beginEnrollment(invite.data,'1.1.1.1')));
 f.state.set('next-current-origin',f.base);
 const admit=nodeIPAdmission({store:f.state,ca:tls.cert});
 for(let i=0;i<100;i++){
  const result=await admit({userId:'unassigned',stream:'hy2.direct',connection:'test'+i,ip:'203.0.113.5'});
  assert.equal(result.allowed,false);
 }
 const snapshot=await admit({operation:'snapshot',snapshot:{version:1,lines:[]},leases:[]});
 assert.equal(snapshot.allowed,true);
 assert.notEqual(snapshot.monitoring,'unknown');
 await exchangeOnce(worker,transport);
});

test('同一 HTTPS 来源十个签名节点跨分钟心跳、分片和快照独立计数，伪造身份不消耗节点额度', {timeout:90000},async t=>{
 let now=Date.now();
 const f=await fixture(t,true,undefined,()=>now),headers=await f.login();
 const send=controlTransport(f.base,{ca:tls.cert}),nodes=[],ipPath='/machine/v2/ip-admission';
 for(let i=0;i<10;i++){
  const name='shared-'+i,invite=(await f.call(f.prefix+'control-next/invites',{method:'POST',value:{name,role:'relay'},headers})).data;
  const keys=identity(),key=createPrivateKey(keys.privateKey),nodeId=randomUUID();
  const enrolled=verified('enrolled',await send(enrollmentPath,signed('enroll',{inviteId:invite.id,secret:invite.secret,nodeId,publicKey:keys.publicKey,ipv4:'192.0.2.10'},key)),invite.controllerKey);
  assert.equal(enrolled.nodeId,nodeId);
  nodes.push({key,nodeId,name,pub:invite.controllerKey,seq:0,revision:0});
 }
 async function beat(n){
  const sequence=++n.seq;
  const report={sequence,sampledAt:now,counters:[],presence:[],configSync:1,receivedRevision:n.revision,appliedRevision:n.revision,snapshot:{nodeId:n.nodeId,serverName:n.name,role:'relay',lines:[]}};
  const result=verified('response',await send(machinePath,signed('exchange',{nodeId:n.nodeId,sequence,report,receipts:[]},n.key)),n.pub);
  assert.equal(result.report.ack,sequence);
  n.revision=result.report.command.transfer?.header.revision??result.report.command.revision;
 }
 async function snapshot(n,key=n.key){
  const nonce=randomUUID();
  const reply=verified('ip-admission',await send(ipPath,signed('ip-admission-request',{nodeId:n.nodeId,at:now,nonce,operation:'snapshot',snapshot:{version:1,lines:[]},leases:[]},key)),n.pub);
  assert.equal(reply.nonce,nonce);assert.equal(reply.allowed,true);
 }
 async function page(n){
  const nonce=randomUUID();
  const reply=verified('config-page',await send(machinePath,signed('config-page-request',{operation:'config-page',nodeId:n.nodeId,at:now,nonce,sequence:n.seq,index:0},n.key)),n.pub);
  assert.equal(reply.nonce,nonce);assert.equal(reply.part,'fixture');
 }
 for(let second=0;second<60;second++){
  if(second%3===0)await Promise.all(nodes.map(beat));
  if(second%5===0)await Promise.all(nodes.map(n=>snapshot(n)));
  if(second===0){
   // A minimal encrypted test page exercises purpose-specific verification.
   for(const n of nodes)f.app.store.db.prepare('INSERT INTO next_config_pages VALUES(?,?,0,?)').run(n.nodeId,n.seq,f.app.store.seal('fixture'));
   await Promise.all(nodes.map(page));
   await assert.rejects(snapshot(nodes[0],nodes[1].key));
   await Promise.all(nodes.map(n=>snapshot(n)));
  }
  now+=1000;
 }
 now-=1000;
 // Exactly 120 valid snapshots, plus one bad signature that must not count.
 for(let i=13;i<120;i++)await snapshot(nodes[0]);
 await assert.rejects(snapshot(nodes[0]));
 await snapshot(nodes[1]);await beat(nodes[0]);
 now+=1000;
 await Promise.all(nodes.map(n=>snapshot(n)));
 await Promise.all(nodes.map(beat));
 assert.equal(f.app.store.db.prepare('SELECT COUNT(*) n FROM next_config_pages').get().n,0);
});
