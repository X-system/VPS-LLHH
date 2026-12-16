import {statementCache} from '../../../src/statements.mjs';
import {usageDay} from '../../../src/user-ledger.mjs';

// Re-evaluate only users whose quota inputs changed. SQLite rolls back the
// invalidations together with a failed report, edit or import.
export function quotaIndex(store,quota){
 const {db}=store,q=statementCache(db);
 db.exec(`
 CREATE TABLE IF NOT EXISTS cc_quota_pending(id TEXT PRIMARY KEY);
 CREATE TABLE IF NOT EXISTS cc_quota_index(id TEXT PRIMARY KEY,used INTEGER NOT NULL);
 CREATE INDEX IF NOT EXISTS cc_grants_line ON cc_grants(node_id,stream,enabled,user_id);
 CREATE INDEX IF NOT EXISTS cc_suspended_line ON cc_suspended_grants(node_id,stream);
 CREATE INDEX IF NOT EXISTS cc_users_page ON cc_users(created DESC,id) WHERE deleted IS NULL;
 `);
 for(const [table,key,fields] of [
  ['cc_users','id','quota,enabled,deleted'],
  ['cc_traffic_plans','user_id','cycle,period,up_adjust,down_adjust'],
  ['cc_days','user_id','up,down,day']
 ]){
  for(const op of ['INSERT','UPDATE','DELETE']){
   const row=op==='DELETE'?'OLD':'NEW';
   db.exec(`CREATE TRIGGER IF NOT EXISTS ${table}_quota_${op}
    AFTER ${op==='UPDATE'?'UPDATE OF '+fields:op} ON ${table}
    BEGIN INSERT INTO cc_quota_pending VALUES(${row}.${key}) ON CONFLICT DO NOTHING; END`);
  }
 }
 function refresh(){
  const month=usageDay(store.clock()).slice(0,7);
  if(store.get('cc-index-month')!==month){
   db.exec('INSERT OR IGNORE INTO cc_quota_pending SELECT id FROM cc_users');
   store.set('cc-index-month',month);
  }
  const dirty=q('SELECT p.id,u.quota,u.enabled,u.deleted FROM cc_quota_pending p LEFT JOIN cc_users u ON u.id=p.id').all();
  if(!dirty.length)return;
  const changed=new Set();
  for(const u of dirty){
   if(!u.enabled||u.deleted!==null||u.quota===null){
    q('DELETE FROM cc_quota_index WHERE id=?').run(u.id);
    continue;
   }
   const {used}=quota.view(u.id),blocked=used>=u.quota,key='cc-quota-'+u.id;
   q('INSERT INTO cc_quota_index VALUES(?,?) ON CONFLICT(id) DO UPDATE SET used=excluded.used').run(u.id,used);
   const previous=store.get(key);
   if(previous!==blocked){
    store.set(key,blocked);
    for(const n of q('SELECT DISTINCT node_id FROM cc_grants WHERE user_id=?').iterate(u.id)){
     changed.add(n.node_id);
     q('INSERT OR IGNORE INTO cc_config_changes SELECT node,? FROM cc_config_base WHERE node=?').run(u.id,n.node_id);
    }
   }
  }
  for(const id of changed)q('UPDATE cc_nodes SET revision=revision+1 WHERE id=?').run(id);
  db.exec('DELETE FROM cc_quota_pending');
 }
 return ()=>db.isTransaction?refresh():store.transaction(refresh);
}
