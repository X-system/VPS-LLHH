import{HttpError}from'./validation.mjs';
export function orderedPeers(store,peers){const order=store.get('peer-display-order')||[],rank=new Map(order.map((key,index)=>[key,index]));return peers.map((peer,index)=>({peer,index})).sort((a,b)=>(rank.get(a.peer.publicKey)??order.length+a.index)-(rank.get(b.peer.publicKey)??order.length+b.index)).map(item=>item.peer);}
export function savePeerOrder(store,input){
 if(store.get('settings').role!=='exit')throw new HttpError(409,'中转机排序只能在出口端设置');
 const encoded=store.get('network-config'),peers=encoded?JSON.parse(store.unseal(encoded)).peers:[],keys=peers.map(p=>p.publicKey),order=input?.order;
 if(!input||Object.keys(input).some(k=>k!=='order')||!Array.isArray(order)||order.length>253||order.some(k=>typeof k!=='string')||new Set(order).size!==order.length)throw new HttpError(400,'排序数据不正确');
 if(order.length!==keys.length||order.some(k=>!keys.includes(k)))throw new HttpError(409,'配对列表已变化，请更新数据后重新排序');
 store.set('peer-display-order',order);store.audit('调整中转机显示顺序',{count:order.length});return{ok:true,order};
}
