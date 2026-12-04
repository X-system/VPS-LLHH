import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync, mkdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {chromium} from 'playwright';
import {createApp} from '../src/server.mjs';
import {setupDriver} from './setup-fixture.mjs';

test('线路原布局新增端口重置：随机不生效、确认时显示同步、订阅更新，失败保留原端口，手机不越界', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'llhh-port-ui-')), driver = setupDriver();
  let candidate = 23455, actual = 18002, fail = false, delay=500;
  const request = async (action, data) => {
    if (action === 'line-port-plan') return {port: ++candidate};
    if (action === 'line-port-change') {
      if (data.phase === 'commit') {await new Promise(r => setTimeout(r, delay));if (fail) throw new Error('模拟失败');actual = data.port;}
      if (data.phase === 'abort') actual = data.oldPort;
      return {id: data.id, state: {prepare: 'prepared', commit: 'committed', abort: 'aborted', finalize: 'finalized'}[data.phase]};
    }
    return driver.request(action, data);
  };
  const app = await createApp({directory, password: 'local-ui-only', systemRequest: request, healthEnabled: false, portMonitorEnabled: false});
  const config = {domain: 'relay.example.test', publicIPv4: '11.0.0.2', enabledProtocols: ['vmess'], attEnabled: false, ports: {vmess: {att: 18001, direct: 18002}, hy2: {att: 443, direct: 8443}}};
  await driver.request('configure-relay', {config});await driver.request('start', {stream: 'vmess.direct'});
  app.store.set('relay-config', app.store.seal(JSON.stringify(config)));app.store.set('settings', {...app.store.get('settings'), uiVersion: 2});app.store.set('onboarded', true);app.store.set('first-user-mode', {mode: 'independent'});
  await new Promise(r => app.server.listen(0, '127.0.0.1', r));
  const browser = await chromium.launch({headless: true, executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH || (process.platform === 'win32' ? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe' : undefined)});
  t.after(async () => {await browser.close();await app.close();rmSync(directory, {recursive: true, force: true});});
  const page = await browser.newPage({viewport: {width: 1440, height: 1000}}), errors = [];page.on('pageerror', e => errors.push(e.message));
  await page.goto('http://127.0.0.1:' + app.server.address().port + '/' + app.store.get('entrance').value + '/');
  await page.locator('#username').fill('admin');await page.locator('#password').fill('local-ui-only');await page.getByRole('button', {name: '登录', exact: true}).click();
  await page.locator('.sidebar [data-page=services]').click();const row = page.locator('[data-line-id="vmess.direct"]');await row.waitFor();
  const hy2=page.locator('[data-line-id="hy2.direct"]');await hy2.getByRole('button',{name:'开通Hy2',exact:true}).click();await page.locator('[data-setting="域名与证书"][open]').waitFor();await page.getByText('请先完成有效域名证书配置，再开通Hy2',{exact:true}).waitFor();assert.equal(driver.calls.filter(c=>c.action==='certificate-issue').length,0);assert.deepEqual(JSON.parse(app.store.unseal(app.store.get('relay-config'))).enabledProtocols,['vmess']);
  assert.equal(await page.locator('[data-port-reset]').count(), 4);await row.locator('[data-port-reset]').click();
  await page.locator('dialog [data-port]').filter({hasText: '23456'}).waitFor();assert.equal(actual, 18002);
  await page.getByRole('button', {name: '再次随机', exact: true}).click();await page.locator('dialog [data-port]').filter({hasText: '23457'}).waitFor();assert.equal(actual, 18002);
  mkdirSync('test-results', {recursive: true});
  for (const width of [1440, 390]) {await page.setViewportSize({width, height: 1000});assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));await page.screenshot({path: 'test-results/line-port-' + width + '.png'});}
  await page.getByRole('button', {name: '确认修改', exact: true}).click();await page.locator('dialog [data-status]').filter({hasText: '同步配置中'}).waitFor();
  await page.locator('dialog [data-status]').filter({hasText: '同步完成'}).waitFor();assert.equal(actual, 23457);assert.equal(JSON.parse(app.store.unseal(app.store.get('relay-config'))).ports.vmess.direct, 23457);
  await page.locator('dialog [data-close]').last().click();await page.setViewportSize({width: 1440, height: 1000});fail = true;
  await row.locator('[data-port-reset]').click();await page.getByRole('button', {name: '确认修改', exact: true}).click();
  await page.locator('dialog [data-status]').filter({hasText: '同步失败，已保留原端口'}).waitFor();assert.equal(actual, 23457);assert.equal(JSON.parse(app.store.unseal(app.store.get('relay-config'))).ports.vmess.direct, 23457);
  await page.getByRole('button',{name:'再次随机',exact:true}).click();fail=false;await page.getByRole('button',{name:'确认修改',exact:true}).click();await page.locator('dialog [data-status]').filter({hasText:'同步完成'}).waitFor();assert.equal(actual,23459);await page.locator('dialog [data-close]').last().click();await page.reload();await page.locator('.sidebar [data-page=services]').click();await page.locator('[data-line-id="vmess.direct"] small').filter({hasText:'23459'}).waitFor();
  delay=3000;await page.locator('[data-line-id="vmess.direct"] [data-port-reset]').click();await page.getByRole('button',{name:'确认修改',exact:true}).click();await page.locator('dialog [data-status]').filter({hasText:'同步配置中'}).waitFor();assert.equal(await page.locator('dialog .panel-dialog-header [data-close]').isEnabled(),true);await page.locator('dialog .panel-dialog-header [data-close]').click();await page.locator('dialog[open]').waitFor({state:'detached'});await new Promise(r=>setTimeout(r,3500));assert.equal(actual,23460);assert.equal(JSON.parse(app.store.unseal(app.store.get('relay-config'))).ports.vmess.direct,23460);
  await page.route('**/api/services/port',async route=>{if(route.request().method()==='POST')await new Promise(r=>setTimeout(r,1500));await route.continue();});await page.locator('[data-line-id="vmess.direct"] [data-port-reset]').click();await page.locator('dialog [data-port]').filter({hasText:'正在查找'}).waitFor();await page.keyboard.press('Escape');await page.locator('dialog[open]').waitFor({state:'detached'});await page.waitForTimeout(1800);
  assert.deepEqual(errors, []);
});
