import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {openStore} from '../src/store.mjs';
import {createControllerHost} from '../apps/controller/src/host.mjs';
import {notificationSettingsView} from '../src/alert-settings.mjs';

test('总控资源采集不会重叠，连续失败后通知，恢复通知只产生一次，停止等待任务结束',async t=>{
 const directory=mkdtempSync(join(tmpdir(),'llhh-controller-host-')),store=await openStore({directory,password:'fixture-only'});let calls=0,fail=false,release;const waiting=new Promise(r=>{release=r;});
 store.set('notification-ready-at',0);
 store.set('settings',{...store.get('settings'),role:'controller'});
 const sampler=createControllerHost({store,intervalMs:60000,request:async()=>({physicalInterface:'eth0'}),collect:async()=>{calls++;if(calls===1)await waiting;if(fail)throw Error('fixture');}});
 t.after(async()=>{await sampler.close();store.close();rmSync(directory,{recursive:true,force:true});});
 const first=sampler.tick(),second=sampler.tick();assert.equal(first,second);release();await first;assert.equal(calls,1);assert.equal(store.get('controller-host-health').ok,true);
 fail=true;await sampler.tick();assert.equal(store.db.prepare("SELECT COUNT(*) n FROM events WHERE type='service.failed'").get().n,0);await sampler.tick();assert.equal(store.db.prepare("SELECT COUNT(*) n FROM events WHERE type='service.failed'").get().n,1);
 fail=false;await sampler.tick();await sampler.tick();assert.equal(store.db.prepare("SELECT COUNT(*) n FROM events WHERE type='monitor.recovered'").get().n,1);assert.equal(store.get('controller-host-health').ok,true);
 const config=notificationSettingsView(store);assert.ok(config.availableEvents['host.cpu']);assert.ok(config.availableEvents['user.quota']);assert.equal(config.availableEvents['tunnel.failed'],undefined);assert.equal(config.availableEvents['user.spike'],undefined);
 await sampler.close();await sampler.tick();assert.equal(calls,5);
});
