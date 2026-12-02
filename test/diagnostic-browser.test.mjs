import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {chromium} from 'playwright';
import {createApp} from '../src/server.mjs';
import {recordDiagnostic,diagnosticEntries} from '../src/diagnostic-log.mjs';
import {setupDriver} from './setup-fixture.mjs';

for(const role of ['relay','exit','controller'])test(role+' 高级设置查看诊断、筛选与脱敏导出；离线记录恢复后补报',async t=>{
  const directory=mkdtempSync(join(tmpdir(),'llhh-diagnostic-browser-')),driver=setupDriver({role});
  const app=await createApp({directory,password:'fixture-only',controller:role==='controller',healthEnabled:false,systemRequest:async(action,data)=>action==='logs'?{text:'secret-log-token'}:driver.request(action,data)});
  app.store.set('settings',{...app.store.get('settings'),role,uiVersion:2});app.store.set('onboarded',true);app.store.set('first-user-mode',{mode:'independent'});app.store.set('notification-ready-at',0);
  app.store.set('certificate-settings',app.store.seal(JSON.stringify({token:'secret-log-token'})));
  recordDiagnostic(app.store,{category:'request',code:'http.error',resource:'api/certificate',status:500});
  recordDiagnostic(app.store,{category:'browser',code:'page.timeout',durationMs:20000});
  await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));
  const browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_EXECUTABLE_PATH||(process.platform==='win32'?'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe':undefined)});
  t.after(async()=>{await browser.close();await app.close();rmSync(directory,{recursive:true,force:true});});
  const page=await browser.newPage(),errors=[];page.on('pageerror',error=>errors.push(error.message));
  const origin='http://127.0.0.1:'+app.server.address().port,entry=app.store.get('entrance').value;
  await page.goto(origin+'/'+entry+'/');await page.locator('#username').fill('admin');await page.locator('#password').fill('fixture-only');await page.getByRole('button',{name:'登录',exact:true}).click();
  await page.locator('.sidebar [data-page=settings]').click();
  if(role==='controller'){
    await page.locator('[data-settings-tab=advanced]').click();await page.locator('[data-diagnostics-card] > summary').click();
  }else{
    await page.locator('[data-config-tab=advanced]').click();await page.getByText('备份、日志与诊断',{exact:true}).click();
  }
  await page.getByText('服务器请求失败',{exact:true}).first().waitFor();
  await page.locator('[data-diagnostic-filter]').selectOption('browser');await page.getByText('首次加载超时',{exact:true}).waitFor();assert.equal(await page.getByText('服务器请求失败',{exact:true}).count(),0);await page.locator('[data-diagnostic-filter]').selectOption('');
  const downloaded=page.waitForEvent('download');await page.locator('[data-diagnostic-export]').click();const download=await downloaded;
  const content=readFileSync(await download.path(),'utf8');assert.ok(content.includes('requestDiagnostics'));assert.ok(!content.includes('secret-log-token'));assert.ok(!content.includes(entry));
  const offline=route=>route.abort('failed');await page.route('**/api/client-diagnostics',offline);
  await page.evaluate(()=>window.dispatchEvent(new CustomEvent('llhh-diagnostic',{detail:{code:'page.resource',resource:new URL('ui-request.mjs?password=never-save-browser-password',location.href).href}})));
  await page.waitForFunction(()=>JSON.parse(sessionStorage.getItem('llhh-pending-diagnostics')||'[]').length>0);
  assert.ok(!(await page.evaluate(()=>sessionStorage.getItem('llhh-pending-diagnostics'))).includes('never-save-browser-password'));
  await page.unroute('**/api/client-diagnostics',offline);await page.evaluate(()=>window.dispatchEvent(new Event('online')));
  await page.waitForFunction(()=>JSON.parse(sessionStorage.getItem('llhh-pending-diagnostics')||'[]').length===0);
  assert.ok(diagnosticEntries(app.store).some(row=>row.category==='browser'&&row.detail.resource==='ui-request.mjs'));
  assert.deepEqual(errors,[]);
});
