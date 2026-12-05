import {randomUUID} from 'node:crypto';
import {isIP} from 'node:net';
import {publicProbeIPv4} from './node-health.mjs';
import {classifyTcpResults} from './external-probes.mjs';

const ORIGIN = 'https://t.bt.cn', AGENT = 'LLHH-PortMonitor/1.0';
const runId = value => typeof value === 'string' && /^v2-[a-f0-9-]{36}$/.test(value);
const domainName = value => typeof value === 'string' && value.length <= 253 && !isIP(value) && value.split('.').length >= 2 && value.split('.').every(label => /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/.test(label));
export function baotaTarget(target) {
  if (target.kind !== 'hy2' || target.protocol !== 'udp' || !publicProbeIPv4(target.address) || !Number.isInteger(target.port) || target.port < 1 || target.port > 65535 || !domainName(target.domain)) throw new Error('Hy2检测目标不完整');
  return `https://${target.domain}:${target.port}/`;
}

function observation(node, target, started, now) {
  if (!node || !Number.isInteger(node.slot_no) || !Number.isInteger(node.completed_at) || node.completed_at * 1000 < started - 30000 || node.completed_at * 1000 > now + 30000) return null;
  const location = node.location, network = node.network;
  if (!/^[A-Z]{2}$/.test(location?.country_code || '') || !location.region_name || !network?.isp_code) return null;
  let country = location.country_code;
  if (country === 'CN' && /香港|澳门|澳門|台湾|臺灣|^CN:(?:HK|MO|TW)$/.test((location.region_code || '') + ' ' + location.region_name)) country = 'HK';
  const sample = {country, location: location.region_code || location.region_name, network: network.isp_code, ok: false, certificateWarning: false};
  if (node.status === 'succeeded' && /^HTTP\/3(?:\.0)?$/.test(node.http?.http_version || '') && node.response_ip === target.address) return {...sample, ok: true};
  if (node.status === 'failed' && ['HTTP_BODY_READ_TIMEOUT', 'HTTP_BODY_READ_FAILED'].includes(node.error?.code) && /\bH3_[A-Z_]+\b/.test(node.error.message_v1 || '') && node.response_ip === target.address && Number.isFinite(node.timings_us?.first_byte) && node.timings_us.first_byte > 0) return {...sample, ok: true};
  // A certificate error counts only when the QUIC crypto handshake actually returned.
  // A generic TLS error could come from a TCP fallback and is not UDP evidence.
  if (node.status === 'failed' && node.error?.code === 'HTTP_TLS_CERT_UNTRUSTED' && /CRYPTO_ERROR\s+0x[0-9a-f]+/i.test(node.error.message_v1 || '') && String(node.error.message_v1).includes(baotaTarget(target))) return {...sample, ok: true, certificateWarning: true};
  if (node.status === 'failed' && ['HTTP_TIMEOUT', 'HTTP_CONNECT_TIMEOUT', 'HTTP_QUIC_HANDSHAKE_TIMEOUT'].includes(node.error?.code)) return sample;
  return null;
}

export function baotaResult(run, target, {started, now = Date.now()} = {}) {
  baotaTarget(target);
  const progress = run?.progress;
  if (run?.probe_type !== 1 || run.status !== 'final' || !Array.isArray(run.nodes) || run.nodes.length < 6 || run.nodes.length > 1500 || progress?.pending !== 0 || progress.selected !== run.nodes.length || progress.completed + progress.failed !== progress.selected) return {state: 'unavailable', reason: '检测结果不完整'};
  const seen = new Set(), samples = [];let unknownMainland = 0, foreignExpected = 0;
  for (const node of run.nodes) {
    if (seen.has(node.slot_no)) return {state: 'unavailable', reason: '检测节点重复'};seen.add(node.slot_no);
    const sample = observation(node, target, started, now);
    if (sample) samples.push(sample);
    else if (node.location?.country_code === 'CN') unknownMainland++;
    if (!['CN', 'HK', 'MO', 'TW'].includes(node.location?.country_code)) foreignExpected++;
  }
  const foreign = samples.filter(s => !['CN', 'HK', 'MO', 'TW'].includes(s.country));
  const mainland = samples.filter(s => s.country === 'CN');
  const summary = {sampledAt: now, mainland: mainland.length, overseas: foreign.filter(s => s.ok).length, certificateWarnings: samples.filter(s => s.certificateWarning).length, evidence: 'quic'};
  // Valid mainland replies disprove a broad mainland block even when some overseas
  // probes have unrelated routing failures. Require diverse mainland observations.
  if (mainland.length >= 3 && new Set(mainland.map(s => s.location)).size >= 3 && new Set(mainland.map(s => s.network)).size >= 2 && mainland.some(s => s.ok)) return {state: 'normal', ...summary};
  if (samples.length < run.nodes.length * .8 || foreign.length < foreignExpected * .8 || foreign.filter(s => s.ok).length < foreign.length * .8) return {state: 'unavailable', reason: '检测节点结果不足或海外通信异常'};
  const state = classifyTcpResults(samples);
  if (state === 'suspect' && unknownMainland) return {state: 'unavailable', reason: '大陆检测节点缺少有效结果'};
  return {state, ...summary};
}

