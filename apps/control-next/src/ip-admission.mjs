import{randomUUID,createPrivateKey}from'node:crypto';
import{signed,verified}from'./protocol.mjs';
import{controlTransport}from'./transport.mjs';
export function nodeIPAdmission({store,transport,ca}){
 let current,signer;
 return async function admit(value){
  const binding=store.get('agent-binding'),self=store.get('agent-identity');if(!binding||!self)return{allowed:true,monitoring:'unknown'};
  if(!signer||current!==self.secret){signer=createPrivateKey(store.unseal(self.secret));current=self.secret;}
  const input={...value,nodeId:self.id,at:store.clock(),nonce:randomUUID()},envelope=signed('ip-admission-request',input,signer),origins=[...new Set([store.get('next-current-origin'),...(store.get('next-origins')||[]),store.get('next-origin')].filter(Boolean))];
  // Keep the two-origin worst case at 3s. A slow primary gets time to answer,
  // an early failure leaves the secondary the same budget. Reuse the signed nonce.
  const deadline=performance.now()+3000;
  for(const origin of origins.slice(0,2))try{
   const timeout=Math.min(origins.length===1?3000:2400,Math.floor(deadline-performance.now()));
   if(timeout<=0)break;
   const reply=await(transport||controlTransport(origin,{timeout,ca}))('/machine/v2/ip-admission',envelope),result=verified('ip-admission',reply,binding.controllerKey);if(result.nodeId!==self.id||result.nonce!==input.nonce||typeof result.allowed!=='boolean')throw Error();store.set('online-ip-admission-health',{at:store.clock(),ok:true});return result;}catch{}
  // Monitoring loss must not take a working account offline.
  store.set('online-ip-admission-health',{at:store.clock(),ok:false});return{allowed:true,monitoring:'unknown'};
 };
}
