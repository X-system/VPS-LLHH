import {assembleConfig} from './config-sync.mjs';
import {randomUUID} from 'node:crypto';
import {platform, arch, release} from 'node:os';
import {isIP} from 'node:net';
import {HttpError} from '../../../src/validation.mjs';
import {digest} from '../../../src/security.mjs';
import {identity, checkedPublicKey, checkedOperation, identifier, signed, verified} from './protocol.mjs';

export function createWorker(store, {execute,onAcknowledged=async()=>{}, inspect = () => ({platform: platform(), arch: arch(), release: release()})} = {}) {
  if (!store.get('agent-identity')) {
    const pair = identity();
    store.set('agent-identity', {id: randomUUID(), publicKey: pair.publicKey, secret: store.seal(pair.privateKey)});
  }
  const self = store.get('agent-identity');
  const key = () => store.unseal(self.secret);
  store.db.exec('CREATE TABLE IF NOT EXISTS next_receipts(id TEXT PRIMARY KEY,command_hash TEXT NOT NULL,status TEXT NOT NULL,receipt TEXT,acknowledged INTEGER NOT NULL DEFAULT 0)');
  // A restart cannot prove whether an interrupted system change already happened.
  // Keep the command record and fail visibly instead of executing it twice.
  for (const row of store.db.prepare("SELECT id FROM next_receipts WHERE status='running'").all()) finish(row.id, 'failed', 'INTERRUPTED', '执行期间服务重启，请检查实际状态后重新下发');
  function finish(taskId, status, code, message, data) {
    const receipt = {taskId, status, code, message,...(data===undefined?{}:{data})};
    store.db.prepare('UPDATE next_receipts SET status=?,receipt=? WHERE id=?').run(status, store.seal(JSON.stringify(receipt)), taskId);
    return receipt;
  }
  function beginEnrollment(invite, ipv4) {
    if (store.get('agent-binding')) throw new HttpError(409, '服务器已接入总控');
    if (!invite || !identifier(invite.id) || !identifier(invite.controllerId) || typeof invite.secret !== 'string' || isIP(ipv4) !== 4) throw new HttpError(400, '安装接入信息不正确');
    const controllerKey = checkedPublicKey(invite.controllerKey);
    store.set('agent-enrollment', {controllerId: invite.controllerId, controllerKey});
    return signed('enroll', {inviteId: invite.id, secret: invite.secret, nodeId: self.id, publicKey: self.publicKey, ipv4}, key());
  }
  function acceptEnrollment(envelope) {
    const pending = store.get('agent-enrollment');
    if (!pending) throw new HttpError(409, '没有待确认的服务器接入');
    const data = verified('enrolled', envelope, pending.controllerKey);
    if (data.controllerId !== pending.controllerId || data.nodeId !== self.id || !['relay', 'exit'].includes(data.role)) throw new HttpError(401, '接入结果不属于此服务器');
    store.transaction(() => {
      store.set('agent-binding', {...pending, role: data.role, name: data.name});
      if(store.get('settings')){
        store.set('identity',self.id);
        store.set('settings',{...store.get('settings'),role:data.role,serverName:data.name});
        store.set('controller-binding',{controllerId:pending.controllerId,confirmed:true,generation:randomUUID(),receivedRevision:0,appliedRevision:0,reportTarget:store.seal(JSON.stringify({mode:'pull'})),offlinePolicy:'keep-last'});
        store.set('onboarded',true);store.set('bootstrap-access',null);
      }
      store.set('agent-enrollment', null);
    });
    return {nodeId: self.id, role: data.role};
  }
  function binding() {
    const value = store.get('agent-binding');
    if (!value) throw new HttpError(409, '服务器尚未接入总控');
    return value;
  }
  function request(report) {
    binding();
    const pending = store.get('agent-pending-request');
    if (pending) return JSON.parse(store.unseal(pending));
    const receipts = store.db.prepare('SELECT receipt FROM next_receipts WHERE acknowledged=0 AND receipt IS NOT NULL ORDER BY rowid LIMIT 16').all().map(row => JSON.parse(store.unseal(row.receipt)));
    const envelope = signed('exchange', {nodeId: self.id, sequence: (store.get('agent-sequence') || 0) + 1, receipts,...(report?{report}:{})}, key());
    store.set('agent-pending-request', store.seal(JSON.stringify(envelope)));
    return envelope;
  }
  let processing = null;
  function acceptResponse(envelope,fetchPart) {
    if (processing) return processing;
    processing = processResponse(envelope,fetchPart).finally(() => { processing = null; });
    return processing;
  }
  async function processResponse(envelope,fetchPart) {
    const bound = binding(), response = verified('response', envelope, bound.controllerKey);
    const pending = store.get('agent-pending-request');
    if (!pending) throw new HttpError(409, '没有待确认的通信请求');
    const sent = JSON.parse(store.unseal(pending)).value;
    if (response.nodeId !== self.id || response.controllerId !== bound.controllerId || response.sequence !== sent.sequence || !Array.isArray(response.acknowledged) || response.acknowledged.some(id => !sent.receipts.some(r => r.taskId === id))) throw new HttpError(401, '通信响应与请求不匹配');
    if(response.report?.command?.transfer){
      const full={...response,report:{...response.report}};
      await assembleConfig(store,full,bound,key,fetchPart,sent);
      envelope.value=full;
    }
    let command,unsupported=false;
    if (response.command) {
      command = verified('task', response.command, bound.controllerKey);
      if (command.nodeId !== self.id || command.controllerId !== bound.controllerId || !identifier(command.taskId) || !Number.isSafeInteger(command.expires)) throw new HttpError(401, '任务不属于此服务器');
      try{checkedOperation(command.operation, command.args);}catch{unsupported=true;}
    }
    for(const id of response.acknowledged)await onAcknowledged(id);
    let run = false;
    store.transaction(() => {
      for (const id of response.acknowledged) store.db.prepare('UPDATE next_receipts SET acknowledged=1 WHERE id=?').run(id);
      if (command) {
        const hash = digest(JSON.stringify(command));
        const previous = store.db.prepare('SELECT * FROM next_receipts WHERE id=?').get(command.taskId);
        if (previous && previous.command_hash !== hash) throw new HttpError(409, '同一任务内容不能变化');
        if (!previous) {
          store.db.prepare("INSERT INTO next_receipts VALUES(?,?,'running',NULL,0)").run(command.taskId, hash);
          run = true;
        } else store.db.prepare('UPDATE next_receipts SET acknowledged=0 WHERE id=?').run(command.taskId);
      }
      store.set('agent-sequence', response.sequence);
      store.set('agent-pending-request', null);
    });
    if (!run) return {received: true};
    if(unsupported)return finish(command.taskId,'failed','NOT_SUPPORTED','当前节点版本不支持此任务或参数，请更新节点后重试');
    if (command.expires <= store.clock()) return finish(command.taskId, 'failed', 'EXPIRED', '任务已过期，未执行变更');
    try {
      let result;
      if (command.operation === 'system.inspect') {
        const facts = await inspect();
        // Inventory is local data, not arbitrary system-command output.
        store.set('agent-inventory', {platform: facts.platform, arch: facts.arch, release: facts.release, observedAt: store.clock()});
        result = {ok: true};
      } else {
        if (!execute) return finish(command.taskId, 'failed', 'NOT_SUPPORTED', '当前版本尚未接通此项系统操作');
        result = await execute(command.operation, command.args,{taskId:command.taskId});
      }
      if (result?.ok !== true) return finish(command.taskId, 'failed', 'NOT_CONFIRMED', '未确认配置实际生效，请查看本机执行记录');
      return finish(command.taskId, 'succeeded', 'APPLIED', '执行完成并已确认',result.data);
    } catch (error) {
      // Do not copy raw command errors, tokens, paths or private keys into a receipt.
      const message=typeof error.message==='string'&&error.message.length<=180&&/[\u4e00-\u9fff]/.test(error.message)&&!/[\r\n]/.test(error.message)?error.message:'服务器执行失败，请查看本机执行记录';
      return finish(command.taskId, 'failed', 'EXECUTION_FAILED', message);
    }
  }
  return {beginEnrollment, acceptEnrollment, request, acceptResponse, nodeId: self.id};
}
