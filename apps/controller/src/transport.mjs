import https from'node:https';
import{checkServerIdentity}from'node:tls';
import{lookup}from'node:dns/promises';
import{createHash,X509Certificate}from'node:crypto';
import{publicProbeIPv4}from'../../../src/node-health.mjs';
import{HttpError}from'../../../src/validation.mjs';
export const controllerPath='/node-link/controller',controllerReportPath='/node-report/controller';
export function checkedControllerTarget(value,path=controllerPath){
 try{const url=new URL(value.url);if(url.protocol!=='https:'||url.pathname!==path||url.username||url.password||url.search||url.hash||!/^[a-f0-9]{64}$/.test(value.fingerprint)||!/^[A-Za-z0-9_-]{32,128}$/.test(value.token))throw Error();return{url:url.href,fingerprint:value.fingerprint,token:value.token};}catch{throw new HttpError(400,'总控通信地址或密钥格式不正确');}
}
export function decodeControllerInvite(raw){try{if(typeof raw!=='string'||raw.length>4096||!/^CTRL1\.[A-Za-z0-9_-]+$/.test(raw.trim()))throw Error();return checkedControllerTarget(JSON.parse(Buffer.from(raw.trim().slice(6),'base64url')));}catch{throw new HttpError(400,'请复制完整的总控通信密钥，ATT连接密钥不能用于总控');}}
export function tlsFingerprint(cert){return new X509Certificate(cert).fingerprint256.replaceAll(':','').toLowerCase();}
export async function controllerRequest(target,payload,{allowLocal=false,path=controllerPath,resolve=lookup}={}){
 target=checkedControllerTarget(target,path);const deadline=performance.now()+8000,url=new URL(target.url);let timer,addresses;try{addresses=await Promise.race([resolve(url.hostname,{family:4,all:true}),new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('DNS timeout')),8000);})]);}catch{throw new HttpError(502,'总控通信地址解析失败或超时');}finally{clearTimeout(timer);}const address=addresses.find(x=>publicProbeIPv4(x.address)||allowLocal&&x.address==='127.0.0.1')?.address;
 if(!address)throw new HttpError(400,'总控通信仅接受公网IPv4地址');const body=Buffer.from(JSON.stringify(payload));if(body.length>1024*1024)throw new HttpError(400,'总控通信数据超过1MB限制');
 return new Promise((resolve,reject)=>{
  let finished=false;const fail=()=>{if(finished)return;finished=true;reject(new HttpError(502,'暂时无法连接总控或节点，请检查双方网络和HTTPS地址'));};
  const req=https.request(url,{method:'POST',agent:false,family:4,autoSelectFamily:false,rejectUnauthorized:false,lookup:(_h,_o,cb)=>cb(null,address,4),headers:{'Content-Type':'application/json','Content-Length':body.length,Authorization:'Bearer '+target.token}},res=>{
   const chunks=[];let size=0;res.on('data',chunk=>{size+=chunk.length;if(size>2*1024*1024){res.destroy();fail();}else chunks.push(chunk);});res.on('error',fail);res.on('aborted',fail);res.on('end',()=>{if(finished)return;try{const data=JSON.parse(Buffer.concat(chunks));if(!data||typeof data!=='object'||Array.isArray(data))throw Error();finished=true;if(res.statusCode!==200)reject(new HttpError(res.statusCode===409?409:502,typeof data.error==='string'&&data.error.length<200?data.error:'总控通信未通过校验'));else resolve(data);}catch{fail();}});
  });
  req.on('socket',socket=>socket.once('secureConnect',()=>{const cert=socket.getPeerCertificate();if(!cert.raw)return req.destroy();const pinned=createHash('sha256').update(cert.raw).digest('hex')===target.fingerprint,trusted=socket.authorized&&!checkServerIdentity(url.hostname,cert);if(!pinned&&!trusted)return req.destroy();req.end(body);}));
  const timeout=setTimeout(()=>req.destroy(),Math.max(1,deadline-performance.now()));req.on('close',()=>{clearTimeout(timeout);if(!finished)fail();});req.on('error',fail);
 });
}
