import test from'node:test';import assert from'node:assert/strict';import{execFile}from'node:child_process';import{promisify}from'node:util';
const run=promisify(execFile);
test('中转出口与总控拥有独立路径、用户、Socket、服务、证书及更新任务，主机加速仅一套',async()=>{
 const code=`const{layout}=await import('./src/component.mjs');const{serviceUnits}=await import('./src/service-units.mjs');const{controllerServiceUnits}=await import('./apps/controller/src/service-units.mjs');console.log(JSON.stringify({layout,units:process.env.LLHH_COMPONENT==='controller'?controllerServiceUnits():serviceUnits()}));`;
 const execute=async component=>JSON.parse((await run(process.execPath,['--input-type=module','-e',code],{env:{...process.env,LLHH_COMPONENT:component}})).stdout);
 const n=await execute('node'),c=await execute('controller');assert.notEqual(n.layout.etc,c.layout.etc);assert.notEqual(n.layout.data,c.layout.data);assert.notEqual(n.layout.user,c.layout.user);assert.notEqual(n.layout.run,c.layout.run);assert.notEqual(n.layout.defaultPort,c.layout.defaultPort);
 assert.deepEqual(Object.keys(n.units).filter(k=>k in c.units),['llhh-host-tcp-acceleration.service']);
 const text=Object.values(c.units).join('\n');assert.doesNotMatch(text,/\/etc\/vps-panel|\/var\/lib\/vps-panel|\/usr\/local\/lib\/vps-panel|User=vps-panel|agent-stop|network-cli|guard-cli|hysteria|xray/);assert.match(text,/llhh-controller/);assert.match(c.units['llhh-host-tcp-acceleration.service'],/\/etc\/llhh-host/);
});

test('旧版共用目录安装包不能覆盖同机另一套面板；独立目录版本明确校验',async()=>{
 const{checkCoexistenceManifest}=await import('../src/update-component.mjs');
 assert.throws(()=>checkCoexistenceManifest({},{role:'controller'}),/独立共存/);assert.throws(()=>checkCoexistenceManifest({},{role:'relay',otherInstalled:true}),/独立共存/);
 assert.doesNotThrow(()=>checkCoexistenceManifest({layoutVersion:1},{role:'controller',otherInstalled:true}));assert.doesNotThrow(()=>checkCoexistenceManifest({},{role:'relay'}));
});
