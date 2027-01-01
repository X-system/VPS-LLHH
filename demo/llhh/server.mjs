// Loopback-only preview. The live controller and node workers are never started here.
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import QRCode from 'qrcode';
import {openStore} from '../../src/store.mjs';
import {subscriptionResponse} from '../../src/subscription-response.mjs';
import {newEntrance} from '../../src/security.mjs';
const db=await openStore({directory:fileURLToPath(new URL(process.env.DEMO_CHECK?'../../data/llhh-preview-qa/':'../../data/llhh-design-demo/',import.meta.url)),password:randomUUID()});
const path='/'+(db.get('demoEntry')||newEntrance())+'/';db.set('demoEntry',path.slice(1,-1));
const port=Number(process.env.LLHH_DEMO_PORT||18131),host='127.0.0.1:'+port,origin='http://'+host;
const content={html:'text/html; charset=utf-8',js:'text/javascript; charset=utf-8',css:'text/css; charset=utf-8',png:'image/png',svg:'image/svg+xml',wav:'audio/wav'};
function seed(){
 const nodes=[['ps','洛杉矶 · PS','us','美国 · 洛杉矶',146,12,40,31.2,104.5],['yt','东京 · YT','jp','日本 · 东京',42,18,47,15.8,81.6],['ppf','新加坡 · PPF','sg','新加坡',58,24,37,13.5,67.3],['o1','香港 · Oracle 1','hk','中国 · 香港',26,15,44,9.7,69.4],['o2','法兰克福 · Oracle 2','de','德国 · 法兰克福',185,11,32,4.5,28.8],['att','西雅图 · ATT','us','美国 · 西雅图',129,17,35,7.7,11.2]].map(([id,name,flag,region,latency,cpu,ram,up,down],i)=>({
 id,name,flag,region,latency,cpu,ram,up,down,online:true,role:i===5?'出口':'中转',domain:id+'.example.invalid',tcp:'BBR',
 lines:(i===5?[]:i<3?['HY2','Trojan']:['VMess']).flatMap((protocol,j)=>['直出','家宽'].map((exit,k)=>({id:id+'-'+j+'-'+k,name:[name.split(' · ')[0],protocol,exit].join(' · '),port:10080+j*10+k,protocol,exit,exitId:k?'att':'',enabled:true})))
 }));
 const lines=nodes.flatMap(n=>n.lines).map(l=>l.id),users=Array.from({length:48},(_,i)=>({
 id:randomUUID(),token:randomUUID(),name:['小林','Ethan','知夏','Mia','阿泽','陈屿','Luna','林深','Victor','Mason','一川','Suki','夏天','Aurora','晨曦','安然','可乐','Leo','Miles','Noah','Ryan','小北','亦辰','Anna'][i]||'访客 '+(i+1),
 used:+(14.38+(i*31.27)%73).toFixed(2),quota:[100,200,100,500,100,0][i%6],expiry:i%4?'':new Date(Date.now()+86400000*(i+25)).toISOString().slice(0,10),enabled:i!==33,online:i<18,ip:i<18?1+i%3:0,limit:5,block:true,cycle:i%2?'一次性':'月周期',lines:lines.filter((_,j)=>j%2===0||j%4===i%4),lastSeen:Date.now()-i*i*37000
 }));
 return {nodes,users,settings:{title:'LLHH 总控',subscriptionTitle:'LLHH',theme:'light',sound:true,rotationDays:30,created:Date.now(),events:[
 ['节点通信已恢复','东京 · YT 重新连接总控，线路状态已同步。',8],['订阅已更新','小林更新了订阅，当前分配 12 条线路。',24],['证书续期完成','新加坡 · PPF 的证书已完成续期。',52],['用户已添加','已为 Ethan 分配 200 GB 流量。',145]
 ].map(([title,body,m],i)=>({title,body,at:Date.now()-m*60000,read:i>0}))}};
}
let data=db.get('sandbox')||seed(),version=db.get('previewVersion')||1;
function persist(){db.transaction(()=>{db.set('sandbox',data);db.set('previewVersion',version)})}
persist();
function download(req,res,u){
 const access=u.access||{},today=new Date(Date.now()+28800000).toISOString().slice(0,10),key='pull-'+u.token,count=db.get(key)||0;
 if(access.mode==='off'||access.mode==='until'&&access.until<today||access.max>0&&count>=access.max){res.writeHead(403);return res.end('订阅访问受限')}
 const links=data.nodes.flatMap(n=>n.lines.filter(l=>l.enabled&&u.lines.includes(l.id)).map(l=>{
 const host=n.id+'.example.invalid',label=encodeURIComponent('[本地演示] '+l.name),addr=host+':'+l.port;
 return l.protocol==='VMess'?'vmess://'+Buffer.from(JSON.stringify({v:'2',ps:decodeURIComponent(label),add:host,port:String(l.port),id:u.id,net:'tcp',aid:'0'})).toString('base64'):(l.protocol==='HY2'?'hysteria2':'trojan')+'://demo@'+addr+'/?sni='+host+'#'+label;
 }));
 const {headers,body}=subscriptionResponse({title:data.settings.subscriptionTitle+' · 本地演示',body:Buffer.from(links.join('\n')).toString('base64'),userinfo:'upload=0; download='+Math.round(u.used*2**30)+'; total='+Math.round(u.quota*2**30)+'; expire='+(u.expiry?Date.parse(u.expiry+'T23:59:59+08:00')/1000:0)},req.headers['user-agent']);
 db.set(key,count+1);res.writeHead(200,headers);res.end(body);
}
createServer(async(req,res)=>{
 const drop=()=>req.socket.destroy();
 if(req.headers.host!==host||req.headers.origin&&req.headers.origin!==origin||req.headers['sec-fetch-site']==='cross-site')return drop();
 res.setHeader('Cache-Control','no-store');res.setHeader('Referrer-Policy','no-referrer');
 res.setHeader('Content-Security-Policy',"default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
 try{
 const url=new URL(req.url,origin);
 if(url.pathname.startsWith('/sub/')&&req.method==='GET'){
  const u=data.users.find(u=>u.token&&'/sub/'+u.token===url.pathname);return u?download(req,res,u):drop();
 }
 if(!url.pathname.startsWith(path))return drop();
 const file=url.pathname.slice(path.length)||'index.html';
 const json=(v,code=200)=>{res.writeHead(code,{'Content-Type':'application/json'});res.end(JSON.stringify(v))};
 if(file==='api/state'&&req.method==='GET')return json({data,version});
 if(file==='api/qr'&&req.method==='GET'){
 const u=data.users.find(u=>u.token===url.searchParams.get('token'));if(!u)return drop();
 return json(await QRCode.toDataURL(origin+'/sub/'+u.token,{width:280,margin:2}));
 }
 if(['api/state','api/reset'].includes(file)&&req.method==='POST'&&req.headers.origin===origin&&req.headers['content-type']==='application/json'){
  let body='';req.setEncoding('utf8');for await(const chunk of req){body+=chunk;if(body.length>1800000)return drop()}
  const input=JSON.parse(body);if(input.version!==version)return json({error:'其他窗口已修改数据，请刷新页面'},409);
  const next=file==='api/reset'?seed():input.data;
  if(!Array.isArray(next.users)||!Array.isArray(next.nodes)||!Array.isArray(next.settings?.events)||next.users.some(u=>!Array.isArray(u.lines)||!u.token)||next.nodes.some(n=>!Array.isArray(n.lines)))return json({error:'数据格式不正确'},400);
  const prev=data;data=next;version++;try{persist()}catch(e){data=prev;version--;throw e}
  return json({version});
 }
 if(req.method!=='GET'||!/^((?:flags\/)?[\w-]+)\.(js|css|svg|png|wav|html)$/.test(file))return drop();
 if(file==='index.html'){
  const preference=['dark','auto'].includes(data.settings.theme)?data.settings.theme:'light';
  const page=await readFile(new URL(file,import.meta.url),'utf8');
  const dark=preference==='dark',auto=preference==='auto';
  const meta=auto?'<meta name="color-scheme" content="light dark"><meta name="theme-color" media="(prefers-color-scheme: dark)" content="#0c1220"><meta name="theme-color" media="(prefers-color-scheme: light)" content="#eff4fb">':'<meta name="color-scheme" content="'+preference+'"><meta name="theme-color" content="'+(dark?'#0c1220':'#eff4fb')+'">';
  res.writeHead(200,{'Content-Type':content.html});
  return res.end(page.replace('<html lang="zh-CN">','<html lang="zh-CN" data-theme="'+preference+'">').replace('<meta name="color-scheme" content="light dark"><meta name="theme-color" content="#eff4fb">',meta))
 }
 const bytes=await readFile(new URL(file,import.meta.url));res.writeHead(200,{'Content-Type':content[file.split('.').pop()]});res.end(bytes);
 }catch{if(!res.headersSent)res.writeHead(400);res.end()}
}).listen(port,'127.0.0.1',()=>console.log(origin+path));
