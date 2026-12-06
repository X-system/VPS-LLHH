import test from'node:test';
import assert from'node:assert/strict';
import{execFile}from'node:child_process';
import{promisify}from'node:util';
const run=promisify(execFile);

test('文档中的短安装命令保留自动补依赖，部分下载或依赖失败不执行脚本',{skip:process.platform!=='linux'},async()=>{
 const result=await run('python3',['test/short-install-fixture.py'],{timeout:20000,windowsHide:true});assert.deepEqual(JSON.parse(result.stdout),{completeDownloadBeforeExecution:true,automaticDependencies:true});
});
test('持续预览必须上传全部程序包后才切换入口；节点上传失败保留原安装入口',{skip:process.platform!=='linux'},async()=>{
 const result=await run('python3',['test/preview-publish-fixture.py'],{timeout:20000,windowsHide:true});assert.deepEqual(JSON.parse(result.stdout),{successInstallerLast:true,failedNodeUploadKeepsPreviousInstaller:true});
});
test('公开发布先校验全部附件再转正式；上传失败保留草稿，已发布版本不覆盖',async()=>{
 for(const mode of['success','failure','existing','missing','required']){
  const result=await run(process.platform==='win32'?'python':'python3',['test/publish-fixture.py',mode],{timeout:15000,windowsHide:true,env:{...process.env,PYTHONDONTWRITEBYTECODE:'1'}});
  assert.ok(JSON.parse(result.stdout.trim().split('\n').at(-1)).passed);
 }
});
test('授权替换test2时归档旧源码和附件，发布新包后再恢复可见，不删除旧程序包',async()=>{
 for(const component of['node','controller']){const result=await run(process.platform==='win32'?'python':'python3',['test/replacement-publish-fixture.py',component],{timeout:15000,windowsHide:true,env:{...process.env,PYTHONDONTWRITEBYTECODE:'1'}});assert.equal(JSON.parse(result.stdout.trim().split('\n').at(-1)).oldSourceAndProgramsPreserved,true);}
});


test('总控单独发布自己的程序包与中文介绍，失败保留草稿，不发布中转或出口版本',async()=>{
 for(const mode of ['success','failure','missing','required','existing']){
  const result=await run(process.platform==='win32'?'python':'python3',['test/publish-fixture.py',mode,'controller'],{timeout:15000,windowsHide:true,env:{...process.env,PYTHONDONTWRITEBYTECODE:'1'}});assert.ok(JSON.parse(result.stdout.trim().split('\n').at(-1)).passed);
 }
});
