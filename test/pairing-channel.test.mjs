import test from 'node:test';
import assert from 'node:assert/strict';
import {createPairingChannel} from '../src/pairing-channel.mjs';
import {certificate} from './tls-fixture.mjs';
test('域名DNS不指向本机时不启用辅助HTTPS，过期证书不再用于生成新密钥',async()=>{
 const material={domain:'relay.example.com',...certificate('relay.example.com')};let enabled=0,now=Date.now();
 const options={origin:'http://11.0.0.1:18443',material:async()=>material,enable:()=>enabled++,inspect:async()=>({publicIPv4:'11.0.0.1'}),clock:()=>now};
 const mismatch=createPairingChannel({...options,resolveDomain:async()=>['11.0.0.2']});assert.equal((await mismatch.endpoint()).insecure,true);assert.equal(enabled,0);
 const valid=createPairingChannel({...options,resolveDomain:async()=>['11.0.0.1']});assert.match((await valid.endpoint()).url,/https:/);assert.equal(enabled,1);
 now+=400*86400000;assert.equal((await valid.endpoint()).insecure,true);
});
