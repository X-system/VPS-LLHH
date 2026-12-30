import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {readFile,readlink,readdir,rename,unlink,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setImmediate} from 'node:timers/promises';
import {createRequire} from 'node:module';
import {openStore} from '../src/store.mjs';
import {configurationJobs} from '../apps/control-next/src/configuration.mjs';
import {installIssuedCertificate} from '../apps/control-next/src/issued-certificate.mjs';
import {certificate} from './tls-fixture.mjs';

const day=86400000,domain='renewal.example.test';
async function fixture(t){
 const directory=mkdtempSync(join(tmpdir(),'control-renew-'));
 let at=Date.UTC(2026,11,20);
 const store=await openStore({directory,clock:()=>at,password:'fixture'});
 const relay={id:'relay',role:'relay',name:'中转测试',ipv4:'192.0.2.20',online:true};
 const old={domain,notAfter:at+22*day},plan={nodeId:relay.id,domain,exitNodeId:'offline-exit',protocols:['hy2','trojan']};
 const flags={failLookup:false,failInstall:false,csr:'test-csr'},stats={queries:0,installs:0,issues:0,ops:[]};
 store.set('notification-ready-at',0);
 store.set('next-info-relay',{protocols:plan.protocols,certificate:old});
 store.set('next-job-relay',{...plan,id:'old',finished:at-2*day,state:'succeeded'});
 store.set('next-cf-token',store.seal('isolated-renewal-value'));
 const fetch=async url=>{
  stats.queries++;
  if(flags.failLookup)throw new Error('offline');
  return {ok:true,status:200,json:async()=>({success:true,result:url.pathname.endsWith('/zones')?
   [{id:'a'.repeat(32)}]:[{name:domain,id:'record',type:'A',content:relay.ipv4,proxied:false}]})};
 };
 const coordinator={nodes:()=>[relay],queue:(nodeId,op)=>{
  stats.ops.push(op);return{id:op};
 },taskView:id=>{
  if(id==='certificate.prepare')return {status:'succeeded',result:{data:{csr:flags.csr}}};
  stats.installs++;
  if(flags.failInstall)return{status:'failed',result:{message:'模拟安装未完成'}};
  const data={domain:flags.reportDomain||domain,notAfter:at+90*day};
  return{status:'succeeded',result:{data}};
 }};
 const start=()=>configurationJobs({store,coordinator,fetch,issue:async()=>{stats.issues++;return 'fixture-issued';}});
 let jobs=start();
 t.after(async()=>{await jobs.close();store.close();rmSync(directory,{recursive:true,force:true});});
 const job=()=>store.get('next-job-relay');
 const run=async(count=1)=>{for(let i=0;i<count;i++){jobs.tick();await setImmediate();at+=3000;}};
 return {store,old,flags,stats,job,run,relay,plan,move:t=>{at=t;},restart:async()=>{await jobs.close();jobs=start();},
  events:type=>store.db.prepare('SELECT count(*) AS n FROM events WHERE type=?').get(type).n};
}

test('续期查询失败可见且分级退避，总控重新加载后保留重试时间，恢复只通知一次',async t=>{
 const f=await fixture(t),success=f.job().finished;
 f.flags.failLookup=true;
 await f.run(10);
 const first=f.job();
 assert.equal(first.state,'failed');assert.equal(first.phase,'lookup');assert.equal(first.lastSuccessAt,success);
 assert.equal(first.retryAt-first.finished,300000);assert.equal(f.stats.queries,1);
 assert.equal(f.events('certificate.failed'),1);assert.equal(f.events('monitor.recovered'),0);
 await f.restart();await f.run(10);assert.equal(f.stats.queries,1);
 f.move(first.retryAt);await f.run();
 assert.equal(f.stats.queries,2);assert.equal(f.job().retryAt-f.job().finished,900000);
 assert.equal(f.job().lastSuccessAt,success);assert.equal(f.events('certificate.failed'),1);
 f.flags.failLookup=false;f.move(f.job().retryAt);await f.run(10);
 assert.equal(f.job().state,'succeeded');assert.equal(f.job().retryAt,undefined);
 assert.equal(f.events('monitor.recovered'),1);assert.equal(f.stats.issues,1);
 assert.deepEqual(f.stats.ops,['certificate.prepare','certificate.install']);
 assert.equal(f.store.get('next-configured-relay').exitNodeId,f.plan.exitNodeId);
});

