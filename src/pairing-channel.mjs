import{resolve4}from'node:dns/promises';
import{X509Certificate,createPrivateKey}from'node:crypto';
import{HttpError}from'./validation.mjs';
import{pairingPath}from'./pairing-transport.mjs';

export function createPairingChannel({origin,tls,material,enable,inspect,resolveDomain=resolve4,allowLocal=false,clock=Date.now}){
 let domainOrigin=null,pending=null,checked=0;
 const fingerprint=cert=>new X509Certificate(cert).fingerprint256.replaceAll(':','').toLowerCase();
 async function refresh(){
  if(!material||!enable)return;
  if(pending)return pending;if(checked&&clock()-checked<10000)return;
  pending=(async()=>{let timer;
   try{
    const value=await material();if(!value)return;
    const cert=new X509Certificate(value.cert);
    if(!/^(?:[a-z0-9-]+\.)+[a-z]{2,63}$/i.test(value.domain)||!cert.checkHost(value.domain,{subject:'never'})||!cert.checkPrivateKey(createPrivateKey(value.key))||Date.parse(cert.validTo)<=clock()||Date.parse(cert.validFrom)>clock()+300000)return;
    const [addresses,info]=await Promise.all([Promise.race([resolveDomain(value.domain),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('DNS timeout')),3000);})]),inspect()]);
    if(!addresses.includes(info.publicIPv4)&&!(allowLocal&&addresses.includes('127.0.0.1')))return;
    enable(value);const target=new URL(origin);target.protocol='https:';target.hostname=value.domain;
    domainOrigin={origin:target.origin,fingerprint:fingerprint(value.cert),notAfter:Date.parse(cert.validTo)};
   }catch{}finally{clearTimeout(timer);checked=clock();}
  })().finally(()=>{pending=null;});return pending;
 }
 async function endpoint(){
  if(!origin)throw new HttpError(409,'尚未配置本机管理地址，请先检查安装结果');
  await refresh();
  if(domainOrigin&&domainOrigin.notAfter>clock())return{url:new URL(pairingPath,domainOrigin.origin).href,fingerprint:domainOrigin.fingerprint};
  if(tls?.cert&&new URL(origin).protocol==='https:'){const cert=new X509Certificate(tls.cert);if(Date.parse(cert.validTo)>clock()&&Date.parse(cert.validFrom)<=clock()+300000)return{url:new URL(pairingPath,origin).href,fingerprint:fingerprint(tls.cert)};}
  const fallback=new URL(pairingPath,origin);fallback.protocol='http:';return{url:fallback.href,fingerprint:null,insecure:true};
 }
 function accepts(req){if(!domainOrigin||!req.socket.encrypted)return false;try{return new URL('https://'+req.headers.host).origin===domainOrigin.origin;}catch{return false;}}
 return{endpoint,refresh,accepts,wait:()=>pending||Promise.resolve()};
}
