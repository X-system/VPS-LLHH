import {setTimeout as sleep} from 'node:timers/promises';
import {publicProbeIPv4} from './node-health.mjs';

const probeReasons=new Set(['检测网站限流，稍后重试','检测网站拒绝自动请求，需要人工检查','检测服务暂不可用','检测网站要求人工验证，未取得检测结果','检测网站页面格式已变化','检测目标不匹配','检测任务凭据不正确','检测节点不足','检测结果不完整','检测任务未启动','检测响应过大','检测网站重定向不受支持','完整任务缺少足够的大陆地区、运营商或海外可达节点','检测任务超时或已取消，未取得完整结果','检测网站连接或响应失败，未取得完整结果','检测服务未在规定时间内返回完整结果']);
export function safeProbeReason(reason){return probeReasons.has(reason)?reason:null;}
for(const reason of ['IPIP浏览器检测组件未就绪','IPIP检测通道忙碌，稍后重试','IPIP检测通道未取得有效结果'])probeReasons.add(reason);

// Adapters return observations, never a verdict about the server itself.
// UDP adapters must verify an actual protocol response, not merely send a datagram.
export function createProbeRegistry(adapters = []) {
  const providers = new Map(adapters.map(adapter => [adapter.id, adapter]));
  return {
    capabilities: () => [...providers.values()].map(({id, protocols}) => ({id, protocols})),
    async probe(target, options = {}) {
      if (!publicProbeIPv4(target.address) || !Number.isInteger(target.port) || target.port < 1 || target.port > 65535) throw new Error('检测目标不正确');
      const adapters = [...providers.values()].filter(p => p.protocols.includes(target.protocol) && (!p.supports || p.supports(target)));
      if (!adapters.length) return {state: 'unsupported', reason: '尚未接入此协议的检测服务'};
      let result, suspect;
      const checks = [];
      for (const adapter of adapters) {
        if (options.signal?.aborted) return {state:'unavailable', reason:'检测任务超时或已取消，未取得完整结果', checks};
        try {result = {...await adapter.probe(target, options), provider:adapter.id};}
        catch {result = {state:'unavailable', provider:adapter.id, reason:'检测服务暂不可用'};}
        if (!['normal','suspect','unavailable','unsupported'].includes(result.state)) {
          result = {state:'unavailable', provider:adapter.id, reason:'检测结果不完整'};
        }
        checks.push({provider:adapter.id, state:result.state, reason:safeProbeReason(result.reason)});
        // A verified mainland connection disproves broad blocking in this round.
        // A site's outage cannot erase valid evidence from another provider.
        if (result.state === 'normal') return {...result, checks};
        if (result.state === 'suspect') suspect ||= result;
      }
      return {...(suspect || result), checks};
    }
  };
}

export function classifyTcpResults(samples) {
  const cn = samples.filter(s => s.country === 'CN');
  const foreign = samples.filter(s => s.country !== 'CN' && !['HK', 'MO', 'TW'].includes(s.country));
  const regions = new Set(cn.map(s => s.location));
  const networks = new Set(cn.map(s => s.network));
  if (cn.length < 3 || regions.size < 3 || networks.size < 2) return 'unavailable';
  // One reachable mainland node disproves a broad mainland block in this round.
  if (cn.some(s => s.ok)) return 'normal';
  return foreign.filter(s => s.ok).length >= 3 ? 'suspect' : 'unavailable';
}

export function parsePingPePage(html, query) {
  const read = name => {
    const value = new RegExp('var\\s+' + name + '\\s*=\\s*("[^"\\r\\n]*")\\s*;').exec(html)?.[1];
    if (!value) throw new Error('检测网站页面格式已变化');
    return JSON.parse(value);
  };
  if (read('taskStartQuery') !== query) throw new Error('检测目标不匹配');
  const token = read('taskStartToken');
  if (token.length > 4096 || /[\r\n]/.test(token)) throw new Error('检测任务凭据不正确');
  const nodes = new Map();
  for (const row of html.matchAll(/<tr\b[^>]*>/g)) {
    const attr = name => new RegExp(name + '=([\'"])(.*?)\\1').exec(row[0])?.[2];
    const id = attr('data-pinger-id'), location = attr('data-location'), network = attr('data-provider');
    if (/^[A-Z0-9_]+$/.test(id || '') && location && network) nodes.set(id, {country: id.split('_')[0], location, network});
  }
  if (nodes.size < 6) throw new Error('检测节点不足');
  return {token, nodes};
}

