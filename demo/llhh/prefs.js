const row=(ctx,i,label,control,tone='var(--blue)')=>'<div class="pref"><i style="--tone:'+tone+'">'+ctx.icon(i,18)+'</i><span>'+label+'</span>'+control+'</div>';
function toggle(key,on,label){return '<input type="checkbox" role="switch" class="toggle" aria-label="'+label+'" name="'+key+'" '+(on?'checked':'')+'>'}
const card=(name,body)=>'<section class="card preferences"><h2>'+name+'</h2>'+body+'</section>';
function link(ctx,key,value){return '<button data-pref="'+key+'">'+value+ctx.icon('chevron-right',17)+'</button>'}
function segmented(key,choices,value){return '<div class="segments">'+Object.entries(choices).map(([id,name])=>'<button data-setting="'+key+'" value="'+id+'" aria-pressed="'+(value===id)+'">'+name+'</button>').join('')+'</div>'}
export function settingsPage(root,c){
 const {settings:s,esc,modal,toast,save}=c;
 function draw(){
 const changeAt=new Date(s.created+s.rotationDays*86400000).toLocaleString('zh-CN',{hour12:false});
 root.innerHTML='<div class="prefgrid"><div>'+card('通用',row(c,'panel-top','总控名称',link(c,'title',esc(s.title)))+row(c,'palette','外观',segmented('theme',{light:'浅色',dark:'深色',auto:'自动'},s.theme),'#9760eb')+row(c,'volume-2','提示音',toggle('sound',s.sound,'提示音'),'#ff8d27')+row(c,'rss','订阅标题',link(c,'subscriptionTitle',esc(s.subscriptionTitle)),'#3eb47a'))+
 card('访问与安全',row(c,'user-round','账户',link(c,'admin',esc(s.admin||'Admin')))+row(c,'key-round','入口更换周期',link(c,'days',s.rotationDays+' 天'),'#ff9638')+row(c,'calendar-clock','下次更换时间','<span>'+changeAt+'</span>','#fe5c59')+row(c,'shield-check','访问方式',link(c,'access',esc(s.access||'仅本机')),'#20b788'))+
 '</div><div>'+card('域名与证书',row(c,'cloud','域名授权',link(c,'domain',s.domain===false?'未授权':'已授权 · 演示'),'#fe8a29')+row(c,'lock-keyhole','证书管理',link(c,'certs',c.nodes.length+' 台服务器'),'#14b88a'))+
 card('工作空间',row(c,'book-open','使用帮助','<button data-action="help">上手指南'+c.icon('chevron-right')+'</button>')+row(c,'flask-conical','本地演示','<button data-action="reset">还原数据'+c.icon('chevron-right')+'</button>','#8362ef'))+'</div></div>';
 }
 function edit(key){
 if(key==='certs')return modal('证书管理 · 本地演示',c.nodes.map((n,i)=>'<div class="pref"><span>'+esc(n.name)+'</span><button data-renew="'+i+'">'+(n.cert?'已模拟续期':'模拟续期')+'</button></div>').join(''),d=>d.onclick=e=>{const el=e.target.closest('[data-renew]');if(!el)return;if(s.domain===false)return toast('请先启用演示域名授权',true);const n=c.nodes[+el.dataset.renew];n.cert=Date.now();s.events.unshift({title:'证书续期完成',body:n.name+' 已模拟续期。',at:Date.now(),read:false});el.textContent='已模拟续期';save();toast('已模拟证书续期')});
 if(key==='admin')s.admin??='Admin';
 const labels={admin:'管理员显示名称',title:'总控名称',subscriptionTitle:'订阅标题',days:'安全入口更换周期',domain:'域名授权',access:'访问方式'};
 const value=key==='days'?s.rotationDays:s[key];
 const field=key==='domain'?'<select name="item"><option value="on">授权 example.invalid</option><option value="off" '+(s.domain===false?'selected':'')+'>取消授权</option></select>':key==='access'?'<select name="item">'+['仅本机','仅域名','IP 和域名'].map(x=>'<option '+(s.access===x?'selected':'')+'>'+x+'</option>').join('')+'</select>':'<input name="item" required '+(key==='days'?'type="number" min="1" max="180"':'maxlength="36"')+' value="'+esc(value)+'">';
 modal(labels[key],'<form><label class="field">'+labels[key]+(key==='days'?'（1–180 天）':'')+field+'</label>'+(['domain','days','access'].includes(key)?'<p>只修改演示配置，不会变更当前网址或访问外部服务。</p>':'')+'<div class="actions"><button class="btn primary">保存</button></div></form>',(d,close)=>d.querySelector('form').onsubmit=e=>{e.preventDefault();let v=new FormData(e.target).get('item').trim();if(!v)return toast('请输入有效名称',true);if(key==='days'){s.rotationDays=Number(v);s.created=Date.now()}else s[key]=key==='domain'?v==='on':v;save();draw();close();toast('设置已保存')});
 }
 root.onclick=e=>{const b=e.target.closest('button');if(b?.dataset.pref)edit(b.dataset.pref);if(b?.dataset.setting){s.theme=b.value;save();root.querySelectorAll('[data-setting=theme]').forEach(el=>el.setAttribute('aria-pressed',el===b))}};
 root.onchange=e=>{if(e.target.name==='sound'){s.sound=e.target.checked;save();toast(s.sound?'提示音已开启':'提示音已关闭')}};draw()
}
