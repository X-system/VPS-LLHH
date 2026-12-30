import {mkdir,symlink,rename,unlink,lstat,readlink,rmdir} from 'node:fs/promises';
import {join} from 'node:path';
import {randomBytes} from 'node:crypto';
import {certificateInfo} from '../../../src/certificates.mjs';

export async function installIssuedCertificate({domain,certificate,privateKey},{directory,atomicWrite,replaceLink=rename}){
 if(typeof certificate!=='string'||certificate.length>32768||typeof privateKey!=='string'||privateKey.length>16384)throw new Error('证书文件格式错误');
 const info=certificateInfo(certificate,privateKey,domain),version='issued-'+randomBytes(10).toString('hex');
 const current=join(directory,'current'),staged=join(directory,version),names=['fullchain.pem','privkey.pem'];
 let previous;
 try{previous=await readlink(current);}catch(error){if(error.code!=='ENOENT')throw error;}
 const missing=[];
 for(const name of names){
  const path=join(directory,name);
  try{const stat=await lstat(path);if(!stat.isSymbolicLink()||await readlink(path)!==join('current',name))throw new Error('证书路径被其他程序占用');}
  catch(error){if(error.code!=='ENOENT')throw error;missing.push(name);}
 }
 async function activate(target){
  const next=join(directory,'current-next-'+randomBytes(8).toString('hex'));
  await symlink(target,next);
  try{await replaceLink(next,current);}
  catch(error){await unlink(next).catch(()=>{});throw error;}
 }
 await mkdir(directory,{recursive:true,mode:0o700});
 await mkdir(staged,{mode:0o700});
 const created=[];
 try{
  await atomicWrite(join(staged,names[0]),certificate);
  await atomicWrite(join(staged,names[1]),privateKey);
  for(const name of missing){await symlink(join('current',name),join(directory,name));created.push(name);}
  await activate(version);
  await atomicWrite(join(directory,'status.json'),JSON.stringify({...info,staging:false,issued:Date.now(),lastAttempt:Date.now(),ok:true}));
  return info;
 }catch(error){
  // Keep the previous working pair and its status together. Never delete
  // staged files if we cannot prove that the active pointer moved away.
  const active=await readlink(current).catch(e=>{if(e.code!=='ENOENT')throw e;});
  if(active===version){
   if(previous)await activate(previous);
   else await unlink(current);
  }
  if(!previous&&(!active||active===version))for(const name of created)await unlink(join(directory,name)).catch(()=>{});
  for(const name of names)await unlink(join(staged,name)).catch(()=>{});
  await rmdir(staged).catch(()=>{});
  throw error;
 }
}
