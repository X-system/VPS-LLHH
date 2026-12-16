import {digest} from '../../../src/security.mjs';
import {HttpError} from '../../../src/validation.mjs';
import {deflateRawSync,inflateRawSync} from 'node:zlib';
import {randomUUID} from 'node:crypto';
import {signed,verified,machinePath} from './protocol.mjs';

const hash=v=>digest(JSON.stringify(v));
const pageSize=384*1024;
// Local-only marker. A JSON response cannot opt out of configuration staging.
export const needsFullConfig=Symbol('needsFullConfig');
const fail=()=>{throw new HttpError(409,'配置分片与已确认版本不一致');};

// Persist the exact encrypted pages with the coordinator's replay record.
// A lost response or a controller restart must not change a pending transfer.
export function packageConfig(store,id,sequence,input,report){
 const full=report?.command;
 if(input.configSync!==1||!full||full.unchanged)return;
 const {users,syncScope,changed,...header}=full;
 if(typeof syncScope!=='string')return;
 const body={users};
 if(changed){
  body.base=input.baseHash;
  const kept=new Set(users.map(u=>u.id));
  body.removed=changed.filter(id=>!kept.has(id));
 }
 // Reuse the body serialization for the digest and page bytes. Preserve
 // the exact JSON.stringify([header,body]) wire digest.
 const serialized=JSON.stringify(body);
 const target=digest('['+JSON.stringify(header)+','+serialized+']');
 const db=store.db;
 db.prepare('INSERT INTO cc_config_base VALUES(?,?,?) ON CONFLICT(node) DO UPDATE SET revision=excluded.revision,scope=excluded.scope').run(id,full.revision,syncScope);
 db.prepare('DELETE FROM cc_config_changes WHERE node=?').run(id);
 const raw=Buffer.from(serialized);
 const transfer={header,target};
 if(raw.length<=pageSize)transfer.body=body;
 else{
  // Older peers receive the original uncompressed page format. Authenticate
  // each page before inflating, then verify the original configuration digest.
  if(raw.length>64*pageSize)throw new HttpError(413,'配置超过分片容量');
  let wire=raw;
  if(input.configCompression==='deflate'){
   const packed=deflateRawSync(raw,{level:1});
   if(packed.length<raw.length){wire=packed;transfer.encoding='deflate';}
  }
  transfer.parts=Math.ceil(wire.length/pageSize);
  const put=db.prepare('INSERT INTO next_config_pages VALUES(?,?,?,?)');
  for(let i=0;i<transfer.parts;i++){
   const part=wire.subarray(i*pageSize,(i+1)*pageSize).toString('base64');
   put.run(id,sequence,i,store.seal(part));
  }
 }
 report.command={transfer};
}

export function configPage(store,envelope,node,key,charge){
 const {nodeId,sequence,index,nonce,at}=envelope.value;
 if(typeof nodeId!=='string'||!Number.isSafeInteger(at)||Math.abs(store.clock()-at)>60000||
    !Number.isSafeInteger(sequence)||!Number.isInteger(index)||index<0||index>=64||
    typeof nonce!=='string'||!/^[-a-f0-9]{36}$/.test(nonce))throw new HttpError(401,'无效分片请求');
 const sender=node(nodeId);
 verified('config-page-request',envelope,sender.public_key);
 charge(nodeId,'page');
 if(sequence!==sender.sequence)fail();
 const row=store.db.prepare('SELECT part FROM next_config_pages WHERE node_id=? AND sequence=? AND idx=?').get(nodeId,sequence,index);
 if(!row)fail();
 return signed('config-page',{nodeId,sequence,index,nonce,part:store.unseal(row.part)},key());
}

// Called only after the enclosing response signature, identity and sequence
// have been checked. No partial permission set ever reaches stage().
export async function assembleConfig(store,response,bound,key,request,sent){
 const t=response.report?.command?.transfer;
 if(!t)return;
 const {nodeId,sequence}=response;
 let body=t.body;
 if(!body){
  if(!Number.isInteger(t.parts)||t.parts<1||t.parts>64)fail();
  const chunks=[];
  for(let index=0;index<t.parts;index++){
   const nonce=randomUUID();
   const query=signed('config-page-request',{operation:'config-page',nodeId,sequence,index,nonce,at:store.clock()},key());
   const part=verified('config-page',await request(machinePath,query),bound.controllerKey);
   if(part.nodeId!==nodeId||part.sequence!==sequence||part.index!==index||part.nonce!==nonce)fail();
   if(typeof part.part!=='string'||part.part.length>pageSize*4/3)fail();
   chunks.push(Buffer.from(part.part,'base64'));
  }
  if(t.encoding!==undefined&&t.encoding!=='deflate')fail();
  const wire=Buffer.concat(chunks);
  const raw=t.encoding==='deflate'?inflateRawSync(wire,{maxOutputLength:64*pageSize}):wire;
  body=JSON.parse(raw.toString());
 }
 if(hash([t.header,body])!==t.target)fail();
 let users=body.users;
 if(body.base){
  const base=store.get('controller-config-base');
  if(!base){
   const report=sent?.report,header=t.header;
   if(!report||report.configSync!==1||report.baseHash!==body.base||typeof body.base!=='string'||
      response.report.ack!==report.sequence||
      !Number.isSafeInteger(report.receivedRevision)||report.receivedRevision<1||
      header.nodeId!==nodeId||header.controllerId!==bound.controllerId||header.offlinePolicy!=='keep-last'||
      !Number.isSafeInteger(header.revision)||header.revision<=report.receivedRevision||
      !Array.isArray(body.users)||!Array.isArray(body.removed))fail();
   // The signed replay acknowledged the counters. Avoid staging an incomplete
   // delta and use a fresh sequence for the next full snapshot request.
   response.report[needsFullConfig]=true;
   return;
  }
  const last=JSON.parse(store.unseal(base));
  if(hash(last)!==body.base||last.nodeId!==nodeId||last.controllerId!==t.header.controllerId)fail();
  const rows=new Map(last.users.map(u=>[u.id,u]));
  for(const id of body.removed)rows.delete(id);
  for(const u of users)rows.set(u.id,u);
  users=[...rows.values()].sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0);
 }
 const command={...t.header,users};

 response.report.command=command;
}
