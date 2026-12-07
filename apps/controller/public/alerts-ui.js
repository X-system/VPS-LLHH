import{userMessage}from'./ui-messages.mjs';
import {mountAlertSettings} from './ui-alert-settings.mjs';
import {esc} from './ui-kit.mjs';
const mounted=new WeakMap();
export function controllerAlertsCard(){return `<details class="card service-setting cc-controller-alerts" data-preserve><summary class="card-header"><div><h2>Bark手机提醒</h2><span class="service-setting-summary-note" data-bark-summary>正在读取通知设置</span></div><span class="service-setting-edit">配置</span></summary><div class="card-body"><form data-controller-bark><label class="field">推送链接<input type="password" name="pushUrl" autocomplete="off" placeholder="留空保留原链接"></label><div class="actions"><button class="primary" type="submit">保存链接</button><button type="button" data-bark-test>发送测试通知</button></div></form><div data-controller-alerts></div></div></details>`;}
export function mountControllerAlerts(element,ctx){
 if(mounted.has(element))return;const entry={started:false};mounted.set(element,entry);
 async function status(){const data=await ctx.api('bark');if(data.initializationUntil>Date.now()&&!entry.grace){entry.grace=true;entry.started=true;entry.refresh=await mountAlertSettings(element.querySelector('[data-controller-alerts]'),ctx);}element.querySelector('[data-bark-summary]').textContent=data.configured?'已配置手机提醒':'尚未设置，可随时添加';}
 status().catch(error=>element.querySelector('[data-bark-summary]').textContent=userMessage(error.message));
 const form=element.querySelector('[data-controller-bark]');
 form.onsubmit=event=>{event.preventDefault();const button=event.submitter;ctx.action(button,async()=>{const url=form.elements.pushUrl.value.trim();if(!url)throw new Error('请粘贴新的Bark链接，留空会保留原链接');await ctx.api('bark',{method:'PUT',data:{pushUrl:url}});form.elements.pushUrl.value='';await status();ctx.feedback(button,'Bark链接已保存');});};
 form.querySelector('[data-bark-test]').onclick=event=>{const button=event.currentTarget;ctx.action(button,async()=>{await ctx.api('bark/test',{method:'POST',data:{}});ctx.feedback(button,'测试通知已提交，请在手机上确认是否收到');});};
 async function open(){if(!element.open||entry.started)return;entry.started=true;try{entry.refresh=await mountAlertSettings(element.querySelector('[data-controller-alerts]'),{...ctx,alertDescriptions:{'service.failed':'接入服务器与总控通信中断，或总控资源采集连续失败'}});}catch(error){element.querySelector('[data-controller-alerts]').innerHTML=`<p role="alert">${esc(userMessage(error.message))}</p>`;entry.started=false;}}
 element.addEventListener('toggle',()=>{if(element.open&&entry.refresh)void entry.refresh();else void open();});void open();
}
