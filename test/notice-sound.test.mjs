import test from'node:test';import assert from'node:assert/strict';import{readFileSync}from'node:fs';import{randomUUID}from'node:crypto';
test('提示音：原试听文件、独立监控双提示、串行排期、关闭取消、后台取消与播放受限均不影响操作',async()=>{
 const original=Object.fromEntries(['document','AudioContext','fetch'].map(k=>[k,globalThis[k]]));const records=[],events={};let rejectResume=false;
 class Context{constructor(){this.state='suspended';this.currentTime=0;this.destination={};}resume(){if(rejectResume)return Promise.reject(Error('blocked'));this.state='running';return Promise.resolve();}async decodeAudioData(b){const v=new DataView(b);return{duration:v.getUint32(40,true)/v.getUint32(28,true)};}createGain(){return{gain:{setTargetAtTime(){}},connect(){},disconnect(){}};}createBufferSource(){const source={connect(){},disconnect(){},start(at){records.push({at,duration:this.buffer.duration,source:this});},stop(){this.stopped=true;}};return source;}}
 try{
  globalThis.document={hidden:false,addEventListener:(name,fn)=>events[name]=fn};globalThis.AudioContext=Context;globalThis.fetch=async url=>({ok:true,arrayBuffer:async()=>{const b=readFileSync(url);return b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength);}});
  const sound=await import('../public/ui-notice-sound.mjs?test='+randomUUID());sound.playNoticeSound('success');assert.equal(records.length,0);sound.armNoticeSound();
  await new Promise(r=>setTimeout(r,25));sound.playNoticeSound('success');sound.playNoticeSound('pending');sound.playNoticeSound('error');await new Promise(r=>setTimeout(r,25));
  assert.deepEqual(records.map(r=>r.duration),[.44,.34,.6]);for(let n=1;n<records.length;n++)assert.ok(records[n].at>=records[n-1].at+records[n-1].duration);
  sound.playNoticeSound('success');await new Promise(r=>setTimeout(r,10));assert.equal(records.length,3,'不播放堆积过久的声音');
  document.hidden=true;events.visibilitychange();assert.ok(records.every(r=>r.source.stopped));document.hidden=false;
  sound.playNoticeSound('health');await new Promise(r=>setTimeout(r,10));assert.equal(records.length,4);assert.equal(records[3].duration,.62);
  const cancelled=sound.playNoticeSound('health');cancelled.cancel();sound.playNoticeSound('health',{visible:()=>false});await new Promise(r=>setTimeout(r,10));assert.equal(records.length,4);
  sound.playNoticeSound('health');document.hidden=true;events.visibilitychange();document.hidden=false;await new Promise(r=>setTimeout(r,10));assert.equal(records.length,4,'后台前排队的声音不能在返回后补播');
  let wake;
  globalThis.AudioContext=class extends Context{
   constructor(){super();this.state='interrupted';}
   resume(){return new Promise(resolve=>{wake=()=>{this.state='running';resolve();};});}
  };
  const mobile=await import('../public/ui-notice-sound.mjs?test='+randomUUID());
  mobile.armNoticeSound();events.visibilitychange();mobile.playNoticeSound('success');
  await new Promise(r=>setTimeout(r,20));assert.equal(records.length,4);
  wake();await new Promise(r=>setTimeout(r,20));
  assert.equal(records.length,5,'音频恢复稍晚时当前提示也应播放一次');
  rejectResume=true;globalThis.AudioContext=class extends Context{constructor(){super();this.state='suspended';}};const blocked=await import('../public/ui-notice-sound.mjs?test='+randomUUID());blocked.armNoticeSound();blocked.playNoticeSound('health');await new Promise(r=>setTimeout(r,20));assert.equal(records.length,5);
 }finally{for(const[k,v]of Object.entries(original))if(v===undefined)delete globalThis[k];else globalThis[k]=v;}
});
test('监控提示音是独立的低音量双提示 WAV，格式可解码且无削波',()=>{
 const bytes=readFileSync(new URL('../public/notice-health.wav',import.meta.url));assert.equal(bytes.toString('ascii',0,4),'RIFF');assert.equal(bytes.toString('ascii',8,12),'WAVE');assert.equal(bytes.readUInt16LE(20),1);assert.equal(bytes.readUInt16LE(22),1);assert.equal(bytes.readUInt32LE(24),44100);assert.equal(bytes.readUInt16LE(34),16);assert.equal(bytes.readUInt32LE(40)/bytes.readUInt32LE(28),.62);
 for(const kind of['success','processing','error'])assert.notDeepEqual(bytes,readFileSync(new URL('../public/notice-'+kind+'.wav',import.meta.url)));
 const samples=Array.from({length:(bytes.length-44)/2},(_,n)=>bytes.readInt16LE(44+n*2)/32768),peak=Math.max(...samples.map(Math.abs)),rms=Math.sqrt(samples.reduce((n,v)=>n+v*v,0)/samples.length);assert.ok(peak<.3&&peak>.1);assert.ok(rms<.08);const energy=(a,b)=>samples.slice(Math.round(a*44100),Math.round(b*44100)).reduce((n,v)=>n+v*v,0);assert.ok(energy(.01,.12)>energy(.18,.23)*5);assert.ok(energy(.245,.36)>energy(.18,.23)*5);
});

test('手机原生播放：无 Web Audio 时使用原音，关闭和后台取消，拒播后回退一次',async t=>{
 const events={},played=[];
 let stops=0,webStarts=0,blocked=false;
 const original=Object.getOwnPropertyDescriptors(globalThis);
 for(const key of ['Audio','AudioContext','navigator','document','fetch']){
  t.after(()=>{if(original[key])Object.defineProperty(globalThis,key,original[key]);else delete globalThis[key];});
 }
 Object.defineProperty(globalThis,'navigator',{value:{userAgent:'iPhone'},configurable:true});
 globalThis.document={hidden:false,addEventListener:(name,fn)=>events[name]=fn};
 globalThis.AudioContext=undefined;
 globalThis.Audio=class{
  currentTime=0;
  play(){played.push(new URL(this.src).pathname.split('/').pop());return blocked?Promise.reject(Error('blocked')):Promise.resolve();}
  pause(){stops++;}
 };
 const sound=await import('../public/ui-notice-sound.mjs?test='+randomUUID());
 const tick=()=>new Promise(resolve=>setImmediate(resolve));
 sound.armNoticeSound();
 const first=sound.playNoticeSound('success');await tick();
 sound.playNoticeSound('error').cancel();first.cancel();await tick();
 assert.deepEqual(played,['notice-success.wav']);assert.equal(stops,1);
 sound.playNoticeSound('health');await tick();document.hidden=true;events.visibilitychange();await tick();
 assert.equal(stops,2);document.hidden=false;
 globalThis.fetch=async()=>({ok:true,arrayBuffer:async()=>new ArrayBuffer(4)});
 globalThis.AudioContext=class{
  state='running';currentTime=0;
  decodeAudioData(){return {duration:.34};}
  createBufferSource(){return {connect(){},start(){webStarts++;}};}
  createGain(){return {connect(){}};}
 };
 blocked=true;sound.armNoticeSound();sound.playNoticeSound('pending');await tick();
 assert.deepEqual(played,['notice-success.wav','notice-health.wav','notice-processing.wav']);
 assert.equal(webStarts,1);
});