test('安装失败不删除现有证书，重试只复用与本机 CSR 匹配的签发结果',async t=>{
 const f=await fixture(t);f.flags.failInstall=true;await f.run(8);
 assert.equal(f.job().state,'failed');assert.equal(f.stats.installs,1);
 assert.deepEqual(f.store.get('next-info-relay').certificate,f.old);
 assert.ok(!JSON.stringify(f.job()).includes('fixture-issued'));
 await f.restart();f.move(f.job().retryAt);await f.run(7);
 assert.equal(f.stats.installs,2);assert.equal(f.stats.issues,1);
 f.flags.csr='replacement-csr';f.flags.failInstall=false;
 f.move(f.job().retryAt);await f.run(7);
 assert.equal(f.job().state,'succeeded');assert.equal(f.stats.installs,3);assert.equal(f.stats.issues,2);
 assert.equal(f.store.get('next-renewal-material-relay'),null);
 assert.equal(f.events('certificate.failed'),1);assert.equal(f.events('monitor.recovered'),1);
});

test('旧版续期失败可重试，临期只升级一次，已上报新证书不重复签发',async t=>{
 const f=await fixture(t);
 f.store.set('next-job-relay',{...f.job(),state:'failed',renewOnly:true});
 f.flags.failLookup=true;await f.run(4);assert.equal(f.stats.queries,1);
 f.move(f.old.notAfter-6*day);await f.run(6);
 assert.equal(f.events('certificate.failed'),2);
 const fresh={domain,notAfter:f.old.notAfter+60*day};
 f.store.set('next-info-relay',{certificate:fresh,protocols:f.plan.protocols});
 await f.run(4);
 assert.equal(f.job().state,'succeeded');assert.equal(f.stats.issues,0);
 assert.equal(f.events('monitor.recovered'),1);
});

test('续期结果域名不匹配不能显示恢复，过时失败不覆盖已更新的域名',async t=>{
 const f=await fixture(t);f.flags.reportDomain='other.example.test';
 await f.run(7);assert.equal(f.job().state,'failed');assert.equal(f.events('monitor.recovered'),0);
 f.store.set('next-info-relay',{protocols:f.plan.protocols,certificate:{...f.old,domain:f.flags.reportDomain}});
 f.move(f.job().retryAt);await f.run(6);assert.equal(f.stats.installs,1);
 assert.equal(f.job().state,'failed');
});

test('证书文件或状态保存失败后仍使用旧的证书、密钥与元数据',async t=>{
 const directory=mkdtempSync(join(tmpdir(),'relay-cert-swap-'));
 t.after(()=>rmSync(directory,{recursive:true,force:true}));
 const forge=createRequire(import.meta.url)('node-forge');
 const make=()=>{
  const pair=certificate(domain),cert=forge.pki.certificateFromPem(pair.cert);
  cert.validity.notAfter=new Date(Date.now()+30*day);
  cert.sign(forge.pki.privateKeyFromPem(pair.key),forge.md.sha256.create());
  return{domain,certificate:forge.pki.certificateToPem(cert),privateKey:pair.key};
 };
 const old=make(),fresh=make();
 // NTFS cannot rename over a directory symlink. Only the temporary test
 // directory emulates POSIX replacement; Linux uses the real atomic rename.
 const options={directory,atomicWrite:writeFile};
 if(process.platform==='win32')options.replaceLink=async(from,to)=>{
  assert.equal(to,join(directory,'current'));
  await unlink(to).catch(e=>{if(e.code!=='ENOENT')throw e;});
  await rename(from,to);
 };
 const before=await installIssuedCertificate(old,options);
 const current=()=>readlink(join(directory,'current')),initial=await current();
 for(const fail of ['fullchain.pem','privkey.pem','status.json']){
  await assert.rejects(installIssuedCertificate(fresh,{...options,atomicWrite:async(path,data)=>{
   if(path.endsWith(fail))throw new Error('模拟磁盘写入失败');
   await writeFile(path,data);
  }}),/模拟磁盘写入失败/);
  assert.equal(await current(),initial);
  assert.equal(JSON.parse(await readFile(join(directory,'status.json'),'utf8')).fingerprint,before.fingerprint);
  assert.equal(await readFile(join(directory,'fullchain.pem'),'utf8'),old.certificate);
  assert.equal(await readFile(join(directory,'privkey.pem'),'utf8'),old.privateKey);
  assert.equal((await readdir(directory)).filter(n=>n.startsWith('issued-')).length,1);
 }
 const valid=await installIssuedCertificate(fresh,options);
 assert.notEqual(await current(),initial);
 assert.equal(JSON.parse(await readFile(join(directory,'status.json'),'utf8')).fingerprint,valid.fingerprint);
 assert.equal(await readFile(join(directory,'fullchain.pem'),'utf8'),fresh.certificate);
 assert.equal(await readFile(join(directory,'privkey.pem'),'utf8'),fresh.privateKey);
 const updated=await current();
 const key=join(directory,'privkey.pem');
 await unlink(key);await writeFile(key,'foreign');
 await assert.rejects(installIssuedCertificate(fresh,options),/路径被其他程序占用/);
 assert.equal(await current(),updated);assert.equal(await readFile(key,'utf8'),'foreign');
});
