import test from 'node:test';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
test('节点SSH真实菜单：更新、重装、卸载、启停、状态，取消不会执行操作',{skip:process.platform!=='linux'},async()=>{
 const result=await promisify(execFile)('python3',['test/node-menu-fixture.py'],{timeout:20000,windowsHide:true});
 assert.deepEqual(JSON.parse(result.stdout),{update:true,reinstall:true,uninstall:true,start:true,stop:true,status:true,cancel:true});
});
