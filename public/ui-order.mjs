import{icon}from'./ui-kit.mjs';
export function sortHandle(attribute,label='拖动排序'){return `<span class="inline-order"><button type="button" draggable="true" ${attribute} aria-label="${label}" title="${label}；也可用右侧上移下移">${icon('grip')}</button><button type="button" ${attribute} data-order-step="-1" aria-label="${label}：上移">↑</button><button type="button" ${attribute} data-order-step="1" aria-label="${label}：下移">↓</button></span>`;}
export function installOrder(container,{rowSelector,keyAttribute,handleAttribute,save,keys}){
 let dragged=null,busy=false;
 const values=()=>keys?keys():[...new Set([...container.querySelectorAll(rowSelector)].map(r=>r.getAttribute(keyAttribute)))];
 async function apply(order,owner){if(busy)return;busy=true;container.dataset.orderBusy='';try{await save(order,owner);}catch{ /* Caller owns the adjacent error message. */ }finally{busy=false;delete container.dataset.orderBusy;}}
 container.addEventListener('dragstart',e=>{const h=e.target.closest(`[${handleAttribute}]`);if(!h||busy)return;dragged=h.closest(rowSelector)?.getAttribute(keyAttribute);if(!dragged)return;e.dataTransfer.setData('text/plain',dragged);e.dataTransfer.effectAllowed='move';e.stopPropagation();});
 container.addEventListener('dragover',e=>{if(dragged&&e.target.closest(rowSelector)){e.preventDefault();e.dataTransfer.dropEffect='move';}});
 container.addEventListener('drop',e=>{if(!dragged)return;const row=e.target.closest(rowSelector),id=row?.getAttribute(keyAttribute),old=dragged;dragged=null;if(!id||id===old)return;e.preventDefault();e.stopPropagation();const list=values().filter(k=>k!==old),i=list.indexOf(id);if(i<0)return;list.splice(i+(e.clientY>row.getBoundingClientRect().top+row.getBoundingClientRect().height/2?1:0),0,old);void apply(list,row.querySelector(`[${handleAttribute}]`));});
 container.addEventListener('dragend',()=>dragged=null);
 container.addEventListener('click',e=>{const h=e.target.closest(`[${handleAttribute}][data-order-step]`);if(!h||busy)return;const id=h.closest(rowSelector)?.getAttribute(keyAttribute),list=values(),i=list.indexOf(id),j=i+Number(h.dataset.orderStep);if(i<0||j<0||j>=list.length)return;[list[i],list[j]]=[list[j],list[i]];void apply(list,h);});
}
