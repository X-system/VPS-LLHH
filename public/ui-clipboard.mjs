export async function copyToClipboard(value,{source}={}){
 const text=String(value);
 if(typeof navigator.clipboard?.writeText==='function'&&globalThis.isSecureContext!==false){try{await navigator.clipboard.writeText(text);return true;}catch{}}
 const focused=document.activeElement,selection=window.getSelection(),ranges=[];
 for(let i=0;selection&&i<selection.rangeCount;i++)ranges.push(selection.getRangeAt(i).cloneRange());
 const previous=focused&&typeof focused.selectionStart==='number'?{start:focused.selectionStart,end:focused.selectionEnd,direction:focused.selectionDirection}:null;
 const temporary=document.createElement('textarea');temporary.value=text;temporary.readOnly=true;temporary.tabIndex=-1;temporary.setAttribute('aria-label','临时复制内容');temporary.style.cssText='position:fixed;left:0;top:0;width:1px;height:1px;opacity:0;pointer-events:none';
 const parent=source?.closest('dialog[open]')||[...document.querySelectorAll('dialog[open]')].at(-1)||document.body;parent.append(temporary);let copied=false;
 try{temporary.focus({preventScroll:true});temporary.select();temporary.setSelectionRange(0,text.length);copied=typeof document.execCommand==='function'&&document.execCommand('copy');}catch{}
 finally{temporary.remove();if(focused?.isConnected){focused.focus({preventScroll:true});if(previous)try{focused.setSelectionRange(previous.start,previous.end,previous.direction);}catch{}}if(selection)try{selection.removeAllRanges();for(const range of ranges)selection.addRange(range);}catch{}}
 if(copied)return true;
 if(source?.isConnected)try{source.focus({preventScroll:true});source.select();source.setSelectionRange(0,source.value.length);}catch{}
 return false;
}
