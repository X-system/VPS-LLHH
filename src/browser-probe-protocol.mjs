import net from 'node:net';
export const BROWSER_PROBE_SOCKET = '/run/llhh-browser-probe/probe.sock';
export function validProbeTarget(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).sort().join(',') !== 'address,port' || net.isIP(value.address) !== 4 || !Number.isInteger(value.port) || value.port < 1 || value.port > 65535) return false;
  const [a,b,c] = value.address.split('.').map(Number);
  return a !== 0 && a !== 10 && a !== 127 && a < 224 && !(a === 100 && b >= 64 && b <= 127) && !(a === 169 && b === 254) && !(a === 172 && b >= 16 && b <= 31) && !(a === 192 && ([0,168].includes(b) || b === 0 && c === 2)) && !(a === 198 && ([18,19].includes(b) || b === 51 && c === 100)) && !(a === 203 && b === 0 && c === 113);
}
export function ipipCoverage(samples = []) {
  const rows = samples.filter(s => s.country === 'CN' && s.ok === true && s.tcpState === 'open');
  const provinces = new Set(rows.map(s => /^(黑龙江|内蒙古|新疆|西藏|宁夏|广西|北京|天津|河北|山西|辽宁|吉林|上海|江苏|浙江|安徽|福建|江西|山东|河南|湖北|湖南|广东|海南|重庆|四川|贵州|云南|陕西|甘肃|青海)/.exec(s.location)?.[1]).filter(Boolean));
  const networks = new Set(rows.map(s => s.network).filter(n => ['电信','联通','移动'].includes(n)));
  return provinces.size >= 3 && networks.size >= 2;
}
export function ipipMainlandEvidence(samples = [], complete = false) {
  const rows=samples.filter(s=>s.country==='CN');
  const coverageSufficient=ipipCoverage(rows.map(s=>({...s,ok:true,tcpState:'open'})));
  const count=state=>rows.filter(s=>s.tcpState===state).length;
  return {complete:complete===true,coverageSufficient,openNodes:count('open'),refusedNodes:count('refused'),timeoutNodes:count('timeout'),unknownNodes:rows.filter(s=>!['open','refused','timeout'].includes(s.tcpState)).length,
    allFailed:complete===true && coverageSufficient && rows.length>0 && rows.every(s=>['refused','timeout'].includes(s.tcpState))};
}
