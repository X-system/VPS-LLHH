import test from 'node:test';import assert from 'node:assert/strict';
import {subscriptionCountdown,subscriptionPullState,subscriptionDeadline} from '../public/ui-subscription-access.mjs';
test('订阅倒计时的天、小时、分秒边界与关闭状态',()=>{
 const now=1800000000000;
 for(const[seconds,label]of[[90061,'1天1小时1分钟'],[86400,'1天0小时0分钟'],[86399,'23小时59分钟'],[3600,'1小时0分钟'],[3599,'59分钟59秒'],[60,'1分钟0秒'],[1,'0分钟1秒'],[0,'关闭']])assert.equal(subscriptionCountdown(now+seconds*1000,now),label);
 assert.deepEqual(subscriptionPullState({},now),{label:'开启',kind:'enabled'});
 assert.equal(subscriptionPullState({mode:'until',until:now-1},now).label,'关闭');
 assert.equal(subscriptionPullState({mode:'always',limitEnabled:true,used:5,maxPulls:5},now).label,'关闭');
 assert.equal(subscriptionPullState({mode:'until',until:now+90000},now).label,'1分钟30秒');
});
test('相对时间与日期互不干扰，按选中的模式计算截止时间，拒绝空白和非整数时长',()=>{
 const now=1800000000000;
 assert.equal(subscriptionDeadline({timing:'duration',days:'2',hours:'3',minutes:'15',dateValue:'invalid'},now),now+51*3600000+15*60000);
 assert.equal(subscriptionDeadline({timing:'duration',days:'',hours:'48'},now),now+48*3600000);
 assert.equal(subscriptionDeadline({timing:'duration',minutes:'5'},now),now+300000);
 const dateValue=new Date(now+3600000).toISOString();assert.equal(subscriptionDeadline({timing:'date',dateValue,days:'invalid',hours:-1},now),now+3600000);
 for(const args of[{timing:'date',dateValue:''},{timing:'duration',days:0,hours:0},{timing:'duration',days:-1,hours:2},{timing:'duration',days:1.5,hours:0},{timing:'duration',minutes:-1},{timing:'duration',minutes:1.5}])assert.throws(()=>subscriptionDeadline(args,now));
});
