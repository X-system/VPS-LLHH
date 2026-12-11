import test from'node:test';
import assert from'node:assert/strict';
import{mkdtempSync,rmSync,mkdirSync}from'node:fs';
import{tmpdir}from'node:os';
import{join}from'node:path';
import{chromium,webkit}from'playwright';
import{createApp}from'../src/server.mjs';

for(const engine of process.env.LLHH_TEST_WEBKIT?['chromium','webkit']:['chromium'])test(engine+' 订阅分享：用户名标题、手机一屏显示、固定复制按钮和用户交替底色',{timeout:60000},async t=>{
 const directory=mkdtempSync(join(tmpdir(),'llhh-share-layout-')),app=await createApp({directory,controller:true,controlNext:true,password:'fixture-only',healthEnabled:false});
 app.store.set('onboarded',true);const model=app.controller.model;
 const users=['甲用户','乙用户','长用户名'.repeat(12)].map(name=>model.saveUser({name,quota:10*1024**3,expires:null,grants:[]}));
 await new Promise(ok=>app.server.listen(0,'127.0.0.1',ok));
 const browser=await(engine==='webkit'?webkit:chromium).launch({headless:true,...(engine==='chromium'?{args:['--disable-background-timer-throttling','--disable-renderer-backgrounding','--disable-backgrounding-occluded-windows']}:{}),...(engine==='chromium'&&process.platform==='win32'?{executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'}:{})});
 t.after(async()=>{await browser.close();await app.close();rmSync(directory,{recursive:true,force:true});});
 const context=await browser.newContext({viewport:{width:393,height:680},isMobile:true,hasTouch:true}),page=await context.newPage();
 const scriptErrors=[];page.on('pageerror',error=>scriptErrors.push(error.message));
 async function expandUser(id){await page.evaluate(id=>{const b=document.querySelector('[data-user-fold="'+id+'"]');if(matchMedia('(max-width:820px), (max-width:1000px) and (hover:none)').matches&&b?.getAttribute('aria-expanded')==='false')b.click();},id);await page.waitForFunction(()=>!document.querySelector('[data-user-folding]'),{},{polling:30});}
 async function openSubscription(id){await expandUser(id);await page.evaluate(id=>document.querySelector('[data-sub="'+id+'"]').click(),id);}
 await page.goto('http://127.0.0.1:'+app.server.address().port+'/'+app.store.get('entrance').value+'/');
 await page.locator('[name=username]').fill('admin');await page.locator('[name=password]').fill('fixture-only');await page.getByRole('button',{name:'登录',exact:true}).click();
 await page.locator('.mobile-bottom-nav').waitFor();await page.waitForFunction(()=>!document.querySelector('#cc-page')?.hasAttribute('data-page-loading'),{},{polling:100});
 await page.evaluate(()=>document.querySelector('.sidebar [data-page=users]').click());await page.waitForFunction(()=>document.querySelector('.cc-users-full[data-mobile-table]')&&!document.querySelector('#cc-page').hasAttribute('data-page-loading'),{},{timeout:5000,polling:100});
 const rows=page.locator('.cc-users-full tbody>tr[data-key]');
 const colors=await rows.evaluateAll(ns=>ns.map(n=>getComputedStyle(n).backgroundColor));assert.equal(colors.length,3);assert.notEqual(colors[0],colors[1]);assert.equal(colors[0],colors[2]);
 await expandUser(users[2].id);const quotaGap=await page.locator('.cc-users-full tr[data-key="'+users[2].id+'"] .cc-usage-cell .usage-numbers').evaluate(el=>{const [used,quota]=el.children;return quota.getBoundingClientRect().left-used.getBoundingClientRect().right;});assert.ok(quotaGap>=0&&quotaGap<=8,'已用流量与额度应紧邻显示');
 for(const user of[users[0],users[2]]){
  await openSubscription(user.id);const dialog=page.locator('dialog.cc-subscription-dialog[open]');
  await page.waitForFunction(title=>document.querySelector('dialog.cc-subscription-dialog[open] .panel-dialog-header h2')?.textContent===title,user.name+'的订阅',{timeout:5000,polling:100});
  await dialog.locator('img').evaluate(img=>img.decode());
  const originalUrl=await dialog.locator('input[readonly]').inputValue();assert.match(originalUrl,/\/sub\//);
  for(const[width,height]of[[393,680],[360,560],[430,740],[320,480],[393,500],[1280,800]]){
   await page.setViewportSize({width,height});
   const geometry=await dialog.evaluate(d=>{const body=d.querySelector('.panel-dialog-body'),button=d.querySelector('[data-copy]'),img=d.querySelector('img'),input=d.querySelector('input'),bounds=n=>{const r=n.getBoundingClientRect();return{x:r.x,y:r.y,width:r.width,height:r.height,bottom:r.bottom,right:r.right};};return{dialog:bounds(d),button:bounds(button),img:bounds(img),input:bounds(input),body:{client:body.clientHeight,scroll:body.scrollHeight},viewport:{width:innerWidth,height:visualViewport?.height||innerHeight},inputWidth:input.clientWidth,inputScroll:input.scrollWidth};});
   assert.ok(geometry.body.scroll<=geometry.body.client+1,JSON.stringify({width,height,user:user.name,...geometry}));
   assert.ok(geometry.dialog.y>=0&&geometry.dialog.bottom<=height+1,JSON.stringify(geometry));
   assert.ok(geometry.button.bottom<=geometry.dialog.bottom&&geometry.button.y>=geometry.dialog.y);
   assert.ok(geometry.input.right<=geometry.dialog.right&&geometry.img.width>=100);
   assert.equal(await dialog.locator('input[readonly]').inputValue(),originalUrl);
  }
  if(user===users[0]&&process.platform!=='win32'){await page.setViewportSize({width:393,height:680});mkdirSync('data/next-preview',{recursive:true});await page.screenshot({path:'data/next-preview/subscription-share-'+engine+'.png',timeout:5000});}
  await page.evaluate(()=>document.querySelector('dialog.cc-subscription-dialog[open] [data-close]').click());await page.waitForFunction(()=>!document.querySelector('dialog.cc-subscription-dialog[open]'),{},{polling:50});await page.setViewportSize({width:393,height:680});
 }
 // A rename must be reflected when this subscription is reopened.
 model.saveUser({name:'更新后的用户',enabled:true,quota:10*1024**3,expires:null,grants:[]},users[0].id);
 await openSubscription(users[0].id);await page.waitForFunction(()=>document.querySelector('dialog.cc-subscription-dialog[open] h2')?.textContent==='更新后的用户的订阅',{},{polling:100});
 assert.deepEqual(scriptErrors,[]);
});
