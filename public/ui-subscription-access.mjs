export function subscriptionCountdown(until,now=Date.now()){
 const seconds=Math.max(0,Math.ceil((until-now)/1000));
 if(!seconds)return'关闭';
 const days=Math.floor(seconds/86400),hours=Math.floor(seconds%86400/3600),minutes=Math.floor(seconds%3600/60);
 if(days)return`${days}天${hours}小时${minutes}分钟`;
 if(hours)return`${hours}小时${minutes}分钟`;
 return`${minutes}分钟${seconds%60}秒`;
}
export function subscriptionPullState(policy={},now=Date.now()){
 const closed=policy.mode==='closed'||policy.open===false||policy.limitEnabled&&policy.used>=policy.maxPulls||policy.mode==='until'&&!(policy.until>now);
 return closed?{label:'关闭',kind:'closed'}:policy.mode==='until'?{label:subscriptionCountdown(policy.until,now),kind:'countdown'}:{label:'开启',kind:'enabled'};
}
export function subscriptionDeadline({timing,dateValue,days,hours,minutes},now=Date.now()){
 if(timing==='duration'){
  const d=Number(days||0),h=Number(hours||0),m=Number(minutes||0);
  if(!Number.isSafeInteger(d)||!Number.isSafeInteger(h)||!Number.isSafeInteger(m)||d<0||h<0||m<0||d>36500||h>876000||m>52560000||!d&&!h&&!m)throw new Error('请输入大于0的开启时长（天、小时或分钟）');
  return now+((d*24+h)*60+m)*60000;
 }
 const until=new Date(dateValue).getTime();if(!Number.isSafeInteger(until)||until<=now)throw new Error('请选择未来的截止时间');return until;
}
