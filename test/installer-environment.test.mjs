import test from'node:test';
import assert from'node:assert/strict';
import{execFile}from'node:child_process';
import{promisify}from'node:util';
const run=promisify(execFile);

test('新总控与节点入口先检查系统、自动补依赖，源失败或不支持环境明确中止',{skip:process.platform!=='linux'},async()=>{
 const result=await run('python3',['test/next-bootstrap-environment-fixture.py'],{timeout:60000});assert.equal(JSON.parse(result.stdout).passed.length,10);
});
test('安装入口自动补依赖、复查、复用已安装组件；失败或部分下载不执行安装',{skip:process.platform!=='linux'},async()=>{
 const result=await run('python3',['test/installer-environment-fixture.py'],{timeout:60000});assert.equal(JSON.parse(result.stdout).passed.length,10);
});
