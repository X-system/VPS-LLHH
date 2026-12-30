import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createSystemDriver} from '../src/system-driver.mjs';
import {lineIds} from '../src/line-permissions.mjs';
import {createIPCollector} from '../src/online-ip-collector.mjs';

function fixture(t,output){
 const directory=mkdtempSync(join(tmpdir(),'status-batch-'));
 t.after(()=>rmSync(directory,{force:true,recursive:true}));
 writeFileSync(join(directory,'system.json'),JSON.stringify({role:'relay',desired:{'hy2.direct':false}}));
 const calls=[];
 const driver=createSystemDriver({directory,runner:async(binary,args)=>{
  if(binary.endsWith('/systemctl')&&args[0]==='show'&&args[1].endsWith('.service')){
   const units=args.filter(a=>a.endsWith('.service'));
   calls.push(units);
   return{stdout:output(units)};
  }
  return{stdout:''};
 }});
 return {driver,calls};
}
function unit(name,index){
 return ['Id='+name,'ActiveState='+(index?'active':'inactive'),'SubState=running','MainPID='+index,
  'InvocationID='+index.toString(16).padStart(32,'0'),'Result=success','NRestarts='+index].join('\n');
}
test('six service profiles share a single read; match by unit identity, never position or prior pass',async t=>{
 let pass=0;
 const {driver,calls}=fixture(t,units=>units.map((u,i)=>unit(u,i+pass)).reverse().join('\n\n'));
 const first=await driver.action('status',{});
 assert.equal(calls.length,1);assert.equal(calls[0].length,6);
 for(const [i,id] of lineIds.entries()){
  assert.equal(first.profiles[id].pid,i);assert.equal(first.profiles[id].active,i>0);
 }
 assert.equal(first.desired['hy2.direct'],false);
 pass=100;
 assert.equal((await driver.action('status',{})).profiles[lineIds[0]].pid,100);
 assert.equal(calls.length,2);
});
test('unreadable or duplicate sections get a fresh per-unit read; HY2 uses one shared read',async t=>{
 let bad=true;
 const {driver,calls}=fixture(t,units=>{
  if(units.length===1)return unit(units[0],42);
  if(bad)return [unit(units[0],1),unit(units[0],2),...units.slice(2).map(u=>unit(u,3))].join('\r\n\r\n');
  return units.map(u=>unit(u,0)).join('\n\n');
 });
 const {profiles}=await driver.action('status',{});
 assert.equal(profiles[lineIds[0]].pid,42);assert.equal(profiles[lineIds[1]].pid,42);
 assert.equal(profiles[lineIds[2]].pid,3);
 assert.deepEqual(calls.map(c=>c.length),[6,1,1]);
 bad=false;
 const result=await driver.action('online-ip-sources',{});
 assert.equal(result.length,2);assert.ok(result.every(r=>r.complete&&!r.users.length));
 assert.deepEqual(calls.map(c=>c.length),[6,1,1,2]);
});
test('partial service record rechecks only the affected unit',async t=>{
 const {driver,calls}=fixture(t,units=>units.length===1?unit(units[0],25):
  units.map((u,i)=>i?unit(u,i):'Id='+u+'\nActiveState=active').join('\n\n'));
 assert.equal((await driver.action('status',{})).profiles[lineIds[0]].pid,25);
 assert.deepEqual(calls.map(c=>c.length),[6,1]);
});
test('system bus timeout does not become six sequential retries or a fake offline result',async t=>{
 const {driver,calls}=fixture(t,()=>{throw Object.assign(new Error('system timeout'),{killed:true})});
 await assert.rejects(driver.action('status',{}),/system timeout/);
 assert.equal(calls.length,1);
});
test('TCP-only configuration does not poll disabled HY2 services',async()=>{
 let polls=0;
 const cfg={stats:{'vmess.direct':{port:40000},'hy2.att':{port:40001}},enabledProtocols:['vmess']};
 const store={get:key=>({'relay-config':'fixture',settings:{role:'relay'}})[key],unseal:()=>JSON.stringify(cfg),
  clock:()=>5000,db:{prepare:()=>({all:()=>[]})},set:()=>{},seal:v=>v};
 const collector=createIPCollector({store,request:async()=>{polls++;return []},runner:async()=>({stdout:'{"users":[]}'})});
 try{const report=await collector.tick();assert.equal(polls,0);assert.deepEqual(report.lines.map(l=>l.stream),['vmess.direct']);}
 finally{collector.close();}
});
