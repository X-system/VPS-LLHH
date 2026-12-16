import test from 'node:test';
import assert from 'node:assert/strict';
import {Readable} from 'node:stream';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {socketSample,transportObserver} from '../src/transport-health.mjs';
import {openStore} from '../src/store.mjs';
import {configureBark} from '../src/bark.mjs';
import {hy2SourceJournal} from '../src/hy2-sources.mjs';

const stream='hy2.att',epoch='a'.repeat(32),config={ports:{hy2:{att:443},trojan:{direct:8443}}};
test('Linux IPv4/IPv6 socket ownership, separate gateway and listener drops',async()=>{
 const tables={
 udp:' 1: 0100007F:1000 00000000:0000 07 0:0 0:0 0 100 0 108 2 0 10\n 2: 0200007F:1000 00000000:0000 07 0:0 0:0 0 100 0 109 2 0 200\n',
 udp6:' 3: 00000000000000000000000000000000:01BB 0:0000 07 0:0 0:0 0 100 0 203 2 0 44\n',
 tcp:' 4: 00000000:20FB 00000000:0000 0A 0:0 0:0 0 100 0 202\n'};
 const result=await socketSample(config.ports,[{stream:'trojan.direct',addresses:[{address:'127.0.0.1',port:4096}]}],
  name=>Readable.from(['sl local_address\n',tables[name]||'']));
 assert.deepEqual([...result.found],[stream,'trojan.direct']);
 assert.deepEqual([...result.drops.values()].map(v=>[v.source,v.value]),[['gateway',10],['listener',44]]);
 await assert.rejects(socketSample({},[],()=>Readable.from(['malformed'])));
});
test('HY2 reports fresh H3 only, no historic replay or private payload',async()=>{
 let now=100000;
 const collect=hy2SourceJournal({clock:()=>now,status:async s=>({active:s===stream,epoch}),unitFor:s=>s,
  rows:async function*(){for(const time of [1,99000])yield JSON.stringify({_SYSTEMD_INVOCATION_ID:epoch,__REALTIME_TIMESTAMP:time*1000,
   MESSAGE:'client disconnected '+JSON.stringify({id:'a'.repeat(36),addr:'203.0.113.1:400',error:'H3_FRAME_UNEXPECTED'})});}});
 const [s]=await collect();assert.equal(s.h3Errors,1);assert.ok(!JSON.stringify(s).includes('203.0.113'));
 assert.equal((await collect())[0].h3Errors,undefined);now+=60000;assert.equal((await collect())[0].h3Errors,undefined);
});
test('Bark queue: short jitter, persistent loss, unknown, recovery, missing listener, manual stop',async t=>{
 let now=100000,drop=500,missing=false,unknown=false,active=true;
 const directory=mkdtempSync(join(tmpdir(),'transport-test-'));
 const store=await openStore({directory,password:'fake-testing-password',clock:()=>now});
 t.after(()=>{store.close();rmSync(directory,{recursive:true,force:true});});
 store.set('notification-ready-at',0);store.set('runtime',{maintenance:false,emergencyStop:false});
 configureBark(store,{server:'https://example.invalid',deviceKey:'fixture-testing-key',events:['service.failed']});
 const monitor=transportObserver(store,async()=>{
  if(unknown)throw Error('unreadable');
  return {found:new Set(missing?[]:[stream]),drops:new Map([['udp:1',{value:drop,stream,source:'listener'}]])};
 });
 const events=()=>store.db.prepare('SELECT type FROM events ORDER BY at').all().map(r=>r.type);
 async function steps(n,d=0,h3Errors=0){
  for(let i=0;i<n;i++){
   now+=10000;drop+=d;
   await monitor.tick(config,{at:now,profiles:{[stream]:{active,epoch}},desired:{[stream]:active}},
    [{stream,onlineComplete:true}],[{stream,epoch,h3Errors,complete:true}],[]);
  }
 }
 await steps(1);await steps(2,1);await steps(1);assert.deepEqual(events(),[]);
 await steps(5,2);assert.deepEqual(events(),['service.failed']);
 unknown=true;await steps(5);unknown=false;await steps(2);assert.equal(events().length,1);
 await steps(1);assert.deepEqual(events(),['service.failed','service.recovered']);
 await steps(6);missing=true;await steps(3);assert.equal(events().at(-1),'service.failed');
 active=false;await steps(3);assert.equal(events().at(-1),'monitor.closed');
 missing=false;active=true;await steps(6);await steps(4,0,1);assert.equal(events().length,5);
 monitor.close();await steps(4);assert.equal(events().length,5);
});

test('busy UDP table preserves TCP and positive UDP evidence without reporting a missing listener',async()=>{
 const row='0: 00000000:01BB 00000000:0000 07 0:0 0:0 0 100 0 7 2 0 14\n';
 const tcp='0: 00000000:20FB 00000000:0000 0A 0:0 0:0 0 100 0 9\n';
 const r=await socketSample(config.ports,[],name=>Readable.from(['sl local_address\n',name==='udp'?row.repeat(8193):name==='tcp'?tcp:'']));
 assert.equal(r.udpKnown,false);assert.equal(r.tcpKnown,true);
 assert.equal(r.drops.get('udp:7').value,14);assert.ok(r.found.has('trojan.direct'));
});
test('retransmission evidence excludes idle, keepalive and zero-window connections; no IP stored',async()=>{
 const rows=['01:0 02','01:0 03','02:0 03','04:0 03','01:0 00'].map(v=>'1: 00000000:20FB 01020304:1000 01 0100:0 '+v+' 100 0 80\n');
 const r=await socketSample(config.ports,[],name=>Readable.from(['sl local_address\n',...(name==='tcp'?rows:[])]));
 assert.deepEqual(r.tcp.get('trojan.direct'),{established:5,backoff:2});
});
