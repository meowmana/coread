import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { Readable } from 'node:stream';
import { getDb, initDb } from '../lib/db.mjs';
import { logAiReading, recomputeAiReadingRows } from '../lib/reading-stats.mjs';
import { AI_LIST_KEY, UNASSIGNED } from '../lib/reader-names.mjs';
import { exportBackup, previewBackup, restoreBackup } from '../lib/backup.mjs';
import { readProfiles, resolveAuthor, storeProfiles } from '../web/readerProfiles.mjs';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'coread-multi-'));
test.after(() => fs.rmSync(root, { recursive: true, force: true }));
process.env.ROOM_LOCK_PATH = path.join(root, 'door.json');
process.env.ROOM_OWNER_KEY = 'fixture';
const { handleRequest } = await import('../lib/routes.mjs');
const { handleTool, tools } = await import('../lib/mcp-tools.mjs');
const today = '2026-12-14';
const mergePath = '/v1/reading-room/merge-reader';
const postTime = (reader, seconds, book_id = 1) => request('/v1/ai-reading-time',
  { book_id, reader, seconds, session_id: 'same', reading_date: today });
const stats = reader => request('/v1/reading-stats?' + new URLSearchParams({ today, reader }));
const preview = (from, to) => request(mergePath, { dryRun: true, humanName: '我', moves: [{ from, to }] });
const confirm = token => request(mergePath, { token, confirmed: true });
async function request(url, body, headers = {}) {
  const req = Readable.from(body ? [JSON.stringify(body)] : []);
  req.url = url;
  req.method = body ? 'POST' : 'GET';
  req.headers = { 'content-type': 'application/json', 'x-owner-key': 'fixture', host: 'localhost', ...headers };
  const res = {
    setHeader() {}, writeHead(code) { this.status = code; }, end(data) { this.body = JSON.parse(data); },
  };
  assert.ok(await handleRequest(req, res));
  return { status: res.status, ...res.body };
}
function library(t) {
  initDb(path.join(fs.mkdtempSync(path.join(root, 'db-')), 'test.db'));
  const db = getDb();
  t.after(() => db.close());
  db.exec("INSERT INTO books(id,title, total_paragraphs) VALUES(1,'book',1),(2,'other',1)");
  db.prepare('INSERT INTO book_paragraphs(book_id, idx, content) VALUES (1,0,?)').run('书'.repeat(400));
  return db;
}

test('timing follows each reader, book and local date inside a 10-minute session', async t => {
  const db = library(t);
  const log = (reader, second, bookId = 1) => logAiReading(db, { reader, bookId, title: 'book', paragraphs: 1, chars: 400 },
    new Date(2026, 11, 14, 12, 0, second));
  log('甲', 0); log('乙', 5); log('甲', 40);
  assert.equal((await stats('甲')).total_seconds, 100);
  assert.equal((await stats('乙')).total_seconds, 60);
  assert.equal((await stats('ai')).total_seconds, 160);
  log('乙', 40, 2); log('乙', 650);
  log('Éva', 43180); log(' éVA ', 43190); log('Éva', 43200);
  const rows = db.prepare('SELECT seconds, session_id FROM reading_log ORDER BY id').all();
  assert.deepEqual(rows.map(r => r.seconds), [60, 60, 40, 60, 60, 60, 10, 60]);
  assert.equal(rows[0].session_id, rows[2].session_id);
  assert.equal(new Set(rows.map(r => r.session_id)).size, 6);
  const old = { session_id: 'same', chars: 4000, seconds: 600, book_id: 1, created_at: '2026-12-14 00:00:00' };
  assert.deepEqual(recomputeAiReadingRows([{ ...old, id: 1, reader: '甲' }, { ...old, id: 2, reader: '乙' }]),
    [{ id: 1, seconds: 60 }, { id: 2, seconds: 60 }]);
});

