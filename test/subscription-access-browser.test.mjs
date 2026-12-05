import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,mkdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {chromium} from 'playwright';
import {createApp} from '../src/server.mjs';
const executablePath=process.env.PLAYWRIGHT_EXECUTABLE_PATH||(process.platform==='win32'?'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe':undefined);

test('浏览器订阅权限：常开、限时、关闭、滚动额度、二维码预览，保存和刷新不扰动服务',async t=>{
 const directory=mkdtempSync(join(tmpdir(),'subscription-ui-')),app=await createApp({directory,controller:true,controlNext:true,password:'fixture-only',healthEnabled:false});app.store.set('onboarded',true);
 const m=app.controller.model,u=m.saveUser({name:'测试用户',grants:[]}),token=m.subscription(u.id).token;
 await new Promise(r=>app.server.listen(0,'127.0.0.1',r));const browser=await chromium.launch({headless:true,executablePath});t.after(async()=>{await browser.close();await app.close();rmSync(directory,{recursive:true,force:true});});
 const page=await browser.newPage({viewport:{width:1440,height:1000}}),errors=[];page.on('pageerror',e=>errors.push(e.message));await page.goto('http://127.0.0.1:'+app.server.address().port+'/'+app.store.get('entrance').value+'/');
 await page.locator('[name=username]').fill('admin');await page.locator('[name=password]').fill('fixture-only');await page.getByRole('button',{name:'登录',exact:true}).click();await page.locator('.sidebar [data-page=users]').click();
 const button=page.locator('[data-subscription-access="'+u.id+'"]');await button.click();await page.locator('dialog [name=subscriptionMode][value=until]').check();await page.locator('dialog [name=subscriptionUntil]').fill('2035-12-06T12:00');
 await page.locator('dialog [name=subscriptionLimitEnabled]').check();await page.locator('dialog [name=subscriptionWindowDays]').fill('7');await page.locator('dialog [name=subscriptionMaxPulls]').fill('2');
 await page.waitForTimeout(3300);assert.equal(await page.locator('dialog [name=subscriptionWindowDays]').inputValue(),'7');
 await page.getByRole('button',{name:'保存设置',exact:true}).click();await page.waitForFunction(()=>!document.querySelector('dialog[open]'));assert.equal(m.users()[0].subscriptionAccess.maxPulls,2);assert.equal(m.users()[0].subscriptionAccess.mode,'until');
 await page.locator('[data-sub="'+u.id+'"]').click();await page.locator('.cc-subscription-qr img').waitFor();assert.equal(m.users()[0].subscriptionAccess.used,0);await page.locator('dialog [data-close]').click();
 m.resolveSubscription(token,{consume:true});m.resolveSubscription(token,{consume:true});await page.locator('#refresh').click();await page.waitForFunction(()=>document.querySelector('[data-subscription-access]')?.textContent.includes('额度已用完'));
 await button.click();await page.locator('dialog [name=subscriptionMode][value=closed]').check();await page.locator('dialog [name=subscriptionLimitEnabled]').uncheck();await page.setViewportSize({width:390,height:844});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);
 mkdirSync('data/next-preview',{recursive:true});await page.screenshot({path:'data/next-preview/subscription-access-mobile.png'});await page.getByRole('button',{name:'保存设置',exact:true}).click();await page.waitForFunction(()=>!document.querySelector('dialog[open]'));assert.equal(m.resolveSubscription(token),null);assert.equal(m.users()[0].enabled,true);
 await page.locator('[data-user="'+u.id+'"]').click();assert.equal(await page.locator('dialog [name=subscriptionMode][value=closed]').isChecked(),true);assert.deepEqual(errors,[]);
});
