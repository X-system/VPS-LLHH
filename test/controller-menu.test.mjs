import test from 'node:test';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
test('总控SSH恢复兼容冷启动未加载服务和触发启动频率限制的服务',{skip:process.platform!=='linux'},async()=>{
 const result=await promisify(execFile)('python3',['test/controller-menu-fixture.py'],{timeout:15000,windowsHide:true});
 assert.deepEqual(JSON.parse(result.stdout),{coldBoot:true,startLimitRecovery:true,componentIsolation:true,headlessMenuRouting:true});
});
