// Recognize a strictly additive enablement; all existing routes and listeners stay intact.
export function trojanAddition(previous,next){
 if(!previous||previous.enabledProtocols?.includes('trojan')||!next.enabledProtocols?.includes('trojan'))return false;
 const old=previous.enabledProtocols||['vmess','hy2'];
 if(next.enabledProtocols.length!==old.length+1||old.some(p=>!next.enabledProtocols.includes(p)))return false;
 for(const key of ['domain','publicIPv4','physicalInterface','wireguardInterface','endpointIPv4','endpointPort','endpointPublicKey'])if(previous[key]!==next[key])return false;
 if((previous.attEnabled!==false)!==(next.attEnabled!==false))return false;
 for(const p of ['vmess','hy2'])for(const exit of ['att','direct']){const id=p+'.'+exit;if(previous.ports[p][exit]!==next.ports[p][exit]||previous.uids[id]!==next.uids[id]||JSON.stringify(previous.stats[id])!==JSON.stringify(next.stats[id]))return false;}
 for(const key of ['authServices'])if(JSON.stringify(previous[key])!==JSON.stringify(next[key]))return false;
 if(previous.onlineIp&&(previous.onlineIp.port!==next.onlineIp?.port||previous.onlineIp.secret!==next.onlineIp?.secret))return false;
 return true;
}
