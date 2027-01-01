// Store only anonymous geometry, never rendered text or account data.
export function rememberLayout(container,id){
 if(container.hasAttribute('aria-busy')||!container.querySelector('.view'))return;
 const root=container.getBoundingClientRect(),boxes=[];
 for(const item of container.querySelectorAll('.card,.fl-tools,.lu-tools')){
  if(item.parentElement.closest('.card'))continue;
  const rect=item.getBoundingClientRect();
  if(!rect.width||!rect.height)continue;
  boxes.push([rect.x-root.x,rect.y-root.y,rect.width,rect.height,item.matches('.fl-tools,.lu-tools')]);
  if(boxes.length>=48)break
 }
 if(!boxes.length)return;
 try{sessionStorage.setItem('demo-geometry-'+id,JSON.stringify({width:root.width,height:root.height,viewport:innerWidth,boxes}))}catch{}
}
function previous(container,id){
 try{
  const geo=JSON.parse(sessionStorage.getItem('demo-geometry-'+id));
  if(!geo||geo.viewport!==innerWidth||Math.abs(geo.width-container.getBoundingClientRect().width)>.5)return null;
  const wrap=document.createElement('div');wrap.className='sk-page sk-measured';wrap.inert=true;wrap.setAttribute('aria-hidden','true');wrap.style.height=geo.height+'px';
  for(const [x,y,w,h,tool] of geo.boxes){
   const item=document.createElement('div');item.className='sk-block'+(tool?' sk-tool':'');
   Object.assign(item.style,{left:x+'px',top:y+'px',width:w+'px',height:h+'px'});
   if(tool)item.innerHTML='<i></i><i></i><i></i>';
   else{
    item.innerHTML='<i></i>';
    if(h<170)item.innerHTML+='<i class="sk-value"></i>';
    else if(id==='overview'&&x===0)item.innerHTML+='<i class="sk-graph"></i>';
    else for(let k=0;k<Math.min(24,Math.floor((h-44)/51));k++)item.innerHTML+='<div><i></i><i></i></div>';
   }
   wrap.append(item)
  }
  return wrap
 }catch{return null}
}
export function skeleton(container,id){
 container.setAttribute('aria-busy','true');
 const measured=previous(container,id);
 if(measured){container.replaceChildren(measured);return}
 const bar=(w,h=14)=>'<i style="width:'+w+'%;height:'+h+'px"></i>';
 const repeat=(n,v)=>Array(n).fill(v).join('');
 const card=s=>'<div class="placeholder">'+s+'</div>';
 const row='<div class="sk-row">'+bar(8,30)+bar(29)+bar(14)+bar(12)+bar(10,24)+'</div>';
 const grid=(s,n=2)=>'<div class="sk-grid" style="--cols:'+n+'">'+s+'</div>';
 const fields=n=>card(bar(32,20)+repeat(n,'<div class="sk-row">'+bar(12,30)+bar(40)+bar(24,25)+'</div>'));
 const tools='<div class="sk-row">'+bar(24,38)+bar(32,38)+bar(15,38)+'</div>';
 const table=card(bar(20,20)+repeat(8,row));
 const layouts={
  overview:'<div class="kpis">'+repeat(4,'<div class="kpi card"><span class="k-label"><i></i>'+bar(45)+'</span><span class="k-bottom"><b style="visibility:hidden">0</b>'+bar(70,28)+'</span></div>')+'</div><div class="duo"><div class="card plotcard">'+bar(32,20)+bar(52,30)+bar(100,226)+'</div><div class="card servercard">'+bar(40,24)+repeat(6,row)+'</div></div>',
  users:tools+table,lines:tools+table,
  nodes:tools+grid(repeat(6,fields(3)),3),
  settings:grid(fields(4)+fields(3)+fields(3)+fields(2)),
  bark:grid(fields(3)+fields(7))
 };
 container.setAttribute('aria-busy','true');
 container.innerHTML='<div class="sk-page" inert aria-hidden="true">'+(Object.hasOwn(layouts,id)?layouts[id]:layouts.overview)+'</div>'
}
