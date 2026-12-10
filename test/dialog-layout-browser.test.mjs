import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, mkdirSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {chromium} from 'playwright';
import {createApp} from '../src/server.mjs';

async function login(t, role) {
  const directory = mkdtempSync(join(tmpdir(), 'llhh-dialog-layout-'));
  const app = await createApp({directory, password: 'local-fixture-only', controller: role === 'controller', healthEnabled: false});
  let browser;
  t.after(async () => {
    await browser?.close();
    await app.close();
    rmSync(directory, {recursive: true, force: true});
  });
  app.store.set('settings', {...app.store.get('settings'), role, uiVersion: 2});
  app.store.set('onboarded', true);
  app.store.set('first-user-mode', {mode: 'independent'});
  await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
  browser = await chromium.launch({headless: true, executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH || (process.platform === 'win32' ? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe' : undefined)});
  const page = await browser.newPage({viewport: {width: 1280, height: 900}});
  await page.goto(`http://127.0.0.1:${app.server.address().port}/${app.store.get('entrance').value}/`);
  await page.locator('#username').fill('admin');
  await page.locator('#password').fill('local-fixture-only');
  await page.getByRole('button', {name: '登录', exact: true}).click();
  await page.locator('.sidebar').waitFor();
  return page;
}

async function assertPinned(dialog, editor = false) {
  const result = await dialog.evaluate((element, isEditor) => {
    const close = element.querySelector('.panel-dialog-close');
    const save = isEditor ? element.querySelector('.panel-dialog-footer [type=submit]') : null;
    const body = element.querySelector('.panel-dialog-body');
    const bounds = control => control?.getBoundingClientRect().toJSON();
    const before = [bounds(close), bounds(save)];
    body.scrollTop = body.scrollHeight;
    return {
      before, after: [bounds(close), bounds(save)], scrolled: body.scrollTop,
      shellScroll: element.scrollTop, fits: body.scrollWidth <= body.clientWidth + 1,
      radius: Number.parseFloat(getComputedStyle(element).borderRadius), width: element.offsetWidth
    };
  }, editor);
  assert.ok(result.scrolled > 0, '测试内容应实际发生滚动');
  assert.equal(result.shellScroll, 0);
  assert.deepEqual(result.before, result.after);
  assert.ok(result.fits);
  assert.ok(result.radius >= 16 && result.width < 390);
}

for (const role of ['relay', 'controller']) {
  test(role + ' 用户编辑在窄屏滚动时关闭与保存位置固定，保存仍提交对应表单', async t => {
    const page = await login(t, role);
    await page.locator('.nav [data-page=users]').click();
    await page.getByRole('button', {name: /添加用户/}).first().click();
    const dialog = page.locator('dialog[open]');
    await dialog.locator('[name=name]').fill('弹窗验收');
    await dialog.getByRole('button', {name: role === 'controller' ? '创建用户' : '保存', exact: true}).click();
    if (role === 'controller') {
      await page.getByRole('heading', {name: '弹窗验收的订阅'}).waitFor();
      await dialog.locator('.panel-dialog-close').click();
    }
    await page.getByRole('button', {name: '编辑', exact: true}).first().click();
    await dialog.getByRole('heading', {name: '编辑用户'}).waitFor();
    mkdirSync('test-results', {recursive: true});
    await page.screenshot({path: `test-results/${role}-user-editor-desktop.png`});
    await page.setViewportSize({width: 390, height: 410});
    await assertPinned(dialog, true);
    await dialog.locator('[name=name]').fill('弹窗验收已保存');
    await dialog.getByRole('button', {name: '保存', exact: true}).click();
    await dialog.waitFor({state: 'hidden'});
    await page.getByText('弹窗验收已保存', {exact: true}).first().waitFor();
  });
}

test('出口指南使用圆角弹窗，长文滚到底后仍可从标题栏关闭', async t => {
  const page = await login(t, 'exit');
  await page.locator('#quick-help').click();
  const dialog = page.locator('dialog.guide-dialog[open]');
  await dialog.waitFor();
  await page.setViewportSize({width: 390, height: 250});
  await assertPinned(dialog);
  await dialog.getByRole('button', {name: '关闭教程'}).click();
  await dialog.waitFor({state: 'hidden'});
});
