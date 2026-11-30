import{isIP}from'node:net';
import https from'node:https';
import{createHmac,randomBytes,timingSafeEqual,createHash}from'node:crypto';
import{publicProbeIPv4}from'./node-health.mjs';
import{HttpError}from'./validation.mjs';
import{pairingPath,decodeInvite}from'./pairing-transport.mjs';
export const attIdentityPath='/node-link/att-identity';
const mac=(key,value)=>createHmac('sha256',key).update(JSON.stringify(value)).digest('hex');
const equal=(a,b)=>typeof a==='string'&&typeof b==='string'&&/^[a-f0-9]{64}$/.test(a)&&a.length===b.length&&timingSafeEqual(Buffer.from(a),Buffer.from(b));
function load(store){const value=store.get('notification-peers');return value?JSON.parse(store.unseal(value)):[];}
function network(store){const value=store.get('network-config');return value?JSON.parse(store.unseal(value)):{};}
function active(store){const net=network(store);return load(store).filter(p=>(net.peers||[]).some(n=>n.publicKey===p.publicKey));}
export function identityRequest(url,input,{address,allowLocal=false}={}){
 const target=new URL(url);if(target.protocol!=='https:'||target.pathname!==attIdentityPath||target.username||target.password||target.search||target.hash||!publicProbeIPv4(address)&&!(allowLocal&&address==='127.0.0.1'))throw new Error('通信探测地址无效');
 // This probe sends a nonce-bound HMAC, never the bearer secret. A certificate
 // change is accepted only after the peer proves possession of its pairing key.
 return new Promise((resolve,reject)=>{const body=Buffer.from(JSON.stringify(input));let fingerprint;const req=https.request(target,{method:'POST',agent:false,family:4,autoSelectFamily:false,rejectUnauthorized:false,lookup:(_h,_o,cb)=>cb(null,address,4),headers:{'Content-Type':'application/json','Content-Length':body.length}},res=>{let size=0,chunks=[];res.on('data',c=>{size+=c.length;if(size>16384)res.destroy();else chunks.push(c);});res.on('error',reject);res.on('end',()=>{try{if(res.statusCode!==200)throw Error('对端尚未确认通信身份');resolve({data:JSON.parse(Buffer.concat(chunks)),fingerprint});}catch(e){reject(e);}});});req.on('socket',s=>s.once('secureConnect',()=>{const raw=s.getPeerCertificate().raw;if(!raw)return req.destroy(Error('缺少对端证书'));fingerprint=createHash('sha256').update(raw).digest('hex');req.end(body);}));const timer=setTimeout(()=>req.destroy(Error('通信验证超时')),4000);req.on('close',()=>clearTimeout(timer));req.on('error',reject);});
}
export function createAttCommunication({store,endpoint,request=identityRequest,allowLocal=false}){
 let pending=null,cursor=0,closed=false;const seen=new Map();
 const self=()=>store.get('identity');
 async function receive(input){
  const peer=active(store).find(p=>p.id===input?.id),now=store.clock();
  if(!peer||!Number.isSafeInteger(input.at)||Math.abs(now-input.at)>60000||!/^[a-f0-9]{48}$/.test(input.nonce||'')||!equal(input.mac,mac(peer.target.token,['request',input.id,self(),input.at,input.nonce])))throw new HttpError(404,'Not found');
  for(const[k,at]of seen)if(now-at>120000)seen.delete(k);const key=input.id+':'+input.nonce;if(seen.has(key))throw new HttpError(409,'请求已处理');seen.set(key,now);if(seen.size>4096)seen.delete(seen.keys().next().value);
  const current=await endpoint(),clean={url:current.url,fingerprint:current.fingerprint,...(current.insecure?{insecure:true}:{})};
  return{at:now,nonce:input.nonce,endpoint:clean,mac:mac(peer.target.token,['response',self(),input.id,now,input.nonce,clean])};
 }
 async function probe(peer,url,address){const at=store.clock(),nonce=randomBytes(24).toString('hex'),input={id:self(),at,nonce,mac:mac(peer.target.token,['request',self(),peer.id,at,nonce])};const{data,fingerprint}=await request(new URL(attIdentityPath,url).href,input,{address,allowLocal});if(data.nonce!==nonce||!Number.isSafeInteger(data.at)||Math.abs(store.clock()-data.at)>60000||!equal(data.mac,mac(peer.target.token,['response',peer.id,self(),data.at,nonce,data.endpoint])))throw Error('对端身份验证失败');const clean=decodeInvite('ATT1.'+Buffer.from(JSON.stringify({...data.endpoint,token:peer.target.token,address})).toString('base64url'));if(clean.insecure)throw Error('不自动切换到HTTP');return{clean,fingerprint};}
 function tick(){if(closed)return Promise.resolve();if(pending)return pending;pending=(async()=>{const peers=active(store),offset=peers.length?cursor%peers.length:0;cursor+=3;for(const peer of peers.slice(offset).concat(peers.slice(0,offset)).slice(0,3)){
   const remote=network(store).peers.find(p=>p.publicKey===peer.publicKey),address=remote?.publicIPv4||remote?.endpointIPv4||store.get('network-status')?.peers?.find(p=>p.publicKey===peer.publicKey)?.publicIPv4||peer.target.address||(isIP(new URL(peer.target.url).hostname)===4?new URL(peer.target.url).hostname:null);if(!publicProbeIPv4(address)&&!(allowLocal&&address==='127.0.0.1'))continue;
   const current=new URL(peer.target.url),ip=new URL(peer.target.url);ip.protocol='https:';ip.hostname=address;const candidates=[...new Set([ip.href,...(current.protocol==='https:'?[current.href]:[])])];let confirmed=false;
   for(const candidate of candidates){try{let result=await probe(peer,candidate,address);if(result.clean.url!==candidate){result=await probe(peer,result.clean.url,address);}if(result.clean.fingerprint!==result.fingerprint)result=await probe(peer,result.clean.url,address);if(result.clean.fingerprint!==result.fingerprint)throw Error('新通道证书与身份确认不符');
     const list=load(store),existing=list.find(p=>p.id===peer.id&&p.publicKey===peer.publicKey);if(!existing||!active(store).some(p=>p.id===peer.id)||existing.target.token!==peer.target.token)break;
     const changed=JSON.stringify(existing.target)!==JSON.stringify(result.clean);existing.target=result.clean;store.set('notification-peers',store.seal(JSON.stringify(list)));const states=store.get('att-communication')||{};states[peer.id]={at:store.clock(),ok:true,mode:new URL(result.clean.url).hostname===address?'ip':'domain',url:result.clean.url};store.set('att-communication',states);if(changed)store.audit('ATT通信地址已验证并自动更新',{peer:peer.name,mode:states[peer.id].mode});confirmed=true;break;
   }catch{}}
   if(!confirmed){const states=store.get('att-communication')||{};states[peer.id]={...states[peer.id],checkedAt:store.clock(),ok:false};store.set('att-communication',states);}
  }})().finally(()=>pending=null);return pending;}
 function view(){const states=store.get('att-communication')||{};return{peers:active(store).map(p=>{const s=states[p.id],url=new URL(p.target.url);return{name:p.name,mode:url.protocol==='http:'?'http':isIP(url.hostname)===4?'ip':'domain',url:p.target.url,verifiedAt:s?.at||null,confirmed:!!s?.ok&&store.clock()-s.at<120000,detail:s?.ok?'已验证；IP证书可用时自动优先切换':s?.at?'本次验证未完成，保留原通道':'等待验证；保留当前通道'};})};}
 return{receive,tick,view,async close(){closed=true;await pending;}};
}
