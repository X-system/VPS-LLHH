export const trafficCycles=[['once','一次性'],['monthly','月周期'],['quarterly','季度周期'],['halfyearly','半年周期'],['yearly','年度周期']];
export function trafficPeriod(cycle,at=Date.now()){
 if(!trafficCycles.some(([id])=>id===cycle))throw new Error('请选择有效的流量周期');
 if(cycle==='once')return{id:'once',startDay:null,endDay:null,nextResetAt:null};
 const d=new Date(at+8*3600000),year=d.getUTCFullYear(),step={monthly:1,quarterly:3,halfyearly:6,yearly:12}[cycle],month=Math.floor(d.getUTCMonth()/step)*step,start=new Date(Date.UTC(year,month,1)),end=new Date(Date.UTC(year,month+step,1)),day=v=>v.toISOString().slice(0,10);
 return{id:cycle+':'+day(start).slice(0,7),startDay:day(start),endDay:day(end),nextResetAt:end.getTime()-8*3600000};
}
export function trafficResetLabel(cycle,at=Date.now()){
 const p=trafficPeriod(cycle,at);return p.nextResetAt===null?'不自动重置':new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false}).format(p.nextResetAt).replaceAll('-','.');
}
