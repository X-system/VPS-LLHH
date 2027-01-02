// Report a stalled first load even when the main module cannot finish loading.
(() => {
  if (document.currentScript?.hasAttribute('data-workspace-theme')) {
    try { if (localStorage.getItem('llhh.workspace.theme') === 'dark') document.documentElement.dataset.llhh = 'dark'; } catch {}
    return;
  }
  const root = document.getElementById('app');
  if (!root) return;
  const base = new URL('.', document.currentScript.src);
  const storageKey = 'llhh-pending-diagnostics';
  const allowed = new Set(['page.timeout','page.script','page.resource','api.timeout','api.network','api.http']);
  let queue = [], sending = false;
  try { queue = JSON.parse(sessionStorage.getItem(storageKey) || '[]').filter(item => item.at > Date.now() - 86400000).slice(-10); } catch {}
  function persist() { try { sessionStorage.setItem(storageKey, JSON.stringify(queue)); } catch {} }
  function resourceName(value) {
    try {
      const url = new URL(value, base), name = url.pathname.split('/').at(-1);
      return url.origin === base.origin && /^[a-z][a-z0-9-]*\.(js|mjs|css)$/.test(name) ? name : undefined;
    } catch { return undefined; }
  }
  function report(entry) {
    if (!allowed.has(entry.code)) return;
    queue.push({code: entry.code, resource: resourceName(entry.resource || ''), status: entry.status,
      requestId: entry.requestId,errorName:entry.errorName,line:entry.line,column:entry.column, durationMs: entry.durationMs, at: Date.now()});
    queue = queue.slice(-10);persist();void flush();
  }
  async function flush() {
    if (sending || !queue.length) return;
    sending = true;
    try {
      while (queue.length) {
        const entry=queue[0];
        const response = await fetch(new URL('api/client-diagnostics', base), {
          method: 'POST', credentials: 'same-origin', headers: {'Content-Type': 'application/json'},
          body: JSON.stringify(entry), signal: AbortSignal.timeout(5000)
        });
        if (!response.ok) break;
        if(queue[0]===entry)queue.shift();persist();
      }
    } catch {} finally { sending = false; }
  }
  window.addEventListener('llhh-diagnostic', event => report(event.detail || {}));
  window.addEventListener('online', flush);
  window.addEventListener('error',event=>{if(event instanceof ErrorEvent)report({code:'page.script',resource:event.filename,errorName:event.error?.name,line:event.lineno,column:event.colno});else if(event.target instanceof HTMLScriptElement||event.target instanceof HTMLLinkElement)report({code:'page.resource',resource:event.target.src||event.target.href});},true);
  window.addEventListener('unhandledrejection', () => report({code: 'page.script'}));
  // Retry pending records when this tab becomes usable again.
  window.addEventListener('pageshow', flush);
  setTimeout(flush, 1000);
  let observer;
  const loading = () => root.querySelector('.connection-loader');
  function stop() {
    clearTimeout(timer);
    observer?.disconnect();
    window.removeEventListener('error', failedScript, true);
  }
  function showFailure() {
    const holder = loading();
    if (!holder || holder.querySelector('[data-startup-retry]')) return stop();
    report({code: 'page.timeout', durationMs: Math.round(performance.now())});
    holder.querySelector('strong').textContent = '面板加载暂未完成';
    const detail = document.createElement('p');
    detail.textContent = '页面资源或数据未能及时加载，请检查网络后重试。';
    const retry = document.createElement('button');
    retry.type = 'button';
    retry.className = 'primary';
    retry.dataset.startupRetry = '';
    retry.textContent = '重新加载';
    retry.onclick = () => location.reload();
    holder.append(detail, retry);
    stop();
  }
  function failedScript(event) {
    if (event.target instanceof HTMLScriptElement) {
      showFailure();
    }
  }
  const timer = setTimeout(showFailure, 20000);
  observer = new MutationObserver(() => {
    if (!loading()) stop();
  });
  observer.observe(root, {childList: true, subtree: true});
  window.addEventListener('error', failedScript, true);
})();
