import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {chromium} from 'playwright';

const fixture=`<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/ui-style.css"><link rel="stylesheet" href="/ui-dialog.css"><link rel="stylesheet" href="/next-ui.css"><main id="page"></main><script type="module">
import {createNextUI} from '/next-ui.js';import {frameDialog} from '/ui-dialog.mjs';
const nodes=['relay','exit'].map((role,i)=>({id:role,name:role==='relay'?'中转':'出口',role,online:!i,ipv4:'1.1.1.'+(i+1),info:{tcp:{effective:'cubic'}},service:{}}));
window.state={meta:{generation:'next'},data:{next:{nodes,cloudflare:true},nodes:[],bark:{}}};window.fail=false;window.calls=[];
const ctx={state,guides:{},api:async(path,args)=>{calls.push({path,args});if(path.endsWith('/domains'))return{domains:[{domain:'node.example.com'}]};if(fail)throw Error('当前系统不兼容BBRX');const id=args.data.nodeId||path.split('/')[2],node=nodes.find(n=>n.id===id);return node.tcpJob={id:'job-'+id,kind:'tcp',state:'running',phase:'module',label:'编译算法模块',completed:['checking']};},action:async(b,fn)=>{try{await fn();}catch(e){window.error=e.message;}},feedback:()=>{},dialog:(title,html)=>{const d=document.createElement('dialog');d.innerHTML='<header><h2>'+title+'</h2></header>'+html;frameDialog(d);d.addEventListener('close',()=>d.remove());document.body.append(d);d.showModal();return d;},refresh:async()=>{await ui.update();}};
window.ui=createNextUI(ctx);ui.initialize({});page.innerHTML=ui.servers();ui.mount(page);window.ready=true;
</script>`;
test('中转和出口配置：提交即显示进度、关闭后可重开、阶段更新、失败原因及红绿灯',async t=>{
 const server=createServer(async(req,res)=>{try{if(req.url==='/'){res.setHeader('Content-Type','text/html; charset=utf-8');res.end(fixture);return;}const name=req.url.slice(1);if(!/^[\w-]+\.(mjs|css|js)$/.test(name))return res.writeHead(404).end();res.setHeader('Content-Type',name.endsWith('.css')?'text/css':'text/javascript');const next=['next-ui.js','next-ui.css'].includes(name);res.end(await readFile(new URL('../'+(next?'apps/control-next/public/':'public/')+name,import.meta.url)));}catch{res.writeHead(404).end();}});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_EXECUTABLE_PATH||(process.platform==='win32'?'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe':undefined)});t.after(async()=>{await browser.close();await new Promise(r=>server.close(r));});
 const page=await browser.newPage({viewport:{width:1100,height:850}}),errors=[];page.on('pageerror',e=>errors.push(e.message));const reset=async()=>{await page.goto('http://127.0.0.1:'+server.address().port);await page.waitForFunction(()=>window.ready);};await reset();
 assert.equal(await page.locator('.next-server [data-disconnect-node]').count(),0);assert.equal(await page.locator('.next-connection.online').innerText(),'在线');assert.equal(await page.locator('.next-connection.offline').innerText(),'离线');
 assert.notEqual(await page.locator('.next-connection.online i').evaluate(e=>getComputedStyle(e).backgroundColor),await page.locator('.next-connection.offline i').evaluate(e=>getComputedStyle(e).backgroundColor));
 for(const role of ['relay','exit']){
  await reset();if(role==='exit')await page.locator('[data-configure=exit]').evaluate(e=>e.disabled=false);
  await page.locator('[data-configure='+role+']').click();assert.deepEqual(await page.locator('dialog [name=tcpMode] option').allTextContents(),['CUBIC','BBR','BBRX']);assert.equal(await page.locator('dialog [name=tcpMode]').inputValue(),'off');await page.locator('dialog [name=tcpMode]').selectOption('bbr');
  if(role==='relay')await page.locator('dialog [name=terms]').check();
  await page.getByRole('button',{name:'应用配置',exact:true}).click();await page.locator('[data-config-status]').waitFor();assert.match(await page.locator('[data-config-status]').innerText(),/配置中/);assert.match(await page.locator('.next-config-stages .current').innerText(),/加载算法模块/);
  await page.evaluate(role=>{const j=state.data.next.nodes.find(n=>n.id===role).tcpJob;j.state='succeeded';j.effective='bbr';ui.update();},role);await page.waitForFunction(()=>document.querySelector('.next-config-result.complete'));assert.match(await page.locator('[data-config-status]').innerText(),/实际算法：\s*bbr/);await page.locator('[data-progress-close]').click();
 }
 await reset();await page.locator('[data-configure=exit]').evaluate(e=>e.disabled=false);await page.locator('[data-configure=exit]').click();await page.locator('[data-disconnect-server]').click();await page.getByRole('button',{name:'确认断开',exact:true}).waitFor();await page.locator('dialog[open] [data-cancel]').click();assert.equal(await page.evaluate(()=>calls.some(c=>c.path.endsWith('/disconnect'))),false);
 await reset();await page.locator('[data-configure=relay]').click();await page.locator('dialog [name=tcpMode]').selectOption('bbrx');await page.locator('[name=terms]').check();await page.evaluate(()=>window.fail=true);await page.getByRole('button',{name:'应用配置',exact:true}).click();await page.locator('.next-config-result.failed').waitFor();assert.match(await page.locator('[data-config-status]').innerText(),/当前系统不兼容BBRX/);await page.locator('[data-progress-close]').click();assert.equal(await page.locator('dialog[open] [name=tcpMode]').inputValue(),'bbrx');assert.deepEqual(errors,[]);
});
