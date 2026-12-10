const size=value=>{const n=Number(value)||0;if(!n)return'0 B';const index=Math.min(3,Math.floor(Math.log(n)/Math.log(1024)));return(n/1024**index).toFixed(index?2:0)+' '+['B','KB','MB','GB'][index];};
export function subscriptionResponse(result,userAgent=''){
 const filename=encodeURIComponent(result.title).replace(/['()*]/g,c=>'%'+c.charCodeAt(0).toString(16).toUpperCase());
 const headers={'Content-Type':'text/plain; charset=utf-8','subscription-userinfo':result.userinfo,'profile-title':'base64:'+Buffer.from(result.title).toString('base64'),'Content-Disposition':`inline; filename="LLHH"; filename*=UTF-8''${filename}`,'Cache-Control':'no-store'};
 let body=result.body;const metadata=Object.fromEntries(String(result.userinfo).split(';').map(x=>x.trim().split('=')));
 // Shadowrocket STATUS controls the summary independently of accounting headers.
 // Other clients retain the original numeric usage and expiry metadata.
 if(/shadowrocket/i.test(userAgent)){
  const remaining=Number(metadata.total)>0?size(Math.max(0,Number(metadata.total)-(Number(metadata.upload)||0)-(Number(metadata.download)||0))):'不限流量';
  const expires=Number(metadata.expire)>0?'有效期至 '+new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(Number(metadata.expire)*1000)):'长期有效';
  const status=`🚀 剩余流量 ${remaining}  ${expires}`;
  const decoded=Buffer.from(body,'base64').toString('utf8');body=Buffer.from('STATUS='+status+'\n'+decoded).toString('base64');delete headers['subscription-userinfo'];
 }
 return{headers,body};
}
