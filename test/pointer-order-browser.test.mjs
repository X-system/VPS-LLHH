import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';

// This fixture serves static local assets only: it cannot contact a panel or send notifications.
const fixture = `<!doctype html><html><head><link rel="stylesheet" href="/ui-style.css"><style>
body{margin:0;padding:30px;font:16px sans-serif}#list{width:620px}.row{box-sizing:border-box;height:64px;border:1px solid #aaa;background:white;display:flex;align-items:center;gap:30px;padding:12px}.row a{margin-left:auto}.order-drag-ghost{pointer-events:none}.order-drop-placeholder{min-height:64px}
</style></head><body><div id="list"></div><script type="module">
import {installPointerSorting} from '/ui-order.mjs';
window.events=[];window.editing=true;window.busy=false;window.clicks=0;
for(let i=1;i<=35;i++){let row=document.createElement('div');row.className='row';row.dataset.id=i;row.innerHTML='<span>Row '+i+'</span><a href="/unexpected" target="_blank">Open</a><button type="button">Action</button>';list.append(row);}
list.addEventListener('click',event=>{if(event.target.closest('button'))window.clicks++;});
window.install=()=>window.cleanup=installPointerSorting(list,{rowSelector:'.row',active:()=>window.editing,busy:()=>window.busy,onStart:()=>events.push('start'),onEnd:result=>events.push(result)});
window.installPointerSortingForTest=()=>installPointerSorting(list,{rowSelector:'.row',block:row=>[...list.children].filter(r=>Number(r.dataset.id)<=4),onEnd:result=>events.push(result)});
window.install();
window.ready=true;
</script></body></html>`;

