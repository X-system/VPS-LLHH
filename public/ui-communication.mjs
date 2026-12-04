import{esc,badge}from'./ui-kit.mjs';
const mounted=new WeakSet();
export function communicationCard(){return '<section class="communication-state" data-communication-state data-preserve><strong>服务器通信方式</strong><div role="status">正在读取状态…</div></section>';}
export function mountCommunication(holder,ctx){
 if(!holder||mounted.has(holder))return;mounted.add(holder);let busy=false,connected=false,waiting=0;
 async function refresh(){
  if(!holder.isConnected){if(!connected&&waiting++<75)setTimeout(refresh,200);return;}connected=true;if(busy)return;busy=true;
  try{
   const data=await ctx.api('att-communication'),cert=data.ipCertificate||{},date=at=>new Date(at).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false});
   const limited=/限制|too many|rateLimited/i.test(cert.lastError||'');const label=cert.state==='trusted'?'IP证书有效':limited?'IP证书申请受限':cert.state==='exhausted'?'IP证书未签发':cert.state==='waiting'?'等待自动申请IP证书':'IP证书待确认';
   holder.innerHTML=`<div class="communication-heading"><strong>服务器通信方式</strong>${cert.lastError?`<span class="communication-help" tabindex="0" aria-label="查看证书状态说明" title="${esc(cert.lastError)}">?</span>`:''}</div><div class="communication-certificate">${badge(label,cert.state==='trusted'?'good':'warn')}${cert.nextAttemptAt?`<div class="communication-next"><span>下次自动检查</span><time>${esc(date(cert.nextAttemptAt))}</time></div>`:''}</div>${(data.peers||[]).map(peer=>`<div class="communication-peer"><div class="communication-heading"><strong>${esc(peer.name)}</strong><span title="${esc(peer.detail||'')}">${badge(({ip:'IP HTTPS',domain:'域名 HTTPS',http:'HTTP'})[peer.mode]||'等待连接',peer.mode==='http'?'warn':peer.confirmed?'good':'info')}</span></div><div class="communication-address" title="${esc(peer.url)}">${esc(peer.url)}</div>${peer.verifiedAt?`<div class="communication-next"><span>最近确认</span><time>${esc(date(peer.verifiedAt))}</time></div>`:''}</div>`).join('')}`;
  }catch(error){let note=holder.querySelector('[data-communication-error]');if(!note){note=document.createElement('span');note.dataset.communicationError='';note.className='status-badge warn';holder.append(note);}note.textContent='状态暂未更新';note.title=error.message;}
  finally{busy=false;if(holder.isConnected)setTimeout(refresh,15000);}
 }
 void refresh();
}
