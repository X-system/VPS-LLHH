import test from 'node:test';import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';import {promisify} from 'node:util';
test('真实节点更新：运行依赖保留、导入失败先拒绝、安装失败原子回退、其他组件不受影响',{skip:process.platform!=='linux'},async()=>{
 const result=await promisify(execFile)('python3',['test/node-repair-fixture.py',process.execPath],{timeout:30000,windowsHide:true});
 assert.deepEqual(JSON.parse(result.stdout),{dependencies:true,preflight:true,rollback:true,isolated:true});
});