export function mergeBaotaFrame(previous, message, id, probeType=1) {
  if (message.type === 'pong') return previous;
  if (message.type === 'error') throw new Error('检测网站未能完成任务');
  let next;
  if (['run_snapshot', 'probe_result', 'run_final'].includes(message.type)) next = message.public_run;
  else if (message.type === 'probe_delta') {
    if (!previous || message.run_meta?.run_id !== id || !Number.isInteger(message.run_meta.stream_version)) throw new Error('检测增量结果不完整');
    if (message.run_meta.stream_version <= previous.stream_version) return previous;
    if (!Array.isArray(message.node_updates)) throw new Error('检测增量格式已变化');
    const nodes = new Map(previous.nodes.map(n => [n.slot_no, n]));
    for (const node of message.node_updates) {if (!Number.isInteger(node?.slot_no) || node.slot_no < 1 || node.slot_no > 1500) throw new Error('检测节点编号错误');nodes.set(node.slot_no, {...nodes.get(node.slot_no), ...node});}
    next = {...previous, ...message.run_meta, nodes: [...nodes.values()]};
  } else return previous;
  if (!next || next.run_id !== id || next.probe_type !== probeType || !Number.isInteger(next.stream_version) || !Array.isArray(next.nodes) || next.nodes.length > 1500) throw new Error('检测任务身份或格式不正确');
  if (previous && next.stream_version < previous.stream_version) return previous;
  return next;
}

export function createBaota({fetchImpl = fetch, socketFactory = (url, options) => new WebSocket(url, options), clock = Date.now, timeoutMs = 90000, protocol='udp'} = {}) {
  const tcp=protocol==='tcp';if(!['tcp','udp'].includes(protocol))throw new Error('不支持的检测协议');
  let backoffUntil = 0, backoffReason = '检测网站限流，稍后再试';
  return {id: tcp?'baota-tcp':'baota-http3', protocols: [protocol], supports: target => tcp?target.protocol==='tcp':target.kind === 'hy2', async probe(target, {signal} = {}) {
    if(tcp&&(!publicProbeIPv4(target.address)||!Number.isInteger(target.port)||target.port<1||target.port>65535))throw new Error('TCP检测目标不正确');
    const url = tcp?null:baotaTarget(target);
    if (clock() < backoffUntil) return {state: 'unavailable', reason: backoffReason};
    const scope = AbortSignal.any([AbortSignal.timeout(timeoutMs), ...(signal ? [signal] : [])]);
    // This is the website's anonymous task flow. Never send panel/session/proxy credentials.
    const response = await fetchImpl(ORIGIN + '/api/v2/probe-runs', {method: 'POST', redirect: 'error', signal: scope,
      headers: {'Content-Type': 'application/json', Origin: ORIGIN, Referer: ORIGIN + '/', 'User-Agent': AGENT, 'X-Idempotency-Key': randomUUID()},
      body: JSON.stringify(tcp?{probe_type:2,target:{host:target.address,port:target.port},probe_config:{timeout_ms:10000,node_types:['all'],ip_family:'ipv4'}}:{probe_type: 1, target: {url}, probe_config: {timeout_ms: 10000, node_types: ['all'], ip_family: 'ipv4', follow_redirect: false, max_redirects: 0, http_version: 'http3', force_resolve: target.address, method: 'GET'}})});
    if ([401, 403, 428, 429, 503].includes(response.status)) {
      const retry = response.headers.get('retry-after'), seconds = Number(retry), date = Date.parse(retry || '');
      backoffUntil = Math.max(clock() + 3600000, Number.isFinite(seconds) ? clock() + seconds * 1000 : Number.isFinite(date) ? date : 0);
      backoffReason=response.status===428?'检测网站要求人工验证，未取得检测结果':response.status===429?'检测网站限流，稍后再试':[401,403].includes(response.status)?'检测网站拒绝自动请求，需要人工检查':'检测服务暂不可用';
    }
    if (!response.ok) {await response.body?.cancel();throw new Error([401,403,428,429,503].includes(response.status)?backoffReason:'检测服务暂不可用');}
    const reader = response.body.getReader(), parts = [];let size = 0;
    for (;;) {const {done, value} = await reader.read();if (done) break;size += value.length;if (size > 65536) {await reader.cancel();throw new Error('检测任务响应过大');}parts.push(Buffer.from(value));}
    const start = JSON.parse(Buffer.concat(parts).toString('utf8'));
    if (!runId(start.run_id) || start.wss_url !== '/probe-runs/' + start.run_id + '/ws' || !/^[A-Za-z0-9_-]{32,256}$/.test(start.ticket || '') || !Number.isInteger(start.created_at) || Math.abs(start.created_at * 1000 - clock()) > 30000) throw new Error('检测任务未通过校验');
    if (scope.aborted) throw new Error('检测已取消');
    return new Promise((resolve, reject) => {
      let socket, settled = false, heartbeat, bytes = 0, frames = 0, run = null;
      const finish = (error, result) => {
        if (settled) return;settled = true;clearInterval(heartbeat);scope.removeEventListener('abort', abort);
        try {socket?.close();} catch {}
        if (error) reject(error);else resolve(result);
      };
      const abort = () => finish(new Error('检测超时或已取消'));
      scope.addEventListener('abort', abort, {once: true});
      try {
        socket = socketFactory('wss://t.bt.cn' + start.wss_url + '?ticket=' + encodeURIComponent(start.ticket), {headers: {Origin: ORIGIN, 'User-Agent': AGENT}});
        socket.addEventListener('open', () => {
          if (settled) {socket.close();return;}
          heartbeat = setInterval(() => {try {if (socket.readyState === 1) socket.send('{"type":"ping"}');} catch {finish(new Error('检测连接中断'));}}, 15000);heartbeat.unref?.();
        });
        socket.addEventListener('message', event => {
          if (settled) return;
          try {
            if (typeof event.data !== 'string' || event.data.length > 2 * 1024 * 1024) throw new Error('检测消息格式不正确');
            bytes += Buffer.byteLength(event.data);if (++frames > 2500 || bytes > 32 * 1024 * 1024) throw new Error('检测消息过多');
            run = mergeBaotaFrame(run, JSON.parse(event.data), start.run_id,tcp?2:1);
            if (run?.status === 'final') finish(null, (tcp?baotaTcpResult:baotaResult)(run, target, {started: start.created_at * 1000, now: clock()}));
            else if (['error', 'expired'].includes(run?.status)) finish(new Error('检测任务未完成'));
          } catch (error) {finish(error);}
        });
        socket.addEventListener('error', () => finish(new Error('检测连接失败')));
        socket.addEventListener('close', () => {if (!settled) finish(new Error('检测连接提前结束'));});
        if (scope.aborted) abort();
      } catch (error) {finish(error);}
    });
  }};
}

