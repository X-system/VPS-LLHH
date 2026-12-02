import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openStore} from '../src/store.mjs';
import {recordDiagnostic,diagnosticEntries} from '../src/diagnostic-log.mjs';
import {createApp} from '../src/server.mjs';

test('诊断记录重启后保留，仅保存固定字段并限制总量',async()=>{
  const directory=mkdtempSync(join(tmpdir(),'llhh-diagnostics-'));let store;
  try{
    store=await openStore({directory,password:'fixture-only'});
    recordDiagnostic(store,{category:'request',code:'http.error',resource:'api/certificate',status:500,password:'never-save-password',message:'never-save-message',url:'https://example.test/private-entry/'});
    store.close();store=await openStore({directory});
    const rows=diagnosticEntries(store);assert.equal(rows.length,1);assert.deepEqual(rows[0].detail,{resource:'api/certificate',status:500});
    assert.ok(!JSON.stringify(rows).includes('never-save'));
    const insert=store.db.prepare('INSERT INTO diagnostic_log(at,category,code,request_id,detail) VALUES(?,?,?,?,?)');
    store.transaction(()=>{for(let i=0;i<5100;i++)insert.run(Date.now(),'system','guard.ready',null,'{}');});
    recordDiagnostic(store,{category:'system',code:'guard.failed'});
    assert.equal(store.db.prepare('SELECT COUNT(*) n FROM diagnostic_log').get().n,5000);
  }finally{store?.close();rmSync(directory,{recursive:true,force:true});}
});

for(const controller of [false,true])test((controller?'总控':'节点')+'请求错误和浏览器上报可关联，诊断需要登录且后台失败时仍可导出',async t=>{
  const directory=mkdtempSync(join(tmpdir(),'llhh-request-log-'));
  const app=await createApp({directory,password:'fixture-only',controller,healthEnabled:false,systemRequest:async action=>{
    if(action==='update-status')return{hasUpdate:false};
    if(action==='status')return{profiles:{}};
    throw new Error('never-save-secret /secret-entry/');
  }});
  await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));
  t.after(async()=>{await app.close();rmSync(directory,{recursive:true,force:true});});
  const origin='http://127.0.0.1:'+app.server.address().port,base=origin+'/'+app.store.get('entrance').value+'/api/';
  assert.equal((await fetch(base+'diagnostic-log')).status,401);
  const login=await fetch(base+'login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:'admin',password:'fixture-only'})});
  const cookie=login.headers.get('set-cookie').split(';')[0];
  const failed=await fetch(base+'certificate',{headers:{Cookie:cookie}});assert.equal(failed.status,500);
  const requestId=failed.headers.get('X-Request-Id');assert.match(requestId,/^[a-f0-9-]{36}$/);
  const report={code:'api.http',requestId,status:500,password:'never-save-password',resource:'https://example.test/private-secret'};
  assert.equal((await fetch(base+'client-diagnostics',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify(report)})).status,202);
  assert.equal((await fetch(base+'client-diagnostics',{method:'POST',headers:{Origin:'https://other.test','Content-Type':'application/json'},body:JSON.stringify(report)})).status,403);
  const records=await(await fetch(base+'diagnostic-log',{headers:{Cookie:cookie}})).json();
  assert.equal(records.entries.filter(row=>row.request_id===requestId).length,2);assert.ok(!JSON.stringify(records).includes('never-save'));assert.ok(!JSON.stringify(records).includes('private-secret'));
  const exported=await(await fetch(base+'diagnostics',{headers:{Cookie:cookie}})).json();
  assert.equal(exported.version,2);assert.ok(exported.requestDiagnostics.length>=2);assert.ok(exported.serviceErrors.length);assert.ok(!JSON.stringify(exported).includes('never-save'));
});
