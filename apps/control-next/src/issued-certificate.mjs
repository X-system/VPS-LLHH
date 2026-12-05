import {mkdir,symlink,rename,unlink,lstat,readlink} from 'node:fs/promises';
import {join} from 'node:path';
import {randomBytes} from 'node:crypto';
import {certificateInfo} from '../../../src/certificates.mjs';

export async function installIssuedCertificate({domain,certificate,privateKey},{directory,atomicWrite}){
 if(typeof certificate!=='string'||certificate.length>32768||typeof privateKey!=='string'||privateKey.length>16384)throw new Error('证书文件格式错误');
 const info=certificateInfo(certificate,privateKey,domain),version='issued-'+randomBytes(10).toString('hex');
 await mkdir(join(directory,version),{recursive:true,mode:0o700});
 await atomicWrite(join(directory,version,'fullchain.pem'),certificate);await atomicWrite(join(directory,version,'privkey.pem'),privateKey);
 const next=join(directory,'current-next-'+randomBytes(8).toString('hex'));
 try{await symlink(version,next);await rename(next,join(directory,'current'));}finally{await unlink(next).catch(e=>{if(e.code!=='ENOENT')throw e;});}
 for(const name of['fullchain.pem','privkey.pem']){
  const path=join(directory,name);
  try{const stat=await lstat(path);if(!stat.isSymbolicLink()||await readlink(path)!=='current/'+name)throw new Error('证书路径被其他程序占用');}
  catch(error){if(error.code!=='ENOENT')throw error;await symlink('current/'+name,path);}
 }
 await atomicWrite(join(directory,'status.json'),JSON.stringify({...info,staging:false,issued:Date.now(),lastAttempt:Date.now(),ok:true}));return info;
}
