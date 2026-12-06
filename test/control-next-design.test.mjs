import test from'node:test';
import assert from'node:assert/strict';
import{mkdtempSync,rmSync,mkdirSync}from'node:fs';
import{tmpdir}from'node:os';
import{join}from'node:path';
import{chromium}from'playwright';
import{createApp}from'../src/server.mjs';
import{setupDriver}from'./setup-fixture.mjs';
const executablePath=process.env.PLAYWRIGHT_EXECUTABLE_PATH||(process.platform==='win32'?'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe':undefined);

test('统一总控：首页与激活分离，访问地址模块、后台状态、Bark完整配置和初始化锁',async t=>{
 const directory=mkdtempSync(join(tmpdir(),'next-design-')),driver=setupDriver({role:'controller'});let origin,change=null,complete;
 const request=async(action,data)=>{
  if(action==='certificate-status')return{certificateDomain:'panel.example.test',certificateStaging:false,notAfter:Date.now()+86400000};
  if(action==='panel-status')return{port:Number(new URL(origin).port),origin,allowedOrigins:[origin],ipAccess:true,useDomainCertificate:false,change};
  if(action==='panel-configure'){change={id:'design-change',state:'pending'};return{origin,changeId:change.id,ipAccess:true};}
  return driver.request(action,data);
 };
 const app=await createApp({directory,controller:true,controlNext:true,password:'fixture-only',systemRequest:request,healthEnabled:false});
 app.store.set('onboarded',true);app.store.set('notification-ready-at',Date.now()+300000);
 await new Promise(r=>app.server.listen(0,'127.0.0.1',r));origin='http://127.0.0.1:'+app.server.address().port;
 const browser=await chromium.launch({headless:true,executablePath}),page=await browser.newPage({viewport:{width:1440,height:1000}}),errors=[];
 page.on('pageerror',e=>errors.push(e.message));t.after(async()=>{await browser.close();await app.close();rmSync(directory,{recursive:true,force:true});});
 await page.route('**/api/control-next/panel/domains',route=>route.fulfill({contentType:'application/json',body:JSON.stringify({currentDomain:'panel.example.test',domains:[{domain:'panel.example.test',proxied:false}]})}));
 await page.goto(origin+'/'+app.store.get('entrance').value+'/');await page.locator('[name=username]').fill('admin');await page.locator('[name=password]').fill('fixture-only');await page.getByRole('button',{name:'登录',exact:true}).click();
 await page.locator('[data-controller-monitor] svg').first().waitFor();assert.equal(await page.locator('.sidebar [data-page=guide]').count(),0);assert.equal(await page.locator('.metrics .metric').count(),4);
 await page.locator('.sidebar [data-page=bark]').click();await page.locator('.next-alert-settings').waitFor();await page.locator('.next-alert-settings summary').click();assert.equal(await page.locator('.next-alert-settings').evaluate(n=>n.open),false);assert.equal(await page.locator('[data-next-bark] [type=submit]').isDisabled(),true);assert.match(await page.locator('[data-next-alert-summary]').innerText(),/面板初始化中/);
 app.store.set('notification-ready-at',0);await page.locator('.sidebar [data-page=overview]').click();await page.locator('.sidebar [data-page=bark]').click();await page.locator('[data-next-bark] [type=submit]:not([disabled])').waitFor();
 await page.locator('[data-next-bark] [name=pushUrl]').fill('https://example.invalid/unsubmitted-draft');await page.waitForTimeout(3300);assert.equal(await page.locator('[data-next-bark] [name=pushUrl]').inputValue(),'https://example.invalid/unsubmitted-draft');
 await page.locator('.next-alert-settings summary').click();await page.locator('[data-alarm-tab=custom]').click();await page.locator('[data-event="service.failed"]').uncheck();await page.getByRole('button',{name:'启用自定义报警',exact:true}).click();await page.locator('.action-feedback-message',{hasText:'自定义报警已启用'}).waitFor();assert.equal(app.store.get('notification-profiles').active,'custom');assert.equal(app.store.get('notification-profiles').custom.events.includes('service.failed'),false);
 await page.locator('[data-disable-alerts]').click();await page.getByRole('button',{name:'报警已关闭',exact:true}).waitFor();assert.equal(app.store.get('notification-profiles').enabled,false);
 mkdirSync('data/next-preview',{recursive:true});await page.screenshot({path:'data/next-preview/new-bark.png',fullPage:true});
 await page.locator('.sidebar [data-page=settings]').click();await page.locator('.cc-access summary').click();await page.locator('[data-access] button:not([disabled])').waitFor();assert.equal(await page.locator('#cc-settings [name=bandwidthMbps]').count(),0);assert.equal(await page.getByRole('heading',{name:'域名证书与自动续期',exact:true}).count(),0);assert.equal(await page.locator('[data-next-communication]').count(),0);assert.match(await page.locator('[data-certificate] label').first().innerText(),/面板访问域名/);assert.equal(await page.getByRole('heading',{name:'可用地址',exact:true}).count(),1);await page.waitForFunction(()=>document.querySelector('[data-certificate] [name=domain]')?.value==='panel.example.test');
 const before=await page.locator('.available-addresses').evaluate(e=>e.getBoundingClientRect().top+scrollY);await page.locator('[data-access] button[type=submit]').click();await page.locator('[data-access-status].pending').filter({hasText:'已提交队列'}).waitFor();assert.match(await page.locator('[data-access-status]').innerText(),/已提交队列，正在后台处理/);assert.equal(await page.locator('[data-access-status] a').count(),0);const during=await page.locator('.available-addresses').evaluate(e=>e.getBoundingClientRect().top+scrollY);assert.ok(Math.abs(before-during)<2,JSON.stringify({before,during}));
 const button=await page.locator('[data-access] button[type=submit]').boundingBox(),toast=await page.locator('.action-feedback').last().boundingBox();assert.ok(toast.y>button.y+button.height);await page.locator('.action-feedback[data-kind=pending]').getByRole('button',{name:'关闭操作提示',exact:true}).click();await page.locator('.action-feedback[data-kind=pending]').waitFor({state:'detached'});assert.equal(await page.locator('.action-feedback[data-kind=pending]').count(),0);
 change.state='complete';await page.locator('[data-access-status].good').waitFor();assert.equal(await page.locator('.available-address-row .address-open').count(),1);assert.match(await page.locator('.available-address-row a').first().getAttribute('href'),new RegExp('/'+app.store.get('entrance').value+'/'));
 await page.screenshot({path:'data/next-preview/new-access.png',fullPage:true});await page.setViewportSize({width:390,height:844});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);assert.deepEqual(errors,[]);
});
