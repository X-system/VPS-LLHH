import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync, mkdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {chromium} from 'playwright';
import {createApp} from '../src/server.mjs';
import {setupDriver} from './setup-fixture.mjs';
import {token, digest} from '../src/security.mjs';
const edge = process.env.PLAYWRIGHT_EXECUTABLE_PATH || (process.platform === 'win32' ? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe' : undefined);
async function fixture(t, role, welcome = false) {
  const directory = mkdtempSync(join(tmpdir(), 'llhh-activation-polish-')), driver = setupDriver({role});
  const app = await createApp({directory, password: 'local-fixture-only', controller: role === 'controller', systemRequest: driver.request, healthEnabled: false, onboarding: welcome});
  app.store.set('settings', {...app.store.get('settings'), role, uiVersion: 2});app.store.set('first-user-mode', {mode: 'independent'});
  let secret;
  if (welcome) {secret = token();app.store.set('bootstrap-access', {hash: digest(secret), expires: Date.now() + 60000});app.store.set('onboarding', {version: 2, welcome: true, step: 'welcome', completed: [], draft: {}});}
  else app.store.set('onboarded', true);
  await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
  const browser = await chromium.launch({headless: true, executablePath: edge}), page = await browser.newPage({viewport: {width: 1440, height: 1000}});
  t.after(async () => {await browser.close();await app.close();rmSync(directory, {recursive: true, force: true});});
  const errors = [];page.on('pageerror', e => errors.push(e.message));
  const url = `http://127.0.0.1:${app.server.address().port}/${app.store.get('entrance').value}/`;
  return {driver,app, page, url: url + (secret ? '#setup=' + secret : ''), errors};
}
const geometry = button => button.evaluate(el => {
  const icon = el.querySelector('.nav-icon').getBoundingClientRect(), box = el.getBoundingClientRect();
  const range = document.createRange();range.selectNodeContents(el.lastChild);const text = range.getBoundingClientRect();
  return {icon: {x: icon.x, y: icon.y, width: icon.width, height: icon.height}, text: {x: text.x, y: text.y, width: text.width, height: text.height}, center: box.x + box.width / 2, group: (icon.x + text.right) / 2, spinner: getComputedStyle(el, '::after').position};
});
for (const role of ['relay', 'exit', 'controller']) test(role + '：慢切页显示加载但图标文字不位移，整组居中，完成后清除', async t => {
  const {page, url, errors} = await fixture(t, role);
  await page.goto(url);await page.locator('#username').fill('admin');await page.locator('#password').fill('local-fixture-only');await page.getByRole('button', {name: '登录', exact: true}).click();await page.locator('.sidebar').waitFor();
  const button = page.locator('.nav [data-page=settings]');const before = await geometry(button);
  let release;const gate = new Promise(resolve => {release = resolve;});let hold = true;
  await page.route('**/api/**', async route => {if (hold && route.request().method() === 'GET') await gate;await route.continue();});
  await button.click();await page.locator('.nav [data-page=settings][data-nav-loading]').waitFor();
  const during = await geometry(page.locator('.nav [data-page=settings]'));
  assert.deepEqual(during.icon, before.icon);assert.deepEqual(during.text, before.text);assert.ok(Math.abs(during.group - during.center) < 2);assert.equal(during.spinner, 'absolute');const visible=await page.locator('.nav [data-page=settings]').evaluate(el=>({display:getComputedStyle(el,'::after').display,color:getComputedStyle(el,'::after').borderLeftColor,text:getComputedStyle(el.lastElementChild).opacity}));assert.notEqual(visible.display,'none');assert.notEqual(visible.color,'rgba(0, 0, 0, 0)');assert.equal(visible.text,'1');
  hold = false;release();await page.waitForFunction(() => !document.querySelector('.nav [data-nav-loading]'));
  assert.deepEqual((await geometry(page.locator('.nav [data-page=settings]'))).text, before.text);
  mkdirSync('test-results', {recursive: true});await page.screenshot({path: `test-results/${role}-centered-navigation.png`});assert.deepEqual(errors, []);
});

test('激活失败不播放成功动效，可重试；慢请求不重复提交，手机与减少动态效果均正常', async t => {
  const {page, url, app, errors} = await fixture(t, 'relay', true);await page.setViewportSize({width: 390, height: 844});await page.emulateMedia({reducedMotion: 'reduce'});await page.goto(url);
  await page.getByRole('button', {name: '立即激活'}).waitFor();assert.equal(await page.locator('.hello-stroke').last().evaluate(e => parseFloat(getComputedStyle(e).strokeDashoffset)), 0);
  let release, calls = 0;const gate = new Promise(resolve => {release = resolve;});
  await page.route('**/api/onboarding', async route => {
    if (route.request().method() !== 'POST') return route.continue();calls++;await gate;await route.fulfill({status: 503, contentType: 'application/json', body: JSON.stringify({error: '模拟激活失败，请重试'})});
  });
  await page.getByRole('button', {name: '立即激活'}).click();assert.equal(await page.locator('.is-activated').count(), 0);assert.equal(await page.getByRole('button', {name: '立即激活'}).isDisabled(), true);
  release();await page.locator('.activation-error').filter({hasText: '模拟激活失败'}).waitFor();assert.equal(calls, 1);assert.equal(app.store.get('onboarding').step, 'welcome');assert.equal(await page.locator('.is-activated').count(), 0);
  await page.unroute('**/api/onboarding');await page.screenshot({path: 'test-results/activation-glass-mobile.png'});await page.getByRole('button', {name: '立即激活'}).click();await page.locator('[name=username]').waitFor();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));await page.screenshot({path: 'test-results/onboarding-glass-mobile.png'});assert.deepEqual(errors, []);
});

