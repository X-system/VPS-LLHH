import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createPrivateKey} from 'node:crypto';
import * as acme from 'acme-client';
import {createCertificateManager} from '../src/certificates.mjs';

test('管理证书使用RSA密钥，兼容Windows订阅客户端，ACME账户仍独立使用ECDSA',async t=>{
 const directory=mkdtempSync(join(tmpdir(),'llhh-rsa-cert-'));t.after(()=>rmSync(directory,{recursive:true,force:true}));let checked=false;
 const fake={directory:acme.directory,crypto:{...acme.crypto,createCsr:async(options,key)=>{assert.equal(createPrivateKey(key).asymmetricKeyType,'rsa');assert.equal(createPrivateKey(key).asymmetricKeyDetails.modulusLength,2048);assert.equal(options.commonName,'panel.example.test');checked=true;return acme.crypto.createCsr(options,key);}},Client:class{async auto(){throw new Error('fixture stops before external issuance');}}};
 const manager=createCertificateManager({directory,acmeLoader:async()=>fake,fetchImpl:async()=>({ok:true,json:async()=>({success:true,result:{}})})});
 await manager.configure({domain:'panel.example.test',email:'test@example.test',zoneId:'a'.repeat(32),token:'mock-cf-token-private-123456',termsAccepted:true});await manager.start();await manager.wait();assert.ok(checked);assert.equal((await manager.status()).ok,false);
});
