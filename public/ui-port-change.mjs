import{frameDialog}from'./ui-dialog.mjs';
import {esc} from './ui-kit.mjs';

export async function portChangeDialog(ctx, stream, name, current, refresh) {
  const dialog = document.createElement('dialog');dialog.className = 'user-details-dialog port-change-dialog';
  dialog.innerHTML = `<div class="dialog-heading"><h2>重置端口号</h2><button type="button" class="icon-button" data-close aria-label="关闭">×</button></div><p>${esc(name)}</p><p>当前端口：<strong>${esc(current)}</strong></p><div class="port-candidate"><small>候选新端口</small><strong data-port>正在查找…</strong><button type="button" data-random>再次随机</button></div><p data-status role="status" aria-live="polite"></p><div class="actions"><button type="button" data-close>取消</button><button type="button" class="primary" data-confirm disabled>确认修改</button></div>`;
  frameDialog(dialog);document.body.append(dialog);dialog.showModal();
  let port, running = false, polling = false, closed=false;
  const note = text => {dialog.querySelector('[data-status]').textContent = text;};
  const controls = locked => {dialog.querySelectorAll('button').forEach(b => b.disabled = b.hasAttribute('data-close')?false:locked);dialog.querySelector('.actions [data-close]').textContent=running?'关闭':'取消';};
  const cleanup=()=>{closed=true;clearInterval(timer);dialog.remove();};const close=()=>{dialog.close();cleanup();};dialog.addEventListener('close',cleanup,{once:true});
  dialog.querySelectorAll('[data-close]').forEach(b => b.onclick = close);
  dialog.addEventListener('cancel', event => {event.preventDefault();close();});
  async function randomize() {
    controls(true);note('');dialog.querySelector('[data-status]').className='';dialog.querySelector('[data-confirm]').textContent='确认修改';
    try {port = (await ctx.api('services/port', {method: 'POST', data: {stream}})).port;dialog.querySelector('[data-port]').textContent = port;}
    catch (e) {port = null;note(e.message);}
    finally {controls(false);dialog.querySelector('[data-confirm]').disabled = !port;}
  }
  async function poll() {
    if (closed||!dialog.isConnected||!running || polling) return;polling = true;
    try {
      const {job} = await ctx.api('services/port');if(closed)return;
      if (job?.stream !== stream) return;note(job.message);
      if (['complete', 'failed'].includes(job.state)) {
        running = false;controls(false);dialog.querySelector('[data-confirm]').disabled = job.state==='complete'||!port;dialog.querySelector('[data-confirm]').textContent=job.state==='failed'?'重试修改':'确认修改';
        dialog.querySelector('[data-status]').className = job.state === 'complete' ? 'good' : 'form-error';await refresh();
      }
    } catch {note('正在等待同步结果；任务在后台继续，请稍候…');}
    finally {polling = false;}
  }
  dialog.querySelector('[data-random]').onclick = randomize;
  dialog.querySelector('[data-confirm]').onclick = async () => {
    running = true;controls(true);note('同步配置中…');
    try {await ctx.api('services/port', {method: 'PUT', data: {stream, port}});await poll();}
    catch (e) {running = false;controls(false);note(e.message);}
  };
  const timer = setInterval(poll, 1500);await randomize();
}