export const createBaotaTcp=options=>createBaota({...options,protocol:'tcp'});
export function baotaTcpResult(run,target,{started,now=Date.now()}={}){
 const p=run?.progress;if(target.protocol!=='tcp'||!publicProbeIPv4(target.address)||!Number.isInteger(target.port)||target.port<1||target.port>65535||run?.probe_type!==2||run.status!=='final'||!Array.isArray(run.nodes)||run.nodes.length<6||run.nodes.length>1500||p?.pending!==0||p.selected!==run.nodes.length||p.completed+p.failed!==p.selected)return{state:'unavailable',reason:'检测结果不完整'};
 const seen=new Set(),samples=[];let unknownMainland=false;
 for(const n of run.nodes){if(!Number.isInteger(n.slot_no)||seen.has(n.slot_no))return{state:'unavailable',reason:'检测结果不完整'};seen.add(n.slot_no);const l=n.location,network=n.network?.isp_code;let country=l?.country_code;if(country==='CN'&&/香港|澳门|澳門|台湾|臺灣|^CN:(?:HK|MO|TW)$/.test((l.region_code||'')+' '+l.region_name))country='HK';
 const fresh=Number.isInteger(n.completed_at)&&n.completed_at*1000>=started-30000&&n.completed_at*1000<=now+30000,ok=n.status==='succeeded'&&n.tcp?.open===true&&n.response_ip===target.address&&Number.isFinite(n.timings_us?.connect)&&n.timings_us.connect>=0,failed=n.status==='failed'&&(['TCP_TIMEOUT','TCP_CONNECT_TIMEOUT','TCP_CONNECTION_REFUSED'].includes(n.error?.code)||['TCP_CONNECT_FAILED','TCP_DIAL_FAILED'].includes(n.error?.code)&&/i\/o timeout|connection timed out|connection refused|network is unreachable|no route to host/i.test(n.error?.message_v1||''));
 if(!fresh||!/^[A-Z]{2}$/.test(country||'')||!l.region_name||!network||!ok&&!failed){if(country==='CN')unknownMainland=true;continue;}samples.push({country,location:l.region_code||l.region_name,network,ok});}
 const cn=samples.filter(s=>s.country==='CN'),summary={sampledAt:now,mainland:cn.length,overseas:samples.filter(s=>!['CN','HK','MO','TW'].includes(s.country)&&s.ok).length,evidence:'tcp'};
 if(cn.length>=3&&new Set(cn.map(s=>s.location)).size>=3&&new Set(cn.map(s=>s.network)).size>=2&&cn.some(s=>s.ok))return{state:'normal',...summary};
 if(unknownMainland||samples.length<run.nodes.length*.8)return{state:'unavailable',reason:'检测结果不完整'};const state=classifyTcpResults(samples);return{state,...summary,...(state==='unavailable'?{reason:'完整任务缺少足够的大陆地区、运营商或海外可达节点'}:{})};
}
