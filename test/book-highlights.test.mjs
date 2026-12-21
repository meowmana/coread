import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import test, { after } from 'node:test';
import { initDb, getDb } from '../lib/db.mjs';
import { openDatabase } from '../lib/sqlite.mjs';
import { exportBackup, previewBackup, restoreBackup, validateBackup, SETTINGS } from '../lib/backup.mjs';
import { highlightNotices } from '../lib/highlight-notices.mjs';

const root = mkdtempSync(join(tmpdir(), 'coread-marks-'));
after(() => rmSync(root, { recursive: true, force: true }));
process.env.ROOM_OWNER_KEY = 'fixture';
process.env.ROOM_LOCK_PATH = join(root, 'door.json');
const { handleRequest } = await import('../lib/routes.mjs');
const { handleTool, tools } = await import('../lib/mcp-tools.mjs');

const sample = { paragraph_idx: 0, sel_start_idx: 4, sel_end_idx: 6, selected_text: '海风' };
const route = '/v1/books/1/highlights';
const ownerHeaders = { 'x-owner-key': 'fixture' };
const earlier = { ...sample, sel_start_idx: 2, sel_end_idx: 4 };
const cross = { ...sample, sel_end_para_idx: 2, sel_end_idx: 2, selected_text: '海风\n沿岸\n月亮' };

