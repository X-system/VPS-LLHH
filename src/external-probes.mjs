import {publicProbeIPv4} from './node-health.mjs';

const probeReasons=new Set(['检测网站限流，稍后再试','检测节点重复','检测节点结果不足或海外通信异常','大陆检测节点缺少有效结果','检测网站限流，稍后重试','检测网站拒绝自动请求，需要人工检查','检测服务暂不可用','检测网站要求人工验证，未取得检测结果','检测网站页面格式已变化','检测目标不匹配','检测任务凭据不正确','检测节点不足','检测结果不完整','检测任务未启动','检测响应过大','检测网站重定向不受支持','完整任务缺少足够的大陆地区、运营商或海外可达节点','检测任务超时或已取消，未取得完整结果','检测网站连接或响应失败，未取得完整结果','检测服务未在规定时间内返回完整结果']);
export function safeProbeReason(reason){return probeReasons.has(reason)?reason:null;}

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
        catch(error) {result = {state:'unavailable', provider:adapter.id, reason:safeProbeReason(error.message)||'检测服务暂不可用'};}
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
