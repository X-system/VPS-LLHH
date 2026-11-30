import{HttpError}from'./validation.mjs';
export function ordered(items,order=[],key=x=>x.id){const rank=new Map(order.map((id,i)=>[id,i]));return items.map((item,i)=>({item,i})).sort((a,b)=>(rank.get(key(a.item))??order.length+a.i)-(rank.get(key(b.item))??order.length+b.i)).map(x=>x.item);}
export function checkedOrder(input,keys){if(!Array.isArray(input)||input.length!==keys.length||new Set(input).size!==input.length||input.some(k=>!keys.includes(k)))throw new HttpError(409,'列表已变化，请刷新后重新排序');return input;}
