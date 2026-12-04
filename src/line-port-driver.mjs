import {randomInt} from 'node:crypto';
import {readFile, unlink} from 'node:fs/promises';
import {join} from 'node:path';
import {checkedPortChange} from './port-transaction.mjs';
import {probeBindings} from './bindings.mjs';
import {readFuse, tripped} from './safety-fuses.mjs';

// Runs inside the serialized privileged agent. Only fixed system operations are supplied.
export function createLinePortDriver({directory, coreDirectory, state, save, atomicWrite, call, runner, unitFor, firewall, guard, inspect, status, validate, verifyListener = async () => true, bind = probeBindings}) {
  const path = join(directory, 'port-change.json');
  const load = async () => {try {return JSON.parse(await readFile(path, 'utf8'));} catch (e) {if (e.code === 'ENOENT') return null;throw e;}};
  const saveJob = job => atomicWrite(path, JSON.stringify(job));
  const transport = stream => stream.startsWith('hy2') ? 'udp' : 'tcp';
  const tokens = stream => Object.fromEntries(['automation', 'network', 'emergency', stream].map(k => [k, readFuse(directory, k)]));
  const allowed = job => Object.entries(job.tokens).every(([k, v]) => readFuse(directory, k) === v) && !tripped(directory, 'emergency');
  async function available(stream, port) {
    unitFor(stream);const current = await state(), info = await inspect();
    const used = new Set([...Object.values(current.relay?.ports || {}).flatMap(Object.values), ...Object.values(current.relay?.stats || {}).map(s => s.port), current.relay?.authServices?.port, current.network?.listenPort, ...(info.panelPorts || []), info.panelPort, 22, 80, 443, 18444, 18445]);
    if (used.has(port)) throw new Error('候选端口与现有服务冲突，请重新随机');
    // Reserve a number free for both transports, not just the selected service.
    await bind([{port, protocol: 'tcp'}, {port, protocol: 'udp'}]);
  }
  async function plan(stream) {
    unitFor(stream);if (await load()) throw new Error('上一项端口同步尚未完成');
    if (!(await state()).relay) throw new Error('线路尚未配置');
    for (let i = 0; i < 48; i++) {const port = randomInt(1025, 65530);try {await available(stream, port);return {port};} catch {}}
    throw new Error('没有找到可用端口，请检查服务占用后重试');
  }
  async function replace(job, port, rollback = false) {
    const current = await state(), [protocol, exit] = job.stream.split('.');
    if (!current.relay) throw new Error('线路配置已不存在');
    const relay = validate({...current.relay, ports: {...current.relay.ports, [protocol]: {...current.relay.ports[protocol], [exit]: port}}});
    const file = join(directory, job.stream + '.json'), config = JSON.parse(await readFile(file, 'utf8'));
    if (protocol === 'hy2') config.listen = '0.0.0.0:' + port;
    else {const inbound = config.inbounds.find(i => i.tag === 'proxy' && i.protocol === 'vmess');if (!inbound) throw new Error('线路配置不完整');inbound.port = port;}
    const staged = file + '.port-next.json';await atomicWrite(staged, JSON.stringify(config));
    if (protocol === 'vmess') try {await runner(join(coreDirectory, 'xray'), ['run', '-test', '-config', staged], {timeout: 15000, windowsHide: true});}catch(error){await unlink(staged).catch(()=>{});error.operation='xray.port-validate';throw error;}
    if (!rollback && !allowed(job)) throw new Error('已收到新的停止操作，端口修改已取消');
    await call('systemctl', ['stop', unitFor(job.stream)]);
    // Apply fail-closed rules before making the new public listener accessible.
    await guard(relay);
    const latest = await state();await save({...latest, relay});
    await atomicWrite(file, JSON.stringify(config));await unlink(staged).catch(() => {});
    await firewall.removeOwned([job.tag]);
    if (job.running && latest.desired?.[job.stream] && !latest.emergencyStop && allowed(job)) {
      await firewall.allowPort(port, transport(job.stream), job.tag);
      // Recheck after firewall work: an urgent manual stop can run concurrently.
      if (allowed(job)) await call('systemctl', ['start', unitFor(job.stream)]);
      else await call('systemctl', ['stop', unitFor(job.stream)]);
      if (allowed(job) && !(await status(job.stream)).active) throw new Error('更换端口后线路未正常启动');
      if (allowed(job) && !await verifyListener(job.stream, port)) throw new Error('更换端口后未确认对应线路监听，请检查日志');
    }
  }
  async function action(input) {
    const change = checkedPortChange(input);unitFor(change.stream);let job = await load();
    if (job && job.id !== change.id) throw new Error('上一项端口同步尚未完成');
    if (job && ['stream', 'oldPort', 'port'].some(k => job[k] !== change[k])) throw new Error('端口事务内容不一致');
    if (change.phase === 'prepare') {
      if (job) return {id: job.id, state: job.state};
      const current = await state(), [protocol, exit] = change.stream.split('.');
      if (current.relay?.ports[protocol][exit] !== change.oldPort) throw new Error('当前线路端口已变化，请刷新');
      await available(change.stream, change.port);
      job = {...change, state: 'prepared', tokens: tokens(change.stream), running: (await status(change.stream)).active, tag: unitFor(change.stream).replace(/\.service$/, '')};
      await saveJob(job);return {id: job.id, state: job.state};
    }
    if (!job) {if (change.phase === 'abort' || change.phase === 'finalize') return {id: change.id, state: change.phase === 'abort' ? 'aborted' : 'finalized'};throw new Error('端口同步尚未准备');}
    if (change.phase === 'commit') {
      if (job.state === 'committed') return {id: job.id, state: job.state};
      await available(change.stream, change.port);
      job.state = 'applying';await saveJob(job);
      await replace(job, job.port);job.state = 'committed';await saveJob(job);
    } else if (change.phase === 'abort') {
      if (job.state !== 'prepared') await replace(job, job.oldPort, true);
      await unlink(path);return {id: job.id, state: 'aborted'};
    } else {if (job.state !== 'committed') throw new Error('本机端口尚未同步');await unlink(path);return {id: job.id, state: 'finalized'};}
    return {id: job.id, state: job.state};
  }
  return {plan, action, pending: load};
}
