import * as acme from 'acme-client';
import {randomBytes,X509Certificate} from 'node:crypto';
import {createCloudflareDns} from '../../../src/certificates.mjs';
import {componentValue} from '../../../src/component.mjs';

export function centralIssuer(store,{fetchImpl=fetch,clientFactory=options=>new acme.Client(options)}={}){
 return async({domain,zoneId,csr})=>{
  const encoded=store.get('next-cf-token');if(!encoded)throw new Error('请先配置 CF 令牌');
  const domains=acme.crypto.readCsrDomains(csr);
  if(domains.commonName!==domain||domains.altNames.some(name=>name!==domain))throw new Error('证书请求中的域名与所选域名不一致');
  let account=store.get('next-acme-account');if(!account){account=store.seal((await acme.crypto.createPrivateEcdsaKey()).toString());store.set('next-acme-account',account);}
  const dns=createCloudflareDns({zoneId,token:store.unseal(encoded),fetchImpl}),created=[];
  const client=clientFactory({directoryUrl:acme.directory.letsencrypt.production,accountKey:store.unseal(account)});
  try{
   const certificate=await client.auto({csr,email:'admin@'+domain,termsOfServiceAgreed:true,challengePriority:['dns-01'],
    challengeCreateFn:async(auth,challenge,authorization)=>{
     if(challenge.type!=='dns-01'||auth.identifier.value!==domain)throw new Error('证书验证域名不正确');
     const marker=componentValue('vps-panel-acme-')+randomBytes(16).toString('hex'),record={zoneId,name:'_acme-challenge.'+domain,content:authorization,marker};
     store.set('next-dns-pending',[...(store.get('next-dns-pending')||[]),record]);
     const id=await dns.create(record.name,authorization,marker);record.id=id;created.push(record);
     store.set('next-dns-pending',(store.get('next-dns-pending')||[]).map(r=>r.marker===marker?record:r));
    },
    challengeRemoveFn:async()=>{}
   });
   const cert=new X509Certificate(certificate);if(!cert.checkHost(domain,{subject:'never'})||Date.parse(cert.validTo)<=store.clock()+86400000)throw new Error('签发结果没有通过域名和有效期检查');
   return certificate;
  }finally{
   for(const record of created)try{await dns.remove(record.id);store.set('next-dns-pending',(store.get('next-dns-pending')||[]).filter(r=>r.marker!==record.marker));}catch{}
  }
 };
}

export async function cleanupChallenges(store,{fetchImpl=fetch}={}){
 const secret=store.get('next-cf-token');if(!secret)return;
 for(const record of store.get('next-dns-pending')||[]){
  const dns=createCloudflareDns({zoneId:record.zoneId,token:store.unseal(secret),fetchImpl});
  try{for(const id of record.id?[record.id]:await dns.findOwned(record))await dns.remove(id);store.set('next-dns-pending',(store.get('next-dns-pending')||[]).filter(r=>r.marker!==record.marker));}catch{}
 }
}
