import test from'node:test';
import assert from'node:assert/strict';
import{mkdtempSync,readFileSync,writeFileSync,rmSync}from'node:fs';
import{tmpdir}from'node:os';import{join}from'node:path';
import{execFile}from'node:child_process';import{promisify}from'node:util';
import{openStore}from'../src/store.mjs';import{digest}from'../src/security.mjs';
const run=promisify(execFile);
test('实际外层总控安装只在最终健康检查成功后输出一次激活链接',{skip:process.platform!=='linux'},async()=>{
 const result=await run('python3',['test/control-install-output-fixture.py'],{timeout:30000,windowsHide:true});assert.deepEqual(JSON.parse(result.stdout),{singleFinalAddress:true,failedHealthDoesNotPrintAddress:true});
});
test('查看激活地址复用未到期凭据，并发查看不作废安装输出；到期或文件损坏才恢复凭据',async t=>{
 const directory=mkdtempSync(join(tmpdir(),'activation-address-'));let store;t.after(()=>{store?.close();rmSync(directory,{recursive:true,force:true});});
 const env={...process.env,VPS_DATA_DIR:directory,VPS_ORIGIN:'https://192.0.2.1:18445',LLHH_COMPONENT:'controller'},execute=async(...args)=>(await run(process.execPath,args,{env,windowsHide:true,timeout:15000})).stdout;
 await execute('src/install-init.mjs','--role','controller');
 const original=JSON.parse(readFileSync(join(directory,'.bootstrap.json'),'utf8')).setupToken;
 store=await openStore({directory});const before=store.get('bootstrap-access');
 const outputs=await Promise.all([execute('src/cli.mjs','address'),execute('src/cli.mjs','address')]);for(const output of outputs)assert.ok(output.includes('#setup='+original));assert.deepEqual(store.get('bootstrap-access'),before);
 store.set('bootstrap-access',{...before,expires:Date.now()-1});const renewed=await execute('src/cli.mjs','address'),fresh=JSON.parse(readFileSync(join(directory,'.bootstrap.json'),'utf8')).setupToken;assert.notEqual(fresh,original);assert.ok(renewed.includes('#setup='+fresh));assert.equal(store.get('bootstrap-access').hash,digest(fresh));
 for(const value of['null','{invalid']){writeFileSync(join(directory,'.bootstrap.json'),value);const output=await execute('src/cli.mjs','address');const saved=JSON.parse(readFileSync(join(directory,'.bootstrap.json'),'utf8')).setupToken;assert.ok(output.includes('#setup='+saved));assert.equal(store.get('bootstrap-access').hash,digest(saved));}
 store.set('onboarding',{step:'name',completed:['account'],draft:{}});store.set('bootstrap-access',null);const output=await execute('src/cli.mjs','address');assert.ok(!output.includes('#setup='));assert.equal(store.get('bootstrap-access'),null);
});