async function fixture(t) {
  const dir = mkdtempSync(join(root, 'case-')), file = join(dir, 'library.db');
  initDb(file);
  const db = getDb();
  t.after(() => db.close());
  db.exec(`
    INSERT INTO books (id, title, total_paragraphs) VALUES (1, '甲', 5), (2, '乙', 1);
    INSERT INTO book_paragraphs (book_id, idx, content) VALUES
      (1,0,'## 🙂海风海风'),(1,1,'沿岸'),(1,2,'月亮升起'),(1,3,'[IMG:test.jpg]'),(1,4,'门外'),(2,0,'🙂海风海风');
    INSERT INTO book_comments (book_id, paragraph_idx, from_who, content) VALUES (1, 0, 'Ada', '原批注');
    INSERT INTO book_progress (book_id, page) VALUES (1, 0);
  `);
  const calls = [], events = new Map();
  let now = 0;
  const timers = {
    setTimeout(fn, delay) { events.set(fn, now + delay); return fn; },
    clearTimeout(fn) { events.delete(fn); },
  };
  async function tick(delta) {
    now += delta;
    for (const [fn, at] of events) if (at <= now) { events.delete(fn); await fn(); }
  }
  const notify = event => calls.push(event);
  const options = { onComment: notify, onHighlight: highlightNotices(getDb, notify, timers) };
  const server = createServer(async (req, res) => {
    if (!await handleRequest(req, res, options)) res.writeHead(404).end('{}');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const origin = 'http://127.0.0.1:' + server.address().port;
  async function call(method = 'GET', path = route, body, status = 200, headers = ownerHeaders) {
    const response = await fetch(origin + path, {
      method, headers: { 'Content-Type': 'application/json', ...headers },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    });
    const result = await response.json();
    assert.equal(response.status, status, method + ' ' + path + ': ' + JSON.stringify(result).slice(0, 300));
    return result;
  }
  const post = (body = sample, status = 200) => call('POST', route, body, status);
  const list = async () => (await call()).highlights;
  return { db, file, call, post, list, calls, dir, origin, tick };
}

test('opening a pre-highlight library twice preserves the old book, comments and bookmark', t => {
  const file = join(root, 'old.db');
  const old = openDatabase(file);
  old.exec(`CREATE TABLE books(id INTEGER PRIMARY KEY, title TEXT NOT NULL);
    CREATE TABLE book_comments(id INTEGER PRIMARY KEY AUTOINCREMENT, book_id INTEGER, content TEXT);
    CREATE TABLE book_progress(book_id INTEGER PRIMARY KEY, page INTEGER);
    INSERT INTO books VALUES (3, 'Old book');
    INSERT INTO book_progress VALUES (3, 42);
    INSERT INTO book_comments VALUES (77, 3, 'Do not rewrite');`);
  old.close();
  initDb(file);
  const db = getDb();
  t.after(() => db.close());
  db.exec("INSERT INTO book_highlights(book_id,reader,paragraph_idx,sel_start_idx,sel_end_idx,selected_text) VALUES(3,'human',0,0,1,'A')");
  initDb(file);
  assert.deepEqual(db.prepare('SELECT * FROM books').get(), { id: 3, title: 'Old book' });
  assert.deepEqual(db.prepare('SELECT * FROM book_comments').get(), { id: 77, book_id: 3, content: 'Do not rewrite' });
  assert.equal(db.prepare('SELECT page FROM book_progress').get().page, 42);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM book_highlights').get().n, 1);
});

test('second occurrence after emoji, canonical offsets, retries and restart', async t => {
  const f = await fixture(t);
  assert.deepEqual(await f.list(), []);
  const writes = await Promise.all(Array.from({ length: 8 }, () => f.post()));
  assert.equal(new Set(writes.map(r => r.id)).size, 1);
  assert.equal(writes.filter(r => r.created).length, 1);
  const result = await f.post({ ...sample, sel_end_para_idx: 0 });
  assert.equal(result.created, false);
  assert.equal(result.highlight.sel_end_para_idx, null);
  assert.equal(result.highlight.sel_start_idx, 4);
  assert.equal(result.highlight.selected_text, sample.selected_text);
  initDb(f.file);
  assert.deepEqual(await f.list(), [result.highlight]);
  const earlier = await f.post({ ...sample, sel_start_idx: 2, sel_end_idx: 4 });
  const overlap = await f.post({ ...sample, sel_start_idx: 3, selected_text: '风海风' });
  assert.deepEqual((await f.list()).map(h => h.id), [earlier.id, overlap.id, result.id]);
});

test('selection across paragraphs comes from the book, including interior text', async t => {
  const f = await fixture(t);
  const result = await f.post({ ...sample, sel_end_para_idx: 2, sel_end_idx: 2,
    selected_text: '海风\r\n\r\n沿岸\n月亮' });
  assert.equal(result.highlight.selected_text, '海风\n沿岸\n月亮');
  assert.equal(result.highlight.sel_end_para_idx, 2);
  assert.equal(result.highlight.sel_end_idx, 2);
  assert.equal((await f.post({ ...sample, sel_start_idx: 0, sel_end_idx: 2, selected_text: '🙂' })).created, true);
});

test('reject invalid, stale, split-surrogate, discontinuous, oversized and image anchors', async t => {
  const f = await fixture(t);
  for (const parts of [
    { paragraph_idx: -1 }, { paragraph_idx: 2.5 }, { paragraph_idx: '0' }, { paragraph_idx: 7 },
    { sel_start_idx: 1 }, { sel_start_idx: 0, sel_end_idx: 1 }, { sel_start_idx: -1 },
    { sel_start_idx: 6 }, { sel_end_idx: 3 }, { sel_end_idx: 7 }, { sel_end_idx: 0 },
    { sel_end_para_idx: 300 }, { paragraph_idx: 1, sel_end_para_idx: 0 },
    { selected_text: '' }, { selected_text: null }, { selected_text: '   ' },
    { selected_text: 'x'.repeat(32769) }, { sel_end_para_idx: 4, sel_end_idx: 1 },
  ]) await f.post({ ...sample, ...parts }, 400);
  await f.post('{', 400);
  await f.post(null, 400);
  await f.post({ ...sample, selected_text: '不符' }, 409);
  await f.post({ ...sample, selected_text: 'x'.repeat(262144) }, 413);
  await f.call('POST', '/v1/books/99/highlights', sample, 404);
  await f.call('GET', '/v1/books/0/highlights', undefined, 400);
  await f.call('DELETE', route, undefined, 405);
  f.db.exec('DELETE FROM book_paragraphs WHERE book_id=1 AND idx=1');
  await f.post({ ...sample, sel_end_para_idx: 2, sel_end_idx: 1 }, 400);
  assert.deepEqual(await f.list(), []);
});

test('accept exactly 32768 UTF-16 units and 256 paragraphs, reject one more of either', async t => {
  const f = await fixture(t);
  const text = '🙂' + '春'.repeat(32767);
  f.db.prepare('UPDATE book_paragraphs SET content=? WHERE book_id=1 AND idx=1').run(text);
  const mark = n => ({ paragraph_idx: 1, sel_start_idx: 0, sel_end_idx: n, selected_text: text.slice(0, n) });
  await f.post(mark(32769), 400);
  assert.equal((await f.post(mark(32768))).highlight.selected_text, text.slice(0, 32768));
  const insert = f.db.prepare("INSERT INTO book_paragraphs(book_id,idx,content) VALUES(1,?,'冬')");
  f.db.transaction(() => { for (let i = 5; i <= 261; ++i) insert.run(i); })();
  const range = n => ({ paragraph_idx: 5, sel_end_para_idx: 4 + n, sel_start_idx: 0, sel_end_idx: 1,
    selected_text: Array(n).fill('冬').join('\n') });
  assert.equal((await f.post(range(256))).highlight.selected_text, range(256).selected_text);
  await f.post(range(257), 400);
  insert.run(6);
  await f.post(range(2), 400);
  assert.equal((await f.list()).length, 2);
});

test('a UTF-8 character split over two network chunks survives both highlight and comment writes', async t => {
  const f = await fixture(t);
  for (const url of [route, '/v1/books/1/comment']) {
    const bytes = Buffer.from(JSON.stringify({ ...cross, content: '批注' }));
    const cut = bytes.indexOf('沿') + 1;
    const req = Readable.from([bytes.subarray(0, cut), bytes.subarray(cut)], { objectMode: false });
    Object.assign(req, { method: 'POST', url, headers: ownerHeaders });
    const res = { setHeader() {}, writeHead(code) { this.status = code; }, end(raw) { this.body = JSON.parse(raw); } };
    assert.ok(await handleRequest(req, res));
    assert.equal(res.status, 200);
    const table = url === route ? 'book_highlights' : 'book_comments';
    const row = f.db.prepare(`SELECT selected_text FROM ${table} WHERE id=?`).get(res.body.id);
    assert.equal(row.selected_text, cross.selected_text);
  }
});

test('size limit also applies without a Content-Length header', async t => {
  const f = await fixture(t);
  const response = await fetch(f.origin + route, {
    method: 'POST', headers: ownerHeaders, duplex: 'half',
    body: (async function* () { for (let i = 0; i < 17; ++i) yield Buffer.alloc(16384, 32); })(),
  });
  assert.equal(response.status, 413);
  assert.deepEqual(await f.list(), []);
});

test('the human can write; AI labels, conflicting identities and a missing key cannot', async t => {
  const f = await fixture(t);
  const { id, highlight } = await f.post();
  assert.equal(highlight.reader, 'human');
  assert.equal(highlight.from_who, 'human');
  assert.deepEqual((await f.call('GET', route + '?reader=Ada', undefined, 200, {})).highlights, [highlight]);
  for (const [method, path, data] of [['POST', route, earlier], ['PATCH', route + '/' + id, { content: 'x' }],
    ['DELETE', route + '/' + id, undefined]]) {
    await f.call(method, path, data, 403, {});
    await f.call(method, path + '?reader=human&reader=Ada', data, 403);
    await f.call(method, path + '?reader=ai', data, 403);
    await f.call(method, path, { ...data, reader: 'Ada' }, 403);
    await f.call(method, path, { ...data, from_who: 'Ada' }, 403);
    await f.call(method, path, data, 403, { ...ownerHeaders, origin: 'https://another.invalid' });
  }
  await f.call('POST', '/v1/reading-room/door', { locked: true });
  try {
    for (const path of [route, '/v1/books/highlights?format=md', '/v1/books/1/export']) {
      await f.call('GET', path, undefined, 423, {});
    }
    for (const name of ['list_highlights', 'read_book']) assert.equal(handleTool(name, { book_id: 1 }).error, 'door_locked');
    assert.deepEqual(await f.list(), [highlight]);
    assert.match((await exportEpub(f))('ch0.xhtml'), /class="pencil"/);
  } finally { await f.call('POST', '/v1/reading-room/door', { locked: false }); }
});

test('page fragments intersect half-open highlights; MCP sees only the human excerpts on that page', async t => {
  const f = await fixture(t);
  const { highlight: first } = await f.post(earlier);
  const { highlight: second } = await f.post();
  const { highlight: crossing } = await f.post(cross);
  await f.call('POST', '/v1/books/1/pagination', { source_paragraph_count: 5, paragraph_ids: [0, 1, 2, 3, 4],
    breaks: [{ paragraph_idx: 0 }, { paragraph_idx: 0, offset: 4 }, { paragraph_idx: 1 },
      { paragraph_idx: 2, offset: 2 }] });
  for (const [index, expected] of [[1, [first]], [2, [second, crossing]], [3, [crossing]], [4, []]]) {
    const web = await f.call('GET', '/v1/books/1?page=' + index);
    const mcp = handleTool('read_book', { book_id: 1, page: index, reader: 'Ada' });
    assert.deepEqual(web.highlights, expected);
    assert.deepEqual(mcp.highlights, expected);
    if (index === 2) assert.match(mcp.text, /\[0:4-6\] 海风/);
  }
  assert.deepEqual((await f.call('GET', '/v1/books/1/slice?start=1&count=1')).highlights, [crossing]);
  const state = await f.call('GET', '/v1/books/1/reader-state?since=1');
  assert.equal(state.highlights.length, 3);
  assert.deepEqual(state.newComments, []);
  assert.equal(state.visibleComments.length, 1);
  assert.deepEqual(tools.filter(t => t.name.includes('highlight')).map(t => t.name), ['list_highlights']);
  assert.deepEqual(handleTool('list_highlights', { book_id: 1 }), [first, second, crossing]);
  assert.equal(handleTool('list_books', {}).find(b => b.id === 1).highlight_count, 3);
  assert.equal(handleTool('list_comments', { book_id: 1 }).length, 1);
  assert.ok(handleTool('add_highlight', { ...sample, book_id: 1 }).error);
  assert.ok(handleTool('add_comment', { ...sample, book_id: 1, content: 'x', kind: 'mark' }).error);
  assert.ok(handleTool('add_comment', { book_id: 1, paragraph_idx: 0, content: 'x', reply_to: first.id }).error);
  handleTool('delete_comment', { comment_id: first.id });
  assert.deepEqual(await f.list(), [first, second, crossing]);
});

test('fallback page counts UTF-16 units and both stats transports exclude marks from AI totals', async t => {
  const f = await fixture(t);
  f.db.exec("INSERT INTO reading_daily(book_id, reading_date, seconds) VALUES (1,'2026-03-01',90)");
  const a = await f.post();
  const b = await f.call('POST', '/v1/books/2/highlights', sample);
  const all = await f.call('GET', '/v1/books/highlights');
  assert.deepEqual(all.highlights.map(x => x.id), [b.id, a.id]);
  assert.deepEqual(handleTool('read_book', { book_id: 2 }).highlights, [b.highlight]);
  const shelf = (await f.call('GET', '/v1/books')).books.find(row => row.id === 1);
  assert.deepEqual([shelf.comment_count, shelf.highlight_count], [1, 1]);
  for (const reader of ['human', 'tongbao', 'ai', 'Ada']) {
    const stats = await f.call('GET', '/v1/reading-stats?reader=' + reader);
    const human = reader === 'human' || reader === 'tongbao';
    assert.equal(stats.highlight_count, human ? 2 : 0);
    assert.deepEqual(stats.highlight_counts, human ? { 1: 1, 2: 1 } : {});
    if (human) assert.equal(stats.books[0].highlight_count, 1);
    const mcp = handleTool('get_reading_stats', { reader, today: '2026-03-01', book_id: 2 });
    assert.equal(mcp.highlight_count, human ? 1 : 0);
    assert.deepEqual(mcp.highlight_counts, human ? { 2: 1 } : {});
  }
});

test('promotion reuses the original ID after MCP and HTTP writes and rolls back conflicts', async t => {
  const f = await fixture(t);
  const { id, highlight } = await f.post(cross);
  const mcp = handleTool('add_comment', { book_id: 1, paragraph_idx: 1, content: 'AI note' });
  const web = await f.call('POST', '/v1/books/1/comment', { paragraph_idx: 1, content: 'web' });
  assert.ok(web.id > mcp.id && mcp.id > id);
  const path = route + '/' + id;
  await f.call('PATCH', path, { content: ' ' }, 400);
  f.db.exec("UPDATE book_paragraphs SET content='变了' WHERE book_id=1 AND idx=1");
  await f.call('PATCH', path, { content: 'new' }, 409);
  f.db.exec("UPDATE book_paragraphs SET content='沿岸' WHERE book_id=1 AND idx=1");
  f.db.prepare("INSERT INTO book_comments(id,book_id,paragraph_idx,content) VALUES(?,1,0,'legacy')").run(id);
  await f.call('PATCH', path, { content: 'new' }, 409);
  f.db.prepare("DELETE FROM book_comments WHERE id=?").run(id);
  assert.deepEqual(await f.list(), [highlight]);
  const promoted = await f.call('PATCH', path, { content: ' new ' });
  assert.deepEqual(promoted.comment, { ...cross, id, book_id: 1, from_who: 'human', content: 'new',
    created_at: promoted.comment.created_at, reply_to: null });
  await f.call('PATCH', path, { content: 'again' }, 404);
  assert.deepEqual(await f.list(), []);
  await f.tick(180000);
  assert.deepEqual(f.calls.map(c => c.content), ['web', 'new']);
});

test('fixed notification windows count surviving marks once per book, without excerpts', async t => {
  const f = await fixture(t);
  const a = await f.post();
  await f.post();
  await f.tick(100000);
  await f.post(earlier);
  const removed = await f.post(cross);
  await f.call('POST', '/v1/books/2/highlights', sample);
  assert.equal((await f.call('DELETE', '/v1/books/2/highlights/' + a.id)).deleted, 0);
  for (const n of [1, 0]) assert.equal((await f.call('DELETE', route + '/' + removed.id)).deleted, n);
  await f.tick(79999);
  assert.deepEqual(f.calls, []);
  await f.tick(1);
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0].event, 'highlight');
  assert.equal(f.calls[0].book_id, 1);
  assert.equal(f.calls[0].highlight_count, 2);
  assert.doesNotMatch(f.calls[0].content, /海风/);
  await f.call('DELETE', '/v1/books/2');
  await f.tick(100000);
  assert.equal(f.calls.length, 1);
  assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM book_highlights').get().n, 2);
});

