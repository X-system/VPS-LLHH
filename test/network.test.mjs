import test from'node:test';
import assert from'node:assert/strict';
import{wgKeys,wgPublic,wgConfig,exitRules,routePlan,validateNetwork,ownsRouteRule,tunnelHealth}from'../src/network.mjs';
const fixture=()=>({role:'relay',privateKey:wgKeys().privateKey,physicalInterface:'eth0',wireguardInterface:'vps-wg',address:'10.76.0.2',listenPort:51820,uids:[900,902],peers:[{publicKey:wgKeys().publicKey,address:'10.76.0.1',endpointIPv4:'198.51.100.1',endpointPort:51874}]});
test('隧道状态检查实际接口开关、地址和路由；WireGuard的正常UNKNOWN状态不误报',()=>{
 const config=fixture(),links=[{ifname:'vps-wg',flags:['UP','LOWER_UP'],operstate:'UNKNOWN',addr_info:[{family:'inet',local:config.address,prefixlen:24}]}],routes=[{dst:'default',dev:'vps-wg',flags:[]}];assert.deepEqual(tunnelHealth(config,links,routes),{up:true,protected:true});assert.deepEqual(tunnelHealth(config,[{...links[0],flags:[]}],routes),{up:false,protected:false});assert.equal(tunnelHealth(config,links,[]).protected,false);assert.equal(tunnelHealth(config,[{...links[0],addr_info:[]}],routes).protected,false);assert.equal(tunnelHealth(config,links,[{...routes[0],dev:'eth0'}]).protected,false);assert.equal(tunnelHealth(config,links,[{...routes[0],flags:['linkdown']}]).protected,false);assert.equal(tunnelHealth({...config,role:'exit'},links,[]).protected,true);
});
test('WG配对仅交换公钥；路由只接管两个隧道UID并有失效拒绝规则',()=>{
 const pair=wgKeys();assert.equal(wgPublic(pair.privateKey),pair.publicKey);
 const config=fixture(),text=wgConfig(config);assert.ok(text.includes('AllowedIPs = 0.0.0.0/0'));assert.ok(!text.includes('PostUp'));
 const plan=routePlan(config);assert.equal(plan.filter(item=>item[1].includes('unreachable')).length,2);
 assert.ok(plan.filter(item=>item[1].includes('rule')&&!item[1].includes('fwmark')).every(item=>item[1].includes('uidrange')));
 assert.equal(plan.filter(item=>item[1].includes('main')).length,1);
});
test('出口只允许明确配对地址转发；拒绝隧道访问本机、私网及IPv6转发',()=>{
 const config={...fixture(),role:'exit',address:'10.76.0.1',peers:[{publicKey:wgKeys().publicKey,address:'10.76.0.2'}]};
 const rules=exitRules(config);assert.ok(rules.includes('iifname "vps-wg" counter reject'));assert.ok(rules.includes('ip saddr { 10.76.0.2 }'));
 assert.ok(rules.includes('meta nfproto ipv4 accept'));assert.ok(!rules.includes('flush ruleset'));
 assert.equal(wgConfig(config).includes('0.0.0.0/0'),false);
 assert.throws(()=>validateNetwork({...config,peers:[...config.peers,...config.peers]}));
 assert.throws(()=>validateNetwork({...config,physicalInterface:'eth0;id'}));
});
test('共享路由优先级或协议号不足以认领规则，还必须匹配本机UID、表和标记',()=>{
 const base={priority:11100,uid_start:900,uid_end:900,table:'51820',protocol:'196'};
 assert.equal(ownsRouteRule(base,[900,902]),true);
 assert.equal(ownsRouteRule({...base,uid_start:901},[900,902]),false);
 assert.equal(ownsRouteRule({...base,table:'main'},[900,902]),false);
 assert.equal(ownsRouteRule({priority:11000,fwmark:'0xca6d',table:'main',protocol:'196'},[900,902]),true);
 assert.equal(ownsRouteRule({priority:11000,fwmark:'0xca6d',fwmask:'0xff',table:'main',protocol:'196'},[900,902]),false);
});

test('出口管理访问只放行已配对来源到本机公网的实际TCP管理端口，其他WG输入仍拒绝',()=>{
 const config={...fixture(),role:'exit',address:'10.76.0.1',peers:[{publicKey:wgKeys().publicKey,address:'10.76.0.2'}]};
 const input=exitRules(config,{panelPorts:[18445,18443,18445]}).split(' chain input {')[1].split('\n }')[0];
 assert.match(input,/ip saddr \{ 10\.76\.0\.2 \} fib daddr type local ip daddr !=/);
 assert.match(input,/127\.0\.0\.0\/8/);assert.match(input,/10\.0\.0\.0\/8/);
 assert.match(input,/ct direction original tcp dport \{ 18443, 18445 \} accept/);
 assert.ok(input.indexOf('tcp dport')<input.indexOf('counter reject'));
 assert.equal((input.match(/^  iifname.* accept$/gm)||[]).length,1);
 assert.equal((exitRules(config).split(' chain input {')[1].match(/^  iifname.* accept$/gm)||[]).length,0);
 assert.equal((exitRules({...config,peers:[]},{panelPorts:[18443]}).split(' chain input {')[1].match(/^  iifname.* accept$/gm)||[]).length,0);
 assert.throws(()=>exitRules(config,{panelPorts:[0]}),/端口/);
 assert.match(exitRules(config,{panelPorts:[19445]}),/tcp dport 19445 accept/);
});

test('中转访问自身面板的隧道回包配置只作用于自有WG接口，出口和全局网卡不修改',()=>{
 const config=fixture();
 assert.deepEqual(routePlan(config).filter(([command])=>command==='sysctl'),[
  ['sysctl',['-w','net.ipv4.conf.vps-wg.accept_local=1']],
  ['sysctl',['-w','net.ipv4.conf.vps-wg.rp_filter=2']]
 ]);
 assert.ok(!routePlan({...config,role:'exit',address:'10.76.0.1',peers:[{publicKey:wgKeys().publicKey,address:'10.76.0.2'}]}).some(([command])=>command==='sysctl'));
});