test('pointer sorting: preview, insertion, cancellation, safe controls, scrolling and repeated drags', { timeout: 90000 }, async t => {
  const server = createServer(async (req, res) => {
    try {
      if(req.url === '/') { res.setHeader('content-type','text/html');res.end(fixture);return; }
      const name = req.url.slice(1);
      if(!/^[\w-]+\.(mjs|css)$/.test(name)){res.writeHead(404).end();return;}
      res.setHeader('content-type',name.endsWith('.mjs')?'text/javascript':'text/css');
      res.end(await readFile(new URL('../public/'+name,import.meta.url)));
    } catch {res.writeHead(404).end();}
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  let browser;
  t.after(async()=>{await browser?.close();await new Promise(resolve=>server.close(resolve));});
  browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_EXECUTABLE_PATH||(process.platform==='win32'?'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe':undefined)});
  const page=await browser.newPage({viewport:{width:1000,height:700},reducedMotion:'reduce'});
  const url='http://127.0.0.1:'+server.address().port+'/';
  const reset=async()=>{await page.goto(url);await page.waitForFunction(()=>window.ready);};
  const row=id=>page.locator('#list > .row[data-id="'+id+'"]');
  const order=()=>page.locator('#list > .row').evaluateAll(rows=>rows.map(row=>Number(row.dataset.id)));
  const point=async(id,offset=30)=>{const box=await row(id).boundingBox();assert.ok(box);return{x:box.x+90,y:box.y+offset};};
  const down=async id=>{const p=await point(id);await page.mouse.move(p.x,p.y);await page.mouse.down();return p;};
  const clean=async()=>{assert.equal(await page.locator('.order-drag-ghost,.order-drop-placeholder').count(),0);assert.equal(await page.locator('#list > .row').evaluateAll(rows=>rows.filter(r=>getComputedStyle(r).display==='none'||getComputedStyle(r).visibility==='hidden').length),0);};

  await t.test('all panel handle buttons start pointer dragging without invoking a click',async()=>{
    for(const attribute of ['data-line-sort','data-node-sort','data-controller-line-sort','data-peer-drag']){await reset();const handle=row(1).locator('button');await handle.evaluate((el,attribute)=>el.setAttribute(attribute,''),attribute);const box=await handle.boundingBox();await page.mouse.move(box.x+10,box.y+10);await page.mouse.down();await page.mouse.move(box.x+22,box.y+10,{steps:3});await page.locator('.order-drag-ghost').waitFor();await page.keyboard.press('Escape');await page.mouse.up();await clean();assert.equal(await page.evaluate(()=>clicks),0);}
  });
  await t.test('less than six pixels leaves the list untouched',async()=>{
    await reset();const p=await down(1);await page.mouse.move(p.x+3,p.y+2);assert.equal(await page.locator('.order-drag-ghost').count(),0);await page.mouse.up();assert.deepEqual(await page.evaluate(()=>events),[]);await clean();
  });
  await t.test('four tall group rows remain complete in the preview and reserve their full space',async()=>{
    await reset();await page.evaluate(()=>{window.cleanup();for(const row of list.children)row.style.height='110px';window.cleanup=installPointerSortingForTest();});
    await down(1);await page.mouse.move(150,70,{steps:4});const ghost=page.locator('.order-drag-ghost');await ghost.waitFor();
    assert.equal(await ghost.locator('.row').count(),4);assert.ok((await ghost.boundingBox()).height>=440);
    const last=await ghost.locator('.row').last().boundingBox(),bounds=await ghost.boundingBox();assert.ok(last.y+last.height<=bounds.y+bounds.height+1);
    assert.ok((await page.locator('.order-drop-placeholder').boundingBox()).height>=440);
    await page.keyboard.press('Escape');await page.mouse.up();await clean();assert.deepEqual((await order()).slice(0,4),[1,2,3,4]);
    await down(1);await page.mouse.move(150,650,{steps:5});await page.mouse.up();await clean();assert.equal((await order()).length,35);
  });
  await t.test('translucent preview follows the mouse and placeholder crosses both halves',async()=>{
    await reset();const p=await down(1);await page.mouse.move(p.x+15,p.y+10);
    const ghost=page.locator('.order-drag-ghost');await ghost.waitFor();
    assert.ok(await ghost.evaluate(el=>Number(getComputedStyle(el).opacity)<1));
    assert.ok(await row(1).evaluate(el=>getComputedStyle(el).display==='none'||getComputedStyle(el).visibility==='hidden'));
    const before=await ghost.boundingBox();await page.mouse.move(p.x+75,p.y+30);const after=await ghost.boundingBox();assert.ok(after.x-before.x>40);assert.ok(after.y-before.y>10);
    let target=await point(3,5);await page.mouse.move(target.x,target.y);assert.equal(await page.locator('.order-drop-placeholder').evaluate(el=>el.nextElementSibling?.dataset.id),'3');
    target=await point(3,58);await page.mouse.move(target.x,target.y);assert.equal(await page.locator('.order-drop-placeholder').evaluate(el=>el.previousElementSibling?.dataset.id),'3');
    await page.mouse.up();assert.deepEqual((await order()).slice(0,3),[2,3,1]);await clean();assert.deepEqual((await page.evaluate(()=>events)).at(-1),{cancelled:false,changed:true});
  });
  await t.test('Escape restores the snapshot and a second drag still works',async()=>{
    await reset();await down(1);const target=await point(4,55);await page.mouse.move(target.x,target.y,{steps:8});await page.keyboard.press('Escape');await page.mouse.up();assert.deepEqual((await order()).slice(0,4),[1,2,3,4]);await clean();assert.deepEqual((await page.evaluate(()=>events)).at(-1),{cancelled:true,changed:false});
    await down(4);const first=await point(1,4);await page.mouse.move(first.x,first.y,{steps:8});await page.mouse.up();assert.equal((await order())[0],4);await clean();
  });
  await t.test('dragging links and buttons never opens a page or invokes their action',async()=>{
    await reset();let opened=0;const popup=()=>opened++;page.on('popup',popup);
    for(const selector of ['a','button']){const box=await row(1).locator(selector).boundingBox();await page.mouse.move(box.x+10,box.y+10);await page.mouse.down();await page.mouse.move(box.x+20,box.y+110,{steps:8});await page.mouse.up();await clean();}
    await page.waitForTimeout(100);assert.equal(opened,0);assert.equal(page.url(),url);assert.equal(await page.evaluate(()=>clicks),0);page.off('popup',popup);
  });
  await t.test('release outside the container cleans up and permits another drag',async()=>{
    await reset();await down(1);await page.mouse.move(900,350,{steps:10});await page.mouse.up();await clean();await down(2);await page.mouse.move(120,40,{steps:8});await page.mouse.up();await clean();assert.equal(await page.evaluate(()=>events.filter(e=>e==='start').length),2);
  });
  await t.test('holding the pointer at the viewport edge automatically scrolls a long list',async()=>{
    await reset();await down(1);await page.mouse.move(150,690,{steps:12});await page.waitForFunction(()=>scrollY>150,{},{timeout:5000});assert.ok(await page.evaluate(()=>scrollY)>150);await page.mouse.up();await clean();
  });
  await t.test('inactive and busy lists do not start dragging',async()=>{
    for(const state of [{editing:false,busy:false},{editing:true,busy:true}]){await reset();await page.evaluate(state=>Object.assign(window,state),state);await down(1);await page.mouse.move(150,250,{steps:8});await page.mouse.up();assert.deepEqual(await page.evaluate(()=>events),[]);await clean();}
  });
  await t.test('blur cancels an active drag and restores its snapshot',async()=>{
    await reset();await down(1);const target=await point(4,55);await page.mouse.move(target.x,target.y,{steps:8});await page.evaluate(()=>window.dispatchEvent(new Event('blur')));await page.mouse.up();await clean();assert.deepEqual((await order()).slice(0,4),[1,2,3,4]);assert.deepEqual((await page.evaluate(()=>events)).at(-1),{cancelled:true,changed:false});
  });
  await t.test('reinstall cancels the old drag and installs one listener set; disposal disables it',async()=>{
    await reset();await down(1);await page.mouse.move(150,200,{steps:8});await page.evaluate(()=>window.install());await page.mouse.up();await clean();assert.deepEqual((await order()).slice(0,4),[1,2,3,4]);
    await down(3);await page.mouse.move(150,40,{steps:8});await page.mouse.up();await clean();assert.equal((await order())[0],3);assert.equal(await page.evaluate(()=>events.filter(event=>event==='start').length),2);assert.equal(await page.evaluate(()=>events.filter(event=>typeof event==='object').length),2);
    await page.evaluate(()=>window.cleanup());await down(2);await page.mouse.move(150,220,{steps:8});await page.mouse.up();await clean();assert.equal(await page.evaluate(()=>events.filter(event=>event==='start').length),2);
  });
  await t.test('removing the container during a drag clears the body preview',async()=>{
    await reset();await down(1);await page.mouse.move(150,200,{steps:8});await page.evaluate(()=>list.remove());await page.waitForFunction(()=>!document.querySelector('.order-drag-ghost'));await page.mouse.up();await clean();assert.deepEqual((await page.evaluate(()=>events)).at(-1),{cancelled:true,changed:false});assert.equal(await page.evaluate(()=>document.documentElement.classList.contains('order-drag-active')),false);
  });
});
