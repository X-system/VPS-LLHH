import http from 'node:http';
import {validProbeTarget} from './browser-probe-protocol.mjs';
import {collectIpipTcp} from './ipip-probes.mjs';
import {pathToFileURL} from 'node:url';
export const browserLaunchOptions = Object.freeze({executablePath: '/usr/bin/chromium', headless: true, chromiumSandbox: true, timeout: 30000, args: Object.freeze(['--disable-gpu'])});
export function safeBrowserProbeFailure(stage,error) {
  return {stage:['body','launch','collect','deadline'].includes(stage)?stage:'collect',name:['Error','TimeoutError','AbortError','TypeError','RangeError','SyntaxError'].includes(error?.name)?error.name:'Error'};
}
export function createBrowserProbeService({chromium, collect = collectIpipTcp, deadlineMs = 270000, bodyTimeoutMs = 5000, idleTimeoutMs = 30000, onIdle = () => {}, onError = () => {}} = {}) {
  let busy = false, activeBrowser, activeController, idleTimer;
  const armIdle = () => {clearTimeout(idleTimer);idleTimer=setTimeout(() => {if(!busy)onIdle();},idleTimeoutMs);idleTimer.unref();};
  armIdle();
  const server = http.createServer(async (req, res) => {
    const reply = (status, data) => { if (!res.destroyed) {res.writeHead(status, {'Content-Type': 'application/json'}); res.end(JSON.stringify(data));} };
    if (req.method !== 'POST' || req.url !== '/probe') {req.resume(); return reply(404, {error: 'unsupported'});}
    if (busy) {req.resume(); return reply(429, {error: 'busy'});}
    // Reserve before awaiting the body, preventing concurrent readers from queuing jobs.
    busy = true; clearTimeout(idleTimer);
    let timer, bodyTimer, successReply, stage='body';
    const report = error => {try {onError(safeBrowserProbeFailure(stage,error));}catch {}};
    const requestStarted=Date.now();
    try {
      let size = 0; const parts = [];
      bodyTimer=setTimeout(() => req.destroy(new Error('body-timeout')), Math.min(bodyTimeoutMs,deadlineMs));
      for await (const part of req) {size += part.length; if (size > 512) return reply(413, {error:'invalid'}); parts.push(part);}
      clearTimeout(bodyTimer);
      let target; try {target = JSON.parse(Buffer.concat(parts).toString('utf8'));} catch {return reply(400, {error:'invalid'});}
      if (!validProbeTarget(target)) return reply(400, {error:'invalid'});
      activeController = new AbortController(); const controller = activeController;
      const cancel = () => controller.abort();
      res.once('close', cancel);
      const work = (async () => {
        stage='launch';
        const browser = await chromium.launch(browserLaunchOptions);
        if (controller.signal.aborted) {await browser.close().catch(() => {}); throw new Error('cancelled');}
        activeBrowser = browser;
        if (controller.signal.aborted) throw new Error('cancelled');
        stage='collect';
        return await collect(activeBrowser, target, {signal:controller.signal, timeoutMs:260000});
      })();
      const timeout = new Promise((_, reject) => {timer=setTimeout(() => {stage='deadline'; cancel(); reject(new Error('deadline'));}, Math.max(1,deadlineMs-(Date.now()-requestStarted)));});
      const result = await Promise.race([work, timeout]);
      res.removeListener('close', cancel);
      if(result?.error) report(new Error());
      successReply = {address:target.address, port:target.port, ...result};
    } catch (error) {report(error);reply(503, {error:'unavailable'});}
    finally {
      clearTimeout(timer); clearTimeout(bodyTimer); activeController?.abort();
      await activeBrowser?.close().catch(() => {});
      activeBrowser=undefined; activeController=undefined; busy=false; armIdle();
      if (successReply) reply(200, successReply);
    }
  });
  server.requestTimeout=5000; server.headersTimeout=5000; server.maxConnections=4;
  return {server, async stop() {clearTimeout(idleTimer);activeController?.abort(); await activeBrowser?.close().catch(() => {}); server.closeAllConnections(); await new Promise(resolve => server.close(resolve));}};
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.env.LISTEN_PID !== String(process.pid) || process.env.LISTEN_FDS !== '1') throw new Error('必须通过专用systemd socket启动');
  const {chromium} = await import('playwright-core');
  const service=createBrowserProbeService({chromium,onError:failure=>console.error(JSON.stringify({event:'browser-probe-failed',...failure})),onIdle:()=>{void service.stop().finally(()=>process.exit(0));}});
  service.server.listen({fd:3});
  for (const sig of ['SIGINT','SIGTERM']) process.once(sig, () => {void service.stop().finally(() => process.exit(0));});
}
