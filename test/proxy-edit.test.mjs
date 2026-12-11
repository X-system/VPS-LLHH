import test from'node:test';
import assert from'node:assert/strict';
import{mkdtempSync,rmSync}from'node:fs';
import{tmpdir}from'node:os';
import{join}from'node:path';
import{randomUUID}from'node:crypto';
import net from'node:net';
import{once}from'node:events';
import{connectSocks}from'../apps/control-next/src/proxy-transport.mjs';
import{openStore}from'../src/store.mjs';
import{createControllerService}from'../apps/controller/src/service.mjs';
import{createProxySettings}from'../apps/control-next/src/proxy-settings.mjs';
import{createProxyWorker}from'../apps/control-next/src/proxy-worker.mjs';

async function fixture(t,{backendFactory=()=>({connect:async()=>{throw Error('fixture');},close:async()=>{}})}={}){
 let now=Date.now(),sequence=0,passed=true,gate=null;
 const directory=mkdtempSync(join(tmpdir(),'proxy-edit-')),store=await openStore({directory,password:'fixture-only',clock:()=>now});
 const makeService=()=>createControllerService({store,proxyEnabled:true}),service=makeService(),model=service.model,nodeId=randomUUID(),reportToken='r'.repeat(43),snapshot={nodeId,role:'relay',serverName:'中转',lines:['hy2.att','vmess.direct'].map((id,i)=>({id,name:id,host:'node.example.com',port:40001+i,state:'available'}))};
 model.addNode({snapshot,target:{mode:'pull'},reportToken,pull:true});const user=model.saveUser({name:'测试用户',quota:1000000,grants:[{nodeId,stream:'hy2.att'}]});
 const report=()=>model.report(nodeId,reportToken,{sequence:++sequence,appliedRevision:model.command(nodeId).revision,snapshot,counters:[],presence:[]});report();
 const settings=createProxySettings({store,model,origin:'https://proxy.example.com'}),worker=createProxyWorker({store,model,directory,listenHost:'127.0.0.1',syncFirewall:async()=>{},backendFactory,checker:async()=>{if(gate)await gate;return{passed};}});
 const call=(operation,input={},svc=service)=>svc.api('users/'+user.id+'/proxy/edit'+(operation?'/'+operation:''),'POST',input);
 const settle=async(session)=>{for(let i=0;i<12;i++){report();await worker.tick();await new Promise(r=>setTimeout(r,10));await service.repair();const view=await call('status',{session});if(['rolled_back','rollback_failed'].includes(view.edit.state))return view;}throw Error('rollback not settled');};
 const apply=async(session,type='http',stream='hy2.att')=>{const view=await call('apply',{session,proxy:{enabled:true,type,nodeId,stream},grants:[{nodeId,stream}]});report();await worker.tick();await new Promise(r=>setTimeout(r,15));return view;};
 t.after(async()=>{await worker.close();store.close();rmSync(directory,{recursive:true,force:true});});return{store,model,user,nodeId,settings,worker,call,apply,settle,report,service,makeService,advance:ms=>now+=ms,setPassed:v=>passed=v,setGate:v=>gate=v};
}
test('首次代理变更取消：立即接受取消，后台关闭入口，保留原预览身份',async t=>{
 const f=await fixture(t),view=await f.call(),session=view.edit.session;
 await f.apply(session);assert.equal(f.settings.view(f.user.id).enabled,true);
 assert.equal((await f.call('cancel',{session})).state,'rolling_back');const restored=await f.settle(session);
 assert.equal(restored.edit.state,'rolled_back');assert.equal(restored.enabled,false);assert.equal(restored.port,view.port);assert.deepEqual(restored.credentials,view.credentials);assert.equal(f.store.db.prepare('SELECT COUNT(*) n FROM cc_proxy').get().n,0);
});
test('多次变更和更换端口后取消：恢复最初的协议、线路、端口和认证信息',async t=>{
 const f=await fixture(t);f.settings.save(f.user.id,await f.settings.prepare(f.user.id,{enabled:true,type:'socks5',nodeId:f.nodeId,stream:'hy2.att'}));await f.worker.tick();await new Promise(r=>setTimeout(r,10));const old=f.settings.view(f.user.id),session=(await f.call()).edit.session;
 await f.apply(session,'http');await f.call('port',{session});await f.worker.tick();assert.notEqual(f.settings.view(f.user.id).port,old.port);
 await f.apply(session,'socks5','vmess.direct');assert.equal(f.model.users()[0].grants.length,2,'仅为测试临时补充所选线路');
 const restarted=f.makeService();await f.call('cancel',{session},restarted);const restored=await f.settle(session);
 assert.equal(restored.edit.state,'rolled_back');for(const key of['enabled','type','nodeId','stream','port','credentials','url'])assert.deepEqual(restored[key],old[key],key);assert.deepEqual(f.model.users()[0].grants,f.user.grants);assert.equal(f.settings.resolve(f.user.id).line.id,'hy2.att');
});
test('保存原子提交基本设置和代理；保存失败保留编辑会话，重试成功后不再回滚',async t=>{
 const f=await fixture(t),session=(await f.call()).edit.session;await f.apply(session);
 assert.equal(f.model.users()[0].name,'测试用户');const other=f.model.saveUser({name:'重复名称',grants:[]});
 await assert.rejects(f.call('commit',{session,user:{...f.user,name:other.name}}),/格式不正确/);
 const data={name:other.name,enabled:true,quota:2000000,expires:null,grants:f.user.grants};await assert.rejects(f.call('commit',{session,user:data}),/已存在/);assert.equal((await f.call('status',{session})).edit.state,'open');
 data.name='保存后的名称';await f.call('commit',{session,user:data});assert.equal(f.model.users().find(u=>u.id===f.user.id).name,data.name);assert.equal((await f.call('cancel',{session})).state,'committed');assert.equal(f.settings.view(f.user.id).type,'http');await f.call('commit',{session,user:data});
});
test('应用期间取消使旧检测失效；会话失效不允许迟到的请求重新启用代理',async t=>{
 const f=await fixture(t),session=(await f.call()).edit.session;let release;f.setGate(new Promise(r=>release=r));await f.apply(session);await f.call('cancel',{session});release();f.setGate(null);await f.settle(session);assert.equal(f.settings.view(f.user.id).enabled,false);
 await assert.rejects(f.apply(session),/编辑已结束/);assert.equal(f.settings.view(f.user.id).enabled,false);
});
test('只确认已变更的代理不重复下发线路授权，不中断已就绪代理',async t=>{
 const f=await fixture(t),session=(await f.call()).edit.session;await f.apply(session);const revision=f.model.nodes()[0].revision,proxyRevision=f.settings.resolve(f.user.id).revision;
 await f.call('commit',{session,user:{name:f.user.name,enabled:true,quota:f.user.quota,expires:null,grants:f.user.grants}});assert.equal(f.model.nodes()[0].revision,revision);assert.equal(f.settings.resolve(f.user.id).revision,proxyRevision);
});
test('取消后重新创建的配置版本持续递增，旧检测结果不能确认新配置',async t=>{
 const f=await fixture(t),first=(await f.call()).edit.session;await f.apply(first);const previous=f.settings.view(f.user.id).revision;await f.call('cancel',{session:first});await f.settle(first);
 const next=(await f.call()).edit.session,view=await f.call('apply',{session:next,proxy:{enabled:true,type:'http',nodeId:f.nodeId,stream:'hy2.att'},grants:f.user.grants});assert.ok(view.revision>previous+1);f.settings.finishApply(f.user.id,previous,true);assert.equal(f.settings.view(f.user.id).configChange.state,'queued');
});
test('回滚失败关闭临时入口并报告失败；过期会话重启后自动撤销',async t=>{
 const f=await fixture(t);f.settings.save(f.user.id,await f.settings.prepare(f.user.id,{enabled:true,type:'socks5',nodeId:f.nodeId,stream:'hy2.att'}));const session=(await f.call()).edit.session;await f.apply(session);f.setPassed(false);await f.call('cancel',{session});const failed=await f.settle(session);assert.equal(failed.edit.state,'rollback_failed');assert.equal(f.settings.resolve(f.user.id),null);
 f.setPassed(true);const next=(await f.call()).edit.session;await f.apply(next);f.advance(31*60000);await f.makeService().repair();await f.settle(next);assert.equal(f.settings.view(f.user.id).enabled,false);
});
test('并发编辑及旧接口不能覆盖待确认配置，取消不修改流量与拉取计数',async t=>{
 const f=await fixture(t),session=(await f.call()).edit.session;await assert.rejects(f.call(),/尚未保存/);await assert.rejects(f.service.api('users/'+f.user.id,'PUT',{name:'覆盖',grants:[]}),/尚未保存/);await assert.rejects(f.service.api('users/'+f.user.id+'/proxy','PUT',{enabled:false,type:'socks5'}),/尚未保存/);await assert.rejects(f.call('cancel',{session:'wrong'}),/编辑已失效/);
 await f.apply(session);f.store.db.prepare('INSERT INTO cc_days VALUES(?,?,?,?,?)').run(f.user.id,'2026-12-11',123,456,999);await f.call('cancel',{session});await f.settle(session);assert.equal(f.store.db.prepare('SELECT up,down FROM cc_days WHERE user_id=?').get(f.user.id).up,123);
});
test('真实监听回滚：临时端口拒绝连接，原端口认证和双向转发正常',async t=>{
 const sockets=new Set(),echo=net.createServer(s=>{sockets.add(s);s.on('close',()=>sockets.delete(s));s.pipe(s);});echo.listen(0,'127.0.0.1');await once(echo,'listening');t.after(()=>{for(const s of sockets)s.destroy();echo.close();});
 const f=await fixture(t,{backendFactory:()=>({connect:async()=>{const s=net.connect(echo.address().port,'127.0.0.1');await once(s,'connect');return s;},close:async()=>{}})});
 f.settings.save(f.user.id,await f.settings.prepare(f.user.id,{enabled:true,type:'socks5',nodeId:f.nodeId,stream:'hy2.att'}));await f.worker.tick();const old=f.settings.view(f.user.id),session=(await f.call()).edit.session;
 await f.apply(session,'socks5');await f.call('port',{session});await f.worker.tick();const temporary=f.settings.view(f.user.id);assert.notEqual(temporary.port,old.port);
 const client=await connectSocks({port:temporary.port,credentials:temporary.credentials},{host:'fixture.example.com',port:443});client.resume();const closed=once(client,'close');await f.call('cancel',{session});await f.settle(session);await closed;
 await assert.rejects(new Promise((ok,no)=>{const s=net.connect(temporary.port,'127.0.0.1');s.once('connect',()=>{s.destroy();ok();});s.once('error',no);}),{code:'ECONNREFUSED'});
 const restored=await connectSocks({port:old.port,credentials:old.credentials},{host:'fixture.example.com',port:443});try{const received=once(restored,'data');restored.resume();restored.write('rollback forwarding verified');assert.equal((await received)[0].toString(),'rollback forwarding verified');}finally{restored.destroy();}
});