test('the menu whitelist still accepts its six settings and rejects extras; new backups restore precisely', async t => {
  const f = await fixture(t);
  const settings = { 'coread-human-name': 'Me', 'coread-ai-name': 'Ada',
    'coread-ai-readers': JSON.stringify([{ name: 'Ada', color: 1 }]),
    'coread-font-size': '18', 'coread-brightness': '70', 'coread-night-mode': 'false' };
  assert.deepEqual(Object.keys(settings).sort(), [...SETTINGS].sort());
  const stored = '/v1/coread-backup/';
  await f.call('POST', stored + 'export', { settings: { ...settings, 'coread-highlight-count': '0' } }, 400);
  const empty = exportBackup(settings);
  const { highlight } = await f.post(cross);
  const exported = await f.call('POST', stored + 'export', { settings });
  const preview = await f.call('POST', stored + 'preview', { file: exported.file });
  assert.equal(preview.highlights, 1);
  assert.equal(preview.comments, 1);
  assert.equal((await f.call('POST', stored + 'restore', { token: preview.token, confirmed: true })).counts.highlights, 1);
  await f.tick(180000);
  assert.deepEqual(f.calls, []);
  const saved = exportBackup(settings);
  assert.equal(saved.data.book_highlights[0].reader, 'human');
  assert.equal(saved.counts.highlights, 1);
  const clear = previewBackup(empty);
  assert.throws(() => restoreBackup(clear.token, true, () => { throw new Error('disk full'); }), /disk full/);
  assert.deepEqual(await f.list(), [highlight]);
  restoreBackup(clear.token, true);
  assert.deepEqual(await f.list(), []);
  const headers = { ...ownerHeaders, 'x-coread-backup': '1' };
  for (const action of ['export', 'preview', 'restore']) {
    await f.call('POST', '/v1/backup/' + action, {}, 403, { 'x-coread-backup': '1' });
    await f.call('POST', '/v1/backup/' + action, {}, 403, { ...headers, origin: 'https://another.invalid' });
  }
  const { token } = await f.call('POST', '/v1/backup/preview', saved, 200, headers);
  const result = await f.call('POST', '/v1/backup/restore', { token, confirmed: true }, 200, headers);
  assert.deepEqual(result.settings, settings);
  assert.deepEqual(await f.list(), [highlight]);
  assert.deepEqual(exportBackup(settings).data, saved.data);
});

