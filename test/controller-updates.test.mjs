import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createUpdateManager,releaseAsset} from '../src/updates.mjs';
import {checkComponentManifest,updateComponent} from '../src/update-component.mjs';
import {createApp} from '../src/server.mjs';
import https from 'node:https';
import {certificate} from './tls-fixture.mjs';

test('总控只选择独立总控版本和安装包，不混入更高版本的中转或出口包',async t=>{
 const directory=mkdtempSync(join(tmpdir(),'llhh-controller-updates-'));t.after(()=>rmSync(directory,{recursive:true,force:true}));
 const release=(role,version)=>({tag_name:role+'-v'+version,prerelease:true,body:'总控更新说明：修复用户授权与统计展示。',assets:[{name:(role==='controller'?'llhh-controller-v':'vps-panel-v')+version+'.tar.gz',size:100,digest:'sha256:'+'a'.repeat(64),browser_download_url:'https://github.com/example/panel/releases/download/'+role+'-v'+version+'/'+(role==='controller'?'llhh-controller-v':'vps-panel-v')+version+'.tar.gz'}]});
 const next=release('controller','0.1.0-test2');assert.equal(releaseAsset('example/panel',next,{role:'controller',allowTest:true}).version,'0.1.0-test2');assert.throws(()=>releaseAsset('example/panel',next,{role:'relay',allowTest:true}));assert.throws(()=>releaseAsset('example/panel',release('relay','0.9.0-test1'),{role:'controller',allowTest:true}));
 const calls=[],manager=createUpdateManager({directory,sourceRepository:'example/panel',getRole:async()=>'controller',fetchImpl:async()=>({ok:true,json:async()=>[release('relay','0.9.0-test1'),release('exit','0.9.0-test1'),next]}),schedule:async(...args)=>calls.push(args)});
 assert.equal((await manager.status()).currentVersion,'0.1.0-test1');await manager.start({confirmed:true});assert.equal(calls.length,1);const request=JSON.parse(readFileSync(join(directory,'update-request.json')));assert.equal(request.role,'controller');assert.match(request.url,/controller-v0\.1\.0-test2\/llhh-controller-v0\.1\.0-test2\.tar\.gz$/);await assert.rejects(manager.rollback({confirmed:true}),/不支持手动恢复旧用户权限/);
 const manifest={version:'0.1.0-test2',runtimeMajor:24,schemaVersion:2,component:'controller',role:'controller',entryPoint:'apps/controller/src/server.mjs'};assert.deepEqual(checkComponentManifest(manifest,{role:'controller',version:manifest.version}).units,['llhh-controller-web','llhh-controller-proxy','llhh-controller-agent']);assert.throws(()=>checkComponentManifest({...manifest,component:'node'},{role:'controller',version:manifest.version}));assert.throws(()=>checkComponentManifest(manifest,{role:'relay',version:manifest.version}));assert.deepEqual(updateComponent('controller').runtimeComponents,['node','xray','hysteria']);
});

test('总控升级自检期间节点保留报告重试，自检结束后才确认并恢复权限下发',async t=>{
 const directory=mkdtempSync(join(tmpdir(),'llhh-controller-update-gate-'));let phase='checking';
 const tls=certificate();const app=await createApp({controller:true,directory,password:'fixture-only',tls,healthEnabled:false,systemRequest:async action=>action==='update-status'?{currentVersion:'0.1.0-test1',job:{step:phase},hasUpdate:false}: {}});await new Promise(r=>app.server.listen(0,'127.0.0.1',r));t.after(async()=>{await app.close();rmSync(directory,{recursive:true,force:true});});
 const snapshot={nodeId:'test-relay',serverName:'测试中转',role:'relay',lines:[]},bearer='r'.repeat(43);app.controller.model.addNode({snapshot,target:{url:'https://node.example.com/node-link/controller',fingerprint:'a'.repeat(64),token:'t'.repeat(43)},reportToken:bearer});
 const input={nodeId:snapshot.nodeId,sequence:1,sampledAt:Date.now(),appliedRevision:0,snapshot,counters:[],presence:[]},send=()=>new Promise((resolve,reject)=>{const req=https.request({hostname:'127.0.0.1',port:app.server.address().port,path:'/node-report/controller',method:'POST',ca:tls.cert,agent:false,headers:{authorization:'Bearer '+bearer,'content-type':'application/json'}},res=>{let body='';res.on('data',part=>body+=part);res.on('end',()=>resolve({status:res.statusCode,json:async()=>JSON.parse(body)}));});req.on('error',reject);req.end(JSON.stringify(input));});
 assert.equal((await send()).status,503);assert.equal(app.controller.model.nodes()[0].lastContact,null);phase='complete';await new Promise(r=>setTimeout(r,550));const response=await send();assert.equal(response.status,200);assert.equal((await response.json()).ack,1);assert.ok(app.controller.model.nodes()[0].lastContact);
});
