import{frameDialog}from'./ui-dialog.mjs';
import{showOverlay,hideOverlay}from'./ui-feedback.mjs';
import{esc,icon,tone}from'./ui-kit.mjs';
export const guides={
 tcpAcceleration:{title:'TCP加速模式',summary:'只调整这台服务器的新建TCP连接，不改变Hy2的拥塞控制。',steps:[['关闭','使用CUBIC常规算法。'],['BBR','使用系统内置BBR。'],['BBRX（实验性功能）','使用定制算法。首次开启会自动安装依赖并编译，未验证比BBR更快；不更换内核、不重启VPS。']]},
 start:{title:'第一次使用，从这里开始',summary:'先把服务器连接好，再给自己或朋友创建用户。已有正常线路时，直接去用户管理即可。',steps:[['确认服务器角色','中转机接收你电脑的连接；出口机负责最终访问网站。当前角色显示在左侧服务器名称下。'],['连接出口机','打开“线路管理”，在出口机复制公钥，粘贴到中转机的配对配置中；双方各填写一次配对。只复制公钥，私钥由系统管理。'],['配置域名与证书','域名的 A 记录指向中转机公网 IP，Cloudflare 使用“仅 DNS”（灰云）。按证书向导填写受限 API 令牌，保存后申请正式证书。'],['启动并添加用户','在线路管理中启动需要的线路，再到用户管理添加用户、选择协议和出口，复制订阅地址到 v2rayN。']]},
 users:{title:'给自己或朋友开通使用',summary:'一个用户对应一份独立凭证。禁用、额度和到期时间只控制这个用户。',steps:[['添加用户','点击“添加用户”，名称可以填写“我的电脑”或“朋友小王”。默认推荐 Hy2。'],['选择出网方式','“本机直出”使用当前中转机的公网 IP；“经 ATT 出口”通过加密隧道，使用出口机的 IP。可以同时授权两种。'],['设置额度和有效期','流量额度填写 50 表示总共允许使用 50 GB，上传和下载合计。留空表示不限额；到期时间留空表示长期有效。'],['导入客户端','保存后点击该用户的“导入链接”，复制订阅地址，在 v2rayN 的订阅分组里添加并更新。二维码适合手机扫码导入。'],['需要停止使用时','关闭该用户的开关即可。重置凭证会让旧链接失效，需要重新导入。TCP 用户权限变更会短暂重连对应 TCP 线路。']]},
 traffic:{title:'流量、额度和在线状态怎么看',summary:'“流量”是用了多少，“速度”是现在每秒用多少。两者不是同一个数。',steps:[['用户流量','上传 + 下载合计计入用户额度。进度条到 80% 变黄，达到额度变红并停止允许新连接，执行有约几秒的采样间隔。'],['线路流量','按北京时间自然月统计本机直出和经 ATT 两种出口；TCP、Hy2 按出口合并。统计从面板开始记录时算起，不代表服务器购买以来的全部流量。'],['在线和最后在线','在线表示核心当前观测到活动连接，不等于设备数量。最后在线显示“5分钟前”等相对时间，把鼠标放在时间上可以查看准确时间。未知表示暂未获得有效观测，不能当作离线。'],['出口机的数字','出口机按中转机查看隧道发送、接收和速度，包含隧道封装。不要把它和中转机的用户业务流量重复相加。']]},
 network:{title:'中转机与出口机如何配对',summary:'可以把 WG 隧道理解为两台服务器之间的一条加密专线。通过它的线路断开时会拒绝连接，不改用直出。',steps:[['在出口机添加中转机','打开出口端的线路管理，复制本机公钥。添加中转机，粘贴中转机公钥，并给它一个不同的隧道地址，例如 10.76.0.2。'],['在中转机填写出口信息','粘贴出口机公钥，填写出口公网 IPv4、出口 WG 端口和出口隧道地址。出口端口要与出口机显示的一致。'],['系统预填的内容通常不用改','网卡自动识别；出口隧道地址默认 10.76.0.1，中转默认 10.76.0.2。多台中转机需改为 .2、.3 等不重复的地址。监听端口使用默认值或两端现有配置。'],['检查后再启用','保存配对会停止受影响线路。确认双方填写一致后，点击“启动隧道”，再启用协议。绿色表示正常；黄色握手提示不一定是故障，可先尝试实际连接。']]},
 certificates:{title:'域名与自动证书，按这四步填写',summary:'证书让客户端核实“连接的确实是你的服务器”。填写一次后，面板会在临近到期时自动续签。',steps:[['添加 DNS 记录','在 Cloudflare 选择自己的域名 → DNS → 添加 A 记录。名称例如 ps，IPv4 填当前中转机公网 IP，代理状态选择灰云“仅 DNS”。'],['创建受限令牌','打开 Cloudflare API 令牌页面，选择“编辑区域 DNS”，资源仅包括你自己的这个域名。复制令牌备用，不需要全局 API Key。'],['填写证书信息','证书域名填完整地址，例如 ps.example.com。区域 ID 在 Cloudflare 该域名的概述页；联系邮箱可使用你能收信的专用邮箱，不要求与 Cloudflare 登录邮箱相同。'],['保存并申请','同意条款后保存，再点击申请正式证书。申请中请等待，状态会自动更新。绿色“正式证书已就绪”即可使用，临近到期自动续签。测试签发只验证流程，不能用于正式连接。']]},
 bark:{title:'把运行提醒推送到手机',summary:'只需粘贴 Bark App 复制的整条推送链接，无需拆分服务地址和设备 Key。',steps:[['复制完整链接','在手机 Bark 中复制推送链接，例如 https://api.day.app/你的Key，直接粘贴到面板。不要把它分享给别人。'],['选择提醒事件','一般保留默认选项即可。CPU、带宽等需要连续超过阈值才提醒，不会因为一瞬间的峰值一直通知。'],['保存后测试一次','点击保存，再点击发送测试，确认手机收到。服务受理只表示推送平台接受，不保证手机已经显示。'],['高级设置可稍后再管','默认阈值适合先使用。需要发送包含完整安全入口的自动通知时，需在手机与面板配置相同的 Bark 消息加密密钥；否则只发送入口变化提醒。']]},
 security:{title:'账号、管理入口与访问地址',summary:'管理入口就是网址中随机的一段字符，请收藏完整地址。它与用户的订阅地址相互独立。',steps:[['修改账号密码','进入“面板设置 → 账户与安全”，输入当前密码和新的用户名、密码，保存后重新登录。网页设置的新密码不能为空。'],['入口定期更新','可以选择 1～180 天，不能关闭或设为永久。入口更新不会改变用户订阅。收到提醒后，通过 SSH 应急菜单查看新入口；启用 Bark 加密后可推送完整入口。'],['通过 IP 也能访问','IP和域名可分别访问。请使用“可用地址”中已就绪的链接。'],['更改管理端口','通常不需要改。改端口会改变面板和订阅地址，请按页面的新入口重新进入，并更新客户端订阅。网页会自检，失败会尝试恢复旧连接。']]},
 maintenance:{title:'遇到问题时怎么处理',summary:'先看具体哪条线路异常，再查看诊断。不要反复更改正常运行的配对或证书。',steps:[['先看状态','首页红色提示表示有异常；黄色表示未完成或暂时未知。已停止的备用线路不代表服务故障。'],['自启和自修复','开机自启恢复之前允许运行的线路；自修复在异常时有限重试。手动停止和急停始终优先，不会被自动重新打开。'],['导出诊断','进入“日志与诊断”，导出脱敏诊断文件，可交给维护人员分析。日志中仍可能含服务器地址，分享前注意用途。'],['备份和恢复','完整备份需要独立密码，包含用户凭证和统计；普通配置不包含这些敏感信息。导入后线路保持停止，需要重新确认配对。'],['网页打不开','SSH 中运行 llhh，使用查看地址、重置管理员、修复网页或急停等应急操作。']]}
};
const fields={
 "newPassword":["设置新的面板登录密码。","保存后需要重新登录。","security"],
 "serverName": [
  "服务器的显示名称。",
  "例如：香港中转。",
  "security"
 ],
 "rotationDays": [
  "每隔多少天更换面板入口。",
  "范围1～180天；用户订阅不变。",
  "security"
 ],
 "bandwidthMbps": [
  "服务器的标称带宽。",
  "用于计算占用比例，不会限速。",
  "traffic"
 ],
 "bandwidthMBps": [
  "服务器每秒可用的最大传输量。",
  "单位MB/s；用于监控，不会限速。",
  "traffic"
 ],
 "bandwidthEnabled": [
  "开启这台服务器的带宽监控。",
  "达到设定比例并持续指定时间后，通过Bark提醒。",
  "bark"
 ],
 "alertRuleEnabled": [
  "开启这项资源监控。",
  "连续达到下面的阈值后提醒。",
  "bark"
 ],
 "userEnabled": [
  "允许这个用户使用已分配的线路。",
  "关闭后只停止该用户的服务。",
  "users"
 ],
 "alertThresholdRate": [
  "带宽达到多少MB/s后开始计时。",
  "连续达到指定时长后提醒。",
  "bark"
 ],
 "alertThresholdPercent": [
  "占用达到多少百分比后开始计时。",
  "例如85表示85%。",
  "bark"
 ],
 "alertDurationMinutes": [
  "连续达到阈值多久后提醒。",
  "单位分钟；短暂升高不会立即提醒。",
  "bark"
 ],
 "alertUnit": [
  "选择阈值的计算单位。",
  "MB/s按实际速度判断；百分比按标称带宽判断。",
  "bark"
 ],
 "durationMinutes": [
  "连续达到占用阈值多久后提醒。",
  "单位分钟；例如3表示持续3分钟。",
  "bark"
 ],
 "thresholdPercent": [
  "带宽占用达到多少百分比后开始计时。",
  "例如90表示达到服务器带宽的90%。",
  "bark"
 ],
 "logRetentionDays": [
  "日志保留的天数。",
  "超过期限自动清理。",
  "maintenance"
 ],
 "currentPassword": [
  "当前的面板登录密码。",
  "不是服务器SSH密码。",
  "security"
 ],
 "username": [
  "面板登录用户名。",
  "修改后用新用户名登录。",
  "security"
 ],
 "password": [
  "面板登录密码。",
  "不是服务器SSH密码。",
  "security"
 ],
 "name": [
  "用户的显示名称。",
  "例如：我的电脑、朋友小王。",
  "users"
 ],
 "lineName": [
  "客户端中显示的线路名称。",
  "修改后更新订阅即可看到。",
  "network"
 ],
 "quota": [
  "用户可用的总流量。",
  "上传和下载合计；单位GB。",
  "traffic"
 ],
 "expires": [
  "用户服务的截止时间。",
  "留空长期有效；使用浏览器当地时间。",
  "users"
 ],
 "grant": [
  "允许这个用户使用的线路。",
  "灰色线路暂不可选。",
  "users"
 ],
 "protocol": [
  "选择需要使用的传输协议。",
  "Hy2使用UDP，原始TCP使用TCP。",
  "network"
 ],
 "exit": [
  "线路访问网站时使用的出口。",
  "本机直出使用中转机IP；ATT使用出口机IP。",
  "network"
 ],
 "exitNodeId": [
  "选择这台中转机使用的出口。",
  "本机直出使用中转机自身IP。",
  "network"
 ],
 "physicalInterface": [
  "服务器的公网网卡。",
  "通常使用自动识别的结果。",
  "network"
 ],
 "address": [
  "服务器的隧道内部地址。",
  "与公网IP不同。",
  "network"
 ],
 "listenPort": [
  "服务器接收隧道连接的UDP端口。",
  "两端配置必须一致。",
  "network"
 ],
 "peer-name": [
  "对端服务器的名称。",
  "用于识别这台服务器。",
  "network"
 ],
 "peer-key": [
  "对端服务器的公钥。",
  "完整复制，不要填写私钥。",
  "network"
 ],
 "peer-address": [
  "对端服务器的隧道地址。",
  "不是公网IP。",
  "network"
 ],
 "peer-ip": [
  "出口服务器的公网IPv4。",
  "不要填隧道地址。",
  "network"
 ],
 "peer-port": [
  "出口服务器的隧道端口。",
  "与出口配置保持一致。",
  "network"
 ],
 "publicIPv4": [
  "服务器的公网IPv4。",
  "应与服务商控制台一致。",
  "network"
 ],
 "domain": [
  "用于证书申请的完整域名。",
  "不要加https://或端口。",
  "certificates"
 ],
 "panelDomain": [
  "用于打开面板的域名。",
  "证书生效后，从“可用地址”打开。",
  "security"
 ],
 "lineDomain": [
  "客户端连接线路时使用的域名。",
  "列表只显示指向这台服务器的域名。",
  "certificates"
 ],
 "zoneId": [
  "域名所属的区域ID。",
  "不是账户ID。",
  "certificates"
 ],
 "token": [
  "Cloudflare API令牌。",
  "需要区域读取、DNS读取和编辑权限。",
  "certificates"
 ],
 "email": [
  "接收证书通知的邮箱。",
  "建议填写可收信的邮箱。",
  "certificates"
 ],
 "termsAccepted": [
  "同意证书签发机构的服务条款。",
  "申请证书前需要勾选。",
  "certificates"
 ],
 "terms": [
  "同意证书签发机构的服务条款。",
  "申请证书前需要勾选。",
  "certificates"
 ],
 "staging": [
  "只测试证书验证流程。",
  "测试证书不能用于正式连接。",
  "certificates"
 ],
 "pushUrl": [
  "从Bark复制的完整推送链接。",
  "整条粘贴；测试成功表示推送服务已受理。",
  "bark"
 ],
 "encryptionKey": [
  "与手机Bark一致的消息加密密钥。",
  "用于安全推送完整面板入口。",
  "bark"
 ],
 "port": [
  "打开面板时使用的端口。",
  "修改后请使用新的访问地址。",
  "security"
 ],
 "ipAccess": [
  "允许使用公网IP打开面板。",
  "关闭后只能通过已配置的域名访问。",
  "security"
 ],
 "autoStart": [
  "服务器重启后恢复服务。",
  "手动停止的线路不会自动启动。",
  "maintenance"
 ],
 "autoRepair": [
  "线路异常时自动尝试恢复。",
  "手动停止的线路不会被重新开启。",
  "maintenance"
 ],
 "mode": [
  "选择导入配置的方式。",
  "保留原凭证，或生成独立凭证。",
  "maintenance"
 ],
 "full": [
  "导出包含用户凭证的完整备份。",
  "需要独立密码加密。",
  "maintenance"
 ],
 "repository": [
  "更新来源的仓库。",
  "使用面板提供的更新来源。",
  "maintenance"
 ],
 "panelTitle": [
  "浏览器标签和侧边栏显示的名称。",
  "留空使用默认名称。",
  "security"
 ],
 "loginName": [
  "登录页顶部显示的名称。",
  "不是登录用户名。",
  "security"
 ],
 "logo": [
  "面板显示的图标。",
  "PNG格式，最大256KB。",
  "security"
 ],
 "background": [
  "登录页的背景图片。",
  "PNG格式，最大2MB。",
  "security"
 ],
 "tcpMode": [
  "这台服务器使用的TCP算法。",
  "CUBIC为常规模式；不会改变Hy2的算法。",
  "tcpAcceleration"
 ],
 "subscriptionTitle": [
  "客户端中显示的订阅名称。",
  "修改后更新订阅即可看到。",
  "users"
 ],
 "subscriptionMode": [
  "控制订阅链接是否允许拉取。",
  "关闭拉取不会停止已导入的线路。",
  "users"
 ],
 "subscriptionUntil": [
  "订阅链接允许拉取到这个时间。",
  "到时关闭拉取，已有线路继续使用。",
  "users"
 ],
 "subscriptionMaxPulls": [
  "最多允许成功拉取的次数。",
  "用完后关闭拉取，已有线路继续使用。",
  "users"
 ],
 "subscriptionWindowDays": [
  "每个计次周期的天数。",
  "周期结束后重新计数。",
  "users"
 ],
 "subscriptionLimitMode": [
  "选择次数限制的计算方式。",
  "按天定期重置；周期为一次性总次数。",
  "users"
 ]
};
function fieldInfo(key){
 if(key==='attKey')return['将中转端生成的完整ATT连接密钥粘贴到这里。','以ATT1.开头，请完整复制。','network'];
 if(key.startsWith('tcpMode-'))return({off:['使用常规CUBIC算法。','只影响TCP连接，Hy2不受影响。','tcpAcceleration'],bbr:['使用系统内置BBR算法。','配置后作用于新建TCP连接。','tcpAcceleration'],bbrx:['使用自研BBRX算法，属于实验功能。','首次可能需要编译；不会重启服务器。','tcpAcceleration']})[key.slice(8)];
 if(key==='role')return['选择服务器的用途。','中转接收用户连接；出口负责访问网站。','network'];
 if(key==='event'||/^enabled-/.test(key))return['允许发送这类手机通知。','持续性异常按设定的阈值和时长判断。','bark'];
 if(key==='lastOnline')return['最近一次检测到用户连接的时间。','将鼠标放在时间上可查看准确时刻。','traffic'];
 if(fields[key])return fields[key];
 if(/^(vmess|hy2)-(att|direct)$/.test(key))return['客户端连接这条线路使用的端口。','修改后需要更新客户端订阅。','network'];
 if(/^threshold-|Percent$/.test(key))return['占用达到多少百分比，才开始计算持续时间。','填写 85 表示达到 85%；短暂峰值不会立即提醒。','bark'];
 if(/^window-|Seconds$/.test(key))return['连续达到阈值后的等待时间。','时间单位以输入框旁标注为准。','bark'];
 return null;
}
export function helpButton(key,label='填写说明'){return `<button type="button" class="help-trigger" data-help="${esc(key)}" aria-label="${esc(label)}">?</button>`;}
function guideBody(topic,override){const guide=override||guides[topic]||guides.start;return `<p class="guide-summary">${esc(guide.summary)}</p><ol class="guide-steps">${guide.steps.map(([title,body],i)=>`<li><span class="step-number">${i+1}</span><div><h3>${esc(title)}</h3><p>${esc(body)}</p></div></li>`).join('')}</ol>`;}
export function helpPage(page,ctx){
 page.innerHTML=`<div class="section-intro"><div><h2>使用指南</h2><p>先看一遍流程，遇到不懂的设置，点击旁边的问号。</p></div><div data-refresh-slot data-preserve></div></div><div class="guide-grid">${Object.entries(guides).map(([key,g])=>`<button class="guide-card" data-guide="${key}">${icon(key==='users'?'users':key==='traffic'?'traffic':key==='network'?'network':key==='security'?'shield':'help')}<strong>${esc(g.title)}</strong><span>${esc(g.summary)}</span><em>查看步骤 ${icon('arrow')}</em></button>`).join('')}</div>`;
 page.onclick=event=>{const target=event.target.closest('[data-guide]');if(target)openGuide(target.dataset.guide,ctx);};
}
export function openGuide(topic,ctx){
 const parentDialog=document.querySelector('dialog[open]');
 const guide=ctx.guides?.[topic]||guides[topic]||guides.start,dialog=document.createElement('dialog');dialog.className='guide-dialog';
 const destination=ctx.guideDestinations?.[topic]||({start:'lines',users:'users',traffic:'traffic',network:'lines',certificates:'certificates',bark:'events',security:'settings',maintenance:'logs',tcpAcceleration:'services'})[topic]||'overview';
 dialog.innerHTML=`<div class="dialog-heading"><div><span class="eyebrow">一步一步来</span><h2>${esc(guide.title)}</h2></div><button class="icon-button" data-close-guide aria-label="关闭教程">×</button></div>${guideBody(topic,guide)}${topic==='certificates'?'<div class="guide-links"><a href="https://dash.cloudflare.com/" target="_blank" rel="noreferrer noopener">打开 Cloudflare DNS 控制台 ↗</a><a href="https://dash.cloudflare.com/profile/api-tokens" target="_blank" rel="noreferrer noopener">打开 Cloudflare API 令牌 ↗</a></div>':''}${topic==='bark'?'<div class="guide-links"><a href="https://bark.day.app/" target="_blank" rel="noreferrer noopener">查看 Bark 使用说明 ↗</a></div>':''}<div class="settings-actions"><button data-close-guide>我知道了</button><button class="primary" data-open-destination>前往相关设置 ${icon('arrow')}</button></div>`;
 frameDialog(dialog);document.body.append(dialog);dialog.showModal();const close=()=>{dialog.close();dialog.remove();};dialog.querySelectorAll('[data-close-guide]').forEach(b=>b.onclick=close);dialog.addEventListener('cancel',close,{once:true});if(parentDialog)dialog.querySelector('[data-open-destination]').textContent='返回继续填写';dialog.querySelector('[data-open-destination]').onclick=()=>{close();if(parentDialog?.isConnected)parentDialog.focus({preventScroll:true});else ctx.navigate(destination);};
}
function helpKey(field){
 const name=field.name,label=field.closest('label')?.textContent||'';
 if(field.dataset.helpKey)return field.dataset.helpKey;
 if(name==='password'&&/新密码/.test(label))return'newPassword';
 if(name==='enabled'){
  if(field.closest('.next-bandwidth-form'))return'bandwidthEnabled';
  if(field.closest('[data-rule]'))return'alertRuleEnabled';
  if(field.closest('.user-editor,#user-form,#user-details-form')||/用户/.test(label))return'userEnabled';
  return null;
 }
 if(field.closest('[data-rule]')){
  if(name==='threshold')return field.closest('[data-rule]').querySelector('[name=unit]')?.value==='mbps'?'alertThresholdRate':'alertThresholdPercent';
  if(name==='minutes')return'alertDurationMinutes';if(name==='unit')return'alertUnit';
 }
 if(name==='name'&&/服务器/.test(label))return'serverName';
 if(name==='name'&&/线路/.test(label))return'lineName';
 if(name==='domain'&&field.closest('.cc-access'))return'panelDomain';
 if(name==='domain'&&field.closest('[data-server-settings-page]'))return'lineDomain';
 return name==='mode'&&field.closest('#tcp-acceleration')?'tcpMode-'+field.value:name;
}
export function enhanceForms(scope){
 for(const field of scope.querySelectorAll('input[name],select[name],textarea[name]')){
  if(field.dataset.helpReady||['hidden'].includes(field.type))continue;
  const key=helpKey(field),info=key&&fieldInfo(key);if(!info)continue;
  field.dataset.helpReady='1';if(!field.id)field.id='field-'+Math.random().toString(36).slice(2,11);
  const label=field.closest('label')||field.closest('.field')?.querySelector('label');
  if(label&&!label.querySelector('.help-trigger')){if(!field.closest('label'))label.htmlFor=field.id;let heading=label.classList.contains('protocol-choice')?label.querySelector('strong')||label:label;if(label.classList.contains('field')){heading=label.querySelector('.field-label');if(!heading){heading=document.createElement('span');heading.className='field-label';for(const child of [...label.childNodes]){if(child===field||child.nodeType===1&&child.contains(field))break;heading.append(child);}label.prepend(heading);}}heading.insertAdjacentHTML('beforeend',helpButton(key,'填写说明：'+heading.textContent.trim()));}
  else if(!label&&field.closest('td')){field.setAttribute('aria-label',info[0]);field.insertAdjacentHTML('afterend',helpButton(key));}
  if(!field.placeholder&&field.type!=='checkbox'&&!field.readOnly&&!['number','file','datetime-local'].includes(field.type))field.placeholder=info[1];
 }
 for(const node of scope.querySelectorAll('.badge,.status-note')){
  if(node.dataset.fixedTone)continue;const kind=tone(node.textContent);if(kind!=='info'){node.classList.remove('neutral','good','warn','bad','quiet');node.classList.add(kind);}
 }
}
export function installHelp(ctx){
 let bubble;
 const hide=()=>{hideOverlay(bubble);bubble?.remove();bubble=null;};
 const show=target=>{const info=fieldInfo(target.dataset.help);if(!info)return;hide();bubble=document.createElement('div');bubble.className='help-popover';bubble.role='tooltip';bubble.innerHTML=`<strong>${esc(info[0])}</strong><p>${esc(info[1])}</p>`;showOverlay(bubble,{owner:target});const box=target.getBoundingClientRect(),size=bubble.getBoundingClientRect(),gap=8,pad=12;const left=Math.max(pad,Math.min(box.left-16,innerWidth-size.width-pad)),below=box.bottom+gap,above=box.top-size.height-gap;const top=below+size.height<=innerHeight-pad?below:above>=pad?above:Math.max(pad,Math.min(below,innerHeight-size.height-pad));bubble.style.left=left+'px';bubble.style.top=top+'px';};
 document.addEventListener('mouseover',event=>{const t=event.target.closest?.('[data-help]');if(t)show(t);else if(!event.target.closest?.('.help-popover'))hide();});
 document.addEventListener('focusin',event=>{const t=event.target.closest?.('[data-help]');if(t)show(t);else hide();});
 document.addEventListener('click',event=>{const t=event.target.closest?.('[data-help],[data-guide-open]');if(!t)return;event.preventDefault();event.stopPropagation();hide();openGuide(t.dataset.guideOpen||fieldInfo(t.dataset.help)?.[2]||'start',ctx);});
 window.addEventListener('scroll',hide,true);window.addEventListener('resize',hide);document.addEventListener('close',hide,true);document.addEventListener('cancel',hide,true);
 document.addEventListener('invalid',event=>{let parent=event.target.parentElement;while(parent){if(parent.tagName==='DETAILS')parent.open=true;if(parent.classList.contains('tab-panel')&&parent.hidden)parent.closest('.module-tabs')?.querySelector(`[data-config-tab="${parent.dataset.configSlot}"]`)?.click();parent=parent.parentElement;}},true);
 new MutationObserver(records=>{for(const record of records)for(const node of record.addedNodes)if(node.nodeType===1&&!node.closest('.help-popover')){if(node.matches('form,dialog,.field,.card,section,fieldset'))enhanceForms(node);}}).observe(document.body,{subtree:true,childList:true});
}