export function createPingPe({fetchImpl = fetch, clock = Date.now, delay = sleep, timeoutMs = 60000} = {}) {
  let backoffUntil = 0;
  return {id: 'ping.pe', protocols: ['tcp'], async probe(target, {signal} = {}) {
    if (clock() < backoffUntil) return {state: 'unavailable', reason: '检测网站限流，稍后重试'};
    try {
    const scope = AbortSignal.any([AbortSignal.timeout(timeoutMs), ...(signal ? [signal] : [])]);
    let cookie = '';
    const request = async (path, options = {}, redirects = 0) => {
      const response = await fetchImpl('https://tcp.ping.pe' + path, {...options, redirect: 'manual', signal: scope,
        headers: {'User-Agent': 'LLHH-PortMonitor/1.0', ...(cookie ? {Cookie: cookie} : {}), ...options.headers}});
      if ([301, 302, 303, 307, 308].includes(response.status)) {
        const next = new URL(response.headers.get('location'), 'https://tcp.ping.pe' + path);
        await response.body?.cancel();
        if (redirects >= 3 || options.method && options.method !== 'GET' || next.origin !== 'https://tcp.ping.pe' || next.username || next.password) throw new Error('检测网站重定向不受支持');
        return request(next.pathname + next.search, options, redirects + 1);
      }
      if (response.status === 429) {
        const seconds = Number(response.headers.get('retry-after'));
        backoffUntil = clock() + Math.max(3600000, Number.isFinite(seconds) ? seconds * 1000 : 0);
      }
      if (response.status === 429) throw new Error('检测网站限流，稍后重试');
      if ([401,403].includes(response.status)) {backoffUntil=clock()+3600000;throw new Error('检测网站拒绝自动请求，需要人工检查');}
      if (!response.ok) throw new Error('检测服务暂不可用');
      // Bound decompressed response size as well as transport time.
      const reader = response.body.getReader();let bytes = 0, parts = [];
      for (;;) { const {done, value} = await reader.read();if (done) break;bytes += value.length;if (bytes > 2 * 1024 * 1024) { await reader.cancel();throw new Error('检测响应过大'); }parts.push(Buffer.from(value)); }
      return Buffer.concat(parts).toString('utf8');
    };
    const query = target.address + ':' + target.port, path = '/' + query;
    let html = await request(path);
    const challenge = /document\.cookie\s*=\s*"antiflood=([a-f0-9]{32});/.exec(html);
    if (challenge) { cookie = 'antiflood=' + challenge[1];html = await request(path + '?browsercheck=ok'); }
    if (/captcha|cf-chl-|verify you are human/i.test(html)) throw new Error('检测网站要求人工验证，未取得检测结果');
    const {token, nodes} = parsePingPePage(html, query);
    const started = clock();
    const start = JSON.parse(await request('/ajax_startTask_v1.php', {method: 'POST', headers: {'Content-Type': 'application/x-www-form-urlencoded', 'X-Requested-With': 'XMLHttpRequest', Origin: 'https://tcp.ping.pe', Referer: 'https://tcp.ping.pe' + path}, body: new URLSearchParams({query, start_token: token}).toString()}));
    const id = String(start?.data?.stream_id || '');
    if (!start.ok || !/^[A-Za-z0-9_-]{1,256}$/.test(id)) throw new Error('检测任务未启动');
    const samples = new Map(), interval = Math.max(2000, Math.min(5000, Number(start.data.interval_s) * 1000 || 3000));
    try {
      for (let poll = 0; poll < 24; poll++) {
        await delay(interval, undefined, {signal: scope});
        const result = JSON.parse(await request('/ajax_getPingResults_v2.php?type=tcp&totalPolls=' + poll + '&stream_id=' + id));
        const rawOutstanding=result.state?.outstandingNodeCount;
        const outstanding=typeof rawOutstanding==='string'&&/^\d{1,6}$/.test(rawOutstanding)?Number(rawOutstanding):rawOutstanding;
        if (!Array.isArray(result.data) || !Number.isInteger(outstanding)||outstanding<0) throw new Error('检测结果不完整');
        for (const item of result.data) {
          const node = nodes.get(item.node_id), at = Number(item.timestamp_ms), value = Number(item.result);
          if (!node || item.result === null || item.result === '' || !Number.isFinite(at) || at < started - 30000 || at > clock() + 30000 || !Number.isFinite(value) || value < 0) continue;
          samples.set(item.node_id, {...node, ok: value !== 1});
        }
        if (outstanding === 0) {
          // Incomplete/stale jobs cannot be used to accuse a port of being blocked.
          if (samples.size < nodes.size * .8 || [...nodes.entries()].some(([id, node]) => node.country === 'CN' && !samples.has(id))) throw new Error('检测结果不完整');
          const values = [...samples.values()];
          const state=classifyTcpResults(values);
          return {state, ...(state==='unavailable'?{reason:'完整任务缺少足够的大陆地区、运营商或海外可达节点'}:{}), sampledAt: clock(), mainland: values.filter(s => s.country === 'CN').length, overseas: values.filter(s => s.country !== 'CN' && !['HK','MO','TW'].includes(s.country)&&s.ok).length};
        }
      }
      return {state: 'unavailable', reason: '检测服务未在规定时间内返回完整结果'};
    } finally {
      // Stop only this job; never interact with another user's tests.
      await request('/ajax_stopTask.php?stream_id=' + id).catch(() => {});
    }
    } catch(error) {

      return {state:'unavailable',reason:probeReasons.has(error.message)?error.message:error.name==='TimeoutError'||error.name==='AbortError'?'检测任务超时或已取消，未取得完整结果':'检测网站连接或响应失败，未取得完整结果'};
    }
  }};
}
