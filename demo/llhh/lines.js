import {watchButton,watchDialog} from './line-watch.js';

const protocols = ['HY2', 'Trojan', 'VMess'];
const places = [
  ['us','美国 · 洛杉矶'], ['us','美国 · 西雅图'], ['jp','日本 · 东京'],
  ['sg','新加坡'], ['hk','中国 · 香港'], ['tw','中国 · 台北'], ['de','德国 · 法兰克福']
];

function segments(options) {
  return `<div class="fl-segments" role="group" aria-label="筛选范围">
    ${options.map(([value,title],i)=>`<button data-segment="${value}" aria-pressed="${!i}">${title}</button>`).join('')}
  </div>`;
}
function searchBar(ctx,title) {
  return `<label class="fl-search">${ctx.icon('search',17)}<input type="search" aria-label="${title}" placeholder="${title}" autocomplete="off"></label>`;
}
function noMatch(ctx) {
  return `<div class="fl-empty card">${ctx.icon('search',26)}没有匹配的结果<button class="btn" data-reset>清除筛选</button></div>`;
}
function filteredPage(root,ctx,toolbar,render) {
  root.innerHTML=`<section class="fl-page"><div class="fl-tools">${toolbar}</div><div data-results></div></section>`;
  const page=root.firstElementChild, results=page.querySelector('[data-results]');
  const search=page.querySelector('input[type=search]'), select=page.querySelector('select');
  const options=[...page.querySelectorAll('[data-segment]')];
  const update=()=>render(results,options.find(b=>b.ariaPressed==='true').dataset.segment,search.value.trim().toLowerCase(),select?.value);
  const choose=b=>{for(const item of options)item.ariaPressed=String(item===b);update()};
  search.oninput=update;
  if(select)select.onchange=update;
  for (const b of options)b.onclick=()=>choose(b);
  page.addEventListener('click',e=>{
    if(!e.target.closest('[data-reset]'))return;
    search.value='';
    if(select)select.value='';
    choose(options[0]);
  });
  return {page,results,update};
}
function edit(ctx,title,html,submit,commit,mount) {
  ctx.modal(title,`<form class="fl-form">${html}<div class="actions">
    <button type="button" class="btn" data-fl-cancel>取消</button><button class="btn primary" type="submit">${submit}</button>
  </div></form>`,(dialog,close)=>{
    const form=dialog.querySelector('.fl-form');
    form.querySelector('[data-fl-cancel]').onclick=close;
    form.addEventListener('input',e=>e.target.setCustomValidity(''));
    bindTabs(form);mount?.(form);
    form.onsubmit=e=>{
      e.preventDefault();
      for(const field of form.querySelectorAll('input[required]')){
        if(!field.value.trim()){
          field.setCustomValidity('请填写有效内容');
          field.reportValidity();
          return;
        }
      }
      const message=commit(new FormData(form),form);
      if(message){ctx.save(); close(); ctx.toast(message)}
    };
  });
}
function validName(ctx,name,current,form) {
  if(!ctx.nodes.some(n=>n!==current&&n.name.toLowerCase()===name.toLowerCase()))return true;
  const input=form.elements.namedItem('serverName');
  input.setCustomValidity('已有同名服务器');
  input.reportValidity();
  return false;
}
function createNode(ctx,done) {
  edit(ctx,'接入服务器',`
    <label class="field">服务器名称<input required name="serverName" maxlength="32" placeholder="例如 Tokyo 01" autocomplete="off"></label>
    <label class="field">所在区域<select name="region">${places.map(([,name],index)=>`<option value="${index}">${name}</option>`).join('')}</select></label>
    <label class="field">服务角色<select name="role"><option>中转</option><option>出口</option></select></label>
    <p class="fl-hint">本地演示会生成模拟节点，无需填写服务器凭据。</p>`,
    '添加演示节点',(data,form)=>{
      const name=data.get('serverName').trim(), role=data.get('role');
      if(!validName(ctx,name,null,form))return;
      const [flag,region]=places[Number(data.get('region'))],id='demo-'+Date.now();
      const lines=role==='出口'?[]:protocols.map((protocol,i)=>({
        id:id+'-'+i,name:`${name} · ${protocol} 直出`,protocol,exit:'直出',enabled:true,port:10200+i
      }));
      ctx.nodes.push({id,name,region,flag,role,online:true,up:0,down:0,cpu:4,ram:18,latency:86,lines});
      done(id);
      return `已添加 ${name}`;
    });
}
function connected(ctx,lines) {
  const ids=new Set(lines.map(line=>line.id));
  return ctx.users.filter(u=>u.enabled&&u.online&&u.lines.some(id=>ids.has(id))).length;
}
function resources(ctx,node) {
  const meter=(label,value,kind)=>`<div class="fl-meter ${kind}">
    <div><span>${label}</span><b>${node.online?Math.round(value)+'%':'—'}</b></div>
    <div class="fl-track"><i style="width:${node.online?Math.min(100,Math.max(0,value)):0}%"></i></div>
  </div>`;
  const speed=(label,direction,number)=>`<div><span>${ctx.icon(direction,15)}${label}</span><b>${node.online?Number(number.toFixed(1)):'—'}</b><span> Mbps</span></div>`;
  return `<div class="fl-speeds">
    ${speed('上传','arrow-up',node.up)}${speed('下载','arrow-down',node.down)}
    <div><span>${ctx.icon('activity',15)}延迟</span><b>${node.online?Math.round(node.latency):'—'}</b><span> ms</span></div>
  </div><div class="fl-load">${meter('CPU',node.cpu,'')}${meter('内存',node.ram,'ram')}</div>`;
}
function nodeHeader(ctx,node) {
  return `<div class="fl-identity"><span class="fl-flag">${ctx.flag(node.flag)}</span>
    <div><strong title="${ctx.esc(node.name)}">${ctx.esc(node.name)}</strong><span>${ctx.esc(node.region)}</span></div>
    <span class="pill ${node.online?'green':''}"><i></i>${node.online?'在线':node.paused?'已暂停':'离线'}</span>
  </div>`;
}
function usable(ctx,node,l) {
  return !!(node.online&&l.enabled&&(l.exit==='直出'||ctx.nodes.some(n=>n.role==='出口'&&n.online&&(!l.exitId||l.exitId===n.id))));
}
function tabFields(panes) {
  return `<div class="fl-tabs">${panes.map(([title],i)=>`<button type="button" data-tab="${i}" aria-pressed="${!i}">${title}</button>`).join('')}</div>`+
    panes.map(([,body],i)=>`<section class="fl-pane" data-pane="${i}" ${i?'hidden':''}>${body}</section>`).join('');
}
function bindTabs(form) {
  const buttons=form.querySelectorAll('[data-tab]');
  const choose=id=>{
    for(const b of buttons)b.ariaPressed=String(b.dataset.tab===id);
    for(const pane of form.querySelectorAll('[data-pane]'))pane.hidden=pane.dataset.pane!==id;
  };
  for(const b of buttons)b.onclick=()=>choose(b.dataset.tab);
  let invalid=false;
  form.addEventListener('invalid',e=>{
    const pane=e.target.closest('[data-pane]');
    if(pane&&!invalid){choose(pane.dataset.pane);invalid=true;queueMicrotask(()=>invalid=false)}
  },true);
}
function showNode(ctx,node,update) {
  const {esc}=ctx;
  const online=node.lines.filter(l=>usable(ctx,node,l)), relay=node.role!=='出口';
  const state=`${nodeHeader(ctx,node)}
    <section class="fl-insight">${resources(ctx,node)}</section>
    <div class="fl-info"><span>服务角色<b>${esc(node.role)}服务器</b></span><span>可用线路<b>${online.length} / ${node.lines.length}</b></span>
      <span>在线授权用户<b>${connected(ctx,online)} 人</b></span></div>
    <label class="field">服务器名称<input name="serverName" required maxlength="32" value="${esc(node.name)}" autocomplete="off"></label>
    <label class="fl-opt"><input type="checkbox" name="online" ${node.online?'checked':''}>启用服务</label>
    <p class="fl-hint">停用时，${relay?'此服务器的所有线路会一起暂停。':'经此出口的家宽线路将停止转发，保留直出线路。'}</p>`;
  const network=`<label class="field">绑定域名<input name="domain" autocomplete="off" maxlength="253" placeholder="node.example.com" value="${esc(node.domain||'')}"></label>
    <label class="field">TCP 拥塞控制<select name="tcp">${['系统默认','BBR','CUBIC'].map(t=>`<option ${node.tcp===t?'selected':''}>${t}</option>`).join('')}</select></label>
    ${relay?`<div class="field">已启用协议<div class="fl-checks">${protocols.map(p=>`<label class="fl-opt"><input type="checkbox" name="proto" value="${p}" ${node.lines.some(l=>l.protocol===p&&l.enabled)?'checked':''}>${p}</label>`).join('')}</div></div>
    <p class="fl-hint">取消勾选会停用对应线路。首次启用协议会创建一条直出线路，端口和出口可以在线路详情修改。</p>`:''}
    <p class="fl-hint">上述配置仅保存在本地演示中。</p>`;
  const threshold=`<label class="field">带宽上限（Mbps）<input name="bandwidth" type="number" min="1" max="1000000" value="${Number(node.bandwidth||1000)}" required></label>
    <label class="fl-opt"><input type="checkbox" name="alarm" ${node.alarm?'checked':''}>启用带宽提醒</label>
    <label class="field">使用率达到（%）<input type="number" name="threshold" min="1" max="100" value="${Number(node.threshold||90)}" required></label>
    <label class="field">持续时间（分钟）<input type="number" name="minutes" min="1" max="1440" value="${Number(node.minutes||5)}" required></label>`;
  edit(ctx,'服务器详情',tabFields([['基本信息',state],['网络配置',network],['带宽提醒',threshold]]),'保存修改',(data,form)=>{
    const name=data.get('serverName').trim();
    if(!validName(ctx,name,node,form))return;
    const domain=data.get('domain').trim().toLowerCase();
    if(domain&&!/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(domain)){
      const field=form.elements.namedItem('domain');
      field.setCustomValidity('请输入有效的域名');field.reportValidity();return;
    }
    node.name=name;node.online=data.has('online');node.paused=!node.online;
    node.tcp=data.get('tcp');node.domain=domain;node.alarm=data.has('alarm');
    for(const k of ['threshold','minutes','bandwidth'])node[k]=Number(data.get(k));
    if(relay)for(const protocol of protocols){
      const on=data.getAll('proto').includes(protocol);
      const lines=node.lines.filter(l=>l.protocol===protocol);
      if(on===lines.some(l=>l.enabled))continue;
      if(!on){lines.forEach(l=>l.enabled=false);continue}
      if(lines.length){(lines.find(l=>l.exit==='直出')||lines[0]).enabled=true;continue}
      let port=10200;while(node.lines.some(l=>Number(l.port)===port))port++;
      node.lines.push({id:`route-${protocol}-${Date.now()}`,name:`${name} · ${protocol} 直出`,protocol,port,enabled:true,exit:'直出'});
    }
    update();return '服务器设置已保存';
  });
}
function showLine(ctx,node,line,update) {
  const {esc,users,nodes}=ctx;
  const exits=nodes.filter(n=>n.role==='出口');
  const assigned=users.filter(u=>u.lines.includes(line.id)).length;
  const options=`<div class="fl-info">
      <span>服务器<b>${esc(node.name)}</b></span>
      <span>状态<b>${usable(ctx,node,line)?'运行中':line.enabled?'待恢复':'已停用'}</b></span>
      <span>已分配<b>${assigned} 人</b></span>
    </div>
    <label class="field">线路名称<input name="lineName" value="${esc(line.name)}" maxlength="64" required autocomplete="off"></label>
    <div class="fl-split">
      <label class="field">协议<select name="protocol">${protocols.map(p=>`<option ${line.protocol===p?'selected':''}>${p}</option>`).join('')}</select></label>
      <label class="field">监听端口<input type="number" inputmode="numeric" name="port" min="1" max="65535" required value="${Number(line.port)}"></label>
    </div>
    <label class="field">流量出口<select name="exit">
      <option value="">本机直出</option>
      ${line.exit==='家宽'?'<option disabled selected value="unknown">请选择家宽出口</option>':''}
      ${exits.map((n,i)=>`<option value="${i}" ${line.exit==='家宽'&&(line.exitId?n.id===line.exitId:i===0)?'selected':''}>家宽 · ${esc(n.name)}${n.online?'':'（已暂停）'}</option>`).join('')}</select></label>
    <label class="fl-opt"><input type="checkbox" name="enabled" ${line.enabled?'checked':''}>启用线路</label>`;
  const grants=users.length?`<div class="fl-grants">${users.map((u,i)=>`<label class="fl-opt"><input type="checkbox" name="grant" value="${i}" ${u.lines.includes(line.id)?'checked':''}><span>${esc(u.name)}</span></label>`).join('')}</div>`:'尚无用户';
  edit(ctx,'线路详情',tabFields([['基础设置',options],['用户授权',grants]]),'保存修改',(data,form)=>{
    const port=Number(data.get('port')),protocol=data.get('protocol');
    if(node.lines.some(l=>l!==line&&Number(l.port)===port&&(l.protocol==='HY2')===(protocol==='HY2'))){
      const field=form.elements.namedItem('port');
      field.setCustomValidity('该端口已被同一服务器上的其他线路占用');field.reportValidity();return;
    }
    const exit=data.get('exit');
    if(exit===null||exit==='unknown'){
      const field=form.elements.namedItem('exit');
      field.setCustomValidity('请选择流量出口');field.reportValidity();return;
    }
    line.name=data.get('lineName').trim();line.port=port;line.protocol=protocol;line.enabled=data.has('enabled');
    line.exit=exit===''?'直出':'家宽';line.exitId=exit===''?null:exits[Number(exit)].id;
    const selected=new Set(data.getAll('grant'));
    users.forEach((u,i)=>{
      if(selected.has(String(i))){if(!u.lines.includes(line.id))u.lines.push(line.id)}
      else if(u.lines.includes(line.id)){u.lines=u.lines.filter(id=>id!==line.id);if(!u.lines.length){u.online=false;u.ip=0}}
    });
    update();return '线路已更新';
  });
}
function openOrdering(ctx,update) {
  const {icon,nodes,esc}=ctx;
  const moves=`<div class="fl-moves"><button type="button" class="iconbtn" data-move="up" aria-label="上移">${icon('arrow-up',16)}</button>
    <button type="button" class="iconbtn" data-move="down" aria-label="下移">${icon('arrow-down',16)}</button></div>`;
  const rows=nodes.map((n,i)=>`<section data-order="${i}"><div class="fl-sort-head"><b>${esc(n.name)}</b>${moves}</div>
    <div>${n.lines.map((l,j)=>`<div data-order="${j}"><span>${esc(l.name)}</span>${moves}</div>`).join('')}</div>
    </section>`).join('');
  edit(ctx,'订阅设置',`<label class="field">订阅标题<input required maxlength="48" name="subscriptionTitle" value="${esc(ctx.settings.subscriptionTitle||'LLHH')}"></label>
    <div class="fl-sort-title">服务器与线路顺序</div><div class="fl-order">${rows}</div>`,
    '保存设置',(data,form)=>{
      const order=form.querySelector('.fl-order');
      const sorted=[...order.children].map(row=>{
        const server=nodes[Number(row.dataset.order)];
        server.lines=[...row.lastElementChild.children].map(item=>server.lines[Number(item.dataset.order)]);
        return server;
      });
      nodes.splice(0,nodes.length,...sorted);
      ctx.settings.subscriptionTitle=data.get('subscriptionTitle').trim();
      update();return '订阅设置已更新';
    },form=>{
      form.querySelector('.fl-order').onclick=e=>{
        const button=e.target.closest('[data-move]');
        if(!button)return;
        const row=button.closest('[data-order]');
        const up=button.dataset.move==='up';
        const near=up?row.previousElementSibling:row.nextElementSibling;
        if(!near)return;
        if(up)near.before(row);else near.after(row);
        button.focus({preventScroll:true});button.scrollIntoView({block:'nearest'});
      };
    });
}

