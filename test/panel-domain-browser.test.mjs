import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {chromium} from 'playwright';
import {createApp} from '../src/server.mjs';
import {setupDriver} from './setup-fixture.mjs';
for(const role of ['relay','exit'])test(role+' 访问地址保留完整入口，显式启用已签发域名并保留IP访问',async t=>{
 const directory=mkdtempSync(join(tmpdir(),'llhh-panel-domain-')),driver=setupDriver({role}),requests=[];
 const app=await createApp({directory,password:'fixture-only',healthEnabled:false,systemRequest:async(action,data)=>{
  if(action==='panel-status')return{port:18443,origin:'https://11.0.0.2:18443',ipAccess:true,useDomainCertificate:false,availableDomain:'panel.example.test'};
  if(action==='panel-configure'){requests.push(data);return{origin:'https://panel.example.test:18443'};}
  return driver.request(action,data);
 }});
 app.store.set('settings',{...app.store.get('settings'),role,uiVersion:2});app.store.set('onboarded',true);app.store.set('first-user-mode',{mode:'independent'});app.store.set('notification-ready-at',0);
 await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));
 const browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_EXECUTABLE_PATH||(process.platform==='win32'?'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe':undefined)});
 t.after(async()=>{await browser.close();await app.close();rmSync(directory,{recursive:true,force:true});});
 const page=await browser.newPage(),errors=[];page.on('pageerror',error=>errors.push(error.message));page.on('dialog',d=>d.accept());
 const entrance=app.store.get('entrance').value;
 await page.goto('http://127.0.0.1:'+app.server.address().port+'/'+entrance+'/');await page.locator('#username').fill('admin');await page.locator('#password').fill('fixture-only');await page.getByRole('button',{name:'登录',exact:true}).click();
 await page.locator('.sidebar [data-page=settings]').click();await page.locator('[data-config-tab=connection]').click();
 assert.equal(await page.locator('[data-current-panel]').getAttribute('href'),'https://11.0.0.2:18443/'+entrance+'/');
 await page.getByText('签发证书后还需启用域名访问，才能通过该域名打开面板。',{exact:false}).waitFor();assert.equal(requests.length,0);
 await page.locator('[data-enable-domain]').click();await page.locator('#new-panel-link a').waitFor();
 assert.deepEqual(requests,[{port:18443,ipAccess:true,useDomainCertificate:true}]);
 assert.equal(await page.locator('#new-panel-link a').getAttribute('href'),'https://panel.example.test:18443/'+entrance+'/');
 assert.deepEqual(errors,[]);
});
