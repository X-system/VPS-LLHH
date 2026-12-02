import {randomUUID} from 'node:crypto';
import {existsSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {componentValue} from './component.mjs';

export const diagnosticSchema = `CREATE TABLE IF NOT EXISTS diagnostic_log (
 id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL,
 category TEXT NOT NULL, code TEXT NOT NULL, request_id TEXT, detail TEXT NOT NULL
); CREATE INDEX IF NOT EXISTS diagnostic_log_at ON diagnostic_log(at);`;
const codes = new Set(['http.error','http.slow','http.aborted','page.timeout','page.script','page.resource','api.timeout','api.network','api.http','agent.failed','guard.failed','guard.ready']);
const categories = new Set(['request','browser','system']);
const identifier = value => typeof value === 'string' && /^[a-f0-9-]{36}$/.test(value) ? value : null;

// Only fixed diagnostic fields are persisted. Never pass exception text or URLs.
export function recordDiagnostic(store, entry) {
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
  if(entry.category==='browser'&&Number.isFinite(entry.occurredAt)&&entry.occurredAt>=store.clock()-86400000&&entry.occurredAt<=store.clock()+300000)detail.occurredAt=Math.round(entry.occurredAt);
  const id = identifier(entry.requestId) || randomUUID();
  store.db.prepare('INSERT INTO diagnostic_log(at,category,code,request_id,detail) VALUES(?,?,?,?,?)')
    .run(store.clock(), entry.category, entry.code, id, JSON.stringify(detail));
  store.db.prepare('DELETE FROM diagnostic_log WHERE id <= (SELECT MAX(id)-5000 FROM diagnostic_log)').run();
  return id;
}

export function diagnosticEntries(store, limit=200) {
  return store.db.prepare('SELECT * FROM diagnostic_log ORDER BY id DESC LIMIT ?').all(Math.max(1,Math.min(5000,Math.floor(limit))))
    .map(row => ({...row, detail: JSON.parse(row.detail)}));
}

export function recordInstalledDiagnostic(entry) {
  const path = componentValue('/var/lib/vps-panel/panel.sqlite');
  if (!existsSync(path)) return;
  let db;
  try {
    db = new DatabaseSync(path);
    db.exec('PRAGMA busy_timeout=1000');
    db.exec(diagnosticSchema);
    recordDiagnostic({db, clock: Date.now}, entry);
  } catch {
    // A diagnostic write must never prevent a stop or repair operation.
  } finally { db?.close(); }
}
