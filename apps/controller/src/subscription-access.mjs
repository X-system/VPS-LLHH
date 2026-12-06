import{HttpError}from'../../../src/validation.mjs';
const DAY=86400000,defaults={mode:'always',until:null,limitEnabled:false,limitMode:'days',windowDays:1,maxPulls:10};
export function checkedSubscriptionAccess(input){
 if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(k=>!Object.keys(defaults).includes(k))||!['always','closed','until'].includes(input.mode))throw new HttpError(400,'请选择订阅访问方式');
 const value={...defaults,...input};
 if(value.mode==='until'&&(!Number.isSafeInteger(value.until)||value.until<=0||value.until>8640000000000000))throw new HttpError(400,'请选择有效的订阅开启截止时间');
 if(!['days','total'].includes(value.limitMode))throw new HttpError(400,'请选择拉取次数的计算方式');
 if(typeof value.limitEnabled!=='boolean'||!Number.isInteger(value.windowDays)||value.windowDays<1||value.windowDays>365||!Number.isInteger(value.maxPulls)||value.maxPulls<1||value.maxPulls>100000)throw new HttpError(400,'拉取额度须为1–365天内1–100000次');
 return{mode:value.mode,until:value.mode==='until'?value.until:null,limitEnabled:value.limitEnabled,limitMode:value.limitMode,windowDays:value.windowDays,maxPulls:value.maxPulls};
}
export function createSubscriptionAccess(store){
 store.db.exec(`CREATE TABLE IF NOT EXISTS cc_subscription_access(user_id TEXT PRIMARY KEY REFERENCES cc_users(id) ON DELETE CASCADE,policy TEXT NOT NULL,total_pulls INTEGER NOT NULL DEFAULT 0,cycle_start INTEGER);
 CREATE TABLE IF NOT EXISTS cc_subscription_pulls(id INTEGER PRIMARY KEY,user_id TEXT NOT NULL REFERENCES cc_users(id) ON DELETE CASCADE,at INTEGER NOT NULL);
 CREATE INDEX IF NOT EXISTS cc_subscription_pulls_window ON cc_subscription_pulls(user_id,at);`);
 const columns=store.db.prepare('PRAGMA table_info(cc_subscription_access)').all().map(c=>c.name);
 if(!columns.includes('total_pulls'))store.transaction(()=>{store.db.exec('ALTER TABLE cc_subscription_access ADD COLUMN total_pulls INTEGER NOT NULL DEFAULT 0');store.db.exec('UPDATE cc_subscription_access SET total_pulls=(SELECT COUNT(*) FROM cc_subscription_pulls WHERE user_id=cc_subscription_access.user_id)');});
 if(!columns.includes('cycle_start'))store.transaction(()=>{store.db.exec('ALTER TABLE cc_subscription_access ADD COLUMN cycle_start INTEGER');for(const row of store.db.prepare('SELECT user_id,policy FROM cc_subscription_access').all())if(JSON.parse(row.policy).limitEnabled){const first=store.db.prepare('SELECT MIN(at) at FROM cc_subscription_pulls WHERE user_id=?').get(row.user_id).at;store.db.prepare('UPDATE cc_subscription_access SET cycle_start=? WHERE user_id=?').run(first??store.clock(),row.user_id);}});
 function view(id){
  const row=store.db.prepare('SELECT * FROM cc_subscription_access WHERE user_id=?').get(id),policy={...defaults,...(row?JSON.parse(row.policy):{})},now=store.clock(),span=policy.windowDays*DAY,anchor=row?.cycle_start??now,start=anchor+Math.floor(Math.max(0,now-anchor)/span)*span;
  const cycleUsed=row&&row.cycle_start!==null?store.db.prepare('SELECT COUNT(*) n FROM cc_subscription_pulls WHERE user_id=? AND at>=? AND at<=?').get(id,start,now).n:0,totalUsed=row?.total_pulls||0,used=policy.limitEnabled?(policy.limitMode==='total'?totalUsed:cycleUsed):0;
  const capped=policy.limitEnabled&&used>=policy.maxPulls,expired=policy.mode==='until'&&policy.until<=now,open=policy.mode!=='closed'&&!expired&&!capped;
  return{...policy,open,used,cycleUsed,totalUsed,remaining:policy.limitEnabled?Math.max(0,policy.maxPulls-used):null,nextAvailableAt:capped&&policy.limitMode==='days'?start+span:null,cycleEndsAt:policy.limitEnabled&&policy.limitMode==='days'?start+span:null,status:!open?'订阅关闭':policy.mode==='until'?'限时开启':'常开'};
 }
 function set(id,input){const value=checkedSubscriptionAccess(input);store.db.prepare('INSERT INTO cc_subscription_access(user_id,policy,cycle_start) VALUES(?,?,?) ON CONFLICT(user_id) DO UPDATE SET policy=excluded.policy,cycle_start=COALESCE(cc_subscription_access.cycle_start,excluded.cycle_start)').run(id,JSON.stringify(value),value.limitEnabled?store.clock():null);store.audit('设置用户订阅访问',{id,...value});return view(id);}
 function claim(id,allow){return store.transaction(()=>{
  const policy=view(id);if(!policy.open)return null;if(!allow())return{rateLimited:true};
  if(policy.limitEnabled){store.db.prepare('UPDATE cc_subscription_access SET total_pulls=total_pulls+1 WHERE user_id=?').run(id);store.db.prepare('DELETE FROM cc_subscription_pulls WHERE user_id=? AND at<=?').run(id,store.clock()-365*DAY);store.db.prepare('INSERT INTO cc_subscription_pulls(user_id,at) VALUES(?,?)').run(id,store.clock());}
  return{accepted:true};
 });}
 return{view,set,claim};
}
