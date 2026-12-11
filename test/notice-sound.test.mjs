import test from'node:test';import assert from'node:assert/strict';import{readFileSync}from'node:fs';import{randomUUID}from'node:crypto';
test('提示音：原试听文件、串行排期、关闭取消、后台取消与播放受限均不影响操作',async()=>{
 const original=Object.fromEntries(['document','AudioContext','fetch'].map(k=>[k,globalThis[k]]));const records=[],events={};let rejectResume=false;
 class Context{constructor(){this.state='suspended';this.currentTime=0;this.destination={};}resume(){if(rejectResume)return Promise.reject(Error('blocked'));this.state='running';return Promise.resolve();}async decodeAudioData(b){const v=new DataView(b);return{duration:v.getUint32(40,true)/v.getUint32(28,true)};}createGain(){return{gain:{setTargetAtTime(){}},connect(){},disconnect(){}};}createBufferSource(){const source={connect(){},disconnect(){},start(at){records.push({at,duration:this.buffer.duration,source:this});},stop(){this.stopped=true;}};return source;}}
 try{
  globalThis.document={hidden:false,addEventListener:(name,fn)=>events[name]=fn};globalThis.AudioContext=Context;globalThis.fetch=async url=>({ok:true,arrayBuffer:async()=>{const b=readFileSync(url);return b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength);}});
  const sound=await import('../public/ui-notice-sound.mjs?test='+randomUUID());sound.playNoticeSound('success');assert.equal(records.length,0);sound.armNoticeSound();
  await new Promise(r=>setTimeout(r,25));sound.playNoticeSound('success');sound.playNoticeSound('pending');sound.playNoticeSound('error');await new Promise(r=>setTimeout(r,25));
  assert.deepEqual(records.map(r=>r.duration),[.44,.34,.6]);for(let n=1;n<records.length;n++)assert.ok(records[n].at>=records[n-1].at+records[n-1].duration);
  sound.playNoticeSound('success');await new Promise(r=>setTimeout(r,10));assert.equal(records.length,3,'不播放堆积过久的声音');
  document.hidden=true;events.visibilitychange();assert.ok(records.every(r=>r.source.stopped));document.hidden=false;
  const cancelled=sound.playNoticeSound('success');cancelled.cancel();sound.playNoticeSound('error',{visible:()=>false});await new Promise(r=>setTimeout(r,10));assert.equal(records.length,3);
  sound.playNoticeSound('success');document.hidden=true;events.visibilitychange();document.hidden=false;await new Promise(r=>setTimeout(r,10));assert.equal(records.length,3,'后台前排队的声音不能在返回后补播');
  rejectResume=true;globalThis.AudioContext=class extends Context{constructor(){super();this.state='suspended';}};const blocked=await import('../public/ui-notice-sound.mjs?test='+randomUUID());blocked.armNoticeSound();blocked.playNoticeSound('success');await new Promise(r=>setTimeout(r,20));assert.equal(records.length,3);
 }finally{for(const[k,v]of Object.entries(original))if(v===undefined)delete globalThis[k];else globalThis[k]=v;}
});
