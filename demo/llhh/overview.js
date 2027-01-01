const fmt=n=>Number(n.toFixed(2)).toLocaleString('en-US');
const eligible=u=>u.enabled&&(!u.expiry||u.expiry>=new Date(Date.now()+28800000).toISOString().slice(0,10))&&(!u.quota||u.used<u.quota);
const available=(n,l,nodes)=>n.online&&l.enabled&&(l.exit==='直出'||nodes.some(x=>x.online&&x.role==='出口'&&(!l.exitId||x.id===l.exitId)));
const span=[5,60,1440,10080,43200],ranges=['5 分钟','1 小时','24 小时','7 天','30 天'];
const palette=['#007aff','#08b58e','#8659ef','#ff8b30'];
function curve(arr,w=100,h=40,max=100){
 const pts=arr.map((v,i)=>[i*w/(arr.length-1),h-h*v/max]);
 let path='M'+pts[0].join(',');
 for(let i=1;i<pts.length;i++){
 const [x,y]=pts[i], [x0,y0]=pts[i-1],dx=(x-x0)*.43;
 path+=' C'+(x0+dx)+','+y0+' '+(x-dx)+','+y+' '+x+','+y;
 }return path;
}
function area(id,path,color,w,h,width){
 return '<defs><linearGradient id="'+id+'" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="'+color+'" stop-opacity=".24"/><stop offset="1" stop-color="'+color+'" stop-opacity=".012"/></linearGradient></defs><path d="'+path+' V'+h+'H0Z" fill="url(#'+id+')"/><path d="'+path+'" fill="none" stroke="'+color+'" stroke-width="'+width+'" stroke-linecap="round" vector-effect="non-scaling-stroke"/>';
}
const sparklines=[[17,26,33,28,42,37,54,43,47,67,75,61,57,76,70,88],[26,32,50,42,48,51,61,42,49,76,66,73,65,72,89],[19,33,31,47,43,61,43,56,52,50,68,81,72,77,93],[17,22,42,30,36,29,38,61,49,52,67,51,63,79,75,93]];
function cards(ctx){
 const {nodes,users,icon}=ctx,total=users.reduce((s,u)=>s+u.used,0),ls=nodes.flatMap(n=>n.lines);
 const rows=[
 ['users','在线用户',users.filter(u=>u.online&&eligible(u)).length,'/ '+users.length,'users'],
 ['server','在线服务器',nodes.filter(n=>n.online).length,'/ '+nodes.length,'nodes'],
 ['waypoints','可用线路',nodes.reduce((s,n)=>s+n.lines.filter(l=>available(n,l,nodes)).length,0),'/ '+ls.length,'lines'],
 ['arrow-left-right','本月流量',total>=1024?(total/1024).toFixed(2):fmt(total),total>=1024?'TB':'GB','traffic']];
 return '<section class="kpis">'+rows.map(([i,title,v,s,url],k)=>'<button class="kpi card" style="--accent:'+palette[k]+'" data-go="'+url+'"><span class="k-label"><i>'+icon(i,19)+'</i>'+title+'</span><span class="k-bottom"><span><b>'+v+'</b> '+s+'</span><svg viewBox="0 0 104 44" preserveAspectRatio="none" aria-hidden="true">'+area('k'+k,curve(sparklines[k],104,44),palette[k],104,44,2.1)+'</svg></span></button>').join('')+'</section>'
}
function nowLabel(ts,range){
 const d=new Date(ts),p=n=>String(n).padStart(2,'0');
 return range>=3?(d.getMonth()+1)+'/'+d.getDate():p(d.getHours())+':'+p(d.getMinutes())+(range===0?':'+p(d.getSeconds()):'');
}
function chart(ctx){
 return '<section class="card plotcard"><header><h2>流量趋势</h2><div class="segments">'+ranges.map((r,i)=>'<button data-r="'+i+'" aria-pressed="'+(i===2)+'">'+r+'</button>').join('')+'</div></header><div class="legend">'+['下载','上传'].map((v,i)=>'<button data-series="'+i+'" style="--accent:'+palette[i]+'" aria-pressed="true"><span>'+ctx.icon(i?'arrow-up':'arrow-down',16)+v+'</span><strong></strong> Mbps</button>').join('')+'</div><div class="plot" role="img" aria-label="下载与上传趋势" tabindex="0"><div class="grid"></div><svg class="chart" viewBox="0 0 660 220" preserveAspectRatio="none"></svg><div class="axis"></div><div class="cross" hidden><i></i><i></i><div></div></div></div></section>';
}
function mount(root,ctx){
 let range=2,vals,max,last=0,now=Date.now(),cursor=-1;
 const get=s=>root.querySelector(s),all=s=>root.querySelectorAll(s),plot=get('.plot'),cross=get('.cross');
 const peak=[33,40,36,38,54,46,59,69,54,51,39,42,35,48,42,50,68,64,58,76,87,70,61,49,55,50,51,39,42,54,58,63,58,79,68,74,89,96,78,81,64,53,62,55,60,71,66,73,82];
 const time=i=>nowLabel(now-(1-i/(vals[0].length-1))*span[range]*60000,range);
 const active=[true,true];
 function point(i){
  cursor=i;cross.hidden=i<0;if(i<0)return;
  const left=i/(vals[0].length-1);cross.style.left=left*100+'%';cross.classList.toggle('reverse',left>.53);
  cross.querySelectorAll('i').forEach((dot,j)=>{dot.hidden=!active[j];dot.style.top=(100-vals[j][i]/max*100)+'%';dot.style.background=palette[j]});
  cross.querySelector('div').innerHTML='<b>'+time(i)+'</b>'+vals.map((v,j)=>active[j]?'<span>'+(j?'上传':'下载')+' '+v[i].toFixed(1)+' Mbps</span>':'').join('')
 }
 function update(){
  now=Date.now();const scale=ctx.nodes.filter(n=>n.online&&n.lines.some(l=>available(n,l,ctx.nodes)));
  const speeds=['down','up'].map((k,j)=>scale.reduce((s,n)=>s+n[k],0)*(1+.036*Math.sin(now/11000+j)));
  vals=speeds.map((v,j)=>peak.map((p,i)=>{const x=range===2?p:peak[(i+range*9+6)%peak.length];return Math.max(0,v*(j?(peak[(i+4)%peak.length]+Math.sin(i+range)*19+5)/58:x/82))}));
  last=peak.length-1;vals.forEach((v,j)=>{v[last]=speeds[j];get('[data-series="'+j+'"] strong').textContent=v[last].toFixed(1)});
  const high=Math.max(...vals.flatMap((v,j)=>active[j]?v:[])),step=high>250?125:high>75?25:5;
  max=Math.max(4*step,Math.ceil(high/(step*4))*step*4);
  get('.grid').innerHTML=Array.from({length:5},(_,i)=>'<span style="top:'+i*25+'%"><i>'+max*(4-i)/4+'</i></span>').join('');
  get('.axis').innerHTML=Array.from({length:plot.clientWidth<435?4:7},(_,i,a)=>'<span>'+time(i*(plot.clientWidth<435?16:8))+'</span>').join('');
  get('.chart').innerHTML=vals.map((v,j)=>active[j]?area('graph'+j,curve(v,660,220,max),palette[j],660,220,2.6):'').join('');
  point(cursor);
 }
 plot.onpointermove=plot.onpointerdown=e=>{const b=plot.getBoundingClientRect();point(Math.min(last,Math.max(0,Math.round(last*(e.clientX-b.left)/b.width))))};
 plot.onpointerleave=()=>point(-1);plot.onblur=()=>point(-1);
 plot.onkeydown=e=>{if(e.key==='Escape')point(-1);if(e.key==='ArrowRight'||e.key==='ArrowLeft'){e.preventDefault();point(Math.min(last,Math.max(0,cursor<0?last:cursor+(e.key==='ArrowRight'?1:-1))))}};
 for(const btn of all('[data-r]'))btn.onclick=()=>{range=+btn.dataset.r;all('[data-r]').forEach(b=>b.setAttribute('aria-pressed',b===btn));point(-1);update()};
 for(const btn of all('[data-series]'))btn.onclick=()=>{const i=+btn.dataset.series;active[i]=!active[i];if(!active[1-i]&&!active[i])active[1-i]=true;all('[data-series]').forEach((b,j)=>b.setAttribute('aria-pressed',active[j]));update()};
 update();const ro=new ResizeObserver(update);ro.observe(plot);const timer=setInterval(()=>{if(!document.hidden){update();const t=document.querySelector('.date time');if(t)t.textContent=new Date().toLocaleTimeString('zh-CN',{hour12:false})+' 更新'}},10000);
 return ()=>{clearInterval(timer);ro.disconnect()};
}
function nodeList({nodes,icon,esc,flag}){
 return '<section class="servercard card"><header><h2>服务器状态</h2><button class="link" data-go="nodes">全部'+icon('chevron-right',15)+'</button></header><div class="serverlist">'+nodes.map(n=>'<button data-server="'+esc(n.id)+'">'+flag(n.flag)+'<b>'+esc(n.name)+'</b><span class="latency">'+(n.online?n.latency+' ms':'—')+'</span><span class="serverstate '+(n.online?'on':'')+'"><i></i>'+(n.online?'在线':n.paused?'已停止':'离线')+'</span></button>').join('')+'</div></section>'
}
export function dashboard(root,ctx){
 root.innerHTML=cards(ctx)+'<div class="duo">'+chart(ctx)+nodeList(ctx)+'</div>';
 for(const b of root.querySelectorAll('[data-server]'))b.onclick=()=>ctx.go('nodes',b.dataset.server);
 return mount(root,ctx)
}
