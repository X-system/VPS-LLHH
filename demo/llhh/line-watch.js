// Read-only line inspector for the local preview. Example phases never dispatch work.
const minute = 60_000;
const interval = 3 * minute;
const quietTime = 120 * minute;
const phases = {
  healthy: ['正常', 'check-circle', 'good', '每 3 分钟检查入口和节点服务，不使用用户账号访问网站。'],
  retry: ['复检中', 'refresh-cw', 'await', '初检失败后立即复检，仍失败则分别等待 30 秒和 1 分钟再试。'],
  repair: ['修复中', 'wrench', 'await', '连续复检未通过，正在诊断并尝试修复。'],
  waiting: ['等待重启', 'timer', 'await', '修复后仍不通，等待 10 分钟再确认。期间恢复会取消重启。'],
  scheduled: ['待回执', 'clock', 'await', '重启前复检未通过，等待总控接收重启通知。'],
  rebooting: ['重启中', 'rotate-cw', 'await', '等待服务器确认重启完成，再检查线路。'],
  verifying: ['复查中', 'refresh-cw', 'blue', '服务器已重启，正在重新检查线路。'],
  manual: ['需人工', 'alert-triangle', 'bad', '自动修复已停止。仍会定时检查，恢复并连续在线满 2 小时后才重新启用自动修复。'],
  stabilizing: ['观察中', 'activity', 'blue', '线路已恢复。连续在线满 2 小时后自动解除锁定，期间再次中断则重新计时。'],
  paused: ['已暂停', 'pause', 'quiet', '线路或服务器已主动停用，自动修复暂停。'],
  unknown: ['待确认', 'clock', 'quiet', '未收到有效的连通性检查结果。']
};
const reasons={
  ok:'线路连通',public:'总控无法连接公网入口',core:'协议核心异常',guard:'安全保护异常',tunnel:'隧道异常',peer:'对端不可达',
  listener:'线路监听异常',tls:'TLS 连接异常',auth:'认证异常',gateway:'网关异常',meter:'流量统计异常',
  unknown:'暂未确定原因',paused:'已暂停'
};
const actions={
  gateway:'恢复本机接入网关监听',auth:'重启 HY2 认证服务',guard:'恢复安全保护',network:'修复网络服务',profile:'重新应用线路配置',restart:'重启线路服务',
  reboot:'重启服务器',manual:'需管理员处理'
};