test('已成功激活但配置页读取失败时只重试读取，不重复提交激活', async t => {
  const {page, url, app} = await fixture(t, 'controller', true);await page.emulateMedia({reducedMotion: 'reduce'});await page.goto(url);await page.getByRole('button', {name: '立即激活'}).waitFor();
  let submitted = 0, failRead = false;
  await page.route('**/api/onboarding', async route => {
    if (route.request().method() === 'POST') {submitted++;failRead = true;return route.continue();}
    if (failRead) return route.fulfill({status: 503, contentType: 'application/json', body: JSON.stringify({error: '模拟读取中断'})});
    await route.continue();
  });
  await page.getByRole('button', {name: '立即激活'}).click();await page.locator('.activation-error').filter({hasText: '面板已激活'}).waitFor();assert.equal(app.store.get('onboarding').step, 'account');
  failRead = false;await page.getByRole('button', {name: '继续配置'}).click();await page.locator('[name=username]').waitFor();assert.equal(submitted, 1);
});

for(const role of ['relay','exit','controller'])test(role+'：引导Bark测试按填写显示，受理和失败均显示在输入框内',async t=>{
 const {app,page,url,errors}=await fixture(t,role);app.store.set('onboarded',false);app.store.set('onboarding',{version:2,step:'bark',completed:['account','name'],draft:{protocols:['vmess']}});
 await page.route('**/api/bark/test',route=>route.fulfill({status:200,contentType:'application/json',body:'{"accepted":true}'}));await page.goto(url);await page.locator('#username').fill('admin');await page.locator('#password').fill('local-fixture-only');await page.getByRole('button',{name:'登录',exact:true}).click();const input=page.locator('[name=url]'),test=page.getByRole('button',{name:'推送测试',exact:true});await input.waitFor();assert.equal(await test.isVisible(),false);await input.fill('https://bark.example.test/test-device-key');await test.click();await page.locator('.input-result:not([hidden])').waitFor();assert.equal(await page.locator('.input-result').innerText(),'✓');await input.fill('https://bark.example.test/another-device-key');assert.equal(await page.locator('.input-result').isVisible(),false);
 await page.route('**/api/bark/test',route=>route.fulfill({status:502,contentType:'application/json',body:'{"error":"测试失败"}'}));await test.click();await page.locator('.input-result.failed:not([hidden])').waitFor();assert.equal(await page.locator('.input-result').innerText(),'×');assert.deepEqual(errors,[]);
});

