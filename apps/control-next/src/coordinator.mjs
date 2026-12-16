import {clearSyncState} from '../../controller/src/config-changes.mjs';
import {configPage,packageConfig} from './config-sync.mjs';
import {statementCache} from '../../../src/statements.mjs';
import {randomUUID,createPrivateKey} from 'node:crypto';
import {isIP} from 'node:net';
import {token, digest, RateLimiter} from '../../../src/security.mjs';
import {HttpError, text} from '../../../src/validation.mjs';
import {identity, checkedPublicKey, checkedOperation, identifier, signed, verified} from './protocol.mjs';

export function createCoordinator(store, {onEnroll = () => {}, onReport = () => null,onResult=()=>{}} = {}) {
  const {db, clock} = store, prepared=statementCache(db);
  if (!store.get('control-identity')) store.set('control-identity', {id: store.get('identity') || randomUUID(), ...identitySealed()});
  function identitySealed() { const pair = identity(); return {publicKey: pair.publicKey, secret: store.seal(pair.privateKey)}; }
  const controller = store.get('control-identity');
  db.exec(`CREATE TABLE IF NOT EXISTS next_config_pages(node_id TEXT,sequence INTEGER,idx INTEGER,part TEXT NOT NULL,PRIMARY KEY(node_id,idx));
    CREATE TABLE IF NOT EXISTS next_invites(id TEXT PRIMARY KEY,name TEXT NOT NULL,role TEXT NOT NULL,secret_hash TEXT NOT NULL,expires INTEGER NOT NULL,node_id TEXT);
    CREATE TABLE IF NOT EXISTS next_nodes(id TEXT PRIMARY KEY,name TEXT NOT NULL UNIQUE,role TEXT NOT NULL,public_key TEXT NOT NULL,ipv4 TEXT NOT NULL,contact INTEGER NOT NULL,sequence INTEGER NOT NULL DEFAULT 0,request_hash TEXT,response TEXT,revoked INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS next_tasks(id TEXT PRIMARY KEY,node_id TEXT NOT NULL,operation TEXT NOT NULL,args TEXT NOT NULL,status TEXT NOT NULL,created INTEGER NOT NULL,expires INTEGER NOT NULL,result TEXT);`);
  store.transaction(()=>clearSyncState(db));
  // Only verified signatures reach these budgets. A forged nodeId cannot
  // spend another node's quota, and large transfers cannot starve heartbeats.
  const budget=max=>new RateLimiter({max,window:60000,capacity:1024,clock});
  const limits={exchange:budget(180),page:budget(180),snapshot:budget(120),admission:budget(1200),update:budget(60)};
  function charge(id,kind){
    if(!limits[kind].allow(id))throw new HttpError(401,'通信请求过多');
  }
  // At most one verified cold start per node. Keep each transaction synchronous,
  // but let the panel, admissions and page downloads run between snapshots.
  const cold=new Map();
  function drain(){
    const [id,job]=cold.entries().next().value;
    try{job.resolve(job.run());}
    catch(error){if([400,401].includes(error.status))error.silent=true;job.reject(error);}
    finally{cold.delete(id);if(cold.size)setImmediate(drain);}
  }
  function schedule(id,run){
    if(cold.has(id)||cold.size>=20)throw new HttpError(401,'配置同步繁忙');
    return new Promise((resolve,reject)=>{
      cold.set(id,{run,resolve,reject});
      if(cold.size===1)setImmediate(drain);
    });
  }
  let signer;
  const signingKey = () => signer??=createPrivateKey(store.unseal(controller.secret));
  function createInvite({name, role}, ttl = 15 * 60000) {
    name = text(name, '服务器名称', {max: 48});
    if (!['relay', 'exit'].includes(role) || !Number.isSafeInteger(ttl) || ttl < 60000 || ttl > 3600000) throw new HttpError(400, '接入设置不正确');
    if (db.prepare('SELECT id FROM next_nodes WHERE name=? AND revoked=0').get(name)) throw new HttpError(409, '服务器名称已存在');
    const id = randomUUID(), secret = token(), expires = clock() + ttl;
    db.prepare('INSERT INTO next_invites VALUES(?,?,?,?,?,NULL)').run(id, name, role, digest(secret), expires);
    return {id, secret, expires, controllerId: controller.id, controllerKey: controller.publicKey};
  }
  function enroll(envelope) {
    const input = envelope?.value;
    if (!input || !identifier(input.inviteId) || typeof input.secret !== 'string' || !identifier(input.nodeId) || isIP(input.ipv4) !== 4) throw new HttpError(401, '接入码或服务器信息不正确');
    const key = checkedPublicKey(input.publicKey);
    verified('enroll', envelope, key);
    return store.transaction(() => {
      const invite = db.prepare('SELECT * FROM next_invites WHERE id=?').get(input.inviteId);
      if (!invite || invite.secret_hash !== digest(input.secret) || !invite.node_id&&invite.expires <= clock()) throw new HttpError(401, '接入码已失效，请重新生成');
      const prior = db.prepare('SELECT * FROM next_nodes WHERE id=?').get(input.nodeId);
      // A lost enrollment response can be retried only by that same private-key owner.
      if (invite.node_id) {
        if (invite.node_id !== input.nodeId || !prior || prior.public_key !== key || prior.revoked) throw new HttpError(401, '接入码已被使用');
      } else {
        if (prior || db.prepare('SELECT id FROM next_nodes WHERE name=? AND revoked=0').get(invite.name)) throw new HttpError(409, '服务器身份或名称已存在');
        db.prepare('INSERT INTO next_nodes(id,name,role,public_key,ipv4,contact) VALUES(?,?,?,?,?,?)').run(input.nodeId, invite.name, invite.role, key, input.ipv4, clock());
        db.prepare('UPDATE next_invites SET node_id=? WHERE id=?').run(input.nodeId, invite.id);
        onEnroll({id: input.nodeId, name: invite.name, role: invite.role, ipv4: input.ipv4});
      }
      return signed('enrolled', {controllerId: controller.id, nodeId: input.nodeId, role: invite.role, name: invite.name}, signingKey());
    });
  }
  function node(id) {
    const row = prepared('SELECT * FROM next_nodes WHERE id=? AND revoked=0').get(id);
    if (!row) throw new HttpError(401, '服务器未接入或已移除');
    return row;
  }
  function queue(nodeId, operation, args, {ttl = 30 * 60000} = {}) {
    node(nodeId); args = checkedOperation(operation, args);
    if (!Number.isSafeInteger(ttl) || ttl < 1000 || ttl > 3600000) throw new HttpError(400, '任务有效期不正确');
    const id = randomUUID();
    db.prepare('INSERT INTO next_tasks VALUES(?,?,?,?,?,?,?,NULL)').run(id, nodeId, operation, store.seal(JSON.stringify(args)), 'queued', clock(), clock() + ttl);
    return taskView(id);
  }
  function taskView(id) {
    const row = db.prepare('SELECT * FROM next_tasks WHERE id=?').get(id);
    if (!row) throw new HttpError(404, '任务不存在');
    return {id: row.id, nodeId: row.node_id, operation: row.operation, status: row.status, created: row.created, expires: row.expires, result: row.result ? JSON.parse(store.unseal(row.result)) : null};
  }
  function exchange(envelope,deferFull=false) {
    if(envelope?.value?.operation==='config-page')return configPage(store,envelope,node,signingKey,charge);
    const input = envelope?.value;
    if (!input || !identifier(input.nodeId) || !Number.isSafeInteger(input.sequence) || input.sequence < 1) throw new HttpError(401, '通信序号不正确');
    const sender = db.prepare('SELECT * FROM next_nodes WHERE id=?').get(input.nodeId);if(!sender)throw new HttpError(401,'服务器未接入或已移除');
    verified('exchange', envelope, sender.public_key);
    charge(input.nodeId,'exchange');
    // Only an exact replay of the final signed request can recover a lost disconnect acknowledgement.
    if(sender.revoked){
      if(input.sequence===sender.sequence&&digest(JSON.stringify(input))===sender.request_hash&&
        input.receipts?.some(r=>r.status==='succeeded'&&prepared("SELECT 1 FROM next_tasks WHERE id=? AND node_id=? AND operation='node.disconnect' AND status='succeeded'").get(r.taskId,input.nodeId))){
        return JSON.parse(store.unseal(sender.response));
      }
      throw new HttpError(401,'服务器已断开或已移除');
    }
    if (!Array.isArray(input.receipts) || input.receipts.length > 16) throw new HttpError(400, '执行回执不正确');
    const run=()=>store.transaction(() => {
      const current = node(input.nodeId), hash = digest(JSON.stringify(envelope.value));
      if(current.public_key!==sender.public_key)throw new HttpError(401,'服务器身份已变化');
      if (input.sequence === current.sequence && hash === current.request_hash) return JSON.parse(store.unseal(current.response));
      if (input.sequence !== current.sequence + 1) throw new HttpError(409, '通信序号已过期，请重传未确认的请求');
      // Same-sequence retries above still need these pages. A new accepted
      // sequence supersedes them, even when it only returns unchanged.
      prepared('DELETE FROM next_config_pages WHERE node_id=?').run(input.nodeId);
      const acknowledged = [];
      for (const receipt of input.receipts) {
        if (!receipt || !identifier(receipt.taskId) || !['succeeded', 'failed'].includes(receipt.status) || typeof receipt.code !== 'string' || !/^[A-Z_]{1,40}$/.test(receipt.code) || typeof receipt.message !== 'string' || receipt.message.length > 200 || /[\x00-\x1f\x7f]/.test(receipt.message)) throw new HttpError(400, '执行回执格式不正确');
        const task = db.prepare('SELECT * FROM next_tasks WHERE id=? AND node_id=?').get(receipt.taskId, input.nodeId);
        if (!task || !['running', 'succeeded', 'failed'].includes(task.status)) throw new HttpError(409, '任务尚未下发或不属于此服务器');
        if(receipt.data!==undefined&&Buffer.byteLength(JSON.stringify(receipt.data))>65536)throw new HttpError(400,'任务结果过大');
        const result = JSON.stringify({code: receipt.code, message: receipt.message,...(receipt.data===undefined?{}:{data:receipt.data})});
        if (task.status !== 'running' && (task.status !== receipt.status || store.unseal(task.result) !== result)) throw new HttpError(409, '任务结果不能被重复覆盖');
        db.prepare('UPDATE next_tasks SET status=?,result=? WHERE id=?').run(receipt.status, store.seal(result), task.id);
        if(task.status==='running')onResult({...task,args:JSON.parse(store.unseal(task.args))},receipt);
        acknowledged.push(task.id);
      }
      db.prepare("UPDATE next_tasks SET status='expired' WHERE node_id=? AND status='queued' AND operation<>'node.disconnect' AND expires<=?").run(input.nodeId, clock());
      let task = db.prepare("SELECT * FROM next_tasks WHERE node_id=? AND status='running' ORDER BY created,id LIMIT 1").get(input.nodeId);
      if (!task) task = db.prepare("SELECT * FROM next_tasks WHERE node_id=? AND status='queued' ORDER BY created,rowid LIMIT 1").get(input.nodeId);
      let command = null;
      if (task) {
        if(task.operation==='node.disconnect'&&task.status==='queued'){task.expires=clock()+3600000;db.prepare('UPDATE next_tasks SET expires=? WHERE id=?').run(task.expires,task.id);}
        db.prepare("UPDATE next_tasks SET status='running' WHERE id=?").run(task.id);
        command = signed('task', {controllerId: controller.id, nodeId: input.nodeId, taskId: task.id, operation: task.operation, args: JSON.parse(store.unseal(task.args)), expires: task.expires}, signingKey());
      }
      const report=input.report?onReport(input.nodeId,input.report):null;
      if(input.report)packageConfig(store,input.nodeId,input.sequence,input.report,report);
      const response = signed('response', {controllerId: controller.id, nodeId: input.nodeId, sequence: input.sequence, acknowledged, command,report}, signingKey());
      db.prepare('UPDATE next_nodes SET sequence=?,request_hash=?,response=?,contact=? WHERE id=?').run(input.sequence, hash, store.seal(JSON.stringify(response)), clock(), input.nodeId);
      return response;
    });
    return deferFull&&input.report?.configSync===1&&!input.report.receivedRevision
      ? schedule(input.nodeId,run) : run();
  }
  function nodes() { return db.prepare('SELECT id,name,role,ipv4,contact FROM next_nodes WHERE revoked=0 ORDER BY rowid').all().map(row => ({...row, online: clock() - row.contact <= 120000})); }
  function rename(id,name){node(id);name=text(name,'服务器名称',{max:48});if(db.prepare('SELECT id FROM next_nodes WHERE name=? AND id<>?').get(name,id))throw new HttpError(409,'已有同名服务器，请更换名称');db.prepare('UPDATE next_nodes SET name=? WHERE id=?').run(name,id);return{name};}
  function revoke(id) {
    return store.transaction(()=>{
      node(id);
      db.prepare("UPDATE next_nodes SET revoked=1,name=? WHERE id=?").run('disconnected-'+id,id);
      db.prepare("UPDATE next_tasks SET status='expired' WHERE node_id=? AND status='queued'").run(id);
      clearSyncState(db,id);
    });
  }
  function packageResponse(envelope,metadata){const input=envelope?.value;if(!input||!identifier(input.nodeId)||!Number.isSafeInteger(input.at)||Math.abs(clock()-input.at)>60000||typeof input.nonce!=='string'||!/^[a-f0-9-]{36}$/.test(input.nonce))throw new HttpError(401,'更新请求已失效');verified('node-package-request',envelope,node(input.nodeId).public_key);charge(input.nodeId,'update');return signed('node-package',{...(typeof metadata==='function'?metadata():metadata),nodeId:input.nodeId,nonce:input.nonce},signingKey());}
  db.exec('CREATE TABLE IF NOT EXISTS next_ip_requests(node_id TEXT,nonce TEXT,at INTEGER NOT NULL,result TEXT NOT NULL,PRIMARY KEY(node_id,nonce));CREATE INDEX IF NOT EXISTS next_ip_requests_at ON next_ip_requests(at)');
  function ipAdmission(envelope,decide){const input=envelope?.value;if(!input||!identifier(input.nodeId)||!Number.isSafeInteger(input.at)||Math.abs(clock()-input.at)>60000||typeof input.nonce!=='string'||!/^[a-f0-9-]{36}$/.test(input.nonce))throw new HttpError(401,'在线IP请求已失效');verified('ip-admission-request',envelope,node(input.nodeId).public_key);charge(input.nodeId,input.operation==='snapshot'?'snapshot':'admission');return store.transaction(()=>{prepared('DELETE FROM next_ip_requests WHERE at<?').run(clock()-120000);const previous=prepared('SELECT result FROM next_ip_requests WHERE node_id=? AND nonce=?').get(input.nodeId,input.nonce);if(previous)return JSON.parse(store.unseal(previous.result));const decision=decide(input);prepared('UPDATE next_nodes SET contact=? WHERE id=? AND revoked=0').run(clock(),input.nodeId);const response=signed('ip-admission',{...decision,nodeId:input.nodeId,nonce:input.nonce},signingKey());prepared('INSERT INTO next_ip_requests VALUES(?,?,?,?)').run(input.nodeId,input.nonce,clock(),store.seal(JSON.stringify(response)));return response;});}
  return {ipAdmission,packageResponse,createInvite, enroll, queue, exchange, taskView, nodes, rename,revoke, publicIdentity: {id: controller.id, publicKey: controller.publicKey}};
}
