import {createBaota,createBaotaTcp} from './baota-probes.mjs';
import {createProbeRegistry, safeProbeReason} from './external-probes.mjs';
import {observeIncident} from './incidents.mjs';
import {subscriptionSettings} from './line-catalog.mjs';
import {publicProbeIPv4} from './node-health.mjs';

const HOUR = 3600000, RETRY = 300000;
export function portProbeTargets(store, info) {
  const encoded = store.get('relay-config'), config = encoded ? JSON.parse(store.unseal(encoded)) : null;
  const address = config?.publicIPv4 || info.publicIPv4;
  if (!publicProbeIPv4(address)) return [];
  const names = subscriptionSettings(store).names, result = [];
  for (const [protocol, ports] of Object.entries(config?.ports || {})) for (const [exit, port] of Object.entries(ports)) {
    const id = protocol + '.' + exit;
    if (config.enabledProtocols && !config.enabledProtocols.includes(protocol) || exit === 'att' && config.attEnabled === false) continue;
    result.push({id, name: names[id], address, port, protocol: protocol === 'hy2' ? 'udp' : 'tcp', ...(protocol === 'hy2' ? {kind: 'hy2', domain: config.domain} : {}), active: !store.get('next-service-paused') && info.listeners.some(l => l.port === port && l.protocol === (protocol === 'hy2' ? 'udp' : 'tcp')) && info.profiles?.[id]?.active === true});
  }
  for (const port of info.sshPorts || []) result.push({id: 'ssh:' + port, name: 'SSH', address, port, protocol: 'tcp', active: true});
  return result;
}
const identity = t => [t.address, t.port, t.protocol, ...(t.protocol === 'udp' ? [t.domain || ''] : [])].join(':');
export function createPortMonitor({store, request, registry = createProbeRegistry([createBaotaTcp(), createBaota()]), enabled = true, intervalMs = 60000, notify = true, maxPerTick = Infinity}) {
  const incident=(...args)=>notify?observeIncident(...args):null;
  let busy, closed = false;const abort = new AbortController();
  async function targets() { return portProbeTargets(store, await request('probe-status', {}, {timeout: 8000})); }
  async function run() {
    const list = await targets(), ids = new Set(list.map(t => t.id));let started=0;
    let states = store.get('port-monitor') || {};
    for (const id of Object.keys(states)) if (!ids.has(id)) {
      incident(store, 'port:' + id, {failed: false, recoveryType: 'monitor.closed', recoveryBody: '端口配置已更换，旧端口的检测已结束。'});delete states[id];
    }
    store.set('port-monitor', states);
    for (const target of list) {
      if (closed) return;
      const key = identity(target), now = store.clock();states = store.get('port-monitor') || {};let previous = states[target.id];
      if (previous?.target !== key) {
        incident(store, 'port:' + target.id, {failed: false, recoveryType: 'monitor.closed', recoveryBody: target.name + '端口已更换，旧端口的检测已结束。'});previous = null;
      }
      if (!target.active) {
        incident(store, 'port:' + target.id, {failed: false, recoveryType: 'monitor.closed', recoveryBody: target.name + '已停止监听，端口阻断监控已结束。'});
        states[target.id] = {...target, target: key, state: 'stopped', nextAt: now + HOUR};store.set('port-monitor', states);continue;
      }
      if (previous && ['stopped','unsupported'].includes(previous.state)) previous = null;
      if (previous && ['ping.pe','boce.ipip.net'].includes(previous.provider)) previous = {...previous,nextAt:0,rounds:0};
      if (previous?.lastResult==='unavailable') previous={...previous,nextAt:Math.min(previous.nextAt,previous.at+RETRY)};
      if (previous && now < previous.nextAt) continue;
      if (!registry.capabilities().some(p => p.protocols.includes(target.protocol))) {
        states[target.id] = {...target, target: key, state: 'unsupported', at: now, nextAt: now + HOUR};store.set('port-monitor', states);continue;
      }
      if(started>=maxPerTick)continue;started++;
      const result = await registry.probe(target, {signal: abort.signal});
      if (closed) return;
      // Configuration or manual stop may have changed while the website was running.
      const latest = (await targets()).find(t => t.id === target.id);
      if (!latest?.active || identity(latest) !== key) continue;
      states = store.get('port-monitor') || {};
      const rounds = result.state === 'suspect' ? (previous?.rounds || 0) + 1 : 0;
      const alerted = result.state === 'suspect' && rounds >= 3 || previous?.state === 'blocked' && result.state !== 'normal';
      const state = result.state === 'normal' ? 'normal' : alerted ? 'blocked' : result.state === 'suspect' ? 'checking' : 'unavailable';
      const record = {...latest, target: key, state, rounds, at: store.clock(), provider: result.provider || null, evidence: result.evidence || null, certificateWarnings: result.certificateWarnings || 0, nextAt: store.clock() + (result.state==='unavailable'||rounds > 0 && rounds < 3 ? RETRY : HOUR), lastResult: result.state, reason: safeProbeReason(result.reason)};
      record.checks=result.checks||[];states[target.id] = record;store.set('port-monitor', states);
      if (state === 'blocked' && result.state === 'suspect') incident(store, 'port:' + target.id, {failed: true, type: 'port.blocked', line: latest.name, port: latest.port, body: latest.name + '，端口号' + latest.port + '，连续三轮检测海外可达、大陆节点均不可达，疑似被阻断，请立即查看。'});
      else if (state === 'normal') incident(store, 'port:' + target.id, {failed: false, line: latest.name, port: latest.port, recoveryBody: latest.name + '，端口号' + latest.port + '，大陆节点已恢复可达，本次端口阻断警报已解除。'});
    }
    store.set('port-monitor-health', {at: store.clock(), ok: true});
  }
  function tick() { if (closed || !enabled || !request) return Promise.resolve();if (!busy) busy = run().catch(() => {store.set('port-monitor-health', {at: store.clock(), ok: false});}).finally(() => {busy = null;});return busy; }
  const timer = enabled && request ? setInterval(tick, intervalMs) : null;timer?.unref();
  if (enabled) void tick();
  return {tick, async close() { closed = true;abort.abort();clearInterval(timer);await busy; }};
}
