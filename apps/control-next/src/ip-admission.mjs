import{randomUUID}from'node:crypto';
import{signed,verified}from'./protocol.mjs';
import{controlTransport}from'./transport.mjs';
export function nodeIPAdmission({store,transport}){
 return async function admit(value){
  const binding=store.get('agent-binding'),self=store.get('agent-identity');if(!binding||!self)return{allowed:true,monitoring:'unknown'};
  const input={...value,nodeId:self.id,at:store.clock(),nonce:randomUUID()},envelope=signed('ip-admission-request',input,store.unseal(self.secret)),origins=[...new Set([store.get('next-current-origin'),...(store.get('next-origins')||[]),store.get('next-origin')].filter(Boolean))];
  for(const origin of origins.slice(0,2))try{const reply=await(transport||controlTransport(origin,{timeout:1500}))('/machine/v2/ip-admission',envelope),result=verified('ip-admission',reply,binding.controllerKey);if(result.nodeId!==self.id||result.nonce!==input.nonce||typeof result.allowed!=='boolean')throw Error();store.set('online-ip-admission-health',{at:store.clock(),ok:true});return result;}catch{}
  // Monitoring loss must not take a working account offline.
  store.set('online-ip-admission-health',{at:store.clock(),ok:false});return{allowed:true,monitoring:'unknown'};
 };
}
