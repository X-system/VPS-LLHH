import {readFileSync, writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createApp} from '../../../src/server.mjs';
import {token, digest} from '../../../src/security.mjs';
import {agentRequest} from '../../../src/agent-client.mjs';

export async function startControlNext({directory, host = '127.0.0.1', port = 18445, origin, tls} = {}) {
  if (!tls && !['127.0.0.1', 'localhost', '::1'].includes(host)) throw new Error('新总控对外监听必须先配置 HTTPS');
  const app = await createApp({directory: directory || fileURLToPath(new URL('../../../data/control-next', import.meta.url)), controller: true, controlNext: true, enablePublicWatch: process.env.VPS_AGENT_ENABLED==='1', onboarding: true, origin, tls,systemRequest:process.env.VPS_AGENT_ENABLED==='1'?agentRequest:undefined, healthEnabled: false});
  if (!app.store.get('onboarded') && !app.store.get('onboarding')?.completed?.includes('account') && (!app.store.get('bootstrap-access') || app.store.get('bootstrap-access').expires <= app.store.clock())) {
    const secret = token();
    app.store.set('onboarding', {version: 2, welcome: true, step: 'welcome', completed: [], draft: {}});
    app.store.set('bootstrap-access', {hash: digest(secret), expires: app.store.clock() + 3600000});
    // This file is private, excluded from source control and never printed.
    writeFileSync(resolve(directory || fileURLToPath(new URL('../../../data/control-next', import.meta.url)), '.activation.json'), JSON.stringify({path: '/' + app.store.get('entrance').value + '/#setup=' + secret}), {mode: 0o600});
  }
  try {
    await new Promise((done, reject) => { app.server.once('error', reject); app.server.listen(port, host, () => { app.server.off('error', reject); done(); }); });
  } catch (error) {
    // The shared close routine stops its workers before closing the listener;
    // a failed listen has no running listener, but its database still needs closing.
    try { await app.close(); } catch { app.store.close(); }
    throw error;
  }
  return app;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const cert = process.env.VPS_TLS_CERT, key = process.env.VPS_TLS_KEY;
  if (!!cert !== !!key) throw new Error('证书和私钥必须同时配置');
  const app = await startControlNext({directory: process.env.VPS_DATA_DIR, host: process.env.VPS_HOST || '127.0.0.1', port: Number(process.env.VPS_PORT || 18445), origin: process.env.VPS_ORIGIN, tls: cert ? {cert: readFileSync(cert), key: readFileSync(key)} : undefined});
  console.log('新总控开发服务已启动；新版网页尚未完成，此入口仅用于本机开发验证。');
  for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, () => app.close().then(() => process.exit(0)));
}
