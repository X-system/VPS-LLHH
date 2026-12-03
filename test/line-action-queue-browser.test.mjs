import test from'node:test';import assert from'node:assert/strict';
import{mkdtempSync,rmSync}from'node:fs';import{tmpdir}from'node:os';import{join}from'node:path';
import{chromium}from'playwright';import{createApp}from'../src/server.mjs';import{setupDriver}from'./setup-fixture.mjs';
test('连续点击四条线路立即排队，刷新仍执行，一条失败不阻塞其余线路且可重试',async t=>{
 const directory=mkdtempSync(join(tmpdir(),'llhh-line-queue-')),driver=setupDriver();let release,starts=0,fail=true;
 const app=await createApp({directory,password:'queue-test',healthEnabled:false,systemRequest:async(action,data)=>{
  if(action==='start'){starts++;if(starts===1)await new Promise(r=>release=r);if(data.stream==='hy2.att'&&fail)throw Error('fixture');}
  return driver.request(action,data);
 }});
 const relay={domain:'node.example.test',publicIPv4:'11.0.0.2',enabledProtocols:['vmess','hy2'],attEnabled:true,ports:{vmess:{att:18001,direct:18002},hy2:{att:443,direct:8443}}};
 app.store.set('settings',{...app.store.get('settings'),role:'relay',uiVersion:2});app.store.set('onboarded',true);app.store.set('notification-ready-at',0);app.store.set('first-user-mode',{mode:'independent'});app.store.set('relay-config',app.store.seal(JSON.stringify(relay)));app.store.set('network-config',app.store.seal(JSON.stringify({peers:[]})));await driver.request('configure-relay',{config:relay});
 const browser=await chromium.launch({headless:true,executablePath:process.platform==='win32'?'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe':undefined});
 t.after(async()=>{release?.();await browser.close();await app.close();rmSync(directory,{recursive:true,force:true});});
 await new Promise(r=>app.server.listen(0,'127.0.0.1',r));const page=await browser.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto('http://127.0.0.1:'+app.server.address().port+'/'+app.store.get('entrance').value+'/');await page.locator('#username').fill('admin');await page.locator('#password').fill('queue-test');await page.getByRole('button',{name:'登录',exact:true}).click();await page.locator('.sidebar [data-page=services]').click();await page.locator('[data-line-id]').first().waitFor();
 for(const id of['vmess.direct','vmess.att','hy2.att','hy2.direct'])await page.locator('[data-line-id="'+id+'"] [data-toggle-line]').click();
 await page.waitForFunction(()=>document.querySelectorAll('[data-toggle-line]:disabled').length===4);
 assert.equal(app.store.get('line-action-queue').length,4);assert.equal(starts,1);
 await page.reload();await page.locator('.sidebar [data-page=services]').click();await page.getByText(/排队中 · 第/).first().waitFor();assert.equal(starts,1);release();
 for(let i=0;i<150&&app.store.get('line-action-queue').some(j=>['queued','running'].includes(j.state));i++)await new Promise(r=>setTimeout(r,30));
 assert.deepEqual(app.store.get('line-action-queue').map(j=>j.state),['complete','complete','failed','complete']);
 const failed=page.locator('[data-line-id="hy2.att"] [data-toggle-line]');await failed.getByText('启动',{exact:true}).waitFor();fail=false;await failed.click();
 for(let i=0;i<150&&app.store.get('line-action-queue').find(j=>j.stream==='hy2.att')?.state!=='complete';i++)await new Promise(r=>setTimeout(r,30));
 assert.equal(app.store.get('line-action-queue').find(j=>j.stream==='hy2.att').state,'complete');assert.deepEqual(errors,[]);
});
