import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {chromium} from 'playwright';
import {createApp} from '../src/server.mjs';
import {setupDriver} from './setup-fixture.mjs';
import {wgKeys} from '../src/network.mjs';

test('出口排序须手动保存，取消和失败安全，刷新重进保序且手机不溢出',{timeout:90000},async t=>{
 const directory=mkdtempSync(join(tmpdir(),'llhh-sort-ui-')),driver=setupDriver({role:'exit'}),app=await createApp({directory,password:'fixture-order',systemRequest:driver.request,healthEnabled:false});
 let browser;
 t.after(async()=>{await browser?.close();await app.close();rmSync(directory,{recursive:true,force:true});});
 app.store.set('onboarded',true);app.store.set('settings',{...app.store.get('settings'),role:'exit',uiVersion:2});
 const peers=['甲','乙','丙','丁'].map((name,i)=>({name,publicKey:wgKeys().publicKey,address:'10.76.0.'+(i+2),publicIPv4:'203.0.113.'+(i+10)}));
 const config=app.store.seal(JSON.stringify({role:'exit',privateKey:wgKeys().privateKey,physicalInterface:'eth0',address:'10.76.0.1',peers}));app.store.set('network-config',config);
 await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));
 browser=await chromium.launch({headless:true,args:process.platform==='win32'?['--disable-gpu','--disable-gpu-compositing']:[],executablePath:process.env.PLAYWRIGHT_EXECUTABLE_PATH||(process.platform==='win32'?'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe':undefined)});
 const page=await browser.newPage({viewport:{width:1440,height:1100},reducedMotion:'reduce'});
 await page.goto('http://127.0.0.1:'+app.server.address().port+'/'+app.store.get('entrance').value+'/');
 await page.locator('[name=username]').fill('admin');await page.locator('[name=password]').fill('fixture-order');await page.getByRole('button',{name:'登录',exact:true}).click();
 const names=()=>page.locator('.peer-order-table tbody tr td strong').allTextContents();
 const action=name=>page.locator('[data-peer-sort="'+name+'"]');
 const select=name=>page.getByRole('checkbox',{name:'选择中转机：'+name,exact:true});
 const stored=()=>app.store.get('peer-display-order');
 const initialOrder=structuredClone(stored());
 const assertUnchanged=()=>{assert.equal(app.store.get('network-config'),config);assert.deepEqual(stored(),initialOrder);};
 await page.locator('.peer-order-table').waitFor();assert.deepEqual(await names(),['甲','乙','丙','丁']);
 let puts=0,lostReply=false,failNext=false;
 await page.route('**/api/peers/order',async route=>{
  if(route.request().method()!=='PUT')return route.continue();
  puts++;
  if(failNext){failNext=false;return route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:'fixture-save-failed'})});}
  if(!lostReply){lostReply=true;await route.fetch();return route.abort('connectionreset');}
  return route.continue();
 });
 // A real pointer drag previews without writing either persistence key.
 await action('start').click();
 await page.getByRole('button',{name:'拖动排序：丁',exact:true}).scrollIntoViewIfNeeded();
 const handle=await page.getByRole('button',{name:'拖动排序：丁',exact:true}).boundingBox();
 const first=await page.locator('.peer-order-table tbody tr').first().boundingBox();
 await page.mouse.move(handle.x+handle.width/2,handle.y+handle.height/2);await page.mouse.down();await page.mouse.move(first.x+110,first.y+12,{steps:12});
 await page.locator('.order-drag-ghost').waitFor({timeout:5000});await page.locator('.order-drop-placeholder').waitFor({timeout:5000});
 assert.ok(await page.locator('.order-drag-ghost').isVisible());assert.ok(await page.locator('.order-drop-placeholder').isVisible());
 await page.mouse.up();assert.deepEqual(await names(),['丁','甲','乙','丙']);assertUnchanged();assert.equal(puts,0);
 // Wait past a normal three-second refresh cycle: editing must retain the preview.
 await page.waitForTimeout(3300);assert.deepEqual(await names(),['丁','甲','乙','丙']);
 await action('cancel').click();assert.deepEqual(await names(),['甲','乙','丙','丁']);assertUnchanged();assert.equal(puts,0);

 await action('start').click();await select('乙').check();await select('丁').check();
 await page.locator('[data-peer-move="up"]').click();assert.deepEqual(await names(),['乙','甲','丁','丙']);assertUnchanged();assert.equal(puts,0);
 await page.locator('[data-peer-move="down"]').click();assert.deepEqual(await names(),['甲','乙','丙','丁']);assertUnchanged();assert.equal(puts,0);
 await page.locator('[data-peer-move="up"]').click();
 await action('save').click();await page.getByText('顺序已保存',{exact:true}).waitFor();
 assert.equal(lostReply,true);assert.equal(puts,1);assert.deepEqual(await names(),['乙','甲','丁','丙']);assert.deepEqual(stored(),[peers[1],peers[0],peers[3],peers[2]].map(peer=>peer.publicKey));assert.equal(app.store.get('network-config'),config);
 await page.locator('#refresh').click();assert.deepEqual(await names(),['乙','甲','丁','丙']);await page.reload();await page.locator('.peer-order-table').waitFor();assert.deepEqual(await names(),['乙','甲','丁','丙']);

 // A failed save keeps the edited order and offers a retry without losing it.
 await action('start').click();await select('乙').check();await page.locator('[data-peer-move="down"]').click();
 const preview=await names(),saved=structuredClone(stored());failNext=true;
 await action('save').click();await page.locator('.peer-order-note.error').waitFor();assert.deepEqual(await names(),preview);assert.deepEqual(stored(),saved);assert.ok(await action('save').isVisible());
 await action('save').click();await action('start').waitFor();assert.deepEqual(await names(),preview);

 await page.setViewportSize({width:390,height:844});await action('start').click();
 await select('乙').uncheck();await select('丁').uncheck();await select('丙').check();
 await page.locator('[data-peer-move="up"]').click();const mobilePreview=await names();
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
 await action('save').click();await action('start').waitFor();assert.deepEqual(await names(),mobilePreview);assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));assert.equal(app.store.get('network-config'),config);

 // overviewModel loads GET peers after PUT. Fail that read while preserving the PUT acknowledgement.
 let failPeerReads=false,failedPeerReads=0;
 await page.route('**/api/peers',async route=>{
  if(failPeerReads&&route.request().method()==='GET'){
   failedPeerReads++;
   return route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:'fixture-read-after-save-failed'})});
  }
  return route.continue();
 });
 await action('start').click();await page.locator('[data-peer-move="up"]').click();
 const confirmedPreview=await names();assert.notDeepEqual(confirmedPreview,mobilePreview);
 failPeerReads=true;
 const acknowledged=page.waitForResponse(response=>response.url().endsWith('/api/peers/order')&&response.request().method()==='PUT'&&response.status()===200);
 await action('save').click();await acknowledged;
 await page.getByText('顺序已保存，数据稍后刷新',{exact:true}).waitFor();
 assert.ok(failedPeerReads>0);assert.deepEqual(await names(),confirmedPreview);assert.ok(await action('start').isVisible());
 assert.deepEqual(stored(),confirmedPreview.map(name=>peers.find(peer=>peer.name===name).publicKey));assert.equal(app.store.get('network-config'),config);
 failPeerReads=false;
 await Promise.all([page.waitForResponse(response=>response.url().endsWith('/api/peers')&&response.status()===200),page.locator('#refresh').click()]);
 await page.getByText('顺序已保存',{exact:true}).waitFor();assert.deepEqual(await names(),confirmedPreview);
});
