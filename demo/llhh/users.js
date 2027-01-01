const cycles = { '一次性': 0, '月周期': 1, '季度周期': 3, '半年周期': 6, '年度周期': 12 };
const formats = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 });
const gb = value => formats.format(value);
const toDay = date => date.toISOString().slice(0, 10);
const beijing = () => new Date(Date.now() + 8 * 3600000);
const today = () => toDay(beijing());
function nextReset(cycle) {
  const step = cycles[cycle], now = beijing();
  if (!step) return '不自动重置';
  const month = (Math.floor(now.getUTCMonth() / step) + 1) * step;
  return toDay(new Date(Date.UTC(now.getUTCFullYear(), month, 1))).replaceAll('-', '.') + ' 00:00';
}
function status(user) {
  if (!user.enabled) return ['已停用', 'paused'];
  if (user.expiry && user.expiry < today()) return ['已到期', 'paused'];
  if (user.quota > 0 && user.used >= user.quota) return ['流量用完', 'paused'];
  if (user.online) return ['在线', 'online'];
  const ago = user.lastSeen && Math.max(1, Math.floor((Date.now() - user.lastSeen) / 60000));
  if (!ago) return ['离线', 'offline'];
  const d = Math.floor(ago / 1440), h = Math.floor(ago / 60);
  const time = d > 30 ? Math.floor(d/30)+'个月'+(d%30)+'天' :
    d ? d+'天'+(h%24)+'小时' : h ? h+'小时'+(ago%60)+'分' : ago+'分钟';
  return [time+'前在线', 'offline'];
}

