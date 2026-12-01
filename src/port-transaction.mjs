import {HttpError} from './validation.mjs';
import {lineIds} from './line-permissions.mjs';

export function checkedPortChange(value) {
  if (!value || !/^[a-f0-9-]{36}$/.test(value.id || '') || !lineIds.includes(value.stream) || !['prepare', 'commit', 'abort', 'finalize'].includes(value.phase) || !Number.isInteger(value.oldPort) || value.oldPort < 1 || value.oldPort > 65535 || !Number.isInteger(value.port) || value.port <= 1024 || value.port >= 65530 || value.oldPort === value.port) throw new HttpError(400, '端口同步参数不正确');
  return {id: value.id, stream: value.stream, oldPort: value.oldPort, port: value.port, phase: value.phase};
}

// Receipts make retries safe after a lost response. Terminal receipts cannot be reopened.
export function receivePortChange(store, owner, input, {getPort, setPort}) {
  const change = checkedPortChange(input), key = 'port-receipt:' + owner;
  return store.transaction(() => {
    const old = store.get(key);
    if (old?.id === change.id && (old.stream !== change.stream || old.oldPort !== change.oldPort || old.port !== change.port)) throw new HttpError(409, '同一端口事务内容不一致');
    if (old?.id !== change.id && old && !['aborted', 'finalized'].includes(old.state)) throw new HttpError(409, '上一项端口同步尚未完成');
    if (old?.id === change.id && ['aborted', 'finalized'].includes(old.state)) {
      if (change.phase === 'abort' && old.state === 'aborted' || change.phase === 'finalize' && old.state === 'finalized') return {id: change.id, state: old.state};
      throw new HttpError(409, '该端口事务已结束');
    }
    let state = old?.id === change.id ? old.state : null;
    if (change.phase === 'prepare') {
      if (!state && getPort(change.stream) !== change.oldPort) throw new HttpError(409, '远端线路端口已变化，请刷新后重试');
      state ||= 'prepared';
    } else if (change.phase === 'abort') {
      if (state === 'committed') setPort(change.stream, change.oldPort);
      state = 'aborted';
    } else {
      if (!state) throw new HttpError(409, '请先准备端口同步');
      if (change.phase === 'commit') { setPort(change.stream, change.port);state = 'committed'; }
      else { if (state !== 'committed') throw new HttpError(409, '端口尚未同步');state = 'finalized'; }
    }
    store.set(key, {...change, state, at: store.clock()});
    return {id: change.id, state};
  });
}

export function reportedPort(store, owner, stream, incoming) {
  const receipt = store.get('port-receipt:' + owner);
  if (receipt?.stream !== stream) return incoming;
  // A delayed, already queued usage report must not restore an old subscription port.
  return ['committed', 'finalized'].includes(receipt.state) ? receipt.port : receipt.state === 'aborted' ? receipt.oldPort : incoming;
}
