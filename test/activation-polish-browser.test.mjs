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
  return {app, page, url: url + (secret ? '#setup=' + secret : ''), errors};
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
  assert.deepEqual(during.icon, before.icon);assert.deepEqual(during.text, before.text);assert.ok(Math.abs(during.group - during.center) < 2);assert.equal(during.spinner, 'absolute');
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
