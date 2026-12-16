import {spawn} from 'node:child_process';
import {once} from 'node:events';

// Never buffer a whole journal in the agent. A damaged or truncated line
// invalidates the sample, rather than silently dropping a connection event.
export async function* boundedLines(input,limit=1024*1024){
 let pending='';
 input.setEncoding('utf8');
 for await(const chunk of input){
  let start=0;
  for(;;){
   const end=chunk.indexOf('\n',start);
   const fragment=chunk.slice(start,end<0?undefined:end);
   if(pending.length+fragment.length>limit)throw Error('日志单行过长');
   pending+=fragment;
   if(end<0)break;
   if(pending)yield pending;
   pending='';
   start=end+1;
  }
 }
 if(pending)yield pending;
}

export async function* journalRows(args){
 const child=spawn('/usr/bin/journalctl',args,{
  stdio:['ignore','pipe','pipe'],timeout:5000,killSignal:'SIGKILL'
 });
 const closed=once(child,'close').catch(()=>[null]);
 let stderr=false,hasRecords=false;
 child.stderr.on('data',chunk=>{if(chunk.toString().trim())stderr=true;});
 try{
  for await(const line of boundedLines(child.stdout)){
   if(!line.startsWith('-- cursor: ')&&line!=='-- No entries --')hasRecords=true;
   yield line;
  }
  const [code]=await closed;
  if(code!==0&&!(code===1&&!stderr&&!hasRecords))throw Error('日志读取未完成');
 }finally{
  if(child.exitCode===null&&child.signalCode===null)child.kill('SIGKILL');
  await closed;
 }
}