function phaseOf(value) {
  return Object.hasOwn(phases, value) ? value : 'unknown';
}
function time(at) {
  if (!Number.isFinite(at) || at <= 0 || !Number.isFinite(new Date(at).getTime())) return '—';
  return new Date(at).toLocaleString('zh-CN', {hour12:false, timeZone:'Asia/Shanghai'});
}
function demoLine(node,line) {
  return !Object.hasOwn(node,'lineWatch') && typeof line.enabled==='boolean' && !Object.hasOwn(line,'state');
}
function snapshot(node, line, usable) {
  const actual = node.lineWatch?.[line.id];
  if (line.enabled===false || line.paused || line.state==='stopped' || node.paused) return {phase:'paused'};
  if (!node.online) return {phase:'unknown',checkedAt:actual?.checkedAt};
  if (actual) return {...actual,phase:phaseOf(actual.phase)};
  if (!demoLine(node,line)) return {phase:'unknown'};
  if (!usable) return {phase:'unknown',message:'出口不可用，当前线路连通性待确认。'};
  const checkedAt = Math.floor(Date.now()/interval) * interval;
  return {phase:'healthy',checkedAt,nextAt:checkedAt+interval};
}
function tag(ctx, phase) {
  const [label, symbol, tone] = phases[phase];
  return `<span class="fl-check-tag fl-tone-${tone}">${ctx.icon(symbol,15)}${label}</span>`;
}
export function watchButton(ctx,node,line,usable) {
  const phase=snapshot(node,line,usable).phase;
  const label=ctx.esc(line.name)+'，自动巡检，'+phases[phase][0];
  return `<button type="button" aria-label="${label}" aria-haspopup="dialog" class="fl-watch" data-watch>${tag(ctx,phase)}${ctx.icon('chevron-right',13)}</button>`;
}
function example(phase) {
  const now=Date.now(), checkedAt=now-10_000, incidentAt=now-2*minute;
  switch(phase){
    case 'retry': return {phase,checkedAt,incidentAt:checkedAt-1_000,attempt:2,nextAt:checkedAt+30_000,reason:'连接超时'};
    case 'repair': return {phase,checkedAt,incidentAt,reason:'线路监听异常',action:'重新启动线路服务'};
    case 'waiting': return {phase,checkedAt,incidentAt:now-5*minute,reason:'线路监听异常',action:'重新启动线路服务后复检仍失败',nextAt:now+7*minute};
    case 'scheduled': return {phase,checkedAt,incidentAt:now-12*minute,reason:'listener',action:'已发出重启通知，等待确认'};
    case 'rebooting': return {phase,checkedAt,incidentAt:now-12*minute,action:'已请求重启服务器，等待重新上报'};
    case 'verifying': return {phase,checkedAt,incidentAt:now-13*minute,action:'服务器已重启，正在复检'};
    case 'manual': return {phase,checkedAt,incidentAt:now-15*minute,reason:'重启后线路复检仍然失败',action:'已停止自动修复，请管理员处理',nextAt:checkedAt+interval};
    case 'stabilizing': return {phase,checkedAt,incidentAt:now-78*minute,stableSince:now-52*minute,nextAt:checkedAt+interval};
    default: return {phase:phaseOf(phase)};
  }
}
export function watchDialog(ctx,node,line,usable) {
  const {esc,icon}=ctx;
  const demo=demoLine(node,line);
  const options=Object.keys(phases).filter(k=>!['healthy','paused','unknown'].includes(k));
  const html=`<section class="fl-watch-panel">
    <header>${ctx.flag(node.flag)}<div><strong>${esc(line.name)}</strong><span>${esc(node.name)} · ${esc(line.protocol)} · ${Number(line.port)}</span></div></header>
    <div data-watch-body aria-live="polite"></div>
    ${demo?`<label class="fl-watch-preview">${icon('flask-conical',16)}本地模拟<select aria-label="预览巡检阶段" data-watch-stage><option value="">当前线路</option>${options.map(key=>`<option value="${key}">预览 · ${phases[key][0]}</option>`).join('')}</select></label>`:''}
  </section>`;
  ctx.modal(demo?'自动巡检 · 模拟':'自动巡检',html,dialog=>{
    const holder=dialog.querySelector('[data-watch-body]'),select=dialog.querySelector('[data-watch-stage]');
    function render(){
      const state=select?.value?example(select.value):snapshot(node,line,usable);
      const {phase,checkedAt,nextAt,stableSince,incidentAt}=state;
      const locked=['manual','stabilizing'].includes(phase);
      const fields=[['巡检间隔','3 分钟'],['最近检测',time(checkedAt)]];
      if (incidentAt && !['healthy','paused'].includes(phase)) fields.push(['首次异常',time(incidentAt)]);
      if (phase!=='paused') fields.push(['总控探测公网入口',demo?'本地演示':state.publicOk===true?'已连通':state.publicOk===false?'未连通':'待确认']);
      if (state.reason && state.reason!=='ok') fields.push(['诊断结果',Object.hasOwn(reasons,state.reason)?reasons[state.reason]:state.reason]);
      if (phase==='retry' && Number.isInteger(state.attempt)) fields.push(['已检测',state.attempt+' 次']);
      if (state.action && state.action!=='none') fields.push(['处理记录',Object.hasOwn(actions,state.action)?actions[state.action]:state.action]);
      if (phase!=='paused') fields.push([phase==='waiting'?'重启前复检':'下次检查',time(nextAt)]);
      if (locked) fields.push(['自动修复','已锁定']);
      if (phase==='stabilizing' && Number.isFinite(stableSince) && stableSince>0) {
        fields.push(['稳定开始',time(stableSince)],['预计解除锁定',time(stableSince+quietTime)]);
      }
      const hint=state.message||phases[phase][3];
      holder.innerHTML=`<div class="fl-watch-summary">${tag(ctx,phase)}<p>${esc(hint)}</p></div>
        <dl>${fields.map(([k,v])=>`<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>`;
    }
    if(select)select.onchange=render;
    render();
  });
}
