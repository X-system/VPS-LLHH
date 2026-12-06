import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import http from 'node:http';
import {openStore} from '../src/store.mjs';
import {createControllerModel} from '../apps/controller/src/model.mjs';
import {createApp} from '../src/server.mjs';

const day=86400000;
const policy=(changes={})=>({mode:'always',until:null,limitEnabled:false,windowDays:1,maxPulls:10,...changes});
async function fixture(t){
 const directory=mkdtempSync(join(tmpdir(),'subscription-access-'));let at=1800000000000;
 const store=await openStore({directory,clock:()=>at}),model=createControllerModel(store);
 model.addNode({snapshot:{nodeId:'node-a',serverName:'测试节点',role:'relay',lines:[{id:'hy2.direct',name:'测试线路',host:'node.example.com',port:8443,state:'available'}]},reportToken:'r'.repeat(43),pull:true});
 const user=model.saveUser({name:'订阅测试',grants:[{nodeId:'node-a',stream:'hy2.direct'}]}),token=model.subscription(user.id).token;
 t.after(()=>{store.close();rmSync(directory,{recursive:true,force:true});});
 return{store,model,user,token,advance:ms=>at+=ms};
}
test('订阅关闭、限时、次数限制只限制拉取，不更换令牌或撤销用户授权',async t=>{
 const f=await fixture(t),{model:m,user:u,token}=f,before=m.command('node-a');
 m.setSubscriptionAccess(u.id,policy({mode:'closed'}));assert.equal(m.resolveSubscription(token,{consume:true}),null);assert.deepEqual(m.command('node-a'),before);
 m.setSubscriptionAccess(u.id,policy({mode:'until',until:f.store.clock()+60000}));assert.ok(m.resolveSubscription(token,{consume:true}));f.advance(60000);assert.equal(m.resolveSubscription(token),null);assert.equal(m.users()[0].subscriptionAccess.status,'订阅关闭');
 m.setSubscriptionAccess(u.id,policy());assert.ok(m.resolveSubscription(token));assert.equal(m.subscription(u.id).token,token);assert.deepEqual(m.command('node-a'),before);
 m.saveUser({name:'更名',grants:u.grants},u.id);assert.equal(m.users()[0].subscriptionAccess.mode,'always');
});
test('固定周期按成功次数执行，管理员预览、限流和未知令牌不计数，边界到期释放额度',async t=>{
 const f=await fixture(t),{model:m,user:u,token}=f;
 m.setSubscriptionAccess(u.id,policy({limitEnabled:true,windowDays:2,maxPulls:2}));
 for(let i=0;i<5;i++)assert.ok(m.resolveSubscription(token));assert.equal(m.users()[0].subscriptionAccess.used,0);
 assert.deepEqual(m.resolveSubscription(token,{consume:true,allow:()=>false}),{rateLimited:true});assert.equal(m.users()[0].subscriptionAccess.used,0);
 assert.equal(m.resolveSubscription('invalid',{consume:true}),null);
 assert.ok(m.resolveSubscription(token,{consume:true}));const first=f.store.clock();f.advance(day);
 assert.ok(m.resolveSubscription(token,{consume:true}));assert.equal(m.resolveSubscription(token,{consume:true}),null);
 assert.equal(m.users()[0].subscriptionAccess.nextAvailableAt,first+2*day);assert.equal(m.users()[0].subscriptionAccess.status,'订阅关闭');
 f.advance(day-1);assert.equal(m.resolveSubscription(token),null);f.advance(1);assert.ok(m.resolveSubscription(token,{consume:true}));assert.ok(m.resolveSubscription(token,{consume:true}));assert.equal(m.resolveSubscription(token),null);
 m.setSubscriptionAccess(u.id,policy({mode:'closed',limitEnabled:true,maxPulls:2}));f.advance(3*day);assert.equal(m.resolveSubscription(token),null);
});
test('访问设置和次数跨模型重建保留；无效设置不覆盖现值；用户之间互不影响',async t=>{
 const f=await fixture(t),{model:m,user:u,token}=f;
 m.setSubscriptionAccess(u.id,policy({limitEnabled:true,maxPulls:1}));m.resolveSubscription(token,{consume:true});
 const second=m.saveUser({name:'其他用户',grants:u.grants});assert.ok(m.resolveSubscription(m.subscription(second.id).token,{consume:true}));
 const again=createControllerModel(f.store);assert.equal(again.resolveSubscription(token),null);
 for(const bad of[{mode:'other'},policy({maxPulls:0}),policy({windowDays:1.5}),policy({mode:'until',until:null}),policy({admin:true})])assert.throws(()=>m.setSubscriptionAccess(u.id,bad));
 assert.equal(m.users().find(x=>x.id===u.id).subscriptionAccess.used,1);
});