test('证书成功停留显示绿色确认，返回后不会自动跳走',async t=>{
 const {app,page,url,driver,errors}=await fixture(t,'relay');app.store.set('onboarded',false);app.store.set('onboarding',{version:2,step:'certificate',completed:['account','name','protocols'],draft:{serverName:'测试',protocols:['hy2'],domain:'panel.example.com'}});
 await driver.request('certificate-configure',{domain:'panel.example.com',email:'certificate@example.com'});await driver.request('certificate-issue');
 await page.goto(url);await page.locator('#username').fill('admin');await page.locator('#password').fill('local-fixture-only');await page.getByRole('button',{name:'登录',exact:true}).click();await page.locator('.certificate-job-state[data-success]').waitFor();await page.waitForTimeout(2200);assert.equal(await page.getByRole('heading',{name:'域名与证书',exact:true}).count(),1);await page.getByRole('button',{name:'下一步',exact:true}).click();await page.getByRole('heading',{name:'手机提醒',exact:true}).waitFor();await page.getByRole('button',{name:'上一步',exact:false}).click();await page.locator('.certificate-job-state[data-success]').waitFor();await page.waitForTimeout(2200);assert.equal(await page.getByRole('heading',{name:'域名与证书',exact:true}).count(),1);assert.deepEqual(errors,[]);
});

test('总控入口主脚本加载失败显示重试，重试成功后正常显示登录',async t=>{
 const {page,url}=await fixture(t,'controller');const block=route=>route.abort('failed');await page.route('**/controller.js',block);await page.goto(url,{waitUntil:'commit'});await page.getByRole('button',{name:'重新加载',exact:true}).waitFor();assert.match(await page.locator('body').innerText(),/面板加载暂未完成/);await page.unroute('**/controller.js',block);await page.getByRole('button',{name:'重新加载',exact:true}).click();await page.locator('#username').waitFor();assert.equal(await page.locator('[data-startup-retry]').count(),0);
});

test('证书旧申请返回时不覆盖用户刚修改的域名，也不允许直接跳到下一步',async t=>{
 const{app,page,url,driver,errors}=await fixture(t,'relay');app.store.set('onboarded',false);app.store.set('onboarding',{version:2,step:'certificate',completed:['account','name','protocols'],draft:{serverName:'测试',protocols:['hy2'],domain:'panel.example.com'}});await driver.request('certificate-configure',{domain:'panel.example.com',email:'certificate@example.com'});await driver.request('certificate-issue');let release;const hold=new Promise(r=>release=r);await page.route('**/api/certificate',async route=>{if(route.request().method()==='GET')await hold;await route.continue();});
 await page.goto(url);await page.locator('#username').fill('admin');await page.locator('#password').fill('local-fixture-only');await page.getByRole('button',{name:'登录',exact:true}).click();await page.locator('[name=domain]').fill('new.example.com');release();await page.waitForTimeout(2300);assert.equal(await page.locator('[name=domain]').inputValue(),'new.example.com');assert.equal(await page.locator('.certificate-job-state[data-success]').count(),0);assert.equal(await page.getByRole('button',{name:'下一步',exact:true}).count(),0);await page.getByText('配置已修改，请重新检查并申请证书。',{exact:true}).waitFor();assert.deepEqual(errors,[]);
});

test('向导慢保存时重复提交只发送一次，失败保留输入并恢复按钮',async t=>{const{app,page,url,errors}=await fixture(t,'relay');app.store.set('onboarded',false);app.store.set('onboarding',{version:2,step:'name',completed:['account'],draft:{}});let count=0;await page.route('**/api/onboarding',async route=>{if(route.request().method()!=='POST')return route.continue();count++;await new Promise(r=>setTimeout(r,900));await route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:'模拟保存失败'})});});await page.goto(url);await page.locator('#username').fill('admin');await page.locator('#password').fill('local-fixture-only');await page.getByRole('button',{name:'登录',exact:true}).click();await page.locator('[name=serverName]').fill('保留我的输入');await page.getByRole('button',{name:'保存并继续',exact:true}).click();await page.locator('[data-onboarding-body] form').dispatchEvent('submit');await page.getByText('模拟保存失败',{exact:true}).waitFor();assert.equal(count,1);assert.equal(await page.locator('[name=serverName]').inputValue(),'保留我的输入');assert.equal(await page.getByRole('button',{name:'保存并继续',exact:true}).isEnabled(),true);assert.deepEqual(errors,[]);});
