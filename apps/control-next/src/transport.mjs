import https from 'node:https';
import {machinePath, enrollmentPath} from './protocol.mjs';

// Keep enrolment and control traffic independent of queued IP checks.
// Reuse a verified TLS connection for successive signed configuration pages.
// Keep a separate bounded pool so IP admission cannot queue behind downloads.
const exchangeAgent=new https.Agent({keepAlive:true,maxSockets:12,maxTotalSockets:24,maxFreeSockets:2,timeout:5000});
const ipAgent=new https.Agent({keepAlive:true,maxSockets:24,maxTotalSockets:48,maxFreeSockets:4,timeout:5000});
export function controlTransport(origin, {ca, timeout = 15000} = {}) {
  const base = new URL(origin);
  if (base.protocol !== 'https:' || base.origin !== origin || base.username || base.password) throw new Error('总控通信必须使用有效 HTTPS 地址');
  return function request(path, value) {
    if (![machinePath, enrollmentPath,'/machine/v2/update','/machine/v2/ip-admission'].includes(path)) throw new Error('不支持的通信接口');
    const body = Buffer.from(JSON.stringify(value));
    if (body.length > 1024 * 1024) throw new Error('通信请求过大');
    return new Promise((resolve, reject) => {
      let settled = false;
      const fail = () => { if (!settled) { settled = true; reject(new Error('连接总控失败，请检查网络和总控证书')); } };
      const req = https.request(new URL(path, origin), {method: 'POST', agent: path==='/machine/v2/ip-admission'?ipAgent:path===machinePath?exchangeAgent:false, ca, rejectUnauthorized: true, headers: {'Content-Type': 'application/json', 'Content-Length': body.length}}, res => {
        const chunks = []; let size = 0;
        res.on('data', chunk => { size += chunk.length; if (size > (path==='/machine/v2/update'?16:2) * 1024 * 1024) res.destroy(); else chunks.push(chunk); });
        res.on('error', fail); res.on('aborted', fail);
        res.on('end', () => {
          if (settled) return;
          if (res.statusCode !== 200) return fail();
          try { const result = JSON.parse(Buffer.concat(chunks)); settled = true; resolve(result); } catch { fail(); }
        });
      });
      const timer = setTimeout(() => { fail(); req.destroy(); }, timeout);
      req.on('error', fail); req.on('close', () => { clearTimeout(timer); if (!settled) fail(); });
      req.end(body);
    });
  };
}

// One bounded exchange; the service loop schedules it and keeps all pending work on disk.
export async function exchangeOnce(worker, request) {
  const response = await request(machinePath, worker.request());
  return worker.acceptResponse(response);
}
