import test from 'node:test';
import assert from 'node:assert/strict';
import {controllerHealth} from '../apps/controller/src/health.mjs';
test('健康详情返回真实检查时间、资源占用和同步版本，说明单独提供',()=>{
 const now=1800000000000,values={'worker-health':{at:now-5000,ok:true},'controller-host-health':{at:now-2000,ok:true},'host-telemetry':{at:now-1000,cpuPercent:12.5}},store={clock:()=>now,get:key=>values[key]},node={id:'relay',name:'测试服务器',online:true,lastContact:now-3000,revision:8,appliedRevision:7,syncing:true};
 const rows=controllerHealth(store,[node]).rows,cpu=rows.find(r=>r.id==='resource-cpuPercent'),contact=rows.find(r=>r.id==='node-relay');
 assert.ok(rows.every(r=>typeof r.explanation==='string'&&Array.isArray(r.facts)));
 assert.equal(cpu.facts.find(f=>f.label==='当前占用').value,'12.5%');assert.equal(cpu.facts.find(f=>f.label==='提醒阈值').value,'95%');
 assert.equal(contact.facts.find(f=>f.label==='总控配置版本').value,'8');assert.equal(contact.facts.find(f=>f.label==='服务器已应用版本').value,'7');
 assert.ok(rows.find(r=>r.id==='worker').facts.some(f=>f.label==='最近检查'&&f.value.includes('2027')));
 delete values['worker-health'];assert.equal(controllerHealth(store,[node]).rows.find(r=>r.id==='worker').facts.find(f=>f.label==='最近检查').value,'尚未取得');
});
test('总控健康来自实时任务及服务器通信，缺失或过期采集不能显示健康',()=>{
 let now=100000;const values={},store={clock:()=>now,get:key=>values[key]};
 assert.equal(controllerHealth(store,[]).state,'yellow');
 values['worker-health']={at:now,ok:true};values['controller-host-health']={at:now,ok:true};
 const node={id:'relay',name:'朋友线路服务器',lastContact:now,online:true,syncing:false};
 assert.equal(controllerHealth(store,[node]).state,'green');
 values['host-telemetry']={at:now,cpuPercent:96,memoryPercent:20,diskPercent:10};
 assert.equal(controllerHealth(store,[node]).state,'yellow');
 values['host-telemetry'].cpuPercent=10;
 assert.equal(controllerHealth(store,[{...node,online:false}]).state,'red');
 assert.equal(controllerHealth(store,[{...node,syncing:true}]).state,'yellow');
 assert.equal(controllerHealth(store,[{...node,awaitingEnrollment:true,online:false}]).state,'green');
 now+=41000;assert.equal(controllerHealth(store,[node]).state,'red');
 values['worker-health']={at:now,ok:true};values['controller-host-health']={at:now,ok:false};
 assert.equal(controllerHealth(store,[]).state,'red');
 assert.equal(controllerHealth(store,[]).rows.some(r=>/Hy2|WireGuard|WG/.test(r.name)),false);
});
