import{fileURLToPath}from'node:url';
import {resolve} from 'node:path';import {readFileSync,writeFileSync} from 'node:fs';
import {createApp} from '../../../src/server.mjs';import {token,digest} from '../../../src/security.mjs';
import {agentRequest} from '../../../src/agent-client.mjs';
const directory=resolve(process.env.VPS_DATA_DIR||fileURLToPath(new URL('../../../data/controller',import.meta.url)));
const cert=process.env.VPS_TLS_CERT,key=process.env.VPS_TLS_KEY;
if(!!cert!==!!key)throw new Error('证书和私钥必须同时配置');
const app=await createApp({controller:true,communicationPort:process.env.LLHH_NEXT_CONTROL==='1'?Number(process.env.LLHH_COMM_PORT||18446):undefined,communicationHost:process.env.VPS_HOST||'127.0.0.1',controlNext:process.env.LLHH_NEXT_CONTROL==='1',enablePublicWatch:process.env.VPS_AGENT_ENABLED==='1',directory,onboarding:true,origin:process.env.VPS_ORIGIN,tls:cert?{cert:readFileSync(cert),key:readFileSync(key)}:undefined,production:process.env.NODE_ENV==='production',httpFallback:process.env.VPS_HTTP_FALLBACK==='1',allowIpAccess:process.env.VPS_ALLOW_IP_ACCESS!=='0',allowedOrigins:process.env.VPS_ALLOWED_ORIGINS?.split(',')||[],systemRequest:process.env.VPS_AGENT_ENABLED==='1'?agentRequest:undefined,healthEnabled:false});
if(!app.store.get('onboarded')&&!app.store.get('onboarding')?.completed?.includes('account')&&(!app.store.get('bootstrap-access')||app.store.get('bootstrap-access').expires<=app.store.clock())){const raw=token();app.store.set('onboarding',{version:2,welcome:true,step:'welcome',completed:[],draft:{}});app.store.set('bootstrap-access',{hash:digest(raw),expires:app.store.clock()+3600000});writeFileSync(resolve(directory,'.activation.json'),JSON.stringify({path:'/'+app.store.get('entrance').value+'/#setup='+raw}),{mode:0o600});}
const host=process.env.VPS_HOST||'127.0.0.1',port=Number(process.env.VPS_PORT||18445);
if(!cert&&process.env.VPS_HTTP_FALLBACK!=='1'&&!['127.0.0.1','localhost','::1'].includes(host))throw new Error('明文开发服务仅允许监听本机');
app.server.listen(port,host,()=>console.log('总控服务已启动；首次激活或查看入口，请使用本机llhh菜单。'));
for(const signal of['SIGTERM','SIGINT'])process.once(signal,()=>app.close().then(()=>process.exit(0)));
