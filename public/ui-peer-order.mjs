import{esc,icon}from'./ui-kit.mjs';
export function peerOrderControls(peers,ctx){
 const selected=ctx.state.selectedPeers||=new Set(),keys=peers.map(p=>p.publicKey);for(const key of selected)if(!keys.includes(key))selected.delete(key);
 const up=keys.some((key,i)=>i>0&&selected.has(key)&&!selected.has(keys[i-1])),down=keys.some((key,i)=>i<keys.length-1&&selected.has(key)&&!selected.has(keys[i+1])),busy=ctx.state.peerOrderBusy;
 return`<div class="peer-order-toolbar"><span>拖动左侧手柄，或勾选后调整顺序</span><div class="actions"><button type="button" data-peer-move="up" ${busy||!up?'disabled':''}>${icon('up')} 上移</button><button type="button" data-peer-move="down" ${busy||!down?'disabled':''}>${icon('down')} 下移</button><span class="peer-order-note ${ctx.state.peerOrderError?'error':''}" role="status">${esc(busy?'正在保存顺序…':ctx.state.peerOrderNote||'')}</span></div></div>`;
}
export function movedPeers(keys,selected,direction){const result=[...keys];if(direction==='up'){for(let i=1;i<result.length;i++)if(selected.has(result[i])&&!selected.has(result[i-1]))[result[i-1],result[i]]=[result[i],result[i-1]];}else{for(let i=result.length-2;i>=0;i--)if(selected.has(result[i])&&!selected.has(result[i+1]))[result[i],result[i+1]]=[result[i+1],result[i]];}return result;}
export function installPeerOrdering(page,view,ctx,{load,draw}){
 const peers=()=>view.kind==='overview'?view.model.usage.peers:view.kind==='traffic'?view.model.peers.peers:view.model.peers||[];
 const clear=()=>page.querySelectorAll('.peer-dragging,.peer-drop-before,.peer-drop-after').forEach(row=>row.classList.remove('peer-dragging','peer-drop-before','peer-drop-after'));
 const save=async order=>{
  if(view.peerSaving)return;const current=peers().map(p=>p.publicKey);if(JSON.stringify(order)===JSON.stringify(current))return;
  view.busy=true;view.peerSaving=true;ctx.state.peerOrderBusy=true;ctx.state.peerOrderError=false;draw(page,view,ctx);let acknowledged=false;
  try{await ctx.api('peers/order',{method:'PUT',data:{order}});acknowledged=true;view.model=await load(view,ctx);ctx.state.peerOrderNote='顺序已保存';}
  catch(error){
   if(acknowledged){ctx.state.peerOrderNote='顺序已保存，数据稍后刷新';}
   else{try{view.model=await load(view,ctx);const confirmed=JSON.stringify(peers().map(p=>p.publicKey))===JSON.stringify(order);ctx.state.peerOrderNote=confirmed?'顺序已保存':'排序未保存：'+error.message;ctx.state.peerOrderError=!confirmed;}catch{ctx.state.peerOrderNote='暂未确认保存结果，请稍后更新数据';ctx.state.peerOrderError=true;}}
  }finally{view.peerSaving=false;view.busy=false;ctx.state.peerOrderBusy=false;if(page.isConnected)draw(page,view,ctx);}
 };

 view.movePeers=direction=>save(movedPeers(peers().map(p=>p.publicKey),ctx.state.selectedPeers||new Set(),direction));
 page.ondragstart=event=>{const handle=event.target.closest('[data-peer-drag]');if(!handle||view.peerSaving)return;view.peerDrag=handle.dataset.peerDrag;view.busy=true;event.dataTransfer.effectAllowed='move';event.dataTransfer.setData('text/plain',view.peerDrag);handle.closest('tr').classList.add('peer-dragging');};
 page.ondragover=event=>{const row=event.target.closest('[data-peer-row]');if(!row||!view.peerDrag||row.dataset.peerRow===view.peerDrag)return;event.preventDefault();clear();const rect=row.getBoundingClientRect(),before=event.clientY<rect.y+rect.height/2;row.classList.add(before?'peer-drop-before':'peer-drop-after');view.peerDrop={key:row.dataset.peerRow,before};};
 page.ondrop=event=>{if(!view.peerDrag||!view.peerDrop)return;event.preventDefault();const list=peers().map(p=>p.publicKey).filter(k=>k!==view.peerDrag),index=list.indexOf(view.peerDrop.key);if(index<0)return;list.splice(index+(view.peerDrop.before?0:1),0,view.peerDrag);clear();save(list);view.peerDrag=null;view.peerDrop=null;};
 page.ondragend=()=>{clear();view.peerDrag=null;view.peerDrop=null;if(!view.peerSaving)view.busy=false;};
}