test('backup tampering fails before confirmation, and a mark invalidates an outstanding preview', async t => {
  const f = await fixture(t);
  await f.post();
  const saved = exportBackup();
  for (const patch of [{ id: 1 }, { reader: 'Ada' }, { book_id: 42 }, { sel_end_idx: 7 },
    { sel_end_para_idx: 0 }, { selected_text: 'wrong' }, { created_at: 'invalid' }, { extra: 0 }]) {
    const bad = structuredClone(saved);
    Object.assign(bad.data.book_highlights[0], patch);
    assert.throws(() => validateBackup(bad));
  }
  for (const patch of [{ id: 99 }, { paragraph_idx: 1, sel_start_idx: 0, sel_end_idx: 2, selected_text: '沿岸' }]) {
    const bad = structuredClone(saved);
    bad.data.book_highlights.push({ ...bad.data.book_highlights[0], ...patch });
    assert.throws(() => validateBackup(bad));
  }
  assert.throws(() => validateBackup({ ...saved, data: { ...saved.data, book_highlights: null } }));
  const preview = previewBackup(saved);
  await f.post(earlier);
  assert.throws(() => restoreBackup(preview.token, true), /changed after preview/);
  assert.equal((await f.list()).length, 2);
});

for (const fromFile of [false, true]) {
  test('legacy ' + (fromFile ? 'file' : 'upload') + ' preview checks title, text and ID, and warns about missing books', async t => {
    const f = await fixture(t);
    const legacy = exportBackup();
    delete legacy.data.book_highlights;
    delete legacy.counts.highlights;
    legacy.data.books.pop();
    legacy.data.book_paragraphs.pop();
    const { highlight } = await f.post(cross);
    await f.call('POST', '/v1/books/2/highlights', sample);
    const stored = '/v1/coread-backup/';
    const file = (await f.call('POST', stored + 'export', {})).file;
    const check = (backup, status) => {
      if (fromFile) writeFileSync(join(f.dir, 'backups', file), JSON.stringify(backup));
      return f.call('POST', stored + 'preview', fromFile ? { file } : { backup }, status);
    };
    for (const mutate of [b => b.books[0].title = 'Different', b => b.book_paragraphs[1].content = '变了',
      b => b.book_comments[0].id = highlight.id]) {
      const bad = structuredClone(legacy);
      mutate(bad.data);
      await check(bad, 400);
    }
    const summary = await check(legacy, 200);
    assert.equal(summary.dropped_highlights, 1);
    assert.equal(summary.highlights, 1);
    assert.match(summary.warning, /1 条划线/);
    assert.equal((await f.call('GET', '/v1/books/highlights')).highlights.length, 2);
    const result = await f.call('POST', stored + 'restore', { token: summary.token, confirmed: true });
    assert.equal(result.counts.warning, summary.warning);
    assert.deepEqual((await f.call('GET', '/v1/books/highlights')).highlights, [highlight]);
    assert.deepEqual(await f.list(), [highlight]);
    await f.tick(180000);
    assert.deepEqual(f.calls, []);
  });
}

