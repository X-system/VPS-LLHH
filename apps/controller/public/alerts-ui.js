import {mountAlertSettings} from './ui-alert-settings.mjs';
const mounted=new WeakMap();
export function controllerAlertsCard(){return '<details class="cc-card cc-controller-alerts" data-preserve><summary>报警事件、阈值与自定义文字</summary><div class="cc-form" data-controller-alerts></div></details>';}
export function mountControllerAlerts(element,ctx){
 const previous=mounted.get(element);if(previous){void previous.refresh?.();return;}
 const entry={refresh:null};mounted.set(element,entry);
 element.addEventListener('toggle',()=>{
  if(!element.open||entry.started)return;entry.started=true;
  mountAlertSettings(element.querySelector('[data-controller-alerts]'),{...ctx,alertDescriptions:{'service.failed':'接入服务器与总控通信中断，或总控资源采集连续失败'}}).then(refresh=>{entry.refresh=refresh;}).catch(error=>{element.querySelector('[data-controller-alerts]').textContent=error.message;entry.started=false;});
 });
}
