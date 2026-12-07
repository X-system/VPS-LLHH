import{userMessage}from'./ui-messages.mjs';
import {updateControls} from './ui-updates.mjs';
const mounted=new WeakSet();
export function controllerUpdatesCard(meta){return meta.systemChangesEnabled?'<details class="cc-card cc-updates" data-preserve><summary>版本更新</summary><div data-controller-updates></div></details>':'';}
export function mountControllerUpdates(element,ctx){
 if(mounted.has(element))return;mounted.add(element);let started=false;
 element.addEventListener('toggle',()=>{
  if(!element.open||started)return;started=true;
  updateControls(element.querySelector('[data-controller-updates]'),ctx).catch(error=>{element.querySelector('[data-controller-updates]').textContent=userMessage(error.message);started=false;});
 });
}
