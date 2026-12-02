import{icon}from'./ui-kit.mjs';
export function sortHandle(attribute,label='拖动排序'){if(attribute!=='data-line-sort')return legacySortHandle(attribute,label);return `<span class="inline-order"><button type="button" ${attribute} aria-label="${label}" title="${label}">${icon('grip')}</button></span>`;}
export function installOrder(container,{rowSelector,keyAttribute,handleAttribute,save,keys}){
 if(handleAttribute!=='data-line-sort')return legacyInstallOrder(container,{rowSelector,keyAttribute,handleAttribute,save,keys});
 let editing=false,dragged=null,busy=false,original=[];
 const rows=()=>[...container.querySelectorAll(rowSelector)];
 const values=()=>[...new Set(rows().map(row=>row.getAttribute(keyAttribute)))];
 const toolbar=document.createElement('div');toolbar.className='order-toolbar';toolbar.innerHTML='<button type="button" data-sort-start>排序</button><button type="button" data-sort-save hidden>保存</button><button type="button" data-sort-cancel hidden>取消</button><span role="status"></span>';container.before(toolbar);
 const start=toolbar.querySelector('[data-sort-start]'),confirm=toolbar.querySelector('[data-sort-save]'),cancel=toolbar.querySelector('[data-sort-cancel]'),note=toolbar.querySelector('[role=status]');
 function mode(active){editing=active;container.dataset.sorting=String(active);start.hidden=active;confirm.hidden=!active;cancel.hidden=!active;for(const row of rows())row.draggable=active;container.querySelectorAll(`[${handleAttribute}]`).forEach(handle=>handle.hidden=!active);}
 function reorder(order){for(const key of order)for(const row of rows())if(row.getAttribute(keyAttribute)===key)row.parentElement.append(row);}
 start.onclick=()=>{original=values();note.textContent='按住线路拖动，完成后保存';mode(true);};
 cancel.onclick=()=>{reorder(original);note.textContent='';mode(false);};
 confirm.onclick=async()=>{if(busy)return;busy=true;confirm.disabled=cancel.disabled=true;try{await save(values(),confirm);note.textContent='顺序已保存';mode(false);}catch(error){note.textContent=error.message||'保存失败，请重试';}finally{busy=false;confirm.disabled=cancel.disabled=false;}};
 container.addEventListener('dragstart',event=>{if(!editing||busy)return;const row=event.target.closest(rowSelector);if(!row)return;dragged=row;event.dataTransfer.setData('text/plain',row.getAttribute(keyAttribute));event.dataTransfer.effectAllowed='move';});
 container.addEventListener('dragover',event=>{if(!dragged)return;const row=event.target.closest(rowSelector);if(!row||row===dragged||row.parentElement!==dragged.parentElement)return;event.preventDefault();row.parentElement.insertBefore(dragged,event.clientY>row.getBoundingClientRect().top+row.getBoundingClientRect().height/2?row.nextSibling:row);});
 container.addEventListener('drop',event=>{if(dragged)event.preventDefault();dragged=null;});container.addEventListener('dragend',()=>dragged=null);
 new MutationObserver(()=>{for(const row of rows())row.draggable=editing;container.querySelectorAll(`[${handleAttribute}]`).forEach(handle=>handle.hidden=!editing);}).observe(container,{childList:true,subtree:true});mode(false);
}

function legacySortHandle(attribute,label='拖动排序'){return `<span class="inline-order"><button type="button" draggable="true" ${attribute} aria-label="${label}" title="${label}；也可用右侧上移下移">${icon('grip')}</button><button type="button" ${attribute} data-order-step="-1" aria-label="${label}：上移">↑</button><button type="button" ${attribute} data-order-step="1" aria-label="${label}：下移">↓</button></span>`;}
function legacyInstallOrder(container,{rowSelector,keyAttribute,handleAttribute,save,keys}){
 let dragged=null,busy=false;
 const values=()=>keys?keys():[...new Set([...container.querySelectorAll(rowSelector)].map(r=>r.getAttribute(keyAttribute)))];
 async function apply(order,owner){if(busy)return;busy=true;container.dataset.orderBusy='';try{await save(order,owner);}catch{ /* Caller owns the adjacent error message. */ }finally{busy=false;delete container.dataset.orderBusy;}}
 container.addEventListener('dragstart',e=>{const h=e.target.closest(`[${handleAttribute}]`);if(!h||busy)return;dragged=h.closest(rowSelector)?.getAttribute(keyAttribute);if(!dragged)return;e.dataTransfer.setData('text/plain',dragged);e.dataTransfer.effectAllowed='move';e.stopPropagation();});
 container.addEventListener('dragover',e=>{if(dragged&&e.target.closest(rowSelector)){e.preventDefault();e.dataTransfer.dropEffect='move';}});
 container.addEventListener('drop',e=>{if(!dragged)return;const row=e.target.closest(rowSelector),id=row?.getAttribute(keyAttribute),old=dragged;dragged=null;if(!id||id===old)return;e.preventDefault();e.stopPropagation();const list=values().filter(k=>k!==old),i=list.indexOf(id);if(i<0)return;list.splice(i+(e.clientY>row.getBoundingClientRect().top+row.getBoundingClientRect().height/2?1:0),0,old);void apply(list,row.querySelector(`[${handleAttribute}]`));});
 container.addEventListener('dragend',()=>dragged=null);
 container.addEventListener('click',e=>{const h=e.target.closest(`[${handleAttribute}][data-order-step]`);if(!h||busy)return;const id=h.closest(rowSelector)?.getAttribute(keyAttribute),list=values(),i=list.indexOf(id),j=i+Number(h.dataset.orderStep);if(i<0||j<0||j>=list.length)return;[list[i],list[j]]=[list[j],list[i]];void apply(list,h);});
}
