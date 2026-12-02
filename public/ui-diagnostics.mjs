import {esc} from './ui-kit.mjs';

const labels = {
  'diagnostic.unavailable':'后台诊断文件读取失败','http.error':'服务器请求失败','http.slow':'请求响应较慢','http.aborted':'连接提前中断',
  'page.timeout':'首次加载超时','page.script':'页面脚本异常','page.resource':'页面资源加载失败',
  'api.timeout':'浏览器请求超时','api.network':'浏览器连接失败','api.http':'浏览器收到错误响应',
  'agent.failed':'后台操作失败','guard.failed':'管理端口同步失败','guard.ready':'管理端口同步完成'
};
const failureLabels={timeout:'超时',unavailable:'后台不可用',validation:'参数校验失败',internal:'内部异常'};
const kinds = {request:'服务端请求',browser:'浏览器上报',system:'后台服务'};
const mounted = new WeakSet();
export const diagnosticsCard = () => '<details class="card service-setting" data-diagnostics-card data-preserve><summary class="card-header"><h2>日志与诊断</h2><span>查看</span></summary><div class="card-body" data-diagnostics-view></div></details>';

export function installDiagnosticsCard(card, ctx) {
  if (!card || mounted.has(card)) return;
  mounted.add(card);
  card.addEventListener('toggle', async () => {
    if (!card.open || card.dataset.loaded) return;
    card.dataset.loaded = 'true';
    try { await mountDiagnostics(card.querySelector('[data-diagnostics-view]'), ctx); }
    catch (error) { delete card.dataset.loaded;card.querySelector('[data-diagnostics-view]').textContent = error.message; }
  });
}

export async function mountDiagnostics(holder, ctx) {
  holder.innerHTML = '<div class="actions"><button type="button" data-diagnostic-refresh>刷新记录</button><button type="button" data-diagnostic-export>导出脱敏诊断</button><select data-diagnostic-filter aria-label="日志类别"><option value="">全部类别</option><option value="request">服务端请求</option><option value="browser">浏览器上报</option><option value="system">后台服务</option></select></div><p class="muted">记录异常、慢请求和后台同步结果，显示最近200条。请求与浏览器记录最多保留5000条，后台记录最多1000条，按面板日志保留天数筛选。</p><p class="muted">请求未到达服务器时，服务端无法记录。浏览器会在连接恢复后补报本标签页的加载失败。</p><p data-diagnostic-state role="status"></p><div data-diagnostic-records></div><details><summary>管理操作记录</summary><div data-diagnostic-audit></div></details>';
  let entries = [], busy = false;
  const note = holder.querySelector('[data-diagnostic-state]');
  function draw() {
    const filter = holder.querySelector('[data-diagnostic-filter]').value;
    const rows = entries.filter(row => !filter || row.category === filter);
    holder.querySelector('[data-diagnostic-records]').innerHTML = rows.length ? `<div class="table-scroll"><table><thead><tr><th>时间</th><th>类别与事件</th><th>资源 / 操作</th><th>状态 / 耗时</th><th>关联编号</th></tr></thead><tbody>${rows.map(row => `<tr><td>${esc(new Date(row.at).toLocaleString('zh-CN'))}${row.detail.occurredAt?`<small class="block">浏览器时间 ${esc(new Date(row.detail.occurredAt).toLocaleString('zh-CN'))}</small>`:''}</td><td>${esc(kinds[row.category] || row.category)}<small class="block">${esc(labels[row.code] || row.code)}</small></td><td>${esc(row.detail.resource || row.detail.operation || '—')}${row.detail.failureClass ? `<small class="block">${esc(failureLabels[row.detail.failureClass]||row.detail.failureClass)}</small>` : ''}${row.detail.errorName ? `<small class="block">${esc(row.detail.errorName)} ${row.detail.line||''}:${row.detail.column||''}</small>` : ''}${row.detail.errorCode ? `<small class="block">${esc(row.detail.errorCode)}</small>` : ''}</td><td>${row.detail.status ? esc(row.detail.status) : '—'}${row.detail.durationMs !== undefined ? `<small class="block">${esc(row.detail.durationMs)} ms</small>` : ''}</td><td><code title="${esc(row.request_id || '')}">${esc((row.request_id || '').slice(0,8))}</code></td></tr>`).join('')}</tbody></table></div>` : '<p class="empty">暂无此类诊断记录</p>';
  }
  async function refresh() {
    if (busy) return;
    busy = true;note.textContent = '正在读取记录…';
    try {
      const [records, audit] = await Promise.all([ctx.api('diagnostic-log'), ctx.api('audit')]);
      entries = records.entries;draw();
      holder.querySelector('[data-diagnostic-audit]').innerHTML = audit.entries.map(row => `<p>${esc(new Date(row.at).toLocaleString('zh-CN'))} · ${esc(row.event)}</p>`).join('') || '<p>暂无操作记录</p>';
      note.textContent = '';
    } catch (error) { note.textContent = error.message; } finally { busy = false; }
  }
  holder.querySelector('[data-diagnostic-refresh]').onclick = refresh;
  holder.querySelector('[data-diagnostic-filter]').onchange = draw;
  holder.querySelector('[data-diagnostic-export]').onclick = async event => {
    const button = event.currentTarget;button.disabled = true;
    try {
      const result = await ctx.api('diagnostics'), url = URL.createObjectURL(new Blob([JSON.stringify(result,null,2)], {type:'application/json;charset=utf-8'}));
      const link = document.createElement('a');link.href = url;link.download = 'LLHH-脱敏诊断.json';link.click();setTimeout(() => URL.revokeObjectURL(url),1000);
      note.textContent = result.serviceErrors?.length ? '诊断已导出，部分后台信息读取失败，原因已包含在文件中。' : '脱敏诊断已导出';
    } catch (error) { note.textContent = error.message; } finally { button.disabled = false; }
  };
  await refresh();
}
