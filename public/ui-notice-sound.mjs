const files={success:'notice-success.wav',pending:'notice-processing.wav',error:'notice-error.wav',health:'notice-health.wav'};
let context=null,nextStart=0,generation=0;const buffers=new Map(),voices=new Set();
function load(kind){
 if(!buffers.has(kind))buffers.set(kind,fetch(new URL(files[kind],import.meta.url)).then(r=>{if(!r.ok)throw Error('sound unavailable');return r.arrayBuffer();}).then(b=>context.decodeAudioData(b)).catch(()=>{buffers.delete(kind);return null;}));
 return buffers.get(kind);
}
// Resume within the user's gesture, so an asynchronous operation can sound later.
export function armNoticeSound(){
 try{
  const Audio=globalThis.AudioContext||globalThis.webkitAudioContext;if(!Audio)return;
  if(!context||context.state==='closed'){context=new Audio();buffers.clear();voices.clear();nextStart=0;generation++;}
  if(context.state!=='running')void context.resume().catch(()=>{});
  for(const kind of Object.keys(files))void load(kind);
 }catch{/* Sound is optional; visual feedback must always work. */}
}
// WebKit can remain interrupted briefly after the page becomes visible.
async function ready(audio){
 if(audio.state==='running')return true;
 let timer;
 try{
  await Promise.race([audio.resume(),new Promise(resolve=>{timer=setTimeout(resolve,800);})]);
  return audio.state==='running';
 }finally{clearTimeout(timer);}
}
export function playNoticeSound(kind,{visible=()=>true}={}){
 let cancelled=false,source=null,gain=null;const epoch=generation;
 const handle={cancel(){cancelled=true;if(source){try{gain.gain.setTargetAtTime(0,context.currentTime,.006);source.stop(context.currentTime+.03);}catch{}voices.delete(source);}}};
 if(!Object.hasOwn(files,kind)||!context||document.hidden)return handle;
 void(async()=>{try{
  const [buffer,running]=await Promise.all([load(kind),ready(context)]);if(!running||cancelled||epoch!==generation||!buffer||document.hidden||!visible()||context.state!=='running')return;
  const now=context.currentTime,start=Math.max(now+.01,nextStart);
  // Bound the backlog rather than replaying stale notices long after they appear.
  if(start-now>1.4)return;
  source=context.createBufferSource();source.buffer=buffer;gain=context.createGain();source.connect(gain);gain.connect(context.destination);voices.add(source);
  source.onended=()=>{voices.delete(source);source.disconnect();gain.disconnect();if(!voices.size)nextStart=context.currentTime;};
  nextStart=start+buffer.duration+.06;source.start(start);
 }catch{/* Muted, unsupported or interrupted audio never interrupts an operation. */}})();
 return handle;
}
if(typeof document!=='undefined')document.addEventListener('visibilitychange',()=>{
 if(!document.hidden){
  if(context&&context.state!=='running')armNoticeSound();
  return;
 }
 generation++;for(const source of voices){try{source.stop();}catch{}}voices.clear();nextStart=0;
});