test('list_highlights accepts numeric strings and rejects invalid book IDs', async t => {
  const f = await fixture(t);
  const { highlight } = await f.post();
  const list = book_id => handleTool('list_highlights', { book_id });
  assert.deepEqual(list('1'), [highlight]);
  assert.deepEqual(list('1'), list(1));
  assert.deepEqual(list('2'), []);
  assert.equal(list('99').error, 'Book not found');
  for (const id of ['', '0', '-1', '1.2', '1junk', '9007199254740992', true, [1], null]) {
    assert.equal(list(id).error, 'Invalid book_id');
  }
});

test('both notebook downloads sign the current web display name without changing the author ID', async t => {
  const f = await fixture(t);
  const { highlight } = await f.post();
  for (const path of [route, '/v1/books/highlights']) {
    const read = async encoded => {
      const headers = { ...ownerHeaders };
      if (encoded != null) headers['x-coread-human-name'] = encoded;
      const res = await fetch(f.origin + path + '?format=md', { headers });
      assert.equal(res.status, 200);
      return res.text();
    };
    const first = await read(encodeURIComponent(' 小舟 🙂 '));
    assert.match(first, /^小舟 🙂 · 第 1 段 · /m);
    const second = await read(encodeURIComponent('岩 & [山]* <月>'));
    assert.ok(second.includes('岩 &amp; \\[山\\]\\* &lt;月\\> · 第 1 段 · '));
    assert.doesNotMatch(second, /小舟|human/);
    assert.ok((await read('1.%20Reader')).includes('1\\. Reader · 第 1 段'));
    for (const encoded of [undefined, '', 'human', '%FF', '%0A%23x', 'x'.repeat(101)]) {
      assert.match(await read(encoded), /^我 · 第 1 段 · /m);
    }
  }
  assert.equal(highlight.from_who, 'human');
  assert.deepEqual(await f.list(), [highlight]);
  assert.deepEqual(handleTool('list_highlights', { book_id: 1 }), [highlight]);
});

