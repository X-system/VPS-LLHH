import{publicSourceIP}from'./online-ip.mjs';

async function* bufferedRows(run,args){
 let output;
 try{output=(await run(args)).stdout;}
 catch(error){
  if(error.code!==1||error.stderr?.trim()||!String(error.stdout||'').split('\n').every(line=>!line.trim()||line.startsWith('-- cursor: ')||line==='-- No entries --'))throw error;
  output=error.stdout||'';
 }
 for(const line of output.split('\n'))if(line)yield line;
}
export function hy2SourceJournal({run,rows=args=>bufferedRows(run,args),status,statusBatch,unitFor,clock=Date.now}){
 const states=new Map();
 let pending;
 return function collect(){
  // Concurrent status callers must not replay a shared cursor twice.
  return pending??=read().finally(()=>{pending=null;});
 };
 async function read(){
  const streams=['hy2.att','hy2.direct'],profiles=await statusBatch?.(streams);
  return Promise.all(streams.map(async stream=>{
  const profile=profiles?.[stream]??await status(stream);if(!profile.active)return{stream,epoch:profile.epoch,complete:true,users:[]};
  let state=states.get(stream);if(!state||state.epoch!==profile.epoch){state={epoch:profile.epoch,cursor:null,peers:new Map(),complete:true};states.set(stream,state);}
  if(!/^[a-f0-9]{32}$/.test(profile.epoch||''))return{stream,complete:false,users:[]};
  const args=['--no-pager','--output=json','--output-fields=MESSAGE,_SYSTEMD_INVOCATION_ID','--show-cursor','-u',unitFor(stream),'_SYSTEMD_INVOCATION_ID='+profile.epoch,...(state.cursor?['--after-cursor='+state.cursor]:[]),'-n','20001'];
  try{
   if(!state.cursor){state.complete=true;state.peers.clear();}
   let count=0,h3Errors=0,latest=state.lastH3||0;
   for await(const line of rows(args)){
    if(++count>=20001)state.complete=false;
    if(line==='-- No entries --')continue;if(line.startsWith('-- cursor: ')){state.cursor=line.slice(11);continue;}const row=JSON.parse(line);if(row._SYSTEMD_INVOCATION_ID!==profile.epoch)continue;state.cursor=row.__CURSOR||state.cursor;
    const message=Array.isArray(row.MESSAGE)&&row.MESSAGE.every(n=>Number.isInteger(n)&&n>=0&&n<=255)?Buffer.from(row.MESSAGE).toString('utf8'):row.MESSAGE;if(typeof message!=='string'||!message.includes('client connected')&&!message.includes('client disconnected'))continue;const offset=message.indexOf('{');if(offset<0)continue;let detail;try{detail=JSON.parse(message.slice(offset));}catch{state.complete=false;continue;}
    if(!/^[a-f0-9-]{36}$/.test(detail.id||'')||typeof detail.addr!=='string')continue;const ip=publicSourceIP(detail.addr),key=detail.id+'\0'+detail.addr;
    if(message.includes('client disconnected')){
     const age=clock()-Number(row.__REALTIME_TIMESTAMP)/1000;
     if(age>=0&&age<30000&&Number(row.__REALTIME_TIMESTAMP)>(state.lastH3||0)&&String(detail.error||'').includes('H3_FRAME_UNEXPECTED')){
      h3Errors++;latest=Math.max(latest,Number(row.__REALTIME_TIMESTAMP));
     }
     if(!state.peers.delete(key)){const candidates=[...state.peers].filter(([,p])=>p.userId===detail.id),sameIP=candidates.find(([,p])=>p.ip===ip);
     // QUIC migration can change both the source port and public IP. A complete
     // journal with exactly one connection for this account identifies it
     // unambiguously; never choose between different-IP concurrent peers.
     const match=sameIP||(state.complete&&ip&&candidates.length===1?candidates[0]:null);if(match)state.peers.delete(match[0]);
    }}else if(message.includes('client connected')){if(!ip){if(state.peers.size<20000)state.peers.set(key,{userId:detail.id,ip:null,seen:clock()});else state.complete=false;continue;}const seen=Math.min(clock(),Math.floor(Number(row.__REALTIME_TIMESTAMP)/1000)||clock());if(state.peers.size<20000)state.peers.set(key,{userId:detail.id,ip,seen});else state.complete=false;}
   }
   state.lastH3=latest;
   const users=new Map();for(const p of state.peers.values()){const entry=users.get(p.userId)||{userId:p.userId,connections:0,ips:[]};entry.connections++;if(p.ip)entry.ips.push({ip:p.ip,seen:p.seen});users.set(p.userId,entry);}return{stream,epoch:profile.epoch,complete:state.complete,...(h3Errors?{h3Errors}:{}),users:[...users.values()]};
  }catch{state.complete=false;state.cursor=null;state.peers.clear();return{stream,epoch:profile.epoch,complete:false,users:[]};}
 }));};
}
