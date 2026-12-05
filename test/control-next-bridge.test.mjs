import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {randomUUID} from 'node:crypto';
import {openStore} from '../src/store.mjs';
import {createControllerModel} from '../apps/controller/src/model.mjs';
import {createControlNextService} from '../apps/control-next/src/service.mjs';
import {createHeadlessNode} from '../apps/control-next/src/node.mjs';
import {accessUsers} from '../src/access.mjs';

test('无网页节点完整授权闭环：配置下发、真实旧核心配置、创建用户、离线保留与恢复撤权',async t=>{
 const directory=mkdtempSync(join(tmpdir(),'llhh-next-bridge-')),owner=await openStore({directory:join(directory,'owner')}),agent=await openStore({directory:join(directory,'node')});
 owner.set('settings',{...owner.get('settings'),role:'controller'});
 const model=createControllerModel(owner),service=createControlNextService({store:owner,model,origin:'https://controller.example.com',tls:{cert:'fixture'}}),invite=await service.api('invites','POST',{name:'测试节点',role:'relay'});
 const profiles=Object.fromEntries(['vmess.att','vmess.direct','hy2.att','hy2.direct'].map((id,i)=>[id,{active:false,state:'inactive',epoch:'epoch-'+i}]));
 const ports={vmess:{att:18001,direct:18002},hy2:{att:443,direct:8443}},uids={'vmess.att':2101,'vmess.direct':2102,'hy2.att':2103,'hy2.direct':2104};
 const status={profiles,desired:{},guardPresent:true,certificate:{},network:{configured:false},autoRepair:false,emergencyStop:false};
 const calls=[];let offline=false;
 const request=async(action,data={})=>{calls.push(action);
  if(action==='status')return structuredClone(status);
  if(action==='inspect')return{publicIPv4:'1.1.1.1',physicalInterface:'eth0',uids,controlUid:2100,panelPort:18443};
  if(action==='certificate-status')return{};
  if(action==='plan-relay')return{publicIPv4:'1.1.1.1',ports};
  if(action==='configure-relay'){assert.equal(data.config.enabledProtocols[0],'vmess');assert.equal(data.config.attEnabled,false);return{ok:true};}
  if(action==='start'){profiles[data.stream].active=true;profiles[data.stream].epoch=randomUUID();status.desired[data.stream]=true;return profiles[data.stream];}
  if(action==='stop'){profiles[data.stream].active=false;status.desired[data.stream]=false;return profiles[data.stream];}
  if(action==='replace-tcp')return profiles[data.stream];
  if(action==='policy')return{autoStart:true,autoRepair:true};
  throw new Error('unexpected operation '+action);
 };
 const node=await createHeadlessNode({store:agent,origin:'https://controller.example.com',joinInvite:invite,request,transport:async(path,envelope)=>{if(offline)throw new Error('offline');return service.machine(path,envelope);},runtimeOptions:{collectXray:async()=>[],collectHy2:async()=>[],kick:async()=>{}}});
 t.after(async()=>{await node.close();await service.close();agent.close();owner.close();rmSync(directory,{recursive:true,force:true});});
 await node.tick();
 assert.equal(service.coordinator.nodes().length,1);
 assert.equal(owner.get('next-info-'+agent.get('identity')).publicIPv4,'1.1.1.1');
 const task=service.coordinator.queue(agent.get('identity'),'relay.configure',{domain:'relay.example.com',protocols:['vmess'],attEnabled:false});
 await node.tick();await node.tick();
 assert.equal(service.coordinator.taskView(task.id).status,'succeeded');
 assert.equal(model.nodes()[0].lines.find(l=>l.id==='vmess.direct').state,'available');
 const user=model.saveUser({name:'测试用户',grants:[{nodeId:agent.get('identity'),stream:'vmess.direct'}]});
 await node.tick();await node.tick();
 assert.equal(accessUsers(agent).find(u=>u.id===user.id).enabled,true);
 assert.equal(model.nodes()[0].syncing,false);
 const subscription=model.resolveSubscription(model.subscription(user.id).token);
 assert.match(Buffer.from(subscription.body,'base64').toString(),/^vmess:\/\//);
 offline=true;await node.tick();
 assert.equal(accessUsers(agent).find(u=>u.id===user.id).enabled,true);
 model.deleteUser(user.id);offline=false;
 for(let i=0;i<3;i++)await node.tick();
 assert.equal(accessUsers(agent).find(u=>u.id===user.id).enabled,false);
 assert.ok(calls.includes('configure-relay'));
 assert.equal(agent.get('bootstrap-access'),null);
});
