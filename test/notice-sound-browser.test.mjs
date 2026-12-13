import test from'node:test';import assert from'node:assert/strict';import{mkdtempSync,rmSync,readFileSync}from'node:fs';import{tmpdir}from'node:os';import{join}from'node:path';import{chromium}from'playwright';import{createApp}from'../src/server.mjs';
test('浏览器真实音频解码：提示到位后仅响一次、四类音色正确、无重叠，受限时仍显示通知',{timeout:60000},async t=>{
 const directory=mkdtempSync(join(tmpdir(),'llhh-notice-audio-')),app=await createApp({directory,controller:true,controlNext:true,password:'fixture-only',healthEnabled:false});app.store.set('onboarded',true);await new Promise(r=>app.server.listen(0,'127.0.0.1',r));
 const browser=await chromium.launch({headless:true,args:['--mute-audio',...(process.platform==='win32'?['--disable-gpu','--disable-gpu-compositing']:[])],...(process.platform==='win32'?{executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'}:{})});t.after(async()=>{await browser.close();await app.close();rmSync(directory,{recursive:true,force:true});});
 const page=await browser.newPage({hasTouch:true}),errors=[];page.on('pageerror',e=>errors.push(e.message));await page.route('**/api/health',route=>route.fulfill({json:{state:'green',label:'服务正常',reason:'测试夹具',rows:[]}}));await page.addInitScript(()=>{window.soundStarts=[];window.soundContexts=[];const Original=window.AudioContext||window.webkitAudioContext;if(Original){const Spy=class extends Original{constructor(...args){super(...args);window.soundContexts.push(this);const create=this.createBufferSource.bind(this);this.createBufferSource=()=>{const source=create(),start=source.start.bind(source);source.start=when=>{window.soundStarts.push({when,duration:source.buffer.duration});return start(when);};return source;};}};window.AudioContext=Spy;if(window.webkitAudioContext)window.webkitAudioContext=Spy;}});
 const base='http://127.0.0.1:'+app.server.address().port+'/'+app.store.get('entrance').value+'/';await page.goto(base);await page.locator('[name=username]').fill('admin');await page.locator('[name=password]').fill('fixture-only');await page.getByRole('button',{name:'登录',exact:true}).click();await page.locator('.sidebar').waitFor();
 for(const name of['notice-success.wav','notice-processing.wav','notice-error.wav','notice-health.wav']){const r=await page.request.get(base+name);assert.equal(r.status(),200);assert.match(r.headers()['content-type'],/^audio\/wav/);assert.deepEqual(await r.body(),readFileSync(new URL('../public/'+name,import.meta.url)));}
 await page.evaluate(async()=>{const m=await import(new URL('ui-feedback.mjs',location.href));window.testNotice=(kind,message='声音测试')=>m.actionFeedback(document.querySelector('#refresh'),message,{kind});});assert.equal(await page.evaluate(()=>soundStarts.length),0);
 if(!await page.evaluate(()=>typeof AudioContext==='function'||typeof webkitAudioContext==='function')){await page.evaluate(()=>testNotice('success','不支持声音时仍显示'));assert.equal(await page.getByText('不支持声音时仍显示',{exact:true}).count(),1);assert.deepEqual(errors,[]);t.diagnostic('当前浏览器没有 Web Audio API，已验证视觉提示正常降级');return;}
 await page.evaluate(()=>{window.pendingNotice=testNotice('pending');document.getAnimations().filter(a=>a.animationName==='operation-notice-in').forEach(a=>a.pause());});await page.waitForTimeout(120);assert.equal(await page.evaluate(()=>soundStarts.length),0);
 await page.evaluate(()=>document.getAnimations().filter(a=>a.animationName==='operation-notice-in').forEach(a=>a.finish()));await page.waitForFunction(()=>soundStarts.length===1,{},{polling:50,timeout:5000}).catch(async error=>{console.log('audio diagnostics',await page.evaluate(()=>({api:typeof AudioContext,contexts:soundContexts.map(c=>({state:c.state,time:c.currentTime,rate:c.sampleRate})),starts:soundStarts,hidden:document.hidden,arrived:pendingNotice.arrived})));throw error;});await page.waitForTimeout(450);assert.equal(await page.evaluate(()=>soundStarts.length),1);
 await page.evaluate(()=>{testNotice('success');testNotice('error');testNotice('health');document.getAnimations().filter(a=>a.animationName==='operation-notice-in').forEach(a=>a.finish());});await page.waitForFunction(()=>soundStarts.length===4,{},{polling:50});const starts=await page.evaluate(()=>soundStarts);assert.deepEqual(starts.map(v=>v.duration),[.34,.44,.6,.62]);for(let n=1;n<starts.length;n++)assert.ok(starts[n].when>=starts[n-1].when+starts[n-1].duration);
 await page.evaluate(()=>{const e=testNotice('health','立刻关闭');e.node.querySelector('button').click();document.getAnimations().filter(a=>a.animationName==='operation-notice-in').forEach(a=>a.finish());});await page.waitForTimeout(100);assert.equal(await page.evaluate(()=>soundStarts.length),4);assert.deepEqual(errors,[]);
 // Let the desktop queue drain before simulating a separate phone interaction.
 await page.waitForFunction(()=>soundContexts[0].currentTime>soundStarts.at(-1).when+soundStarts.at(-1).duration);
 await page.setViewportSize({width:390,height:844});
 await page.evaluate(async()=>{
  await soundContexts[0].suspend();
  const button=document.createElement('button');button.id='tap-notice';
  button.textContent='触摸测试';button.style='position:fixed;bottom:10px;left:10px;z-index:99999';
  button.onclick=()=>{
   const entry=testNotice('success','手机提示');
   entry.node.addEventListener('animationstart',()=>{window.mobileEntrance=entry.node.getAnimations().find(a=>a.animationName==='operation-notice-mobile-in');mobileEntrance.pause();},{once:true});
  };document.body.append(button);
 });
 await page.locator('#tap-notice').tap();
 await page.waitForFunction(()=>soundStarts.length>=5,{},{timeout:5000});
 assert.equal(await page.evaluate(()=>mobileEntrance.playState),'paused');
 await page.evaluate(()=>mobileEntrance.finish());
 await page.locator('.action-feedback[data-mobile-notice][data-arrived]').filter({hasText:'手机提示'}).waitFor();
 assert.equal(await page.locator('.action-feedback[data-mobile-notice][data-arrived]').filter({hasText:'手机提示'}).count(),1);
 assert.deepEqual(await page.evaluate(()=>soundStarts.slice(4).map(s=>s.duration)),[.44]);
 const blocked=await browser.newPage();await blocked.addInitScript(()=>{window.AudioContext=window.webkitAudioContext=class{constructor(){throw Error('audio blocked');}};});await blocked.goto(base);await blocked.locator('[name=username]').fill('admin');await blocked.locator('[name=password]').fill('fixture-only');await blocked.getByRole('button',{name:'登录',exact:true}).click();await blocked.locator('.sidebar').waitFor();await blocked.evaluate(async()=>{const m=await import(new URL('ui-feedback.mjs',location.href));m.actionFeedback(document.querySelector('#refresh'),'仍然显示成功',{kind:'success'});});assert.equal(await blocked.getByText('仍然显示成功',{exact:true}).count(),1);
});
