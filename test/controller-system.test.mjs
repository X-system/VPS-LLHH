import test from 'node:test';
import assert from 'node:assert/strict';
import {createControllerSystem} from '../apps/controller/src/system.mjs';
import {controllerServiceUnits} from '../apps/controller/src/service-units.mjs';
import {mkdtempSync,rmSync,readFileSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createApp} from '../src/server.mjs';

test('总控系统管理拒绝代理、路由、网络和角色变更，不调用底层驱动',async()=>{
 const calls=[],driver={action:async(action,data)=>{calls.push({action,data});return{ok:true};},renewCertificates:async()=>true},system=createControllerSystem({driver});
 for(const action of ['configure-network','configure-relay','network-up','guard-up','start','replace-tcp','switch-role','update-rollback','stop-all','logs'])await assert.rejects(system.action(action,{target:'all'}));
 assert.deepEqual(calls,[]);assert.equal((await system.action('status')).role,'controller');assert.deepEqual(calls.map(c=>c.action),['update-status','certificate-status']);calls.length=0;
 await system.action('tcp-acceleration-set',{mode:'bbr'});await system.action('logs',{target:'tcp-apply'});assert.equal(calls.length,2);assert.equal(await system.renewCertificates(),true);
 const units=controllerServiceUnits();assert.equal(Object.keys(units).length,6);assert.match(units['llhh-controller-agent.service'],/apps\/controller\/src\/agent.mjs/);assert.match(units['llhh-controller-web.service'],/apps\/controller\/src\/server.mjs/);assert.doesNotMatch(Object.values(units).join('\n'),/agent-stop|runtime-worker|network-cli|guard-cli|xray|hysteria/);assert.match(units['llhh-controller-proxy.service'],/NoNewPrivileges=yes/);assert.match(units['llhh-controller-proxy.service'],/KillMode=control-group/);assert.doesNotMatch(units['llhh-controller-proxy.service'],/BindsTo=.*web|PartOf=.*web/);
});

test('总控API允许自己的TCP维护，节点服务操作仍不可访问，变更需要CSRF',async t=>{
 const directory=mkdtempSync(join(tmpdir(),'llhh-controller-system-')),calls=[],app=await createApp({controller:true,directory,password:'fixture-only',healthEnabled:false,systemRequest:async(action,data)=>{calls.push({action,data});return{mode:'off',effective:'cubic',bbrxSupported:true};}});
 app.store.set('onboarded',true);await new Promise(r=>app.server.listen(0,'127.0.0.1',r));t.after(async()=>{await app.close();rmSync(directory,{recursive:true,force:true});});
 const base='http://127.0.0.1:'+app.server.address().port+'/'+app.store.get('entrance').value+'/api/';
 const login=await fetch(base+'login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({username:'admin',password:'fixture-only'})}),session=await login.json(),cookie=login.headers.get('set-cookie').split(';')[0];
 assert.equal((await fetch(base+'tcp-acceleration',{headers:{cookie}})).status,200);
 assert.equal((await fetch(base+'tcp-acceleration',{method:'PUT',headers:{cookie,'content-type':'application/json'},body:JSON.stringify({mode:'bbr'})})).status,403);
 assert.equal((await fetch(base+'tcp-acceleration',{method:'PUT',headers:{cookie,'content-type':'application/json','x-csrf-token':session.csrf},body:JSON.stringify({mode:'bbr'})})).status,202);
 assert.equal((await fetch(base+'services',{headers:{cookie}})).status,404);assert.equal((await fetch(base+'controller-system/logs',{headers:{cookie}})).status,200);
 assert.ok(calls.some(c=>c.action==='tcp-acceleration-set'&&c.data.mode==='bbr'));assert.ok(calls.some(c=>c.action==='logs'&&c.data.target==='tcp-apply'));assert.equal(calls.some(c=>c.action==='start'),false);
});


test('总控首次安装生成网页激活链接，覆盖安装保留管理员和总控用户',async t=>{
 const {execFile}=await import('node:child_process'),{promisify}=await import('node:util'),{openStore}=await import('../src/store.mjs');
 const directory=mkdtempSync(join(tmpdir(),'llhh-controller-init-'));t.after(()=>rmSync(directory,{recursive:true,force:true}));
 const run=promisify(execFile),env={...process.env,VPS_DATA_DIR:directory};await run(process.execPath,['src/install-init.mjs','--role','controller'],{env});
 let store=await openStore({directory});const admin=store.db.prepare('SELECT * FROM admin').get(),secret=JSON.parse(readFileSync(join(directory,'.bootstrap.json'))).setupToken;assert.equal(store.get('settings').role,'controller');assert.equal(store.get('onboarding').step,'welcome');assert.ok(secret.length>30);store.set('cc-settings',{subscriptionTitle:'保留订阅名称'});store.close();
 await run(process.execPath,['src/install-init.mjs','--restore','--role','controller'],{env});store=await openStore({directory});assert.equal(store.get('onboarding').step,'welcome');store.close();
 await run(process.execPath,['src/install-init.mjs','--restore','--preserve-config','--role','controller'],{env});store=await openStore({directory});try{assert.deepEqual(store.db.prepare('SELECT * FROM admin').get(),admin);assert.equal(store.get('settings').role,'controller');assert.equal(store.get('cc-settings').subscriptionTitle,'保留订阅名称');assert.equal(JSON.parse(readFileSync(join(directory,'.bootstrap.json'))).setupToken,secret);}finally{store.close();}
});


test('总控手动停止锁阻止重启和升级自动拉起，明确启动后才解除',async t=>{
 const {controllerControl}=await import('../apps/controller/src/control.mjs'),directory=mkdtempSync(join(tmpdir(),'llhh-controller-stop-'));t.after(()=>rmSync(directory,{recursive:true,force:true}));writeFileSync(join(directory,'system.json'),JSON.stringify({role:'controller'}));assert.equal(controllerControl('check',{directory}).allowed,true);controllerControl('stop',{directory});assert.throws(()=>controllerControl('check',{directory}),/手动停止/);const units=controllerServiceUnits();for(const name of ['llhh-controller-web.service','llhh-controller-agent.service'])assert.match(units[name],/ExecStartPre=.*controller\/src\/control.mjs check/);controllerControl('start',{directory});assert.equal(controllerControl('check',{directory}).allowed,true);writeFileSync(join(directory,'system.json'),JSON.stringify({role:'relay'}));assert.throws(()=>controllerControl('stop',{directory}),/不是总控/);
});

test('总控允许固定的共存管理端口同步，代理与路由配置操作仍被拒绝',async()=>{
 const calls=[],system=createControllerSystem({driver:{action:async(action,data)=>{calls.push({action,data});return{updated:true};}}});
 assert.deepEqual(await system.action('sync-panel-guard'),{updated:true});assert.deepEqual(calls,[{action:'sync-panel-guard',data:{}}]);await assert.rejects(system.action('configure-network',{}));await assert.rejects(system.action('start',{stream:'hy2.att'}));assert.equal(calls.length,1);
});
