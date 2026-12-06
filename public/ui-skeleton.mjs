// Reuse the destination page's markup so card positions match the real page.
export function showPageSkeleton(container, markup = '') {
 if(!container)return;
 const template=document.createElement('template');
 template.innerHTML=markup||`<div class="metrics">${Array.from({length:4},()=>'<article class="card metric"><div class="skeleton-fallback-title"></div><div class="skeleton-fallback-value"></div></article>').join('')}</div><div class="cc-columns"><section class="cc-card"><header><div class="skeleton-fallback-title"></div></header><div class="skeleton-graph"></div></section><section class="cc-card"><header><div class="skeleton-fallback-title"></div></header>${Array.from({length:3},()=>'<div class="skeleton-fallback-row"></div>').join('')}</section></div>`;
 for(const node of template.content.querySelectorAll('*')){
  for(const attr of [...node.attributes])if(attr.name.startsWith('on')||['id','title','aria-label','data-preserve','href'].includes(attr.name))node.removeAttribute(attr.name);
  if(node.matches('button,input,select,textarea'))node.disabled=true;
  if(node.matches('input,textarea')){node.value='';node.removeAttribute('value');node.removeAttribute('placeholder');}
  if(node.matches('select'))node.selectedIndex=-1;
 }
 const walk=document.createTreeWalker(template.content,NodeFilter.SHOW_TEXT),texts=[];while(walk.nextNode())texts.push(walk.currentNode);
 for(const text of texts){if(!text.textContent.trim()||text.parentElement?.closest('svg,input,textarea,select,style,script'))continue;const bar=document.createElement('span');bar.className='skeleton-ink';bar.textContent=text.textContent;text.replaceWith(bar);}
 for(const chart of template.content.querySelectorAll('[data-controller-monitor]'))chart.innerHTML='<div class="skeleton-graph"></div>';
 const skeleton=document.createElement('div');skeleton.className='page-skeleton';skeleton.inert=true;skeleton.setAttribute('aria-hidden','true');skeleton.append(template.content);
 const status=document.createElement('span');status.className='skeleton-announcement';status.setAttribute('role','status');status.textContent='正在加载页面';
 container.dataset.pageLoading='true';container.setAttribute('aria-busy','true');container.replaceChildren(skeleton,status);
}
export function clearPageSkeleton(container){
 if(!container?.hasAttribute('data-page-loading'))return;
 container.replaceChildren();delete container.dataset.pageLoading;container.removeAttribute('aria-busy');
}
