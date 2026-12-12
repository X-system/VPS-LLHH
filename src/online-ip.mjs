import{isIP}from'node:net';
import{HttpError}from'./validation.mjs';

export function normalizeIP(value){
 if(typeof value!=='string'||value.length>128||value.includes('%'))return null;
 let ip=value.trim();if(ip.startsWith('[')){const end=ip.indexOf(']');if(end<0)return null;ip=ip.slice(1,end);}else if(!isIP(ip)&&/^\d+\.\d+\.\d+\.\d+:\d+$/.test(ip))ip=ip.slice(0,ip.lastIndexOf(':'));
 if(!isIP(ip))return null;if(isIP(ip)===6){ip=new URL('http://['+ip+']/').hostname.slice(1,-1).toLowerCase();if(ip.startsWith('::ffff:')){const parts=ip.slice(7).split(':');if(parts.length===2)ip=[parseInt(parts[0],16)>>8,parseInt(parts[0],16)&255,parseInt(parts[1],16)>>8,parseInt(parts[1],16)&255].join('.');}}
 return ip;
}
export function publicSourceIP(value){const ip=normalizeIP(value);if(!ip)return null;if(isIP(ip)===4){const[a,b]=ip.split('.').map(Number);if(a===0||a===10||a===127||a>=224||a===169&&b===254||a===172&&b>=16&&b<=31||a===192&&b===168||a===100&&b>=64&&b<=127)return null;}else if(ip==='::'||ip==='::1'||/^(?:fc|fd|fe[89ab])/i.test(ip))return null;return ip;}
export function checkedIPPolicy(input={threshold:0,action:'notify'}){if(!input||Object.keys(input).some(k=>!['threshold','action'].includes(k))||!Number.isInteger(input.threshold)||input.threshold<0||input.threshold>10||!['notify','block'].includes(input.action))throw new HttpError(400,'在线IP阈值须为0–10的整数，请选择提醒或阻断方式');return{threshold:input.threshold,action:input.action};}

// Complete snapshots replace previous snapshots; unknown data never becomes a zero.
export function checkedIPSnapshots(raw,{allowed,at}){
 if(!raw||raw.version!==1||!Array.isArray(raw.lines)||raw.lines.length>4)throw new HttpError(400,'在线IP快照格式错误');const seen=new Set();
 return{version:1,at,lines:raw.lines.map(line=>{if(!['hy2.att','hy2.direct','vmess.att','vmess.direct','trojan.att','trojan.direct'].includes(line?.stream)||seen.has(line.stream)||typeof line.complete!=='boolean'||line.onlineComplete!==undefined&&typeof line.onlineComplete!=='boolean'||!Array.isArray(line.users)||line.users.length>10000)throw new HttpError(400,'在线IP线路快照错误');seen.add(line.stream);const users=new Set();return{stream:line.stream,complete:line.complete,...(line.onlineComplete===undefined?{}:{onlineComplete:line.onlineComplete}),users:line.users.map(u=>{if(u?.complete!==undefined&&typeof u.complete!=='boolean'||u?.online!==undefined&&typeof u.online!=='boolean'||!allowed(u?.userId,line.stream)||users.has(u.userId)||!Array.isArray(u.ips)||u.ips.length>1024)throw new HttpError(400,'在线IP用户快照错误');users.add(u.userId);const ips=new Map();for(const row of u.ips){const ip=publicSourceIP(row?.ip);if(!ip||!Number.isSafeInteger(row.seen)||row.seen<0||row.seen>at+60000)throw new HttpError(400,'在线IP来源数据错误');ips.set(ip,{ip,seen:Math.min(row.seen,at)});}return{userId:u.userId,...(u.complete===undefined?{}:{complete:u.complete}),...(u.online===undefined?{}:{online:u.online}),ips:[...ips.values()]};})};})};
}