test('MCP and HTTP use the same human, named, unsigned and all-AI totals', async t => {
  const db = library(t);
  db.exec(`INSERT INTO reading_daily(book_id,reading_date,seconds) VALUES(1,'${today}',999);
    INSERT INTO reading_log (reader,session_id,book_id,reading_date,seconds) VALUES('Human','s',1,'${today}',999);
    INSERT INTO reading_finished(book_id,book_title,finished_at) VALUES(2,'other','${today}')`);
  await postTime(undefined, 12.5);
  await postTime(' Éva ', 35);
  await postTime('éVA', 1);
  await postTime('乙', 35);
  await postTime('乙', 20, 2);
  for (const [reader, seconds] of [['human', 999], ['tongbao', 999], ['ai', 103.5], ['éva', 36], ['乙', 55], [UNASSIGNED, 12.5], ['nobody', 0]]) {
    const web = await stats(reader);
    const mcp = handleTool('get_reading_stats', { reader, today });
    assert.equal(web.total_seconds, seconds);
    assert.equal(mcp.total_seconds, seconds);
    assert.equal(web.today_seconds, seconds);
    assert.equal(web.currentStreak, seconds >= 60 ? 1 : 0);
    assert.equal(mcp.current_streak, web.currentStreak);
    assert.deepEqual(mcp.daily, web.daily);
  }
  assert.equal(handleTool('get_reading_stats', { today }).total_seconds, 999);
  assert.equal(handleTool('get_reading_stats', { reader: '乙', today, book_id: 1 }).total_seconds, 35);
  const all = await stats('ai');
  assert.deepEqual(all.readers, ['ai', 'Éva', '乙']);
  assert.equal(all.sessions.length, 4);
  assert.equal(all.by_day.length, 2);
  assert.equal((await stats('éva')).books.length, 1);
  for (const name of ['get_reading_stats', 'read_book']) assert.ok(tools.find(x => x.name === name).inputSchema.properties.reader);
  for (const reader of ['', null, '   ', ' HuMaN ', 'TONGBAO', UNASSIGNED, 'x'.repeat(101), 123]) {
    assert.ok(handleTool('read_book', { book_id: 1, reader }).error);
    assert.equal((await postTime(reader, 5)).status, 400);
  }
  for (const reader of [' Ada ', undefined]) assert.ok(handleTool('read_book', { book_id: 1, reader }).text);
  assert.deepEqual(db.prepare('SELECT reader FROM reading_log ORDER BY id DESC LIMIT 2').all(), [{reader:'ai'}, {reader:'Ada'}]);
});

function signatures(db) {
  return ['SELECT reader AS name FROM reading_log', 'SELECT from_who AS name FROM book_comments',
    'SELECT from_who AS name FROM reading_record_notes'].map(sql => db.prepare(sql + ' ORDER BY id').all().map(r => r.name));
}
async function seed(name) {
  await postTime(name, 45);
  handleTool('add_comment', { book_id: 1, paragraph_idx: 0, content: 'comment', from_who: name });
  handleTool('add_reading_note', { book_id: 1, content: 'note', from_who: name });
}

test('rename and claim only touch confirmed signatures, preserving time and rejecting token replay', async t => {
  const db = library(t);
  await seed('  ÉVA  '); await seed('ai'); await seed('小松');
  const before = signatures(db);
  const p = await preview('éva', '小松');
  assert.equal(p.total, 3);
  assert.deepEqual(p.counts, { reading_log: 1, book_comments: 1, reading_record_notes: 1 });
  assert.deepEqual(signatures(db), before);
  assert.equal((await request(mergePath, { token: p.token })).status, 409);
  assert.equal((await confirm(p.token)).total, 3);
  assert.equal((await confirm(p.token)).status, 409);
  assert.equal((await stats('小松')).total_seconds, 90);
  assert.equal((await confirm((await preview(' AI ', '小松')).token)).total, 3);
  assert.equal((await stats(UNASSIGNED)).total_seconds, 0);
  assert.equal((await stats('小松')).total_seconds, 135);
  for (const names of signatures(db)) assert.deepEqual(names, ['小松','小松','小松']);
});

test('merge checks stale previews and rolls back the first two tables if the third fails', async t => {
  const db = library(t);
  await seed('甲');
  const p = await preview('甲', '乙');
  await postTime('甲', 60);
  assert.equal((await confirm(p.token)).status, 409);
  const before = signatures(db);
  db.exec("CREATE TRIGGER refuse BEFORE UPDATE ON reading_record_notes BEGIN SELECT RAISE(ABORT,'fixture'); END");
  assert.equal((await confirm((await preview('甲', '乙')).token)).status, 400);
  assert.deepEqual(signatures(db), before);
});