export function usersPage(root, ctx) {
  const { users, nodes, icon, esc, modal, toast, save } = ctx;
  const lines = nodes.flatMap(n => n.lines);
  const sections = [['all','全部'],['online','在线'],['offline','离线'],['paused','受限']];
  const size = 10;
  let filter = 'all', page = 1, search = '';
  const expanded = new Set();
  const avatar = u => {
    let hue = 0;
    for (const c of u.name) hue = (hue * 5 + c.codePointAt(0)) % 6;
    return `<span aria-hidden="true" class="lu-avatar lu-color-${hue}">${esc(Array.from(u.name)[0]?.toUpperCase() || '·')}</span>`;
  };
  const person = u => `<div class="lu-identity">${avatar(u)}<div><b>${esc(u.name)}</b><span>已分配 ${u.lines.length} 条线路</span></div></div>`;
  root.innerHTML = `<section class="lu-page"><div class="card lu-card">
    <div class="lu-tools">
      <div class="lu-tabs" data-lu-tabs></div>
      <label class="lu-search">${icon('search',17)}<input type="search" aria-label="搜索用户" placeholder="搜索用户名" autocomplete="off"></label>
      <button class="btn primary" data-lu="new">${icon('plus')}添加用户</button>
    </div>
    <div class="lu-head lu-grid"><span>用户</span><span>状态</span><span>流量使用</span><span>有效期</span><span>IP 在线数</span><span>操作</span></div>
    <div data-lu-rows></div><footer class="lu-footer" data-lu-pager></footer>
  </div></section>`;
  const main = root.querySelector('.lu-page');
  const searchField = main.querySelector('input');
  const tabs = main.querySelector('[data-lu-tabs]');
  const pages = main.querySelector('[data-lu-pager]');
  const list = main.querySelector('[data-lu-rows]');
  const button = (action, title, glyph) =>
    `<button class="iconbtn" data-lu="${action}" title="${title}" aria-label="${title}">${icon(glyph,17)}</button>`;
  function row({ u, index, state }) {
    const [label, kind] = state;
    const used = u.quota ? Math.min(100, 100 * u.used / u.quota) : 0;
    const hot = u.limit > 0 && u.ip >= u.limit;
    return `<article class="lu-row lu-grid ${expanded.has(u.id)?'lu-expanded':''}" data-lu-index="${index}">
      <button class="lu-name" data-lu="edit">${person(u)}</button>
      <span class="lu-status lu-${kind}"><i></i>${esc(label)}</span>
      <div class="lu-traffic">
        <span><b>${gb(u.used)}</b> / ${u.quota?gb(u.quota)+' GB':'∞ GB'}</span>
        <div class="lu-track"><span class="${used>=90?'lu-warn':''}" style="width:${used}%"></span></div>
      </div>
      <span class="lu-date">${u.expiry?esc(u.expiry).replaceAll('-','.'):'长期有效'}</span>
      <button data-lu="ips" class="lu-ip ${hot?'lu-hot':''}" aria-label="查看 ${esc(u.name)} 的 IP 在线数">${u.ip == null?'待确认':`<b>${u.ip}</b> / ${u.limit||'∞'}`}</button>
      <div class="lu-buttons">${button('sub','用户订阅','link')}${button('edit','编辑用户','pencil')}</div>
      <button class="lu-fold" aria-label="展开或收起详情" data-lu="fold" aria-expanded="${expanded.has(u.id)}">${icon('chevron-down')}</button>
    </article>`;
  }
  function draw() {
    const all = users.map((u,index)=>({u,index,state:status(u)}));
    const filtered = all.filter(({u,state}) => (filter==='all'||state[1]===filter) && u.name.toLowerCase().includes(search));
    const count = filtered.length;
    const last = Math.max(1,Math.ceil(count/size));
    page = Math.min(last, Math.max(1,page));
    tabs.innerHTML = sections.map(([id,label]) =>
      `<button data-lu="filter" data-filter="${id}" aria-pressed="${filter===id}">${label}<span>${id==='all'?all.length:all.filter(r=>r.state[1]===id).length}</span></button>`
    ).join('');
    list.innerHTML = filtered.slice((page-1)*size,page*size).map(row).join('') ||
      `<div class="lu-empty">${icon('users',36)}<b>${users.length?'没有匹配的用户':'还没有用户'}</b><button class="btn" data-lu="${users.length?'clear':'new'}">${users.length?'清除筛选':'添加用户'}</button></div>`;
    pages.innerHTML = `<span aria-live="polite">共 ${count} 位用户</span><div>
      <button data-lu="prev" class="iconbtn" aria-label="上一页" ${page===1?'disabled':''}>${icon('chevron-left',16)}</button>
      <span>${page} / ${last}</span>
      <button data-lu="next" class="iconbtn" aria-label="下一页" ${page===last?'disabled':''}>${icon('chevron-right',16)}</button></div>`;
  }
  function clear() {
    page = 1;
    filter = 'all';
    search = searchField.value = '';
  }
  function commit(message) {
    save();
    draw();
    toast(message);
  }
  function subscription(u) {
    if(!u.token){u.token=crypto.randomUUID();save();}
    const url = ctx.subscription(u);
    modal('用户订阅', `<div class="lu-dialog">${person(u)}
      <div class="lu-code" aria-live="polite">生成二维码中…</div>
      <label class="field">本地演示订阅链接<input value="${esc(url)}" readonly></label>
      <p>仅在本机演示。二维码和链接共用一份订阅，重置链接后原订阅将失效。</p>
      <div class="actions"><button class="btn" data-reset>重置链接</button><button class="btn primary" data-copy>${icon('copy',16)}复制链接</button></div></div>`,
      (dialog,close)=>{
        const code=dialog.querySelector('.lu-code');
        Promise.resolve().then(()=>ctx.qr(url)).then(src=>{
          if(!src)throw Error();
          const img=new Image(172,172);
          img.alt='本地演示订阅二维码';img.src=src;
          code.replaceChildren(img);
        }).catch(()=>{code.textContent='暂时无法生成二维码，请复制链接';});
        dialog.querySelector('[data-reset]').onclick=e=>{
          const b=e.currentTarget;
          if(!b.hasAttribute('data-ok')){
            b.textContent='确认重置';b.classList.add('danger');b.dataset.ok='';return;
          }
          u.token=crypto.randomUUID();
          close();commit('原订阅已失效');subscription(u);
        };
        dialog.querySelector('input').onclick=e=>e.target.select();
        dialog.querySelector('[data-copy]').onclick=async()=>{
          try { await navigator.clipboard.writeText(url); }
          catch { dialog.querySelector('input').select(); toast('链接已选中，请手动复制'); return; }
          close();
          toast('已复制演示订阅链接');
        };
      });
  }
  function ips(u) {
    const active = u.ip == null ? '待确认' : u.ip;
    const hosts = Array.from({length:Math.min(10,Number(u.ip)||0)}, (_,i)=>
      `<li><span>${icon('network',16)}192.0.2.${(users.indexOf(u)*11+i)%252+1}</span><span class="pill green">已计入</span></li>`);
    if (u.online && u.ip===0) hosts.push(`<li><span>${icon('clock-3',16)}192.0.2.${users.indexOf(u)%252+1}</span><span class="pill blue">未满 5 分钟</span></li>`);
    modal('IP 在线数',`<div class="lu-dialog">${person(u)}
      <div class="lu-policy"><div><span>已计入</span><strong>${active} / ${u.limit||'∞'}</strong></div><div><span>达到上限后</span><strong>${!u.limit?'不限制':u.block?'阻断新增 IP':'仅提醒'}</strong></div></div>
      <p>同一公网 IP 连续在线满 5 分钟才计入名额。不同线路共用同一 IP 时，只计一次。</p>
      <ul class="lu-hosts">${hosts.join('') || '<li>'+(u.ip==null?'正在等待服务器上报':'暂无在线 IP')+'</li>'}</ul>
      <div class="actions"><button class="btn" data-edit>编辑规则</button></div></div>`,
      (dialog,close)=>{dialog.querySelector('[data-edit]').onclick=()=>{close();edit(u);};});
  }
  function remove(u) {
    modal('删除用户',`<div class="lu-dialog"><p>将从本地演示中删除「${esc(u.name)}」及其线路授权。</p>
      <div class="actions"><button class="btn" data-cancel>取消</button><button class="btn danger" data-delete>确认删除</button></div></div>`,
      (dialog,close)=>{
        dialog.querySelector('[data-cancel]').onclick=close;
        dialog.querySelector('[data-delete]').onclick=()=>{
          const at=users.indexOf(u);
          if(at!==-1) users.splice(at,1);
          close();commit('已删除用户');
        };
      });
  }
  function edit(existing) {
    const u = existing || {name:'',used:0,quota:100,cycle:'一次性',expiry:'',ip:0,online:false,enabled:true,limit:5,block:true,lines:lines.filter(l=>l.exit==='直出' && l.enabled).map(l=>l.id)};
    const cycle = Object.hasOwn(cycles,u.cycle)?u.cycle:'一次性';
    const access=u.access||{},proxy=u.proxy||{};
    const grants = nodes.filter(n=>n.lines.length).map(n=>`
      <fieldset><legend>${esc(n.name)}</legend>${n.lines.map(l=>`<label class="lu-line">
      <input type="checkbox" name="line" value="${lines.indexOf(l)}" ${u.lines.includes(l.id)?'checked':''}>
      <span>${esc(l.name)}${l.enabled?'':' · 已停用'}</span></label>`).join('')}</fieldset>`).join('');
    modal(existing?'编辑用户':'添加用户',`<form class="lu-dialog lu-form">
      <div class="lu-tabs">
        <button type="button" data-tab="base" aria-pressed="true">基本信息</button>
        <button type="button" data-tab="lines" aria-pressed="false">线路分配<span data-line-count></span></button>
        <button type="button" data-tab="access" aria-pressed="false">订阅</button>
        <button type="button" data-tab="proxy" aria-pressed="false">代理</button>
      </div>
      <div data-section="base" class="lu-fields">
        <label class="field">用户名称<input name="name" required maxlength="32" placeholder="输入用户名" value="${esc(u.name)}"></label>
        <label class="field">用户状态<select name="enabled"><option value="on">启用</option><option value="off" ${u.enabled?'':'selected'}>停用</option></select></label>
        <label class="field">已用流量（GB）<input name="used" type="number" min="0" max="99999999" step="any" required value="${u.used}"></label>
        <label class="field">分配流量（GB）<input name="quota" type="number" min="0" max="99999999" step="any" placeholder="无限流量" value="${u.quota||''}"></label>
        <label class="field">流量周期<select name="cycle">${Object.keys(cycles).map(c=>`<option ${c===cycle?'selected':''}>${c}</option>`).join('')}</select></label>
        <label class="field">下次重置时间<input name="resetAt" value="${nextReset(cycle)}" readonly></label>
        <label class="field">IP 上限<input type="number" name="limit" min="0" max="999" placeholder="不限制" value="${u.limit||''}"></label>
        <label class="field">超限处理<select name="mode"><option value="block">阻断新增 IP</option><option value="notify" ${u.block?'':'selected'}>仅提醒</option></select></label>
        <label class="field lu-expiry">有效期<select name="period"><option value="forever">长期有效</option><option value="until" ${u.expiry?'selected':''}>指定日期</option></select></label>
        <label class="field" data-expiry>到期日期<input type="date" name="expiry" max="9999-12-31" value="${esc(u.expiry||'')}"></label>
      </div>
      <div data-section="lines" hidden>
        <div class="lu-bulk">${['直出','家宽','全部','清空'].map(s=>`<button type="button" class="btn" data-bulk="${s}">${s}</button>`).join('')}</div>
        <div class="lu-grants">${grants || '<p>暂无可用线路</p>'}</div>
      </div>
      <div data-section="access" class="lu-group" hidden>
        <label class="field">订阅拉取<select name="accessMode">
          <option value="always">允许拉取</option>
          <option value="until" ${access.mode==='until'?'selected':''}>截至指定日期</option>
          <option value="off" ${access.mode==='off'?'selected':''}>禁止拉取</option>
        </select></label>
        <label class="field" data-until>截止日期<input type="date" name="until" value="${esc(access.until||'')}" max="9999-12-31"></label>
        <label class="field" data-max>最多拉取次数<input type="number" min="0" name="maxPulls" placeholder="不限制" value="${access.max||''}"></label>
        <p>订阅拉取独立于账号状态。到期或流量用尽时，用户仍可更新允许拉取的订阅。</p>
      </div>
      <div data-section="proxy" class="lu-group" hidden>
        <label class="field">代理类型<select name="proxyType">
          <option value="">不启用</option>
          ${['SOCKS5','SOCKS5 + TLS','HTTP','HTTPS','MTProto','Fake TLS'].map(p=>`<option ${p===proxy.type?'selected':''}>${p}</option>`).join('')}
        </select></label>
        <label class="field" data-proxy>授权线路<select name="proxyRoute"></select></label>
        <label class="field" data-proxy>监听端口<input type="number" min="1024" max="65535" name="proxyPort" value="${proxy.port||10808}"></label>
        <p>本地演示只保存配置，不开放端口。请从已分配且可用的线路中选择出口。</p>
      </div>
      <div class="lu-error" role="alert" hidden></div>
      <div class="actions">${existing?`<button type="button" class="iconbtn lu-delete" aria-label="删除用户" title="删除用户" data-delete>${icon('trash-2',18)}</button>`:''}
        <button type="button" class="btn" data-cancel>取消</button>
        <button type="submit" class="btn primary">${existing?'保存更改':'添加用户'}</button>
      </div></form>`, (dialog,close)=>{
      const form=dialog.querySelector('.lu-form'), f=form.elements;
      const checks=[...form.querySelectorAll('[name=line]')];
      const alert=form.querySelector('.lu-error');
      const selected=()=>checks.filter(c=>c.checked).map(c=>lines[Number(c.value)].id);
      function refreshRoutes() {
        const granted=selected(), value=f.proxyRoute.value||String(proxy.line||'');
        f.proxyRoute.innerHTML='<option value="">请选择授权线路</option>'+lines.filter(l=>l.enabled&&granted.includes(l.id)).map(l=>
          `<option value="${esc(String(l.id))}" ${value===String(l.id)?'selected':''}>${esc(l.name)}</option>`).join('');
      }
      function refresh() {
        f.mode.disabled=!(Number(f.limit.value)>0);
        f.resetAt.value=nextReset(f.cycle.value);
        form.querySelector('[data-expiry]').hidden=f.period.value==='forever';
        f.expiry.required=f.period.value!=='forever';
        f.expiry.disabled=!f.expiry.required;
        form.querySelector('[data-line-count]').textContent=selected().length;
        f.until.disabled=form.querySelector('[data-until]').hidden=f.accessMode.value!=='until';
        f.until.required=!f.until.disabled;
        f.maxPulls.disabled=form.querySelector('[data-max]').hidden=f.accessMode.value==='off';
        for(const p of form.querySelectorAll('[data-proxy]'))p.hidden=!f.proxyType.value;
        for(const input of [f.proxyRoute,f.proxyPort]){input.disabled=!f.proxyType.value;input.required=!input.disabled;}
      }
      function tab(key) {
        for(const b of form.querySelectorAll('[data-tab]')) b.setAttribute('aria-pressed',String(b.dataset.tab===key));
        for(const p of form.querySelectorAll('[data-section]')) p.hidden=p.dataset.section!==key;
      }
      form.oninput=()=>{refresh();alert.hidden=true;};
      form.addEventListener('change',e=>{if(e.target.name==='line')refreshRoutes();});
      form.addEventListener('invalid',()=>tab(form.querySelector(':invalid')?.closest('[data-section]')?.dataset.section||'base'),true);
      form.onclick=e=>{
        const b=e.target.closest('button');
        if(!b)return;
        if(b.dataset.tab)tab(b.dataset.tab);
        if(b.hasAttribute('data-cancel'))close();
        if(b.hasAttribute('data-delete')){close();remove(existing);}
        const bulk=b.dataset.bulk;
        if(bulk){
          for (const c of checks) c.checked=bulk==='全部'||lines[Number(c.value)].exit===bulk;
          refresh();refreshRoutes();
        }
      };
      form.onsubmit=e=>{
        e.preventDefault();
        const name=f.namedItem('name').value.trim();
        if(!name||users.some(other=>other!==existing&&other.name.toLowerCase()===name.toLowerCase())){
          tab('base');alert.hidden=false;alert.textContent=!name?'请输入用户名':'该用户名已存在';
          f.namedItem('name').focus();return;
        }
        Object.assign(u,{name,enabled:f.enabled.value==='on',used:Number(f.used.value),quota:Number(f.quota.value),
          expiry:f.expiry.disabled?'':f.expiry.value,cycle:f.cycle.value,limit:Number(f.limit.value),block:f.mode.value==='block',lines:selected()});
        if(status(u)[1]==='paused'||!u.lines.length){u.ip=0;u.online=false;}
        u.access={mode:f.accessMode.value,until:f.until.disabled?'':f.until.value,max:Number(f.maxPulls.value)};
        u.proxy=f.proxyType.value?{type:f.proxyType.value,line:f.proxyRoute.value,port:Number(f.proxyPort.value)}:null;
        if(!existing){u.id=crypto.randomUUID();u.token=crypto.randomUUID();users.unshift(u);clear();}
        close();commit(existing?'已保存用户设置':'已添加用户');
      };
      refresh();refreshRoutes();
    });
  }
  searchField.oninput=()=>{search=searchField.value.trim().toLowerCase();page=1;draw();};
  main.onclick=e=>{
    const b=e.target.closest('[data-lu]');
    if(!b)return;
    const item=b.closest('[data-lu-index]'), u=item&&users[Number(item.dataset.luIndex)];
    switch(b.dataset.lu) {
      case 'filter': filter=b.dataset.filter;page=1;break;
      case 'clear':clear();break;
      case 'prev':page--;break;
      case 'next':page++;break;
      case 'new':return edit();
      case 'edit':return edit(u);
      case 'sub':return subscription(u);
      case 'ips':return ips(u);
      case 'fold':
        if(expanded.has(u.id))expanded.delete(u.id);else expanded.add(u.id);
        item.classList.toggle('lu-expanded',expanded.has(u.id));b.setAttribute('aria-expanded',String(expanded.has(u.id)));return;
    }
    draw();
  };
  draw();
  return ()=>{main.onclick=null;searchField.oninput=null;};
}
