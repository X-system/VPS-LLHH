const files={success:'notice-success.wav',pending:'notice-processing.wav',error:'notice-error.wav',health:'notice-health.wav'};
let context=null,nextStart=0,generation=0;const buffers=new Map(),voices=new Set();
// Use the native media player on iOS and where Web Audio is unavailable.
const appleMobile=typeof navigator!=='undefined'&&(/iPhone|iPad|iPod/.test(navigator.userAgent)||
 (navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1));
let armed=false,stopMedia=null,mediaQueue=Promise.resolve();
const players=new Map();
function preparePlayer(kind){
 if(!players.has(kind)){
  const audio=new globalThis.Audio();
  audio.preload='auto';
  audio.src=new URL(files[kind],import.meta.url).href;
  players.set(kind,audio);
 }
 return players.get(kind);
}
function nativeSound(kind,valid,setCancel){
 const deadline=Date.now()+1400;
 mediaQueue=mediaQueue.then(async()=>{
  if(!valid()||Date.now()>deadline||typeof globalThis.Audio!=='function')return;
  const audio=preparePlayer(kind);
  if(audio.error)audio.load();
  else if(audio.currentTime)audio.currentTime=0;
  await new Promise((resolve,reject)=>{
   let done=false;
   const finish=error=>{
    if(done)return;done=true;
    clearTimeout(timer);
    audio.onended=audio.onerror=stopMedia=null;
    audio.pause();
    if(error&&audio.currentTime===0)reject(error);else resolve();
   };
   const timer=setTimeout(()=>finish(),1600);
   stopMedia=audio.onended=()=>finish();
   setCancel(()=>{if(!done)finish();});
   audio.onerror=()=>finish(new Error('media unavailable'));
   try{audio.play()?.catch(finish);}catch(error){finish(error);}
  });
 }).catch(()=>false);
 return mediaQueue;
}
function load(kind){
 if(!buffers.has(kind))buffers.set(kind,fetch(new URL(files[kind],import.meta.url)).then(r=>{if(!r.ok)throw Error('sound unavailable');return r.arrayBuffer();}).then(b=>context.decodeAudioData(b)).catch(()=>{buffers.delete(kind);return null;}));
 return buffers.get(kind);
}
// Resume within the user's gesture, so an asynchronous operation can sound later.
export function armNoticeSound(){
 try{
  armed=true;
  const Audio=globalThis.AudioContext||globalThis.webkitAudioContext;
  if((appleMobile||!Audio)&&typeof globalThis.Audio==='function'){
   for(const kind of Object.keys(files))preparePlayer(kind);
  }
  if(!Audio)return;
  if(!context||context.state==='closed'){context=new Audio();buffers.clear();voices.clear();nextStart=0;generation++;}
  if(context.state!=='running')void context.resume().catch(()=>{});
  if(!appleMobile)for(const kind of Object.keys(files))void load(kind);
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
 let cancelMedia=null,cancelled=false,source=null,gain=null;const epoch=generation;
 const handle={cancel(){cancelled=true;cancelMedia?.();if(source){try{gain.gain.setTargetAtTime(0,context.currentTime,.006);source.stop(context.currentTime+.03);}catch{}voices.delete(source);}}};
 if(!Object.hasOwn(files,kind)||!armed||document.hidden)return handle;
 void(async()=>{try{
  const valid=()=>!cancelled&&epoch===generation&&!document.hidden&&visible();
  const media=()=>nativeSound(kind,valid,stop=>{cancelMedia=stop;});
  if(appleMobile||!context){
   if(await media()!==false||!context)return;
  }
  const [buffer,running]=await Promise.all([load(kind),ready(context).catch(()=>false)]);
  if(!valid())return;
  if(!running||!buffer||context.state!=='running'){if(!appleMobile)await media();return;}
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
 generation++;stopMedia?.();for(const source of voices){try{source.stop();}catch{}}voices.clear();nextStart=0;
});
