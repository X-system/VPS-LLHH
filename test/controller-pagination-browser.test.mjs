import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {chromium} from 'playwright';
import {createApp} from '../src/server.mjs';

test('分页查询只取当前页，旧搜索响应不覆盖新搜索，编辑用户跳出当前页仍显示用量',{timeout:60000},async t=>{
 const directory=mkdtempSync(join(tmpdir(),'cc-pages-')),app=await createApp({directory,controller:true,controlNext:true,password:'fixture-only',healthEnabled:false});
 app.store.set('onboarded',true);
 const model=app.controller.model;for(let i=0;i<25;i++)model.saveUser({name:'User'+String(i).padStart(2,'0'),grants:[]});
 await new Promise(r=>app.server.listen(0,'127.0.0.1',r));
 const browser=await chromium.launch({headless:true,args:['--disable-gpu'],...(process.platform==='win32'?{executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'}:{})});
 t.after(async()=>{await browser.close();await app.close();rmSync(directory,{recursive:true,force:true});});
 const page=await browser.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto('http://127.0.0.1:'+app.server.address().port+'/'+app.store.get('entrance').value+'/');
 await page.locator('[name=username]').fill('admin');await page.locator('[name=password]').fill('fixture-only');await page.getByRole('button',{name:'登录',exact:true}).click();
 await page.locator('.sidebar [data-page=users]').click();await page.locator('.cc-table tbody tr').first().waitFor();
 const nextResponse=page.waitForResponse(r=>r.url().includes('rows=1')&&new URL(r.url()).searchParams.get('page')==='2');
 await page.getByRole('button',{name:'下一页',exact:true}).click();const light=await(await nextResponse).json();
 assert.equal('nodes' in light,false);assert.equal('totals' in light,false);await page.waitForFunction(()=>document.querySelector('.cc-pagination span')?.textContent.trim()==='2 / 2');
 await page.getByRole('button',{name:'编辑',exact:true}).first().click();
 const edited=await page.locator('dialog [name=name]').inputValue();
 model.saveUser({name:'ZZ-outside',grants:[]},model.users().find(u=>u.name===edited).id);
 for(let i=0;i<20;i++)model.saveUser({name:'New'+i,grants:[]});
 const focused=page.waitForResponse(r=>new URL(r.url()).searchParams.has('focus'));
 await page.evaluate(()=>document.querySelector('#refresh').click());const data=await(await focused).json();
 assert.equal(data.focusUser.name,'ZZ-outside');assert.equal(data.users.some(u=>u.id===data.focusUser.id),false);
 await page.locator('dialog [data-user-live] h3').waitFor();assert.doesNotMatch(await page.locator('dialog [data-user-live]').innerText(),/已被删除/);
 await page.getByRole('button',{name:'关闭',exact:true}).click();
 let release;const gate=new Promise(r=>release=r);let held=false;
 await page.route('**/api/controller/overview*',async route=>{const q=new URL(route.request().url()).searchParams;if(q.get('search')==='User01'&&q.get('rows')==='1'){held=true;const response=await route.fetch();await gate;await route.fulfill({response});}else await route.continue();});
 await page.locator('[data-search]').fill('User01');await page.waitForFunction(()=>true);while(!held)await page.waitForTimeout(20);
 await page.locator('[data-search]').fill('User02');await page.waitForFunction(()=>document.querySelector('.cc-table tbody')?.textContent.includes('User02'));
 release();await page.waitForTimeout(150);assert.match(await page.locator('.cc-table tbody').innerText(),/User02/);assert.doesNotMatch(await page.locator('.cc-table tbody').innerText(),/User01/);assert.deepEqual(errors,[]);
 // Let a real three-second poll fire during a slow search. Hold the full
 // response until the light result is visible, then verify the poll still runs.
 let releaseRows,releasePoll,startedRows,startedPoll;
 const rowsGate=new Promise(r=>releaseRows=r),pollGate=new Promise(r=>releasePoll=r);
 const rowsStarted=new Promise(r=>startedRows=r),pollStarted=new Promise(r=>startedPoll=r);
 await page.route('**/api/controller/overview*',async route=>{
  const q=new URL(route.request().url()).searchParams;
  if(q.get('search')!=='New13'||q.has('focus'))return route.fallback();
  const response=await route.fetch();
  if(q.has('rows')){startedRows();await rowsGate;}
  else{startedPoll();await pollGate;}
  await route.fulfill({response});
 });
 await page.locator('[data-search]').fill('New13');await rowsStarted;
 try{
  await page.waitForTimeout(3200);releaseRows();
  await page.getByText('New13',{exact:true}).waitFor({timeout:2000});
  await Promise.race([pollStarted,page.waitForTimeout(2000).then(()=>{throw Error('自动刷新未恢复');})]);
 }finally{releaseRows();releasePoll();}
 // Hold the dialog's first request while a newer poll returns another IP snapshot.
 const count=page.locator('[data-online-ips]').first(),id=await count.getAttribute('data-online-ips');
 let unblock,ready,done,enforcement='ready';
 const blocked=new Promise(r=>unblock=r),started=new Promise(r=>ready=r),finished=new Promise(r=>done=r);
 await page.route('**/api/controller/overview*',async route=>{
  const q=new URL(route.request().url()).searchParams;
  if(q.get('focus')!==id)return route.fallback();
  const response=await route.fetch(),json=await response.json(),old=q.get('rows')==='1';
  const row=json.users.find(u=>u.id===id);
  const unknown=enforcement==='unknown',excess=['pending','partial'].includes(enforcement);
  const ips=[{ip:'203.0.113.2',lines:[],seen:Date.now()}];
  if(excess)ips.push({ip:'203.0.113.3',lines:[],seen:Date.now()});
  row.onlineIp={threshold:1,action:'block',enforcement,state:unknown?'unknown':'known',
   count:old?0:unknown?null:ips.length,counted:unknown?null:excess?2:0,ips:old?[]:ips};
  if(old){ready();await blocked;}
  await route.fulfill({response,json});
  if(old)done();
 });
 await count.click();await started;
 await page.evaluate(()=>document.querySelector('#refresh').click());
 await page.getByText('203.0.113.2',{exact:true}).waitFor();
 unblock();await finished;await page.waitForTimeout(120);
 assert.equal(await count.innerText(),'1 / 1');
 assert.equal(await page.locator('.online-ip-summary').innerText(),'1 / 1');
 assert.equal(await page.locator('.online-ip-counted').innerText(),'0 / 1');
 assert.match(await page.locator('.online-ip-enforcement').innerText(),/已启用超额阻断/);
 assert.match(await count.getAttribute('title'),/连续满 5 分钟计入 0/);
 assert.match(await count.getAttribute('class'),/is-ok/);
 assert.doesNotMatch(await page.locator('.online-ip-details').innerText(),/来源分析/);
 for(const [state,description] of [['pending',/等待确认断开/],['partial',/暂时无法单独断开/],['unknown',/状态待确认/]]){
  enforcement=state;
  await page.evaluate(()=>document.querySelector('#refresh').click());
  await page.locator('.online-ip-enforcement.is-'+state).waitFor();
  assert.match(await page.locator('.online-ip-enforcement').innerText(),description);
  assert.equal(await page.locator('.online-ip-counted').innerText(),state==='unknown'?'待确认':'2 / 1');
  assert.equal(await count.innerText(),state==='unknown'?'获取中':'2 / 1');
  assert.match(await count.getAttribute('class'),state==='unknown'?/is-unknown/:/is-alert/);
 }
 await page.locator('dialog [data-close]').click();
 // A manual refresh after a write must not reuse an in-flight poll with the same URL.
 let holdBeforeWrite,releaseBeforeWrite;
 const beforeWrite=new Promise(r=>holdBeforeWrite=r),afterWrite=new Promise(r=>releaseBeforeWrite=r);
 let first=true;
 await page.route('**/api/controller/overview*',async route=>{
  const q=new URL(route.request().url()).searchParams;
  if(!first||q.has('focus')||q.has('rows'))return route.fallback();
  first=false;const response=await route.fetch();holdBeforeWrite();await afterWrite;await route.fulfill({response});
 });
 await beforeWrite;
 try{
  await page.locator('[data-user-enable]').first().click();
  await page.locator('[data-user-enable][aria-checked=false]').first().waitFor({timeout:2400});
 }finally{releaseBeforeWrite();}
 await page.waitForTimeout(100);
 assert.equal(await page.locator('[data-user-enable]').first().getAttribute('aria-checked'),'false');
 assert.deepEqual(errors,[]);
});
