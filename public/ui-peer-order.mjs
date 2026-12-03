import{esc,icon}from'./ui-kit.mjs';
import{installPointerSorting}from'./ui-order.mjs';
export function peerOrderControls(peers,ctx){
 const selected=ctx.state.selectedPeers||=new Set(),keys=peers.map(p=>p.publicKey);for(const key of selected)if(!keys.includes(key))selected.delete(key);
 return`<div class="peer-order-toolbar"><span>中转机显示顺序</span><div class="actions"><button type="button" data-peer-sort="start">排序</button><button type="button" data-peer-move="up" hidden>${icon('up')} 上移</button><button type="button" data-peer-move="down" hidden>${icon('down')} 下移</button><button type="button" data-peer-sort="save" hidden>保存</button><button type="button" data-peer-sort="cancel" hidden>取消</button><span class="peer-order-note" role="status">${esc(ctx.state.peerOrderNote||'')}</span></div></div>`;
}
export function movedPeers(keys,selected,direction){const result=[...keys];if(direction==='up'){for(let i=1;i<result.length;i++)if(selected.has(result[i])&&!selected.has(result[i-1]))[result[i-1],result[i]]=[result[i],result[i-1]];}else{for(let i=result.length-2;i>=0;i--)if(selected.has(result[i])&&!selected.has(result[i+1]))[result[i],result[i+1]]=[result[i+1],result[i]];}return result;}
export function installPeerOrdering(page,view,ctx,{load,draw}){
 const peers=()=>view.kind==='overview'?view.model.usage.peers:view.kind==='traffic'?view.model.peers.peers:view.model.peers||[],rows=()=>[...page.querySelectorAll('[data-peer-row]')],keys=()=>rows().map(r=>r.dataset.peerRow);let original=[];
 const note=(text,error=false)=>{const el=page.querySelector('.peer-order-note');if(el){el.textContent=text;el.classList.toggle('error',error);}};
 const reorder=order=>{for(const id of order){const row=rows().find(r=>r.dataset.peerRow===id);if(row)row.parentElement.append(row);}};
 function controls(){const selected=ctx.state.selectedPeers||new Set(),list=keys();for(const button of page.querySelectorAll('[data-peer-sort],[data-peer-move]')){button.hidden=button.dataset.peerSort==='start'?!!view.peerEditing:!view.peerEditing;button.disabled=!!view.peerSaving;}for(const box of page.querySelectorAll('[data-peer-select],[data-peer-select-all]'))box.disabled=!view.peerEditing||view.peerSaving;for(const h of page.querySelectorAll('[data-peer-drag]')){h.hidden=!view.peerEditing;h.draggable=false;}const up=page.querySelector('[data-peer-move="up"]'),down=page.querySelector('[data-peer-move="down"]');if(up)up.disabled=!!view.peerSaving||!list.some((key,i)=>i>0&&selected.has(key)&&!selected.has(list[i-1]));if(down)down.disabled=!!view.peerSaving||!list.some((key,i)=>i<list.length-1&&selected.has(key)&&!selected.has(list[i+1]));const boxes=[...page.querySelectorAll('[data-peer-select]')];for(const box of boxes)box.checked=selected.has(box.dataset.peerSelect);const all=page.querySelector('[data-peer-select-all]');if(all){all.checked=boxes.length>0&&boxes.every(b=>b.checked);all.indeterminate=boxes.some(b=>b.checked)&&!all.checked;}page.dataset.sorting=String(!!view.peerEditing);}
 view.updatePeerSelection=controls;
 view.movePeers=direction=>{if(!view.peerEditing||view.peerSaving)return;reorder(movedPeers(keys(),ctx.state.selectedPeers||new Set(),direction));controls();note('预览顺序，保存后生效');};
 view.peerSort=async action=>{
  if(view.peerSaving)return;if(action==='start'){original=keys();view.peerEditing=true;view.busy=true;controls();note('拖动中转机，或勾选后上移／下移；完成后保存');return;}
  if(action==='cancel'){reorder(original);view.peerEditing=false;view.busy=false;controls();note('');return;}
  if(action!=='save'||!view.peerEditing)return;const order=keys();view.peerSaving=true;controls();note('正在保存顺序…');let acknowledged=false,loaded=false;
  try{await ctx.api('peers/order',{method:'PUT',data:{order}});acknowledged=true;view.model=await load(view,ctx);loaded=true;}
  catch(error){if(!acknowledged){try{const latest=await load(view,ctx),list=view.kind==='overview'?latest.usage.peers:view.kind==='traffic'?latest.peers.peers:latest.peers||[];if(JSON.stringify(list.map(p=>p.publicKey))===JSON.stringify(order)){acknowledged=true;view.model=latest;loaded=true;}}catch{}}if(!acknowledged)note('未保存：'+error.message+'，可重试或取消',true);}
  finally{view.peerSaving=false;if(acknowledged){view.peerEditing=false;view.busy=false;ctx.state.peerOrderNote='顺序已保存';if(page.isConnected&&loaded)draw(page,view,ctx);note(loaded?'顺序已保存':'顺序已保存，数据稍后刷新');}controls();}
 };
 installPointerSorting(page,{rowSelector:'[data-peer-row]',active:()=>!!view.peerEditing,busy:()=>!!view.peerSaving,onEnd:()=>{controls();note('预览顺序，保存后生效');}});controls();
}
