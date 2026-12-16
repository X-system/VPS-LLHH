// The watermark advances only when the signed exchange and its replay pages
// commit. A node that lost its base receives a complete snapshot.
export function installChanges(db){
 db.exec(`
 CREATE TABLE IF NOT EXISTS cc_config_base(node TEXT PRIMARY KEY,revision INTEGER NOT NULL,scope TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS cc_config_changes(node TEXT NOT NULL,user TEXT NOT NULL,PRIMARY KEY(node,user));
 `);
 for(const [table,column,ops] of [
  ['cc_users','id',['UPDATE OF name,credentials,quota,enabled,expires,deleted','DELETE']],
  ['cc_grants','user_id',['INSERT','UPDATE','DELETE']],
  ['cc_ip_policy','user_id',['INSERT','UPDATE','DELETE']]
 ]){
  for(const op of ops){
   const name=op.split(' ')[0],row=name==='DELETE'?'OLD':'NEW';
   const select=table==='cc_grants'?
    'SELECT node FROM cc_config_base WHERE node='+row+'.node_id':
    'SELECT DISTINCT g.node_id AS node FROM cc_grants g JOIN cc_config_base b ON b.node=g.node_id WHERE g.user_id='+row+'.'+column;
   db.exec(`CREATE TRIGGER IF NOT EXISTS track_${table}_${name} AFTER ${op} ON ${table}
    BEGIN
     INSERT INTO cc_config_changes SELECT node,${row}.${column} FROM (${select}) WHERE 1 ON CONFLICT DO NOTHING;
    END`);
  }
 }
}
// The controller and standalone coordinator can initialize in either order.
// Only touch synchronization state, never accounting or the disconnect receipt.
export function clearSyncState(db,id){
 const tables=new Set(db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(r=>r.name));
 const retired=[];
 if(id===undefined&&tables.has('cc_nodes')&&db.prepare('PRAGMA table_info(cc_nodes)').all().some(c=>c.name==='removed'))retired.push('SELECT id FROM cc_nodes WHERE removed IS NOT NULL');
 if(tables.has('next_nodes'))retired.push('SELECT id FROM next_nodes WHERE revoked=1');
 if(id===undefined&&!retired.length)return;
 for(const [table,key] of [['cc_config_base','node'],['cc_config_changes','node'],['next_config_pages','node_id']]){
  if(!tables.has(table))continue;
  const sql='DELETE FROM '+table+' WHERE '+key;
  if(id===undefined)db.exec(sql+' IN ('+retired.join(' UNION ')+')');
  else db.prepare(sql+'=?').run(id);
 }
}
export function changedUsers(db,id,revision,scope){
 const base=db.prepare('SELECT revision,scope FROM cc_config_base WHERE node=?').get(id);
 if(!base||base.revision!==revision||scope!==base.scope)return null;
 const rows=db.prepare('SELECT user FROM cc_config_changes WHERE node=? ORDER BY user LIMIT 501').all(id);
 return rows.length>500?null:rows.map(r=>r.user);
}
