import {validProbeTarget, ipipCoverage} from './browser-probe-protocol.mjs';

export function allowedIpipRequest(raw, resourceType) {
  if (['image','font','media'].includes(resourceType)) return false;
  try {const url=new URL(raw);return url.origin==='https://boce.ipip.net' && !url.username && !url.password;}catch{return false;}
}

// IPIP's hping loss counts RST replies too. Preserve SYN/ACK evidence separately.
export function parseIpipSample(row, address) {
  if (!row || row.area !== 'china' || row.ip !== address || typeof row.name !== 'string') return null;
  const lines = String(row.text || '').split('\n');
  const flags = lines.map(line => /\bflags=([A-Z]+)\b/.exec(line)?.[1]).filter(Boolean);
  return {
    id: String(row.id), location: row.name, country: 'CN',
    network: /电信/.test(row.name) ? '电信' : /联通/.test(row.name) ? '联通' : /移动/.test(row.name) ? '移动' : '其他',
    ok: flags.some(flag => flag.includes('S') && flag.includes('A') && !flag.includes('R')),
    tcpState: flags.some(flag => flag.includes('S') && flag.includes('A') && !flag.includes('R')) ? 'open' : flags.some(flag => flag.includes('R')) ? 'refused' : Number(row.loss) === 100 && /packets transmitted/.test(String(row.text)) ? 'timeout' : 'unknown',
    refused: flags.some(flag => flag.includes('R')),
    responseLoss: Number.isFinite(Number(row.loss)) ? Number(row.loss) : null,
    latencyMs: Number(row.rtt_avg) > 0 ? Number(row.rtt_avg) : null,
  };
}

// Standalone browser transport. Caller owns a clean Playwright browser instance.
// Not registered with the production health classifier: CN observations alone do
// not establish whether the destination is healthy outside mainland China.
export async function collectIpipTcp(browser, target, {timeoutMs = 260000, signal} = {}) {
  if (!validProbeTarget({address: target.address, port: target.port})) throw new Error('检测目标不正确');
  const context = await browser.newContext({serviceWorkers:'block',acceptDownloads:false});
  await context.route('**/*', route => allowedIpipRequest(route.request().url(), route.request().resourceType()) ? route.continue() : route.abort('blockedbyclient'));
  await context.routeWebSocket('**/*', socket => socket.close());
  const page = await context.newPage();
  const abort = () => void context.close().catch(() => {});
  signal?.addEventListener('abort', abort, {once: true});
  try {
    if (signal?.aborted) throw new Error('检测任务已取消');
    await page.goto('https://boce.ipip.net/', {waitUntil: 'domcontentloaded', timeout: Math.min(timeoutMs, 60000)});
    await page.locator('[data-tab="tcping"]').click();
    await page.locator('#form-tcping input[name="host"]').fill(target.address);
    await page.locator('#form-tcping input[name="port"]').fill(String(target.port));
    await page.locator('#form-tcping input[name="area[]"]:checked').uncheck();
    await page.locator('#form-tcping input[name="area[]"][value="china"]').check();
    await page.evaluate(() => {
      window.__ipipObservation = {rows: [], total: 0, complete: false, error: null};
      for (const [name, record] of [
        ['call_ping', value => window.__ipipObservation.rows.push(value)],
        ['total_ping', value => { window.__ipipObservation.total = Number(value); }],
        ['complete_ping', value => { window.__ipipObservation.complete = true; window.__ipipObservation.error = value || null; }],
      ]) {
        const original = window[name];
        if (typeof original !== 'function') throw new Error('检测网站页面格式已变化');
        window[name] = function(value) { record(value); return original.apply(this, arguments); };
      }
    });
    await page.locator('#form-tcping button[type="submit"]').click();
    const deadline = Date.now() + Math.min(timeoutMs, 260000);
    let observed, samples;
    do {
      observed = await page.evaluate(() => window.__ipipObservation);
      samples = observed.rows.map(row => parseIpipSample(row, target.address)).filter(Boolean);
      if (observed.complete || ipipCoverage(samples)) break;
      if (signal?.aborted) throw new Error('检测任务已取消');
      await page.waitForTimeout(Math.min(500, Math.max(0, deadline - Date.now())));
    } while (Date.now() < deadline);
    const timedOut = !observed.complete && !ipipCoverage(samples);
    return {provider: 'boce.ipip.net', complete: observed.complete && !observed.error && !timedOut && observed.total > 0 && samples.length === observed.total, expected: observed.total, samples, error: observed.error ? '检测服务返回错误' : timedOut ? '检测结果不完整' : null};
  } finally {
    signal?.removeEventListener('abort', abort);
    await context.close().catch(() => {});
  }
}




