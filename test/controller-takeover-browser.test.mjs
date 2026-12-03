import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createServer} from 'node:net';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {chromium} from 'playwright';
import {createApp} from '../src/server.mjs';
import {setupDriver} from './setup-fixture.mjs';
import {HttpError} from '../src/validation.mjs';
import {token} from '../src/security.mjs';
import {certificate} from './tls-fixture.mjs';
async function port(){const s=createServer();await new Promise(r=>s.listen(0,'127.0.0.1',r));const value=s.address().port;await new Promise(r=>s.close(r));return value;}

test('浏览器双面板：返回不生成邀请，确认先保留用户，验证失败可取消或原弹窗重试',async t=>{
 // 实际HTTPS、SQLite、两端API和UI；仅系统驱动和总控验证故障注入为本机模拟。
 const dirs=[mkdtempSync(join(tmpdir(),'takeover-ui-node-')),mkdtempSync(join(tmpdir(),'takeover-ui-owner-'))],ports=[await port(),await port()],apps=[];
 let browser;t.after(async()=>{await browser?.close();for(const app of apps)await app.close();for(const d of dirs)rmSync(d,{recursive:true,force:true});});
 for(let i=0;i<2;i++){const app=await createApp({directory:dirs[i],password:'fixture-only',origin:'https://127.0.0.1:'+ports[i],tls:certificate(),controller:i===1,allowLocalController:true,healthEnabled:false,...(i===0?{systemRequest:setupDriver().request}:{})});apps.push(app);app.store.set('onboarded',true);app.store.set('settings',{...app.store.get('settings'),uiVersion:2});app.store.set('first-user-mode',{mode:'independent'});await new Promise(r=>app.server.listen(ports[i],'127.0.0.1',r));}
 const[n,c]=apps,id=randomUUID(),subscription=token();n.store.db.prepare('INSERT INTO users VALUES(?,?,?,?,?,?,?,?,?)').run(id,'独立用户保留检查',1,'["hy2"]','["direct"]',null,null,n.store.seal(JSON.stringify({vmess:randomUUID(),hy2:token(),subscription})),Date.now());n.store.db.prepare('INSERT INTO subscriptions VALUES(?,?)').run(subscription,id);
 const kept=()=>{assert.equal(n.store.db.prepare('SELECT COUNT(*) n FROM users').get().n,1);assert.equal(n.store.db.prepare('SELECT COUNT(*) n FROM subscriptions').get().n,1);};
 browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_EXECUTABLE_PATH||(process.platform==='win32'?'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe':undefined)});const context=await browser.newContext({ignoreHTTPSErrors:true}),nodePage=await context.newPage(),ownerPage=await context.newPage(),errors=[];for(const page of[nodePage,ownerPage])page.on('pageerror',e=>errors.push(e.message));
 for(const[app,page,index]of[[n,nodePage,0],[c,ownerPage,1]]){await page.goto('https://127.0.0.1:'+ports[index]+'/'+app.store.get('entrance').value+'/');await page.locator('[name=username]').fill('admin');await page.locator('[name=password]').fill('fixture-only');await page.getByRole('button',{name:'登录',exact:true}).click();}
 await nodePage.locator('.sidebar [data-page=services]').click();await nodePage.locator('[data-setting="总控管理"] summary').click();
 const generate=nodePage.getByRole('button',{name:'生成总控通信密钥',exact:true});await generate.click();await nodePage.getByRole('heading',{name:'切换总控管理',exact:true}).waitFor();await nodePage.getByRole('button',{name:'返回',exact:true}).click();assert.equal(n.store.get('controller-invite'),undefined);kept();assert.equal(await nodePage.locator('.controller-invite-text').count(),0);
 const mint=async()=>{await generate.click();await nodePage.getByRole('button',{name:'确认清空并切换',exact:true}).click();await nodePage.locator('.controller-invite-text').waitFor();kept();return nodePage.locator('.controller-invite-text').inputValue();};
 let invite=await mint();const valid=c.controller.model.enrollmentReady;c.controller.model.enrollmentReady=()=>{throw new HttpError(503,'本机注入验证不可用');};
 await ownerPage.getByRole('button',{name:'服务器',exact:true}).click();await ownerPage.locator('[data-connect]').first().click();await ownerPage.locator('dialog [name=invite]').fill(invite);await ownerPage.locator('dialog button[type=submit]').click();await ownerPage.getByRole('button',{name:'重试确认',exact:true}).waitFor();kept();assert.equal(await ownerPage.locator('dialog[open]').count(),1);
 await nodePage.getByRole('button',{name:'取消待确认接入',exact:true}).waitFor();await nodePage.getByRole('button',{name:'取消待确认接入',exact:true}).click();await generate.waitFor({state:'visible'});await nodePage.waitForFunction(()=>!document.querySelector('[data-invite]').disabled);kept();assert.equal(n.controllerNode.view().pendingTakeover,false);assert.equal(await nodePage.locator('.controller-invite-text').count(),0);
 invite=await mint();await ownerPage.locator('dialog [name=invite]').fill(invite);await ownerPage.getByRole('button',{name:'重试确认',exact:true}).click();await ownerPage.getByRole('button',{name:'重试确认',exact:true}).waitFor();kept();c.controller.model.enrollmentReady=valid;await ownerPage.getByRole('button',{name:'重试确认',exact:true}).click();await ownerPage.waitForFunction(()=>!document.querySelector('dialog[open]'));
 assert.equal(n.store.db.prepare('SELECT COUNT(*) n FROM users').get().n,0);assert.equal(n.store.db.prepare('SELECT COUNT(*) n FROM subscriptions').get().n,0);assert.equal(n.controllerNode.view().confirmed,true);assert.deepEqual(errors,[]);
});
