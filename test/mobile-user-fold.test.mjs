import test from'node:test';import assert from'node:assert/strict';
import{mkdtempSync,rmSync,mkdirSync}from'node:fs';import{join}from'node:path';import{tmpdir}from'node:os';
import{chromium}from'playwright';import{createApp}from'../src/server.mjs';

test('手机用户卡片默认折叠：摘要迁移、独立展开、刷新保留、快速反向、编辑启停与桌面兼容',{timeout:60000},async t=>{
 const dir=mkdtempSync(join(tmpdir(),'llhh-fold-')),app=await createApp({directory:dir,controller:true,controlNext:true,password:'fixture-only',healthEnabled:false});app.store.set('onboarded',true);
 const model=app.controller.model,nodeId='fold-node',snapshot={nodeId,role:'relay',serverName:'测试节点',lines:[{id:'hy2.direct',host:'node.example.com',port:40000,name:'测试线路',state:'available'}]};model.addNode({snapshot,pull:true,reportToken:'r'.repeat(43)});
 for(let n=0;n<21;n++)model.saveUser({name:n===20?'很长的用户名用于检查卡片边界':'用户'+n,quota:10*1024**3,grants:[{nodeId,stream:'hy2.direct'}]});
 const offline=model.users()[1];
 app.store.db.prepare('INSERT INTO cc_last_seen VALUES(?,?)').run(offline.id,Date.now()-(1440+180+54)*60000);
 const user=model.users()[0];let sequence=0;
 const report=(up,down)=>model.report(nodeId,'r'.repeat(43),{sequence:++sequence,appliedRevision:model.command(nodeId).revision,snapshot,counters:[{userId:user.id,stream:'hy2.direct',epoch:'epoch-1',up,down}],presence:[{userId:user.id,online:true,up:100,down:200}]});report(1048576,2097152);
 await new Promise(r=>app.server.listen(0,'127.0.0.1',r));const browser=await chromium.launch({headless:true,args:process.platform==='win32'?['--disable-gpu','--disable-gpu-compositing']:[],...(process.platform==='win32'?{executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'}:{})});
 t.after(async()=>{await browser.close();await app.close();rmSync(dir,{recursive:true,force:true});});
 const context=await browser.newContext({viewport:{width:393,height:680},isMobile:true,hasTouch:true}),page=await context.newPage(),errors=[],writes=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto('http://127.0.0.1:'+app.server.address().port+'/'+app.store.get('entrance').value+'/');await page.locator('[name=username]').fill('admin');await page.locator('[name=password]').fill('fixture-only');await page.getByRole('button',{name:'登录',exact:true}).click();
 async function ready(){await page.waitForFunction(()=>document.querySelector('.cc-users-full')&&!document.querySelector('[data-page-loading]'),{},{polling:50});}
 await page.waitForFunction(()=>document.querySelector('.sidebar [data-page=users]')&&!document.querySelector('[data-page-loading]'),{},{polling:50});await page.evaluate(()=>document.querySelector('.sidebar [data-page=users]').click());await ready();
 page.on('request',r=>{if(['POST','PUT','PATCH','DELETE'].includes(r.method()))writes.push(r.url());});
 const selector='tr[data-key="'+user.id+'"]',row=page.locator(selector);
 assert.equal(await page.locator('.cc-users-full [data-user-fold][aria-expanded=false]').count(),20);
 assert.equal(await row.locator('[data-user-enable]').isVisible(),false);assert.equal(await row.locator('[data-user-fold]').isVisible(),true);
 assert.ok((await row.locator('[data-user-fold]').boundingBox()).height>=44);
 assert.equal(await row.locator('[data-user-fold]').evaluate(b=>b.getAttribute('aria-controls').split(' ').every(id=>document.getElementById(id))),true);
 assert.equal(await row.locator('.cc-user-actions').isVisible(),false);assert.match(await row.locator('.cc-mobile-user-summary').innerText(),/在线/);
 const lastSeen=page.locator('tr[data-key="'+offline.id+'"] .cc-mobile-user-summary .presence');
 assert.equal(await lastSeen.textContent(),'1天3小时前在线');
 assert.equal(await lastSeen.textContent(),await page.locator('tr[data-key="'+offline.id+'"] .last-seen').textContent());
 for(const width of[320,360,393,430,768,900]){await page.setViewportSize({width,height:680});
 assert.ok(await lastSeen.evaluate(n=>n.getBoundingClientRect().left>=n.parentElement.getBoundingClientRect().left-1),'时间超出摘要 '+width);
 const layout=await row.evaluate(n=>{const r=n.getBoundingClientRect();return{height:r.height,overflow:document.documentElement.scrollWidth>innerWidth+1,summary:n.querySelector('.cc-mobile-user-summary').getBoundingClientRect().right,toggle:n.querySelector('[data-user-fold]').getBoundingClientRect().left};});assert.ok(layout.height<=110,JSON.stringify({width,...layout}));assert.equal(layout.overflow,false);assert.ok(layout.summary<=layout.toggle+1,JSON.stringify(layout));}
 await page.setViewportSize({width:393,height:680});
 async function toggle(){await page.evaluate(id=>document.querySelector('[data-user-fold="'+id+'"]').click(),user.id);await page.waitForFunction(()=>!document.querySelector('[data-user-folding]'),{},{polling:30});}
 await toggle();assert.equal(await row.locator('[data-user-fold]').getAttribute('aria-expanded'),'true');assert.equal(await row.locator('.cc-user-actions').isVisible(),true);
 assert.equal(await row.locator('.cc-mobile-user-summary').evaluate(n=>getComputedStyle(n).opacity),'0');assert.equal(await row.locator('td:nth-child(3) .presence').isVisible(),true);
 report(2097152,3145728);await page.evaluate(()=>document.querySelector('#refresh').click());await page.waitForFunction(id=>document.querySelector('tr[data-key="'+id+'"] .cc-usage-cell')?.textContent.includes('5.0 MB'),user.id,{polling:100});
 assert.equal(await row.locator('[data-user-fold]').getAttribute('aria-expanded'),'true');assert.match(await row.locator('.cc-mobile-user-summary').textContent(),/5.0 MB/);
 await page.evaluate(id=>{for(let n=0;n<5;n++)document.querySelector('[data-user-fold="'+id+'"]').click();},user.id);await page.waitForFunction(()=>!document.querySelector('[data-user-folding]'),{},{polling:30});
 assert.equal(await row.locator('[data-user-fold]').getAttribute('aria-expanded'),'false');assert.equal(await row.locator('.cc-user-actions').isVisible(),false);assert.equal(await row.locator('.cc-mobile-user-summary').evaluate(n=>getComputedStyle(n).opacity),'1');
 await toggle();await page.locator('[data-search]').fill(user.name);await page.waitForFunction(()=>document.querySelectorAll('.cc-users-full [data-user-fold]').length===1);await ready();await page.locator('[data-search]').fill('');await page.waitForFunction(()=>document.querySelectorAll('.cc-users-full [data-user-fold]').length===20);await ready();assert.equal(await row.locator('[data-user-fold]').getAttribute('aria-expanded'),'true');assert.deepEqual(writes,[]);
 await page.evaluate(()=>document.querySelector('[data-user-page=next]').click());await page.waitForFunction(()=>document.querySelector('.cc-pagination span')?.textContent==='2 / 2');assert.equal(await page.locator('.cc-users-full [data-user-fold][aria-expanded=false]').count(),1);await page.evaluate(()=>document.querySelector('[data-user-page=previous]').click());assert.equal(await row.locator('[data-user-fold]').getAttribute('aria-expanded'),'true');
 // The list's mobile enable switch moved into the existing editor.
 await page.evaluate(id=>document.querySelector('[data-user="'+id+'"]').click(),user.id);await page.waitForFunction(()=>document.querySelector('dialog[open] [name=enabled]'),{},{polling:50});assert.equal(await page.locator('dialog[open] [name=enabled]').isChecked(),true);
 await page.locator('dialog[open] [name=enabled]').uncheck();await page.evaluate(()=>document.querySelector('dialog[open] [type=submit]').click());await page.waitForFunction(()=>!document.querySelector('dialog[open]'),{},{polling:50});assert.equal(model.users().find(u=>u.id===user.id).enabled,false);assert.equal(writes.length,1);
 await page.setViewportSize({width:1280,height:800});assert.equal(await row.locator('[data-user-enable]').isVisible(),true);assert.equal(await row.locator('[data-user-fold]').isVisible(),false);assert.equal(await row.locator('.cc-user-actions').isVisible(),true);
 await page.setViewportSize({width:393,height:680});
 // A background tab may not resolve Animation.finished. The fallback must
 // release the refresh guard and restore the requested final state anyway.
 await page.evaluate(()=>{window.restoreFoldAnimate=Element.prototype.animate;Element.prototype.animate=function(){return{cancel(){},finished:new Promise(()=>{})};};});
 await toggle();assert.equal(await row.locator('[data-user-fold]').getAttribute('aria-expanded'),'false');await page.evaluate(()=>{Element.prototype.animate=window.restoreFoldAnimate;delete window.restoreFoldAnimate;});
 await page.emulateMedia({reducedMotion:'reduce'});await toggle();assert.equal(await row.locator('[data-user-fold]').getAttribute('aria-expanded'),'true');await toggle();
 if(process.platform!=='win32'||process.env.LLHH_FOLD_PREVIEW){mkdirSync('data/next-preview',{recursive:true});await row.evaluate(n=>{n.scrollIntoView({block:'start'});scrollBy(0,-72);});await page.screenshot({path:'data/next-preview/mobile-user-fold.png',timeout:5000});}
 for(const width of[320,360,393,430]){await page.setViewportSize({width,height:680});await row.locator('.cc-mobile-usage .usage-numbers strong').evaluate(n=>n.textContent='22.16 GB');await row.locator('.cc-mobile-usage .usage-numbers span').evaluate(n=>n.textContent='/ 1000.00 GB');const boxes=await row.evaluate(n=>{const box=s=>{const b=n.querySelector(s).getBoundingClientRect();return{x:b.x,right:b.right,y:b.y,bottom:b.bottom};};return{identity:box('.cc-user-identity'),usage:box('.cc-mobile-usage'),status:box('.cc-mobile-user-summary .presence'),toggle:box('[data-user-fold]'),numbers:[...n.querySelectorAll('.cc-mobile-usage .usage-numbers>*')].map(e=>{const b=e.getBoundingClientRect();return{left:b.left,right:b.right};})};});assert.ok(boxes.identity.right<=boxes.usage.x,JSON.stringify({width,boxes}));assert.ok(boxes.status.bottom<=boxes.usage.y);assert.ok(boxes.numbers.every(b=>b.left>=boxes.usage.x&&b.right<=boxes.toggle.x),JSON.stringify({width,boxes}));}
 for(const width of[320,360,393,430]){await page.setViewportSize({width,height:680});for(const[used,quota]of[['285.1 MB','/ 100 GB'],['23.88 GB','/ 1000 GB'],['999.99 GB','/ 1000.00 GB']]){const layout=await row.evaluate((n,{used,quota})=>{const root=n.querySelector('.cc-mobile-usage'),numbers=root.querySelector('.usage-numbers');numbers.querySelector('strong').textContent=used;numbers.querySelector('span').textContent=quota;const a=numbers.querySelector('strong').getBoundingClientRect(),b=numbers.querySelector('span').getBoundingClientRect(),bar=root.querySelector('.usage-track').getBoundingClientRect(),toggle=n.querySelector('[data-user-fold]').getBoundingClientRect();return{a:{y:a.y,right:a.right,bottom:a.bottom},b:{y:b.y,right:b.right,bottom:b.bottom},bar:{y:bar.y,width:bar.width},toggle:toggle.x};},{used,quota});assert.ok(Math.abs(layout.a.y-layout.b.y)<1,JSON.stringify({width,used,quota,layout}));assert.ok(layout.a.right<layout.b.right&&layout.b.right<=layout.toggle,JSON.stringify({width,used,quota,layout}));assert.ok(layout.bar.y>=Math.max(layout.a.bottom,layout.b.bottom)&&layout.bar.width<=150,JSON.stringify({width,layout}));}}
 if(process.env.LLHH_FOLD_PREVIEW){await page.setViewportSize({width:393,height:680});await page.screenshot({path:'data/next-preview/mobile-user-fold-single-line.png'});}
 assert.deepEqual(errors,[]);
});