test('merge requires owner, same origin, door access and non-human names', async t => {
  library(t);
  for (const value of [' human ', 'TongBao', ' 我 ', '', UNASSIGNED, 'y'.repeat(101)]) {
    assert.equal((await preview(value, '乙')).status, 400);
    assert.equal((await preview('甲', value)).status, 400);
  }
  assert.equal((await preview('甲', 'ai')).status, 400);
  assert.equal((await request(mergePath, {}, { 'x-owner-key': '' })).status, 403);
  assert.equal((await request(mergePath, {}, { origin: 'https://example.invalid' })).status, 403);
  await request('/v1/reading-room/door', { locked: true });
  assert.equal((await request(mergePath, {}, { 'x-owner-key': '' })).status, 423);
  assert.equal((await preview('甲', '乙')).status, 200);
  assert.equal(handleTool('read_book', { book_id: 1, reader: '甲' }).error, 'door_locked');
  await request('/v1/reading-room/door', { locked: false });
});

test('only positive human matches can delete, including after rename and profile migration', () => {
  const store = new Map([['coread-ai-name', 'Éva'], ['coread-human-name', 'Joy']]);
  const storage = { getItem: k => store.get(k), setItem: (k, v) => store.set(k, v) };
  const { human, list } = readProfiles(storage);
  assert.equal(JSON.parse(store.get(AI_LIST_KEY))[0].name, 'Éva');
  assert.equal(resolveAuthor('ai', human, list, false).name, 'Éva');
  list.push({ name: '乙', color: 1 });
  storeProfiles(storage, human, list);
  assert.deepEqual(readProfiles(storage), { human, list });
  for (const dark of [true, false]) {
    const who = name => resolveAuthor(name, human, list, dark);
    assert.notEqual(who(' éVA ').color, who('乙').color);
    assert.equal(who('AI').name, '未署名');
    for (const name of ['human', 'TONGBAO ', ' jOY ']) assert.equal(who(name).canDelete, true);
    for (const name of ['ai', '乙', ' ÉVA ', '旧名字', '', null]) assert.equal(who(name).canDelete, false);
  }
});

test('backup validates the JSON roster and only relaxes its own size limit', t => {
  library(t);
  const list = Array.from({ length: 6 }, (_, i) => ({ name: '读者' + i, color: i }));
  const settings = { [AI_LIST_KEY]: JSON.stringify(list) };
  const result = restoreBackup(previewBackup(exportBackup(settings)).token, true);
  assert.deepEqual(result.settings, settings);
  assert.throws(() => exportBackup({ 'coread-ai-name': 'x'.repeat(101) }));
  for (const value of ['{}', 'oops', '[]', '[{"name":"human","color":0}]', '[{"name":"x","color":20}]',
    JSON.stringify([...list, list[0]])]) assert.throws(() => exportBackup({ [AI_LIST_KEY]: value }));
});

test('edits to multiple names merge together and cannot cascade into each other', async t => {
  const db = library(t);
  await seed('甲'); await seed('乙');
  const moves = [{ from: '甲', to: '丙' }, { from: '乙', to: '丁' }];
  const p = await request(mergePath, { dryRun: true, humanName: '我', moves });
  assert.equal(p.total, 6);
  assert.equal((await confirm(p.token)).total, 6);
  for (const names of signatures(db)) assert.deepEqual(names, ['丙', '丁']);
  const chain = [{ from: '丙', to: '丁' }, { from: '丁', to: '戊' }];
  assert.equal((await request(mergePath, { dryRun: true, humanName: '我', moves: chain })).status, 400);
});

test('replacing a source record with a new one at equal count invalidates preview', async t => {
  const db = library(t);
  await seed('甲');
  const p = await preview('甲', '乙');
  db.exec('DELETE FROM reading_log');
  await postTime('甲', 15);
  assert.equal((await confirm(p.token)).status, 409);
  for (const names of signatures(db)) assert.deepEqual(names, ['甲']);
});
