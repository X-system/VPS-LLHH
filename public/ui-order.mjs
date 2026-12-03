import{icon}from'./ui-kit.mjs';
const pointerSorters=new WeakMap();
export function installPointerSorting(container,{rowSelector,active=()=>true,busy=()=>false,block=row=>[row],allowed=(source,target)=>source.parentElement===target.parentElement,targetBlock=row=>[row],onStart=()=>{},onEnd=()=>{}}){
 pointerSorters.get(container)?.();let drag=null,suppressUntil=0;
 const rows=()=>[...container.querySelectorAll(rowSelector)].filter(row=>!row.classList.contains('order-drop-placeholder'));
 function restore(d){for(const[parent,children]of d.parents)for(const child of children)if(child.parentElement===parent)parent.append(child);}
 function finish(cancelled){const d=drag;if(!d)return;drag=null;cancelAnimationFrame(d.frame);if(d.started){
  const positions=new Map(rows().map(row=>[row,row.getBoundingClientRect().top]));
  if(cancelled)restore(d);else for(const row of d.items)d.marker.parentElement.insertBefore(row,d.marker);
  d.marker.remove();d.ghost.remove();for(const row of d.items)row.classList.remove('order-drag-source');document.documentElement.classList.remove('order-drag-active');
  const changed=!cancelled&&d.order.some((row,i)=>rows()[i]!==row);suppressUntil=performance.now()+450;
  if(!matchMedia('(prefers-reduced-motion: reduce)').matches)for(const row of rows()){const delta=positions.get(row)-row.getBoundingClientRect().top;if(Number.isFinite(delta)&&Math.abs(delta)>1)row.animate([{transform:`translateY(${delta}px)`},{transform:'translateY(0)'}],{duration:170,easing:'cubic-bezier(.2,.7,.2,1)'});}
  onEnd({cancelled,changed});
 }try{container.releasePointerCapture(d.id);}catch{}}
 function scroller(row){for(let parent=row.parentElement;parent;parent=parent.parentElement)if(/auto|scroll/.test(getComputedStyle(parent).overflowY)&&parent.scrollHeight>parent.clientHeight+2)return parent;return document.scrollingElement;}
 function preview(d){
  const rect=d.items[0].getBoundingClientRect(),height=d.items.reduce((sum,row)=>sum+row.getBoundingClientRect().height,0);d.offsetX=Math.max(0,Math.min(rect.width,d.startX-rect.left));d.offsetY=Math.max(0,Math.min(rect.height,d.startY-rect.top));
  const ghost=document.createElement('div');ghost.className='order-drag-ghost';ghost.setAttribute('aria-hidden','true');ghost.inert=true;ghost.style.width=rect.width+'px';
  let holder=ghost;if(d.row.tagName==='TR'){const table=document.createElement('table');table.className=d.row.closest('table').className;holder=document.createElement('tbody');table.append(holder);ghost.append(table);}
  for(const row of d.items.slice(0,4)){const clone=row.cloneNode(true);clone.removeAttribute('id');clone.removeAttribute('draggable');clone.querySelectorAll('[id]').forEach(el=>el.removeAttribute('id'));holder.append(clone);}if(d.items.length>4){const more=document.createElement('div');more.className='order-drag-more';more.textContent='共 '+d.items.length+' 项';ghost.append(more);}document.body.append(ghost);
  const marker=document.createElement(d.row.tagName==='TR'?'tr':'div');marker.className='order-drop-placeholder';let slot=marker;if(marker.tagName==='TR'){slot=document.createElement('td');slot.colSpan=d.row.cells.length;marker.append(slot);}const label=document.createElement('div');label.className='order-placeholder-label';label.style.height=Math.max(44,Math.min(220,height))+'px';label.textContent=d.items.length>1?'松开后放置这组线路':'松开后放在这里';slot.append(label);d.items[0].before(marker);
  d.marker=marker;d.ghost=ghost;d.started=true;for(const row of d.items)row.classList.add('order-drag-source');document.documentElement.classList.add('order-drag-active');onStart();
 }
 function position(d){
  d.ghost.style.transform=`translate3d(${d.x-d.offsetX}px,${d.y-d.offsetY}px,0)`;
  const bounds=container.getBoundingClientRect();d.valid=d.x>=bounds.left&&d.x<=bounds.right&&d.y>=bounds.top&&d.y<=bounds.bottom;
  let target=document.elementFromPoint(d.x,d.y)?.closest(rowSelector);if(!target||!container.contains(target)||d.items.includes(target))target=null;
  if(!target&&d.valid){const remaining=rows().filter(row=>!d.items.includes(row));if(remaining.length&&d.y<remaining[0].getBoundingClientRect().top)target=remaining[0];else if(remaining.length&&d.y>remaining.at(-1).getBoundingClientRect().bottom)target=remaining.at(-1);}
  if(target){if(!allowed(d.row,target)){d.valid=false;}else{const targets=targetBlock(target).filter(row=>!d.items.includes(row));if(targets.length){const rect=target.getBoundingClientRect(),after=d.y>rect.top+rect.height/2,anchor=after?targets.at(-1).nextSibling:targets[0];if(anchor!==d.marker)targets[0].parentElement.insertBefore(d.marker,anchor);}}}
  d.ghost.classList.toggle('order-drag-invalid',!d.valid);
 }
 function tick(){const d=drag;if(!d?.started)return;if(!container.isConnected)return finish(true);const viewport=d.scroll===document.scrollingElement?{top:0,bottom:innerHeight}:d.scroll.getBoundingClientRect(),edge=54;let dy=0;if(d.y<viewport.top+edge)dy=-Math.ceil(18*Math.min(1,(viewport.top+edge-d.y)/edge));else if(d.y>viewport.bottom-edge)dy=Math.ceil(18*Math.min(1,(d.y-viewport.bottom+edge)/edge));if(dy)d.scroll.scrollTop+=dy;position(d);d.frame=requestAnimationFrame(tick);}
 function down(event){suppressUntil=0;if(!active()||busy()||event.button!==0||event.isPrimary===false||drag)return;const row=event.target.closest(rowSelector);if(!row||!container.contains(row))return;const handle=event.target.closest('[data-line-sort],[data-controller-line-sort],[data-server-sort],[data-node-sort],[data-peer-drag]');if(!handle&&event.target.closest('button,input,select,textarea,[contenteditable="true"]'))return;event.preventDefault();const items=block(row,event);if(!items?.length)return;const parents=new Map(items.map(item=>[item.parentElement,[...item.parentElement.children]]));drag={id:event.pointerId,row,items,parents,order:rows(),startX:event.clientX,startY:event.clientY,x:event.clientX,y:event.clientY,started:false,scroll:scroller(row)};container.setPointerCapture(event.pointerId);}
 function move(event){const d=drag;if(!d||event.pointerId!==d.id)return;event.preventDefault();d.x=event.clientX;d.y=event.clientY;if(!d.started&&Math.hypot(d.x-d.startX,d.y-d.startY)>=6){preview(d);tick();}else if(d.started)position(d);}
 const up=event=>{if(drag&&event.pointerId===drag.id){if(drag.started)position(drag);finish(drag.started&&!drag.valid);}},cancel=()=>finish(true),native=event=>{if(active()){event.preventDefault();event.stopPropagation();}},click=event=>{if(performance.now()<suppressUntil||drag?.started||active()&&event.target.closest('a')){event.preventDefault();event.stopImmediatePropagation();}},key=event=>{if(drag&&event.key==='Escape'){event.preventDefault();event.stopPropagation();finish(true);}},hidden=()=>{if(document.hidden)finish(true);};
 container.addEventListener('pointerdown',down);container.addEventListener('pointermove',move);container.addEventListener('pointerup',up);container.addEventListener('pointercancel',cancel);container.addEventListener('lostpointercapture',cancel);container.addEventListener('dragstart',native);container.addEventListener('drop',native);container.addEventListener('click',click,true);document.addEventListener('keydown',key,true);window.addEventListener('blur',cancel);document.addEventListener('visibilitychange',hidden);
 const detached=new MutationObserver(()=>{if(!container.isConnected)cleanup();});detached.observe(document.body,{childList:true,subtree:true});const cleanup=()=>{detached.disconnect();finish(true);container.removeEventListener('pointerdown',down);container.removeEventListener('pointermove',move);container.removeEventListener('pointerup',up);container.removeEventListener('pointercancel',cancel);container.removeEventListener('lostpointercapture',cancel);container.removeEventListener('dragstart',native);container.removeEventListener('drop',native);container.removeEventListener('click',click,true);document.removeEventListener('keydown',key,true);window.removeEventListener('blur',cancel);document.removeEventListener('visibilitychange',hidden);};pointerSorters.set(container,cleanup);return cleanup;
}
export function controllerOrderHandles(){return `<span class="inline-order controller-order-handles" hidden><button type="button" data-server-sort title="拖动整组服务器线路">整组</button><button type="button" data-controller-line-sort title="拖动本条线路">${icon('grip')}</button></span>`;}
export function installControllerOrder(card,{save,onSaved}){
 const rows=()=>[...card.querySelectorAll('[data-node-line]')],group=row=>row.dataset.nodeLine;
 const snapshot=()=>({groups:[...new Set(rows().map(group))],lines:Object.fromEntries([...new Set(rows().map(group))].map(id=>[id,rows().filter(r=>group(r)===id).map(r=>r.dataset.lineKey)]))});
 const toolbar=document.createElement('div');toolbar.className='order-toolbar controller-order-toolbar';toolbar.innerHTML='<button type="button" data-sort-start>排序</button><button type="button" data-sort-save hidden>保存</button><button type="button" data-sort-cancel hidden>取消</button><span role="status"></span>';card.querySelector('header').append(toolbar);
 let editing=false,busy=false,dragged=null,original;const start=toolbar.querySelector('[data-sort-start]'),confirm=toolbar.querySelector('[data-sort-save]'),cancel=toolbar.querySelector('[data-sort-cancel]'),note=toolbar.querySelector('[role=status]');
 function mode(value){editing=value;card.dataset.sorting=String(value);start.hidden=value;confirm.hidden=cancel.hidden=!value;for(const row of rows()){row.draggable=false;row.querySelector('.controller-order-handles').hidden=!value;row.querySelector('[data-server-sort]').hidden=rows().find(r=>group(r)===group(row))!==row;}}
 function restore(value){for(const id of value.groups)for(const key of value.lines[id]){const row=rows().find(r=>group(r)===id&&r.dataset.lineKey===key);if(row)card.append(row);}}
 start.onclick=()=>{original=snapshot();note.textContent='拖动线路调整组内顺序；拖动“整组”调整服务器顺序';mode(true);};
 cancel.onclick=()=>{restore(original);note.textContent='';mode(false);};
 confirm.onclick=async()=>{if(busy)return;busy=true;confirm.disabled=cancel.disabled=true;try{await save(snapshot());note.textContent='顺序已保存，订阅按此顺序输出';mode(false);await onSaved?.();}catch(error){note.textContent=error.message||'保存失败，请重试';}finally{busy=false;confirm.disabled=cancel.disabled=false;}};
 let whole=false;installPointerSorting(card,{rowSelector:'[data-node-line]',active:()=>editing,busy:()=>busy,block:(row,event)=>{whole=!!event.target.closest('[data-server-sort]');return whole?rows().filter(r=>group(r)===group(row)):[row];},allowed:(source,target)=>whole||group(source)===group(target),targetBlock:row=>whole?rows().filter(r=>group(r)===group(row)):[row]});mode(false);
}
export function sortHandle(attribute,label='拖动排序'){return `<span class="inline-order"><button type="button" ${attribute} aria-label="${label}" title="${label}">${icon('grip')}</button></span>`;}
export function installOrder(container,{rowSelector,keyAttribute,handleAttribute,save,keys}){
 let editing=false,dragged=null,busy=false,original=[];
 const rows=()=>[...container.querySelectorAll(rowSelector)];
 const values=()=>[...new Set(rows().map(row=>row.getAttribute(keyAttribute)))];
 const toolbar=document.createElement('div');toolbar.className='order-toolbar';toolbar.innerHTML='<button type="button" data-sort-start>排序</button><button type="button" data-sort-save hidden>保存</button><button type="button" data-sort-cancel hidden>取消</button><span role="status"></span>';container.before(toolbar);
 const start=toolbar.querySelector('[data-sort-start]'),confirm=toolbar.querySelector('[data-sort-save]'),cancel=toolbar.querySelector('[data-sort-cancel]'),note=toolbar.querySelector('[role=status]');
 function mode(active){editing=active;container.dataset.sorting=String(active);start.hidden=active;confirm.hidden=!active;cancel.hidden=!active;for(const row of rows())row.draggable=false;container.querySelectorAll(`[${handleAttribute}]`).forEach(handle=>handle.hidden=!active);}
 function reorder(order){for(const key of order)for(const row of rows())if(row.getAttribute(keyAttribute)===key)row.parentElement.append(row);}
 start.onclick=()=>{original=values();note.textContent='按住线路拖动，完成后保存';mode(true);};
 cancel.onclick=()=>{reorder(original);note.textContent='';mode(false);};
 confirm.onclick=async()=>{if(busy)return;busy=true;confirm.disabled=cancel.disabled=true;try{await save(values(),confirm);note.textContent='顺序已保存';mode(false);}catch(error){note.textContent=error.message||'保存失败，请重试';}finally{busy=false;confirm.disabled=cancel.disabled=false;}};
 installPointerSorting(container,{rowSelector,active:()=>editing,busy:()=>busy});
 new MutationObserver(()=>{for(const row of rows())row.draggable=false;container.querySelectorAll(`[${handleAttribute}]`).forEach(handle=>handle.hidden=!editing);}).observe(container,{childList:true,subtree:true});mode(false);
}
