import {DatabaseSync} from 'node:sqlite';
import {mkdirSync, existsSync, readFileSync, writeFileSync, chmodSync} from 'node:fs';
import {join} from 'node:path';
import {randomBytes} from 'node:crypto';
import {encrypt, decrypt} from '../../../src/security.mjs';

// A small store for the headless agent; it does not create web accounts or web listeners.
export function openControlState(directory, {clock = Date.now} = {}) {
  mkdirSync(directory, {recursive: true, mode: 0o700});
  const database = join(directory, 'control.sqlite'), keyFile = join(directory, 'master.key');
  if (existsSync(database) && !existsSync(keyFile)) throw new Error('主密钥缺失，不能覆盖已有服务器身份');
  if (!existsSync(keyFile)) writeFileSync(keyFile, randomBytes(32), {mode: 0o600, flag: 'wx'});
  const key = readFileSync(keyFile);
  if (key.length !== 32) throw new Error('主密钥格式不正确');
  const db = new DatabaseSync(database);
  chmodSync(database, 0o600);
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS config(key TEXT PRIMARY KEY,value TEXT NOT NULL);`);
  let depth = 0, serial = 0;
  return {
    db, clock,
    get(name) { const row = db.prepare('SELECT value FROM config WHERE key=?').get(name); return row ? JSON.parse(row.value) : undefined; },
    set(name, value) { db.prepare('INSERT INTO config VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(name, JSON.stringify(value)); },
    seal: value => encrypt(value, key), unseal: value => decrypt(value, key),
    transaction(fn) {
      const nested = depth > 0, point = 'control_' + (++serial);
      db.exec(nested ? 'SAVEPOINT ' + point : 'BEGIN IMMEDIATE'); depth++;
      try {
        const value = fn();
        if (value && typeof value.then === 'function') throw new Error('数据库事务不能包含异步操作');
        db.exec(nested ? 'RELEASE SAVEPOINT ' + point : 'COMMIT'); return value;
      } catch (error) {
        if (nested) { db.exec('ROLLBACK TO SAVEPOINT ' + point); db.exec('RELEASE SAVEPOINT ' + point); }
        else db.exec('ROLLBACK');
        throw error;
      } finally { depth--; }
    },
    close() { db.close(); }
  };
}
