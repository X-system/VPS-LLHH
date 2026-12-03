import {randomUUID} from 'node:crypto';
import {HttpError} from './validation.mjs';
import {readSecret} from './deployment.mjs';
import {pairingRequest} from './pairing-transport.mjs';
import {controllerRequest, controllerReportPath} from '../apps/controller/src/transport.mjs';
import {lineIds} from './line-permissions.mjs';
import {retryAgentBusy} from './agent-client.mjs';

export function createPortChanges({store, request, controllerNode, nodeTransport = controllerRequest, attTransport = pairingRequest, allowLocal = false}) {
  let busy;
  const load = () => readSecret(store, 'port-change-job');
  const save = job => store.set('port-change-job', store.seal(JSON.stringify(job)));
  const view = () => {const job = load();return job ? {id: job.id, stream: job.stream, oldPort: job.oldPort, port: job.port, state: job.state, message: job.message, at: job.at} : null;};
  const local = data => retryAgentBusy(() => request('line-port-change', data));
  async function remote(peer, data) {
    const result = peer.kind === 'controller' ? await nodeTransport(peer.target, {action: 'port-change', nodeId: store.get('identity'), ...data}, {allowLocal, path: controllerReportPath}) : await attTransport(peer.target, {action: 'port-change', ...data}, {allowLocal});
    const expected = {prepare: ['prepared', 'committed'], commit: ['committed'], abort: ['aborted'], finalize: ['finalized']}[data.phase];
    if (result?.id !== data.id || !expected.includes(result.state)) throw new Error('对端尚未确认端口同步');
  }
  async function recover() {
    const job = load();if (!job || ['complete', 'failed'].includes(job.state)) return;
    const data = {id: job.id, stream: job.stream, oldPort: job.oldPort, port: job.port};
    // The durable decision is written before finalization. Crashes before it roll back.
    if (job.decision === 'commit') {
      try {
        for (const peer of job.peers) await remote(peer, {...data, phase: 'finalize'});
        await local({...data, phase: 'finalize'});
        job.state = 'complete';job.message = '同步完成，请让客户端更新订阅';
        store.audit('线路端口同步完成', {stream: job.stream, oldPort: job.oldPort, port: job.port});
      } catch {job.state = 'syncing';job.message = '端口已生效，正在确认同步结果，请稍候';}
    } else {
      let ok = true;
      try {await local({...data, phase: 'abort'});} catch {ok = false;}
      for (const peer of job.peers) try {await remote(peer, {...data, phase: 'abort'});} catch {ok = false;}
      job.state = ok ? 'failed' : 'rolling-back';job.message = ok ? '同步失败，已保留原端口' : '同步失败，正在恢复原配置，请勿重复修改';
    }
    job.at = store.clock();save(job);
  }
  async function run(job) {
    const data = {id: job.id, stream: job.stream, oldPort: job.oldPort, port: job.port};
    try {
      // Drain previously queued snapshots before changing subscription addresses.
      if (job.peers.some(p => p.kind === 'controller')) {
        await controllerNode.sync();
        if (!store.get('controller-sync-health')?.ok || store.get('controller-outbox')) throw new Error('总控尚未确认当前配置');
      }
      await local({...data, phase: 'prepare'});
      for (const peer of job.peers) await remote(peer, {...data, phase: 'prepare'});
      await local({...data, phase: 'commit'});
      for (const peer of job.peers) await remote(peer, {...data, phase: 'commit'});
      store.transaction(() => {
        const config = readSecret(store, 'relay-config');
        const [protocol, exit] = job.stream.split('.');
        if (!config || config.ports[protocol][exit] !== job.oldPort) throw new Error('线路配置已变化');
        config.ports[protocol][exit] = job.port;
        job.decision = 'commit';save(job);
        store.set('relay-config', store.seal(JSON.stringify(config)));
        const applied = store.get('access-applied') || {};delete applied[job.stream];store.set('access-applied', applied);
      });
    } catch {job.decision = 'abort';save(job);}
    await recover();
  }
  function launch(task) {busy = task().finally(() => {busy = null;});return busy;}
  function start(input) {
    if (!request || store.get('settings').role !== 'relay') throw new HttpError(409, '请在已配置的中转端修改线路端口');
    if (busy || load() && !['complete', 'failed'].includes(load().state)) throw new HttpError(409, '上一项端口同步尚未完成');
    if (!lineIds.includes(input?.stream) || !Number.isInteger(input.port) || input.port <= 1024 || input.port >= 65530) throw new HttpError(400, '请选择有效的候选端口');
    const config = readSecret(store, 'relay-config'), [protocol, exit] = input.stream.split('.');
    if (!config) throw new HttpError(409, '线路尚未配置');
    const b = store.get('controller-binding'), network = readSecret(store, 'network-config');
    if (b && (!b.confirmed || b.detaching)) throw new HttpError(409, '请先完成或取消待确认总控接入，再修改端口');
    const peers = [];
    if (b) peers.push({kind: 'controller', target: JSON.parse(store.unseal(b.reportTarget))});
    if (exit === 'att') {
      const paired = (readSecret(store, 'notification-peers') || []).filter(p => network?.peers.some(n => n.publicKey === p.publicKey));
      if (!paired.length) throw new HttpError(409, 'ATT尚未建立可用的管理通信，请先完成对接');
      peers.push(...paired.map(p => ({kind: 'att', target: p.target})));
    }
    const job = {id: randomUUID(), stream: input.stream, oldPort: config.ports[protocol][exit], port: input.port, state: 'syncing', message: '同步配置中', peers, at: store.clock()};
    if (job.oldPort === job.port) throw new HttpError(400, '新端口不能与当前端口相同');
    save(job);void launch(() => run(job));return view();
  }
  return {view, start, tick: () => busy || launch(recover), async close() {await busy;}};
}
