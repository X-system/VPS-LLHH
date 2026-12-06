import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,mkdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {chromium} from 'playwright';
import {createApp} from '../src/server.mjs';
import {createControlNextService} from '../apps/control-next/src/service.mjs';
import {openControlState} from '../apps/control-next/src/state.mjs';
import {createWorker} from '../apps/control-next/src/worker.mjs';
import {enrollmentPath,machinePath} from '../apps/control-next/src/protocol.mjs';
const executablePath=process.env.PLAYWRIGHT_EXECUTABLE_PATH||(process.platform==='win32'?'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe':undefined);

test('服务器配置弹窗：断开有确认与取消，提交显示等待停服，手机不溢出',async t=>{
 const directory=mkdtempSync(join(tmpdir(),'disconnect-ui-')),app=await createApp({directory:join(directory,'owner'),controller:true,controlNext:true,password:'fixture-only',healthEnabled:false});app.store.set('onboarded',true);
 const service=createControlNextService({store:app.store,model:app.controller.model,origin:'https://controller.example.com',tls:{cert:'fixture'}}),node=openControlState(join(directory,'node')),worker=createWorker(node),invite=await service.api('invites','POST',{name:'测试中转',role:'relay'});worker.acceptEnrollment(service.machine(enrollmentPath,worker.beginEnrollment(invite,'1.1.1.1')));
 await new Promise(r=>app.server.listen(0,'127.0.0.1',r));const browser=await chromium.launch({headless:true,executablePath});t.after(async()=>{await browser.close();await service.close();node.close();await app.close();rmSync(directory,{recursive:true,force:true});});
 const page=await browser.newPage({viewport:{width:1440,height:1000}}),errors=[];page.on('pageerror',e=>errors.push(e.message));await page.route('**/control-next/nodes/*/domains',route=>route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({domains:[{domain:'node.example.com',proxied:false}]})}));
 await page.goto('http://127.0.0.1:'+app.server.address().port+'/'+app.store.get('entrance').value+'/');await page.locator('[name=username]').fill('admin');await page.locator('[name=password]').fill('fixture-only');await page.getByRole('button',{name:'登录',exact:true}).click();await page.locator('.sidebar [data-page=lines]').click();await page.locator('[data-configure]').click();await page.locator('dialog [data-disconnect-server]').click();await page.locator('dialog[open] [data-cancel]').click();assert.equal(app.store.db.prepare('SELECT COUNT(*) n FROM next_tasks').get().n,0);
 await page.locator('[data-configure]').click();await page.locator('dialog [data-disconnect-server]').click();await page.setViewportSize({width:390,height:844});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);mkdirSync('data/next-preview',{recursive:true});await page.screenshot({path:'data/next-preview/disconnect-mobile.png'});
 await page.locator('dialog [data-confirm]').click();await page.waitForFunction(()=>!document.querySelector('dialog[open]'));await page.getByText('正在断开服务器',{exact:true}).waitFor();assert.equal(app.store.db.prepare("SELECT COUNT(*) n FROM next_tasks WHERE operation='node.disconnect' AND status='queued'").get().n,1);await worker.acceptResponse(service.machine(machinePath,worker.request()));await worker.acceptResponse(service.machine(machinePath,worker.request()));await page.getByText('断开失败',{exact:true}).waitFor();await page.getByText('当前版本尚未接通此项系统操作',{exact:true}).waitFor();assert.equal(service.coordinator.nodes().length,1);assert.deepEqual(errors,[]);
});