test('Markdown escapes literal entities in titles and excerpts in both notebook downloads', async t => {
  const f = await fixture(t);
  const literal = 'A & B &copy; <x';
  f.db.prepare('UPDATE books SET title=? WHERE id=1').run(literal);
  f.db.prepare('UPDATE book_paragraphs SET content=? WHERE book_id=1 AND idx=1').run(literal);
  await f.post({ paragraph_idx: 1, sel_start_idx: 0, sel_end_idx: literal.length, selected_text: literal });
  for (const path of [route, '/v1/books/highlights']) {
    const md = await (await fetch(f.origin + path + '?format=md')).text();
    assert.match(md, /## 《A &amp; B &amp;copy; &lt;x》/);
    assert.match(md, /> A &amp; B &amp;copy; &lt;x/);
    assert.match(md, / UTC/);
  }
});

async function exportEpub(f) {
  const { default: AdmZip } = await import('adm-zip');
  const epub = await fetch(f.origin + '/v1/books/1/export?format=epub', { headers: ownerHeaders });
  assert.equal(epub.status, 200);
  assert.equal(epub.headers.get('content-type'), 'application/epub+zip');
  const archive = new AdmZip(Buffer.from(await epub.arrayBuffer()));
  return name => archive.readAsText('OEBPS/' + name);
}

test('Markdown keeps quotes; EPUB marks the second occurrence in the heading and continues in the body', async t => {
  const f = await fixture(t);
  await f.post({ ...sample, sel_end_para_idx: 1, sel_end_idx: 2, selected_text: '海风\n沿岸' });
  const md = await (await fetch(f.origin + '/v1/books/1/export?format=md', { headers: ownerHeaders })).text();
  assert.match(md, /> 海风\n> 沿岸/);
  assert.match(md, /原批注/);
  assert.doesNotMatch(md, /human|undefined/);
  const read = await exportEpub(f);
  const html = read('ch0.xhtml');
  assert.match(html, /🙂海风<span class="pencil">海风<\/span><\/h1>/);
  assert.match(html, /<span class="pencil">沿岸<\/span><\/p>/);
  assert.match(html, /原批注/);
  assert.doesNotMatch(html, /blockquote|human|undefined|class="hl"/);
  assert.match(read('style.css'), /\.pencil [^}]*text-decoration: underline wavy #787878/);
  assert.match(read('style.css'), /\.hl [^}]*background: #fce4ec/);
});

test('page fragments use full paragraph offsets, including leading spaces, emoji, and XML escaping', async t => {
  const f = await fixture(t);
  f.db.exec(`UPDATE book_paragraphs SET content='  🙂海风海风<&尾' WHERE book_id=1 AND idx=1;
    UPDATE book_paragraphs SET content='## 灯塔' WHERE book_id=1 AND idx=2;`);
  // A page break between the second 海 and 风 is absent from the stored range.
  const sel = { paragraph_idx: 1, sel_start_idx: 6, sel_end_idx: 10, selected_text: '海风<&' };
  await f.post(sel);
  await f.call('POST', '/v1/books/1/comment', { ...sel, sel_start_idx: 7, selected_text: '风<&', content: '看 <&> 这里' });
  const read = await exportEpub(f);
  const html = read('ch0.xhtml');
  assert.ok(html.includes('  🙂海风<span class="pencil">海</span><span class="hl pencil">风&lt;&amp;</span>尾</p>'));
  assert.match(html, /看 &lt;&amp;&gt; 这里/);
  assert.match(html, /class="ann-quote">"风&lt;&amp;"/);
  assert.match(read('ch1.xhtml'), /<h1>灯塔<\/h1>/);
});

test('overlapping selections survive a chapter boundary; image tokens remain indivisible', async t => {
  const f = await fixture(t);
  f.db.exec(`UPDATE book_paragraphs SET content='## 月亮升起' WHERE book_id=1 AND idx=2;
    UPDATE book_paragraphs SET content='前[IMG:a&b.png]后' WHERE book_id=1 AND idx=4`);
  const sel = { ...sample, sel_end_para_idx: 2, sel_end_idx: 2, selected_text: '海风\n沿岸\n月亮' };
  await f.post(sel);
  await f.post({ paragraph_idx: 1, sel_start_idx: 0, sel_end_para_idx: 2, sel_end_idx: 3, selected_text: '沿岸\n月亮升' });
  await f.call('POST', '/v1/books/1/comment', { ...sel, content: '跨章' });
  await f.post({ paragraph_idx: 4, sel_start_idx: 0, sel_end_idx: 15, selected_text: '前[IMG:a&b.png]后' });
  await f.call('POST', '/v1/books/1/comment', { paragraph_idx: 4, sel_start_idx: 5, sel_end_idx: 15, content: '图' });
  const read = await exportEpub(f);
  assert.match(read('ch0.xhtml'), /<span class="hl pencil">沿岸<\/span>/);
  const html = read('ch1.xhtml');
  assert.ok(html.includes('<span class="hl pencil">月亮</span><span class="pencil">升</span>起</h1>'));
  assert.match(html, /<span class="pencil">前<\/span><img src="images\/a&amp;b.png" [^>]+\/><span class="hl pencil">后<\/span>/);
  assert.match(html, /<img src="images\/test.jpg"/);
  assert.doesNotMatch(html, /\[IMG:|blockquote/);
});

test('quotes matched against a raw heading keep the stored occurrence, without a second match by text', async t => {
  const f = await fixture(t);
  await f.call('POST', '/v1/books/1/comment', { paragraph_idx: 0, selected_text: '海风', content: '自动定位' });
  await f.post(sample);
  const html = (await exportEpub(f))('ch0.xhtml');
  assert.ok(html.includes('🙂<span class="hl">海风</span><span class="pencil">海风</span>'), html);
});

test('EPUB trims one trailing unit on same-paragraph notes only and leaves stored offsets intact', async t => {
  const f = await fixture(t);
  f.db.exec(`UPDATE book_paragraphs SET content='灯🙂' WHERE book_id=1 AND idx=4;
    INSERT INTO book_comments(book_id,paragraph_idx,sel_start_idx,sel_end_idx,sel_end_para_idx,from_who,content)
    VALUES (1,0,4,7,NULL,'甲','heading'),(1,1,1,3,1,'甲','same'),(1,4,1,4,NULL,'甲','emoji'),
           (1,1,0,4,NULL,'甲','two over'),(1,1,0,5,2,'甲','cross paragraph'),(1,4,2,4,NULL,'甲','split pair');
    INSERT INTO book_highlights(book_id,reader,paragraph_idx,sel_start_idx,sel_end_idx,selected_text)
    VALUES (1,'human',2,0,5,'月亮升起')`);
  const offsets = () => f.db.prepare('SELECT id,sel_start_idx,sel_end_idx FROM book_comments ORDER BY id').all();
  const before = offsets();
  const html = (await exportEpub(f))('ch0.xhtml');
  assert.deepEqual([...html.matchAll(/<span class="hl">([^<]*)<\/span>/g)].map(m => m[1]), ['海风', '岸', '🙂']);
  assert.doesNotMatch(html, /pencil|�/);
  for (const note of ['two over', 'cross paragraph', 'split pair']) assert.ok(html.includes(note));
  assert.deepEqual(offsets(), before);
});

test('EPUB merges overlapping and touching ranges by style, preserving separate comment cards', async t => {
  const f = await fixture(t);
  const text = '甲乙丙丁戊己庚辛壬癸';
  f.db.prepare('UPDATE book_paragraphs SET content=? WHERE book_id=1 AND idx=1').run(text);
  for (const [start, end] of [[0, 5], [2, 6], [6, 9]]) {
    await f.post({ paragraph_idx: 1, sel_start_idx: start, sel_end_idx: end, selected_text: text.slice(start, end) });
  }
  f.db.exec(`INSERT INTO book_comments(book_id,paragraph_idx,sel_start_idx,sel_end_idx,from_who,content)
    VALUES (1,1,1,5,'甲','one'), (1,1,3,7,'甲','two'), (1,1,7,11,'甲','three')`);
  const read = await exportEpub(f);
  const html = read('ch0.xhtml');
  assert.ok(html.includes('<span class="pencil">甲</span><span class="hl pencil">乙丙丁戊己庚辛壬</span><span class="hl">癸</span>'));
  assert.doesNotMatch(read('style.css'), /\.hl\s*\{[^}]*(padding|border-radius)/);
  assert.equal(html.match(/class="ann"/g).length, 4);
});

test('invalid legacy coordinates and replies keep their notes without splitting a surrogate pair', async t => {
  const f = await fixture(t);
  f.db.exec(`INSERT INTO book_comments(book_id,paragraph_idx,sel_start_idx,sel_end_idx,sel_end_para_idx,from_who,content,reply_to)
    VALUES (1,0,1,3,NULL,'甲','半字',NULL),(1,0,2,4,9000000000,'甲','越界',NULL),
           (1,0,2,4,NULL,'甲','回信',1),(1,0,4,3,NULL,'甲','逆序',NULL)`);
  const html = (await exportEpub(f))('ch0.xhtml');
  assert.match(html, /🙂海风海风/);
  for (const note of ['半字', '越界', '回信', '逆序']) assert.ok(html.includes(note));
  assert.doesNotMatch(html, /class="(hl|pencil)|�/);
});
