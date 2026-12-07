const size=value=>{const n=Number(value)||0;if(!n)return'0 B';const index=Math.min(3,Math.floor(Math.log(n)/Math.log(1024)));return(n/1024**index).toFixed(index?2:0)+' '+['B','KB','MB','GB'][index];};
export function subscriptionResponse(result,userAgent=''){
 const filename=encodeURIComponent(result.title).replace(/['()*]/g,c=>'%'+c.charCodeAt(0).toString(16).toUpperCase());
 const headers={'Content-Type':'text/plain; charset=utf-8','subscription-userinfo':result.userinfo,'profile-title':'base64:'+Buffer.from(result.title).toString('base64'),'Content-Disposition':`inline; filename="LLHH"; filename*=UTF-8''${filename}`,'Cache-Control':'no-store'};
 let body=result.body;const metadata=Object.fromEntries(String(result.userinfo).split(';').map(x=>x.trim().split('=')));
 // Shadowrocket displays an incomplete userinfo header verbatim. Its STATUS
 // metadata supports an honest no-expiry description without a fake end date.
 if(/shadowrocket/i.test(userAgent)&&!Number(metadata.expire)){
  const status=`↑ ${size(metadata.upload)}  ↓ ${size(metadata.download)}  总流量 ${Number(metadata.total)?size(metadata.total):'不限流量'}  长期有效`;
  const decoded=Buffer.from(body,'base64').toString('utf8');body=Buffer.from('STATUS='+status+'\n'+decoded).toString('base64');delete headers['subscription-userinfo'];
 }
 return{headers,body};
}
