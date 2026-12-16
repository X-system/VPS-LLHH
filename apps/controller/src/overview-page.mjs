import {usageDay} from '../../../src/user-ledger.mjs';
import {HttpError} from '../../../src/validation.mjs';

export function overviewPage(store,model,query){
 const {db}=store,at=store.clock(),month=usageDay(at).slice(0,7);
 const page=Number(query.get('page')||1),status=query.get('status')||'',search=query.get('search')||'',focus=query.get('focus')||'';
 const rowsOnly=query.get('rows')==='1',needsActive=!rowsOnly||status==='online'||status==='offline';
 if(!Number.isSafeInteger(page)||page<1||!['','online','offline','disabled','expired','quota'].includes(status)||search.length>512||focus.length>128)throw new HttpError(400,'用户筛选条件错误');
 model.refreshQuotas();
 const totals=rowsOnly?{}:db.prepare(`SELECT COUNT(*) users,COUNT(CASE WHEN enabled AND (expires IS NULL OR expires>?) AND quota IS NOT NULL AND used>=quota THEN 1 END) quota
 FROM cc_users u LEFT JOIN cc_quota_index q ON u.id=q.id WHERE deleted IS NULL`).get(at);
 if(!rowsOnly)Object.assign(totals,db.prepare('SELECT COALESCE(SUM(up),0) up,COALESCE(SUM(down),0) down FROM cc_days WHERE day>=? AND day<=?').get(month+'-01',month+'-31'));
 const active=new Set();
 if(needsActive){
 const confirmed=new Set(),ids=model.onlineIPs.candidates(undefined,confirmed),read=model.onlineIPs.batch();
 totals.speedUp=0;totals.speedDown=0;
 for(const row of db.prepare(`SELECT p.user_id,MAX(p.online) online,SUM(p.up) up,SUM(p.down) down
 FROM cc_presence p JOIN cc_nodes n ON p.node_id=n.id JOIN cc_users u ON p.user_id=u.id
 WHERE n.removed IS NULL AND u.deleted IS NULL AND n.contact>? AND p.at>? AND p.at<=? GROUP BY p.user_id`).iterate(at-20000,at-15000,at)){
  totals.speedUp+=row.up;totals.speedDown+=row.down;
  if(row.online){active.add(row.user_id);ids.add(row.user_id);}
 }
 const exists=db.prepare('SELECT 1 FROM cc_users WHERE id=? AND deleted IS NULL');
 for(const id of ids){
  if(!exists.get(id))continue;
  if(confirmed.has(id)){active.add(id);continue;}
  const value=read(id);
  if(value.observed){if(value.online)active.add(id);else active.delete(id);}
 }
 totals.online=active.size;
 }
 // Search and apply the same precedence as userCondition before pagination.
 const where=` FROM cc_users u LEFT JOIN cc_quota_index q ON q.id=u.id
 WHERE u.deleted IS NULL AND instr(lower(u.name),lower(?))>0 AND (?='' OR ?=CASE
 WHEN NOT enabled THEN 'disabled' WHEN expires<=? THEN 'expired' WHEN quota IS NOT NULL AND used>=quota THEN 'quota'
 WHEN u.id IN (SELECT value FROM json_each(?)) THEN 'online' ELSE 'offline' END)`;
 const args=[search,status,status,at,JSON.stringify([...active])];
 const count=rowsOnly||search||status?db.prepare('SELECT COUNT(*) n'+where).get(...args).n:totals.users;
 const current=Math.min(page,Math.max(1,Math.ceil(count/20)));
 const rows=db.prepare('SELECT u.id,name,enabled,quota,expires,created'+where+' ORDER BY created DESC,u.id LIMIT 20 OFFSET ?').all(...args,(current-1)*20);
 const users=model.users(rows),result={users,pagination:{page:current,count}};
 if(focus)result.focusUser=users.find(u=>u.id===focus)??model.user(focus)??null;
 return rowsOnly?result:{...result,nodes:model.nodes(),deleted:model.deletedUsage(),totals};
}