export function nodesPage(root,ctx) {
  const {icon,esc,nodes}=ctx;
  let listMode=false;
  const amount=role=>nodes.filter(n=>!role||n.role===role).length;
  const toolbar=segments([['','全部'],['中转','中转'],['出口','出口']])+
    searchBar(ctx,'搜索名称或地区')+
    `<button class="iconbtn fl-mode" aria-label="切换到列表" title="切换到列表">${icon('list')}</button>
    <button class="btn primary fl-main" data-add>${icon('plus')}接入服务器</button>`;
  const {page,results,update}=filteredPage(root,ctx,toolbar,(out,role,term)=>{
    for(const b of page.querySelectorAll('[data-segment]')){
      const key=b.dataset.segment;
      b.innerHTML=`${key||'全部'} <span>${amount(key)}</span>`;
    }
    const shown=nodes.filter(n=>(!role||n.role===role)&&`${n.name} ${n.region}`.toLowerCase().includes(term));
    out.className=`fl-grid${listMode?' fl-list':''}`;
    out.innerHTML=shown.map(n=>`<article class="card fl-tile" data-id="${esc(n.id)}">
      ${nodeHeader(ctx,n)}${resources(ctx,n)}
      <footer>
       ${n.role==='出口'?`<span class="fl-role">${icon('network',16)}出口服务器</span>`:
        `<button class="fl-manage" data-lines>${icon('network',16)}${n.lines.length} 条线路${icon('arrow-up-right',15)}</button>`}
       <button class="fl-detail" data-detail>查看详情${icon('chevron-right',16)}</button>
      </footer>
    </article>`).join('')||noMatch(ctx);
  });
  const mode=page.querySelector('.fl-mode');
  mode.onclick=()=>{
    listMode=!listMode;
    mode.innerHTML=icon(listMode?'layout-grid':'list');
    mode.title=listMode?'切换到卡片':'切换到列表';
    mode.setAttribute('aria-label',mode.title);
    update();
  };
  results.onclick=e=>{
    const tile=e.target.closest('.fl-tile');
    if(!tile)return;
    const n=nodes.find(item=>String(item.id)===tile.dataset.id);
    if(e.target.closest('[data-lines]'))ctx.go('lines',n.id);
    if(e.target.closest('[data-detail]'))showNode(ctx,n,update);
  };
  const reveal=id=>{
    const tile=[...results.children].find(item=>item.dataset.id===String(id));
    if(!tile)return;
    tile.scrollIntoView({block:'nearest'});
    tile.classList.add('fl-reveal');
  };
  page.querySelector('[data-add]').onclick=()=>createNode(ctx,id=>{
    page.querySelector('input').value='';
    page.querySelector('[data-segment]').click();
    reveal(id);
  });
  update();
  if(ctx.focus)reveal(ctx.focus);
}
function rename(ctx,groups,update) {
  const {esc}=ctx;
  const all=groups.flatMap(g=>g.lines);
  let i=0;
  const body=groups.map(({node,lines})=>`<section class="fl-batch">
    <b>${esc(node.name)}</b>
    ${lines.map(l=>`<label>${esc(l.protocol)} · ${esc(l.exit)}<input name="line-${i++}" aria-label="${esc(l.name)}" required maxlength="64" value="${esc(l.name)}" autocomplete="off"></label>`).join('')}
  </section>`).join('');
  edit(ctx,'批量改名',`<div class="fl-batch-list">${body}</div>`,`保存 ${all.length} 条线路`,data=>{
    let total=0;
    all.forEach((line,j)=>{
      const value=data.get('line-'+j).trim();
      if(line.name!==value){line.name=value;total++}
    });
    update();return total?`已更新 ${total} 条线路`:'已保留原有名称';
  });
}
export function linesPage(root,ctx) {
  const {icon,nodes,esc}=ctx;
  const relays=()=>nodes.filter(n=>n.role!=='出口');
  const toolbar=segments([['','全部'],...protocols.map(p=>[p,p])])+searchBar(ctx,'搜索线路或端口')+
    `<label class="fl-choose"><select aria-label="筛选服务器">
       <option value="">全部服务器</option>
       ${relays().map(n=>`<option value="${esc(n.id)}" ${ctx.focus===n.id?'selected':''}>${esc(n.name)}</option>`).join('')}
     </select>${icon('chevron-down',16)}</label>
     <div class="fl-mini-actions"><button class="iconbtn fl-sort" title="订阅设置与排序" aria-label="订阅设置与排序" data-sort>${icon('sliders-horizontal',18)}</button>
     <button class="btn primary fl-main" data-rename>${icon('pencil',16)}批量改名</button></div>`;
  let visible=[];
  const {page,results,update}=filteredPage(root,ctx,toolbar,(out,protocol,term,id)=>{
    const select=page.querySelector('select');
    select.innerHTML='<option value="">全部服务器</option>'+relays().map(n=>`<option value="${esc(n.id)}">${esc(n.name)}</option>`).join('');
    select.value=id;
    visible=relays().filter(n=>!id||String(n.id)===id).map(node=>({node,lines:node.lines.filter(l=>
      (!protocol||l.protocol===protocol)&&`${node.name} ${l.name} ${l.port} ${l.exit} ${l.protocol}`.toLowerCase().includes(term))
    })).filter(group=>group.lines.length);
    page.querySelector('[data-rename]').disabled=!visible.length;
    out.className='card fl-routes';
    out.innerHTML=!visible.length?noMatch(ctx):`<div class="fl-columns fl-titles">
      <span>线路名称</span><span>协议</span><span>出口</span><span>端口</span><span>状态</span><span>自动巡检</span><span>启用</span><span>编辑</span>
    </div>`+visible.map(({node,lines},i)=>`<section data-group="${i}">
      <header><button data-node>${ctx.flag(node.flag)}<strong>${esc(node.name)}</strong>${icon('arrow-up-right',15)}</button>
       <span>${esc(node.region)}</span><b>${lines.length} 条线路</b>
      </header>
      ${lines.map((l,j)=>`<div class="fl-columns fl-row" data-row="${j}">
        <button class="fl-name" data-edit title="${esc(l.name)}">${esc(l.name)}</button>
        <span class="fl-protocol" data-protocol="${esc(l.protocol)}">${esc(l.protocol)}</span>
        <span class="fl-exit">${esc(l.exit)}</span>
        <span class="fl-port">${Number(l.port)}</span>
        <span class="fl-status ${usable(ctx,node,l)?'good':''}"><i></i>${!l.enabled?'已停用':usable(ctx,node,l)?'运行中':node.online?'出口暂停':'离线'}</span>
        ${watchButton(ctx,node,l,usable(ctx,node,l))}
        <button class="fl-toggle" role="switch" aria-label="启用 ${esc(l.name)}" aria-checked="${!!l.enabled}" data-toggle></button>
        <button class="iconbtn" aria-label="编辑 ${esc(l.name)}" data-edit>${icon('pencil',16)}</button>
      </div>`).join('')}
    </section>`).join('');
  });
  page.querySelector('[data-sort]').onclick=()=>openOrdering(ctx,update);
  page.querySelector('[data-rename]').onclick=()=>rename(ctx,visible,update);
  results.onclick=e=>{
    const section=e.target.closest('[data-group]');
    if(!section)return;
    const group=visible[Number(section.dataset.group)];
    if(e.target.closest('[data-node]')){ctx.go('nodes',group.node.id);return}
    const row=e.target.closest('[data-row]');
    if(!row)return;
    const line=group.lines[Number(row.dataset.row)];
    if(e.target.closest('[data-watch]'))return watchDialog(ctx,group.node,line,usable(ctx,group.node,line));
    if(e.target.closest('[data-edit]'))showLine(ctx,group.node,line,update);
    if(e.target.closest('[data-toggle]')){
      line.enabled=!line.enabled;
      const selector=`[data-group="${section.dataset.group}"] [data-row="${row.dataset.row}"] [data-toggle]`;
      ctx.save();update();
      results.querySelector(selector)?.focus({preventScroll:true});
      ctx.toast(`${line.name} 已${line.enabled?'启用':'停用'}`);
    }
  };
  update();
}