test('实际HTTP并发拉取只放行额度次数，关闭时断连接；管理员接口有登录及CSRF保护',async t=>{
 const directory=mkdtempSync(join(tmpdir(),'subscription-http-')),app=await createApp({directory,controller:true,controlNext:true,password:'fixture-only',healthEnabled:false});app.store.set('onboarded',true);
 await new Promise(r=>app.server.listen(0,'127.0.0.1',r));t.after(async()=>{await app.close();rmSync(directory,{recursive:true,force:true});});
 const base='http://127.0.0.1:'+app.server.address().port,prefix='/'+app.store.get('entrance').value+'/api/',m=app.controller.model;
 const u=m.saveUser({name:'并发测试',grants:[]}),token=m.subscription(u.id).token;
 function get(value=token){return new Promise(resolve=>{const req=http.get(base+'/sub/'+value,res=>{res.resume();res.on('end',()=>resolve(res.statusCode));});req.on('error',()=>resolve(0));});}
 const access=prefix+'controller/users/'+u.id+'/subscription-access',raw=policy({limitEnabled:true,maxPulls:3});
 const request=(path,data,headers={})=>fetch(base+path,{method:'PUT',headers:{Origin:base,'Content-Type':'application/json',...headers},body:JSON.stringify(data)});
 assert.equal((await request(access,raw)).status,401);
 const login=await fetch(base+prefix+'login',{method:'POST',headers:{Origin:base,'Content-Type':'application/json'},body:JSON.stringify({username:'admin',password:'fixture-only'})});const session=await login.json(),cookie=login.headers.get('set-cookie').split(';')[0];
 assert.equal((await request(access,raw,{Cookie:cookie})).status,403);assert.equal((await request(access,raw,{Cookie:cookie,'X-CSRF-Token':session.csrf})).status,200);
 const codes=await Promise.all(Array.from({length:12},get));assert.equal(codes.filter(x=>x===200).length,3);assert.equal(codes.filter(x=>x===0).length,9);assert.equal(m.users()[0].subscriptionAccess.used,3);
 m.setSubscriptionAccess(u.id,policy({mode:'closed'}));assert.equal(await get(),0);
 const reset=prefix+'controller/users/'+u.id+'/subscription/reset',post=(data,headers={})=>fetch(base+reset,{method:'POST',headers:{Origin:base,'Content-Type':'application/json',...headers},body:JSON.stringify(data)});
 assert.equal((await post({confirmed:true})).status,401);assert.equal((await post({confirmed:true},{Cookie:cookie})).status,403);assert.equal((await post({},{Cookie:cookie,'X-CSRF-Token':session.csrf})).status,409);assert.equal(m.subscription(u.id).token,token);
 assert.equal((await post({confirmed:true},{Cookie:cookie,'X-CSRF-Token':session.csrf})).status,200);const newToken=m.subscription(u.id).token;assert.notEqual(newToken,token);assert.equal(await get(newToken),0);m.setSubscriptionAccess(u.id,policy());assert.equal(await get(),0);assert.equal(await get(newToken),200);
});


