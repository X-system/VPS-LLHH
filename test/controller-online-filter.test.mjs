import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openStore} from '../src/store.mjs';
import {createControllerModel} from '../apps/controller/src/model.mjs';
import {overviewPage} from '../apps/controller/src/overview-page.mjs';

test('在线筛选与总数按连接状态计算，过期、停用及耗尽账号保留各自筛选，缺报不当离线',async t=>{
 const at=Date.UTC(2026,11,28),directory=mkdtempSync(join(tmpdir(),'cc-filter-'));
 const store=await openStore({directory,password:'fixture-only',clock:()=>at});
 t.after(()=>{store.close();rmSync(directory,{recursive:true,force:true});});
 const model=createControllerModel(store),nodeId=randomUUID(),stream='hy2.direct',grants=[{nodeId,stream}];
 const snapshot={nodeId,serverName:'测试中转',role:'relay',lines:[{id:stream,name:'本地测试',host:'relay.example.test',port:42100,state:'available'}]};
 model.addNode({snapshot,target:{mode:'pull'},reportToken:'r'.repeat(43),pull:true});
 const live=['active','expired','disabled','quota'],users=[];
 for(const [i,name] of [...live,'offline','unknown'].entries()){
  const {id:userId}=model.saveUser({name,grants,enabled:name!=='disabled',expires:name==='expired'?at-1:null,quota:10,usedTraffic:name==='quota'?10:0});
  if(live.includes(name))users.push({userId,online:true,complete:true,ips:[{ip:'203.0.113.'+(i+1),seen:at}]});
  else if(name==='unknown')users.push({userId,complete:false,ips:[]});
 }
 model.onlineIPs.accept(nodeId,{sampledAt:at,onlineIps:{version:1,at,lines:[{stream,complete:true,onlineComplete:true,users}]}});
 const view=(status,params={})=>overviewPage(store,model,new URLSearchParams({page:'1',status,...params}));
 const names=result=>result.users.map(row=>row.name).sort();
 const all=view(''),online=view('online');
 assert.equal(all.users.find(row=>row.name==='unknown').online,null);
 assert.equal(all.totals.online,4);
 assert.equal(online.pagination.count,all.totals.online);
 assert.deepEqual(names(online),[...live].sort());
 for(const status of ['expired','disabled','quota','offline'])assert.deepEqual(names(view(status)),[status]);
 const search=view('online',{rows:'1',search:'QUO'});
 assert.equal(search.onlineCount,4);
 assert.equal(search.pagination.count,1);
 assert.deepEqual(names(search),['quota']);
 assert.equal('totals' in search,false);
 assert.equal('onlineCount' in view('',{rows:'1'}),false);
});
