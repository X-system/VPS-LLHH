import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {chromium} from 'playwright';
import {createApp} from '../src/server.mjs';
import {setupDriver} from './setup-fixture.mjs';
import {user as validateUser} from '../src/validation.mjs';
import {randomUUID} from 'node:crypto';
import {token} from '../src/security.mjs';

test('线路设置可开通缺失TCP并同步任务，保留手动停止Hy2；ATT未连接引导配对而不发启动',async t=>{
 const directory=mkdtempSync(join(tmpdir(),'llhh-protocol-enable-')),driver=setupDriver();
 const config={domain:'relay.example.com',publicIPv4:'11.0.0.2',ports:{hy2:{direct:8443,att:443},vmess:{direct:18002,att:18001}},enabledProtocols:['hy2'],attEnabled:false};
 await driver.request('configure-relay',{config});await driver.request('certificate-configure',{domain:config.domain});await driver.request('certificate-issue');await driver.request('stop',{stream:'hy2.direct'});
 let failConfigure=true;const app=await createApp({directory,password:'fixture-only',systemRequest:async(action,data)=>{if(action==='configure-relay'){for(const row of data.users||[])validateUser({name:row.name,enabled:!!row.enabled,protocols:row.protocols,exits:row.exits,quota:row.quota,expires:row.expires,lines:row.lines});if(failConfigure){failConfigure=false;throw new Error('配置失败测试，请重试');}}return driver.request(action,data);},healthEnabled:false,resolveDomain:async()=>[{address:'11.0.0.2',family:4}]});
 app.store.set('settings',{...app.store.get('settings'),uiVersion:2});app.store.set('onboarded',true);app.store.set('first-user-mode',{mode:'independent'});app.store.set('onboarding',{version:2,step:'done',completed:[],draft:{}});app.store.set('relay-config',app.store.seal(JSON.stringify(config)));app.store.set('certificate-settings',app.store.seal(JSON.stringify({domain:config.domain})));
 // Real controller removals retain disabled ledger rows with empty grants.
 const revoked=randomUUID();app.store.db.prepare('INSERT INTO users VALUES(?,?,?,?,?,?,?,?,?)').run(revoked,'已撤销的总控用户',0,'[]','[]',null,null,app.store.seal(JSON.stringify({vmess:randomUUID(),hy2:token(),subscription:token()})),Date.now());app.store.db.prepare('INSERT INTO user_lines VALUES(?,?)').run(revoked,'[]');
 await new Promise(r=>app.server.listen(0,'127.0.0.1',r));
 const browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_EXECUTABLE_PATH||(process.platform==='win32'?'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe':undefined)}),page=await browser.newPage();
 t.after(async()=>{await browser.close();await app.close();rmSync(directory,{recursive:true,force:true});});
 await page.goto('http://127.0.0.1:'+app.server.address().port+'/'+app.store.get('entrance').value+'/');await page.locator('#username').fill('admin');await page.locator('#password').fill('fixture-only');await page.getByRole('button',{name:'登录',exact:true}).click();await page.locator('.sidebar [data-page=services]').click();
 const tcp=page.locator('[data-line-id="vmess.direct"]');await tcp.getByRole('button',{name:'开通TCP',exact:true}).waitFor();assert.match(await tcp.locator('[data-line-status]').innerText(),/协议未开通/);assert.equal(await tcp.locator('[data-port-reset]').isDisabled(),true);
 await tcp.getByRole('button',{name:'开通TCP',exact:true}).click();await page.getByRole('button',{name:'确认开通',exact:true}).click();await page.locator('[data-protocol-state]').filter({hasText:'开通未完成：配置失败测试，请重试'}).waitFor();assert.equal(await tcp.getByRole('button',{name:'开通TCP',exact:true}).isEnabled(),true);await tcp.getByRole('button',{name:'开通TCP',exact:true}).click();await page.getByRole('button',{name:'确认开通',exact:true}).click();await page.locator('[data-protocol-state]').filter({hasText:'协议已开通，线路状态已同步'}).waitFor();await tcp.getByRole('button',{name:'停止',exact:true}).waitFor();
 assert.match(await page.locator('[data-setting="线路启停"] .service-setting-summary-note').innerText(),/原始 TCP、Hy2/);
 assert.deepEqual(JSON.parse(app.store.unseal(app.store.get('relay-config'))).enabledProtocols,['hy2','vmess']);assert.equal(driver.state().profiles['vmess.direct'].active,true);assert.equal(driver.state().profiles['hy2.direct'].active,false);assert.notEqual(driver.state().desired['hy2.direct'],true);
 assert.ok(app.store.db.prepare('SELECT id FROM users WHERE id=?').get(revoked),'保留历史记录，不将无授权用户送入核心配置');assert.ok(driver.calls.filter(c=>c.action==='configure-relay').every(c=>!c.data.users?.some(u=>u.id===revoked)));
 const att=page.locator('[data-line-id="vmess.att"]');await att.getByRole('button',{name:'连接ATT',exact:true}).waitFor();assert.match(await att.locator('[data-line-status]').innerText(),/未连接ATT出口/);const starts=driver.calls.filter(c=>c.action==='start').length;await att.getByRole('button',{name:'连接ATT',exact:true}).click();assert.equal(await page.locator('[data-setting="ATT出口连接"]').getAttribute('open'),'');assert.equal(driver.calls.filter(c=>c.action==='start').length,starts);
 await page.reload();await page.locator('.sidebar [data-page=services]').click();await page.locator('[data-line-id="vmess.direct"]').getByRole('button',{name:'停止',exact:true}).waitFor();await page.locator('[data-line-id="hy2.direct"]').getByRole('button',{name:'启动',exact:true}).waitFor();assert.match(await page.locator('[data-setting="线路启停"] .service-setting-summary-note').innerText(),/原始 TCP、Hy2/);
});
