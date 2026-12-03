import http from 'node:http';
import {BROWSER_PROBE_SOCKET, validProbeTarget, ipipCoverage, ipipMainlandEvidence} from './browser-probe-protocol.mjs';
export function createIpipProvider({requestImpl=http.request, timeoutMs=275000}={}) {
  return {id:'boce.ipip.net', protocols:['tcp'], async probe(target,{signal}={}) {
    const unavailable={state:'unavailable',reason:'检测结果不完整'};
    if (!validProbeTarget({address:target.address,port:target.port}) || target.protocol !== 'tcp' || signal?.aborted) return unavailable;
    try {
      const result=await new Promise((resolve,reject) => {
        let size=0; const parts=[];
        const req=requestImpl({socketPath:BROWSER_PROBE_SOCKET,path:'/probe',method:'POST',headers:{'Content-Type':'application/json'},signal},res=>{
          if(res.statusCode!==200){res.resume();return reject(Object.assign(new Error('unavailable'),{code:res.statusCode===429?'PROBE_BUSY':'PROBE_UNAVAILABLE'}));}
          res.on('data',part=>{size+=part.length;if(size>2*1024*1024){req.destroy(new Error('oversize'));return;}parts.push(part);});
          res.on('end',()=>{try{resolve(JSON.parse(Buffer.concat(parts).toString('utf8')));}catch{reject(new Error('invalid'));}});
          res.on('error',reject);
        });
        const timer=setTimeout(()=>req.destroy(new Error('timeout')),timeoutMs);
        req.on('close',()=>clearTimeout(timer));req.on('error',reject);
        req.end(JSON.stringify({address:target.address,port:target.port}));
      });
      if(result.address!==target.address||result.port!==target.port||result.provider!=='boce.ipip.net'||!Array.isArray(result.samples)||result.samples.length>1500)return unavailable;
      const samples=result.samples;
      return {state:ipipCoverage(samples)?'normal':'unavailable',reason:ipipCoverage(samples)?undefined:'检测结果不完整',sampledAt:Date.now(),mainland:samples.filter(s=>s.country==='CN').length,evidence:'tcp',samples,complete:result.complete===true,mainlandEvidence:ipipMainlandEvidence(samples,result.complete)};
    } catch(error) {return {...unavailable,reason:error.code==='ENOENT'||error.code==='ECONNREFUSED'?'IPIP浏览器检测组件未就绪':error.code==='PROBE_BUSY'?'IPIP检测通道忙碌，稍后重试':'IPIP检测通道未取得有效结果'};}
  }};
}
