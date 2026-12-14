import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { openDatabase, sqliteBackend } from '../lib/sqlite.mjs';

function tempDb(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'coread-sqlite-'));
  const file = path.join(dir, 'x.db');
  const db = openDatabase(file);
  db.file = file;
  t.after(() => { db.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  db.pragma('journal_mode = WAL');
  db.exec('CREATE TABLE t (id INTEGER PRIMARY KEY, a TEXT, b BLOB)');
  return db;
}

test(`${sqliteBackend}: undefined binds as NULL, BLOBs come back as Buffer, rows are plain objects`, t => {
  const db = tempDb(t);
  const r = db.prepare('INSERT INTO t (a, b) VALUES (?, ?)').run(undefined, Buffer.from('hi'));
  assert.equal(r.changes, 1);
  assert.equal(Number(r.lastInsertRowid), 1);
  const row = db.prepare('SELECT * FROM t WHERE id = ?').get(1);
  assert.deepEqual(row, { id: 1, a: null, b: Buffer.from('hi') });
  assert.equal(row.b.toString('base64'), 'aGk=');
  assert.equal(db.prepare('SELECT * FROM t WHERE id = ?').get(99), undefined);
});

test(`${sqliteBackend}: transactions commit, roll back, nest and support .immediate()`, t => {
  const db = tempDb(t);
  const ins = db.prepare('INSERT INTO t (a) VALUES (?)');
  const count = () => db.prepare('SELECT COUNT(*) AS n FROM t').get().n;
  assert.equal(db.transaction(x => { ins.run(x); return 'ok'; })('one'), 'ok');
  assert.throws(() => db.transaction(() => { ins.run('two'); throw new Error('boom'); })(), /boom/);
  assert.equal(count(), 1);
  db.transaction(() => {
    ins.run('outer');
    try { db.transaction(() => { ins.run('inner'); throw new Error('inner'); })(); } catch {}
  }).immediate();
  assert.deepEqual(db.prepare('SELECT a FROM t ORDER BY id').all().map(r => r.a), ['one', 'outer']);
  db.transaction(() => ins.run('after'))();
  assert.equal(count(), 3);
});

test(`${sqliteBackend}: readonly connections refuse writes`, t => {
  const db = tempDb(t);
  db.prepare('INSERT INTO t (a) VALUES (?)').run('x');
  const ro = openDatabase(db.file, { readonly: true });
  t.after(() => ro.close());
  assert.equal(ro.prepare('SELECT a FROM t').get().a, 'x');
  assert.throws(() => ro.prepare('INSERT INTO t (a) VALUES (?)').run('y'), /readonly|read-only|read only/i);
});
