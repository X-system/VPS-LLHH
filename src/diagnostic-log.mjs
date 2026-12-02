import {randomUUID} from 'node:crypto';
import {existsSync,readFileSync,writeFileSync,chmodSync,chownSync,lstatSync,renameSync,unlinkSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {componentValue} from './component.mjs';

export const diagnosticSchema = `CREATE TABLE IF NOT EXISTS diagnostic_log (
 id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL,
 category TEXT NOT NULL, code TEXT NOT NULL, request_id TEXT, detail TEXT NOT NULL
); CREATE INDEX IF NOT EXISTS diagnostic_log_at ON diagnostic_log(at);`;
const codes = new Set(['http.error','http.slow','http.aborted','page.timeout','page.script','page.resource','api.timeout','api.network','api.http','agent.failed','guard.failed','guard.ready','diagnostic.unavailable']);
const categories = new Set(['request','browser','system']);
const identifier = value => typeof value === 'string' && /^[a-f0-9-]{36}$/.test(value) ? value : null;

// Only fixed diagnostic fields are persisted. Never pass exception text or URLs.
function diagnosticRecord(entry, now) {
  if (!categories.has(entry.category) || !codes.has(entry.code)) return;
  const detail = {};
  for (const key of ['method','resource','operation','errorCode']) {
    if (typeof entry[key] === 'string' && /^[A-Za-z0-9_.:/-]{1,90}$/.test(entry[key])) detail[key] = entry[key];
  }
  for (const key of ['status','durationMs','line','column']) {
    if (Number.isFinite(entry[key])) detail[key] = Math.max(0, Math.min(86400000, Math.round(entry[key])));
  }
  if (['TypeError','ReferenceError','SyntaxError','RangeError','Error'].includes(entry.errorName)) detail.errorName=entry.errorName;
  if (entry.failureClass && ['timeout','unavailable','validation','internal'].includes(entry.failureClass)) detail.failureClass = entry.failureClass;
  if(entry.category==='browser'&&Number.isFinite(entry.occurredAt)&&entry.occurredAt>=now-86400000&&entry.occurredAt<=now+300000)detail.occurredAt=Math.round(entry.occurredAt);
  return {at:now,category:entry.category,code:entry.code,request_id:identifier(entry.requestId)||randomUUID(),detail};
}

export function recordDiagnostic(store, entry) {
  const row=diagnosticRecord(entry,store.clock());if(!row)return;
  store.db.prepare('INSERT INTO diagnostic_log(at,category,code,request_id,detail) VALUES(?,?,?,?,?)')
    .run(row.at,row.category,row.code,row.request_id,JSON.stringify(row.detail));
  store.db.prepare('DELETE FROM diagnostic_log WHERE id <= (SELECT MAX(id)-5000 FROM diagnostic_log)').run();
  return row.request_id;
}

export function readSystemDiagnostics(path, cutoff=0) {
  if(!existsSync(path))return [];
  const data=JSON.parse(readFileSync(path,'utf8'));
  if(!Array.isArray(data))throw new Error('Invalid diagnostic file');
  return data.filter(row=>row&&Number.isFinite(row.at)&&row.at>=cutoff&&row.category==='system'&&codes.has(row.code)).slice(-1000);
}

export function writeSystemDiagnostic(path,entry,{now=Date.now(),retentionDays=30}={}) {
  const row=diagnosticRecord({...entry,category:'system'},now);if(!row)return;
  const records=readSystemDiagnostics(path,now-retentionDays*86400000);records.push(row);
  const temporary=path+'.'+randomUUID()+'.tmp';
  try{
    writeFileSync(temporary,JSON.stringify(records.slice(-1000)),{mode:0o640,flag:'wx'});
    chmodSync(temporary,0o640);renameSync(temporary,path);
  }finally{try{unlinkSync(temporary);}catch(error){if(error.code!=='ENOENT')throw error;}}
}

export function diagnosticEntries(store, limit=200) {
  const count=Math.max(1,Math.min(5000,Math.floor(limit)));
  const rows=store.db.prepare('SELECT * FROM diagnostic_log ORDER BY id DESC LIMIT ?').all(count)
    .map(row=>({...row,detail:JSON.parse(row.detail)}));
  try{
    const cutoff=store.clock()-(store.get('settings')?.logRetentionDays||30)*86400000;
    rows.push(...readSystemDiagnostics(componentValue('/etc/vps-panel/diagnostic-events.json'),cutoff));
  }catch(error){rows.push({at:store.clock(),category:'system',code:'diagnostic.unavailable',request_id:randomUUID(),detail:{errorCode:/^[A-Z_]{1,32}$/.test(error.code||'')?error.code:'READ_FAILED'}});}
  return rows.sort((a,b)=>b.at-a.at||Number(b.id||0)-Number(a.id||0)).slice(0,count);
}

export function recordInstalledDiagnostic(entry) {
  const path=componentValue('/var/lib/vps-panel/panel.sqlite');if(!existsSync(path))return;
  let db,retentionDays=30;
  try{
    db=new DatabaseSync(path,{readOnly:true});
    const saved=db.prepare("SELECT value FROM config WHERE key='settings'").get();
    const value=JSON.parse(saved?.value||'{}').logRetentionDays;
    if(Number.isInteger(value)&&value>=1&&value<=365)retentionDays=value;
  }catch{}finally{db?.close();}
  try{
    const directory=componentValue('/etc/vps-panel'),info=lstatSync(directory);
    if(!info.isDirectory()||info.isSymbolicLink()||info.uid!==0)throw new Error('Invalid component directory');
    // Migrate existing installations with the same component-scoped search permission.
    if(info.gid!==process.getgid())chownSync(directory,0,process.getgid());
    if((info.mode&0o777)!==0o710)chmodSync(directory,0o710);
    writeSystemDiagnostic(componentValue('/etc/vps-panel/diagnostic-events.json'),entry,{retentionDays});
  }
  catch(error){console.error(JSON.stringify({event:'后台诊断文件写入失败',code:/^[A-Z_]{1,32}$/.test(error.code||'')?error.code:'WRITE_FAILED'}));}
}