test('一次性次数跨长期、重启及重复保存保留；切换计算方式不抹掉历史次数',async t=>{
 const f=await fixture(t),{model:m,user:u,token}=f;
 const total=policy({limitEnabled:true,limitMode:'total',maxPulls:2});m.setSubscriptionAccess(u.id,total);
 assert.ok(m.resolveSubscription(token,{consume:true}));f.advance(500*day);assert.ok(m.resolveSubscription(token,{consume:true}));assert.equal(m.resolveSubscription(token),null);assert.equal(m.users()[0].subscriptionAccess.nextAvailableAt,null);
 m.setSubscriptionAccess(u.id,total);assert.equal(createControllerModel(f.store).resolveSubscription(token),null);
 m.setSubscriptionAccess(u.id,{...total,limitMode:'days'});m.setSubscriptionAccess(u.id,total);assert.equal(m.users()[0].subscriptionAccess.used,2);assert.equal(m.resolveSubscription(token),null);
 m.setSubscriptionAccess(u.id,{...total,maxPulls:3});assert.ok(m.resolveSubscription(token,{consume:true}));assert.equal(m.users()[0].subscriptionAccess.used,3);assert.equal(m.resolveSubscription(token),null);
});
test('旧访问配置升级保留次数，默认按天计算；新计算方式格式严格校验',async t=>{
 const f=await fixture(t),{model:m,user:u,token,store}=f;
 store.db.exec('DROP TABLE cc_subscription_access;CREATE TABLE cc_subscription_access(user_id TEXT PRIMARY KEY,policy TEXT NOT NULL)');
 const old=policy({limitEnabled:true,maxPulls:3});store.db.prepare('INSERT INTO cc_subscription_access VALUES(?,?)').run(u.id,JSON.stringify(old));
 store.db.prepare('INSERT INTO cc_subscription_pulls(user_id,at) VALUES(?,?)').run(u.id,store.clock()-1000);
 const again=createControllerModel(store);assert.equal(again.users()[0].subscriptionAccess.used,1);again.setSubscriptionAccess(u.id,{...old,limitMode:'total'});assert.equal(again.users()[0].subscriptionAccess.used,1);
 assert.throws(()=>m.setSubscriptionAccess(u.id,{...old,limitMode:'unknown'}));assert.ok(again.resolveSubscription(token,{consume:true}));assert.equal(again.users()[0].subscriptionAccess.used,2);
});


test('重置订阅链接立即撤销旧链接，保留服务凭据、授权与次数，不影响其他用户',async t=>{
 const f=await fixture(t),{model:m,user:u,token}=f;const other=m.saveUser({name:'未重置用户',grants:u.grants}),otherToken=m.subscription(other.id).token;
 m.setSubscriptionAccess(u.id,policy({limitEnabled:true,limitMode:'total',maxPulls:2}));assert.ok(m.resolveSubscription(token,{consume:true}));const command=m.command('node-a'),access=m.users().find(x=>x.id===u.id).subscriptionAccess;
 assert.deepEqual(m.resetSubscription(u.id),{ok:true});const next=m.subscription(u.id).token;assert.notEqual(next,token);assert.equal(m.resolveSubscription(token),null);assert.ok(m.resolveSubscription(next));assert.deepEqual(m.command('node-a'),command);assert.deepEqual(m.users().find(x=>x.id===u.id).subscriptionAccess,access);assert.equal(m.subscription(other.id).token,otherToken);
 assert.ok(m.resolveSubscription(next,{consume:true}));m.resetSubscription(u.id);assert.equal(m.resolveSubscription(m.subscription(u.id).token),null);assert.equal(m.users().find(x=>x.id===u.id).subscriptionAccess.used,2);
 m.setSubscriptionAccess(u.id,policy({mode:'closed'}));m.resetSubscription(u.id);assert.equal(m.resolveSubscription(m.subscription(u.id).token),null);
});
