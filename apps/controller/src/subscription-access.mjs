import{HttpError}from'../../../src/validation.mjs';
const DAY=86400000,defaults={mode:'always',until:null,limitEnabled:false,windowDays:1,maxPulls:10};
export function checkedSubscriptionAccess(input){
 if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(k=>!Object.keys(defaults).includes(k))||!['always','closed','until'].includes(input.mode))throw new HttpError(400,'请选择订阅访问方式');
 const value={...defaults,...input};
 if(value.mode==='until'&&(!Number.isSafeInteger(value.until)||value.until<=0||value.until>8640000000000000))throw new HttpError(400,'请选择有效的订阅开启截止时间');
 if(typeof value.limitEnabled!=='boolean'||!Number.isInteger(value.windowDays)||value.windowDays<1||value.windowDays>365||!Number.isInteger(value.maxPulls)||value.maxPulls<1||value.maxPulls>100000)throw new HttpError(400,'拉取额度须为1–365天内1–100000次');
 return{mode:value.mode,until:value.mode==='until'?value.until:null,limitEnabled:value.limitEnabled,windowDays:value.windowDays,maxPulls:value.maxPulls};
}
export function createSubscriptionAccess(store){
 store.db.exec(`CREATE TABLE IF NOT EXISTS cc_subscription_access(user_id TEXT PRIMARY KEY REFERENCES cc_users(id) ON DELETE CASCADE,policy TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS cc_subscription_pulls(id INTEGER PRIMARY KEY,user_id TEXT NOT NULL REFERENCES cc_users(id) ON DELETE CASCADE,at INTEGER NOT NULL);
 CREATE INDEX IF NOT EXISTS cc_subscription_pulls_window ON cc_subscription_pulls(user_id,at);`);
 function view(id){
  const row=store.db.prepare('SELECT policy FROM cc_subscription_access WHERE user_id=?').get(id),policy=row?JSON.parse(row.policy):{...defaults},now=store.clock();
  const used=policy.limitEnabled?store.db.prepare('SELECT COUNT(*) n FROM cc_subscription_pulls WHERE user_id=? AND at>? AND at<=?').get(id,now-policy.windowDays*DAY,now).n:0;
  const capped=policy.limitEnabled&&used>=policy.maxPulls,expired=policy.mode==='until'&&policy.until<=now,open=policy.mode!=='closed'&&!expired&&!capped;
  const oldest=capped?store.db.prepare('SELECT at FROM cc_subscription_pulls WHERE user_id=? AND at>? AND at<=? ORDER BY at DESC,id DESC LIMIT 1 OFFSET ?').get(id,now-policy.windowDays*DAY,now,policy.maxPulls-1)?.at:null;
  return{...policy,open,used,remaining:policy.limitEnabled?Math.max(0,policy.maxPulls-used):null,nextAvailableAt:oldest==null?null:oldest+policy.windowDays*DAY,status:policy.mode==='closed'?'已关闭':expired?'已到期':capped?'额度已用完':policy.mode==='until'?'限时开启':'常开'};
 }
 function set(id,input){const value=checkedSubscriptionAccess(input);store.db.prepare('INSERT INTO cc_subscription_access VALUES(?,?) ON CONFLICT(user_id) DO UPDATE SET policy=excluded.policy').run(id,JSON.stringify(value));store.audit('设置用户订阅访问',{id,...value});return view(id);}
 function claim(id,allow){return store.transaction(()=>{
  const policy=view(id);if(!policy.open)return null;if(!allow())return{rateLimited:true};
  if(policy.limitEnabled){store.db.prepare('DELETE FROM cc_subscription_pulls WHERE user_id=? AND at<=?').run(id,store.clock()-365*DAY);store.db.prepare('INSERT INTO cc_subscription_pulls(user_id,at) VALUES(?,?)').run(id,store.clock());}
  return{accepted:true};
 });}
 return{view,set,claim};
}
