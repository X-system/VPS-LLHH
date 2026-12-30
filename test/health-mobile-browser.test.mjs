import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {chromium,webkit} from 'playwright';
import {createApp} from '../src/server.mjs';

for(const engine of process.env.LLHH_TEST_WEBKIT==='1'?[chromium,webkit]:[chromium]){
 test(engine.name()+' 手机异常提醒不挡菜单，轻触查看、上划关闭，查看监控保留编辑草稿',{timeout:60000},async t=>{
  const directory=mkdtempSync(join(tmpdir(),'cc-health-phone-'));
  const app=await createApp({directory,controller:true,controlNext:true,password:'fixture-only',healthEnabled:false});
  app.store.set('onboarded',true);
  await new Promise(ok=>app.server.listen(0,'127.0.0.1',ok));
  t.after(async()=>{await app.close();rmSync(directory,{recursive:true,force:true});});
  const windowsEdge=engine===chromium&&process.platform==='win32';
  const browser=await engine.launch({headless:true,...(windowsEdge?{executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',args:['--disable-gpu','--mute-audio']}: {})});
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:393,height:680},isMobile:true,hasTouch:true}),errors=[];
  page.setDefaultTimeout(12000);
  page.on('pageerror',e=>errors.push(e.message));
  let issue='login';
  await page.route('**/*',route=>route.request().url().startsWith('http://127.0.0.1:')?route.continue():route.abort());
  await page.route('**/api/health',route=>route.fulfill({json:{state:'red',label:'关键项目异常',reason:'测试异常',at:Date.now(),
   rows:[{id:issue,name:'本地测试',state:'red',status:'异常',affects:true}]}}));
  await page.goto('http://127.0.0.1:'+app.server.address().port+'/'+app.store.get('entrance').value+'/');
  await page.locator('[name=username]').fill('admin');
  await page.locator('[name=password]').fill('fixture-only');
  await page.getByRole('button',{name:'登录',exact:true}).tap();
  const menu=page.locator('#mobile-menu'),notice=page.locator('.action-feedback[data-kind=health][data-arrived]:not([data-leaving])');
  const panel=page.locator('.health-popup');
  await notice.waitFor();
  assert.equal(await notice.locator('.action-feedback-message').innerText(),'关键异常 · 点击查看监控详情');
  assert.equal(await notice.locator('.action-feedback-close').isVisible(),false);
  assert.equal(await notice.locator('.action-feedback-timeline').isVisible(),true);
  for(const width of [320,360,393,430]){
   await page.setViewportSize({width,height:680});
   await page.waitForFunction(()=>document.querySelector('#mobile-menu')?.offsetWidth>0);
   assert.ok(await menu.evaluate(button=>{
    const r=button.getBoundingClientRect();
    return button.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2));
   }),'菜单中心被遮挡 '+width);
  }
  await notice.tap();
  await panel.waitFor();
  await panel.locator('[data-health-expand]').tap();
  assert.equal(await panel.locator('[data-health-expand]').getAttribute('aria-expanded'),'true');
  await panel.locator('[data-health-close]').tap();
  await panel.waitFor({state:'detached'});
  issue='swipe';
  await notice.waitFor();
  await notice.evaluate(n=>{
   for(const [type,y] of [['pointerdown',120],['pointermove',80],['pointerup',50]]){
    n.dispatchEvent(new PointerEvent(type,{bubbles:true,cancelable:true,pointerType:'touch',pointerId:10,clientX:150,clientY:y}));
   }
   n.click();
  });
  await page.locator('.action-feedback[data-kind=health]').waitFor({state:'detached'});
  assert.equal(await panel.count(),0);
  await page.locator('.mobile-bottom-nav [data-page=users]').tap();
  await page.locator('.cc-user-card [data-add]').tap();
  const draft=page.locator('dialog[open] [name=name]');
  await draft.fill('未保存的名称');
  issue='editing';
  await notice.waitFor();
  await notice.tap();
  await page.locator('dialog[open] .health-popup [data-health-close]').tap();
  await panel.waitFor({state:'detached'});
  assert.equal(await draft.inputValue(),'未保存的名称');
  assert.deepEqual(errors,[]);
 });
}
