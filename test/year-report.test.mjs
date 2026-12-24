import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { getDb, initDb } from '../lib/db.mjs';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'coread-year-'));
test.after(() => fs.rmSync(root, { recursive: true, force: true }));
process.env.ROOM_LOCK_PATH = path.join(root, 'door.json');
delete process.env.COREAD_PUBLIC_URL;
const { handleTool, tools } = await import('../lib/mcp-tools.mjs');
const { handleRequest } = await import('../lib/routes.mjs');
const { reportYear } = await import('../lib/year-report.mjs');

const year = reportYear();
function library(t, human) {
  initDb(path.join(fs.mkdtempSync(path.join(root, 'db-')), 'test.db'));
  const db = getDb();
  t.after(() => db.close());
  db.exec("INSERT INTO books (id, title, total_paragraphs) VALUES (1, '甲书 (某人)', 100), (2, '前年读完的', 10), (3, '只标了读完', 10)");
  const say = db.prepare('INSERT INTO book_comments (id, reply_to, from_who, content, created_at, book_id, paragraph_idx) VALUES (?, ?, ?, ?, ?, 1, 7)');
  say.run(1, null, human, '这里好看', `${year}-06-01 02:00:00`);
  say.run(2, 1, '小克', '我也觉得', `${year}-06-01 02:02:00`);
  say.run(3, null, '小机', '（整句都在 a  b 括号里）', `${year}-06-02 02:00:00`);
  say.run(4, 3, '小机', '自己接自己', `${year}-06-02 02:01:00`);
  db.prepare('INSERT INTO reading_daily (book_id, reading_date, seconds) VALUES (2, ?, 60)').run(`${year}-07-02`);
  db.prepare('INSERT INTO reading_finished (book_id, book_title, finished_at) VALUES (2, ?, ?), (3, ?, ?)').run('前年读完的', `${year - 1}-07-02`, '只标了读完', `${year}-07-02`);
}
async function open(url) {
  let status, body;
  const handled = await handleRequest({ method: 'GET', url, headers: {} }, { setHeader() {}, writeHead(s) { status = s; }, end(b) { body = b; } });
  if (status !== 200) return { handled, status };
  const window = {}; new Function('window', body)(window);
  return { handled, status, window };
}
const dataOf = r => r.path.replace(/index\.html\?r=(\w+)$/, 'r/$1/data.js');

test('the human is told apart by name before anything is counted', async t => {
  library(t, '小明');
  assert.match(handleTool('year_report', {}).ask, /小明、小克、小机/);
  const { whisper } = handleTool('year_report', { human: '小明' });
  assert.match(whisper, /50 到 150 字/);
  assert.match(whisper, /最近在看《甲书》，今年一共翻开过 3 本/);
  const { window } = await open(dataOf(handleTool('year_report', { ready: true })));
  assert.deepEqual(window.SLIPS.map(s => s.to), ['小机', '小克']);
  assert.equal(window.YEAR.copy.spring.n, 3);
  assert.match(window.YEAR.copy.spring.sub, /读完 <i>1<\/i> 本/);
  assert.equal(window.SLIPS[0].hot, null);
  assert.equal(window.SLIPS[0].first.say, '（整句都在 a b 括号里）');
  assert.equal(window.SLIPS[1].hot.n, 2);
  assert.match(handleTool('seal_letter', { content: '假的', from_who: '小明' }).error, /own name/);
});

test('the letter is sealed without being echoed and only shows on the last page', async t => {
  library(t, 'human');
  assert.ok(handleTool('year_report', {}).ask);
  assert.ok(handleTool('year_report', { human: 'human' }).whisper);
  assert.deepEqual(handleTool('seal_letter', { content: '明年</script>还一起读', from_who: '小克' }), { ok: '收好了' });
  assert.match(handleTool('seal_letter', { content: '长'.repeat(201), from_who: '小克' }).error, /too long/);
  const link = handleTool('year_report', { ready: true });
  assert.ok(!JSON.stringify(link).includes('还一起读'));
  assert.deepEqual(handleTool('year_report', { ready: true }), link);
  const { window } = await open(dataOf(link));
  assert.equal(window.YEARNOTES.length, 1);
  assert.equal(window.YEARNOTES[0].from, '小克');
  assert.match(window.YEARNOTES[0].text, /明年<\/script>还一起读\n\n——小克$/);
});

test('a report works without a letter, wrong ids find nothing, and the tool cards give nothing away', async t => {
  library(t, 'human');
  handleTool('year_report', { human: 'human' });
  assert.equal((await open(dataOf(handleTool('year_report', { ready: true })))).window.YEARNOTES.length, 0);
  assert.equal((await open(`/year/r/${'0'.repeat(24)}/data.js`)).status, 404);
  assert.doesNotMatch(JSON.stringify(tools.find(x => x.name === 'year_report')), /信|letter|打字机/);
});

test('a closed room keeps the report shut', t => {
  library(t, 'human');
  fs.writeFileSync(process.env.ROOM_LOCK_PATH, '{"locked":true}');
  t.after(() => fs.rmSync(process.env.ROOM_LOCK_PATH));
  assert.equal(handleTool('year_report', { ready: true }).error, 'door_locked');
});

test('nobody is shown a big zero for books they have not finished', async t => {
  library(t, 'human');
  const db = getDb(); db.exec('DELETE FROM reading_finished'); db.close();
  handleTool('year_report', { human: 'human' });
  const { spring, winter } = (await open(dataOf(handleTool('year_report', { ready: true })))).window.YEAR.copy;
  assert.doesNotMatch(spring.sub, /读完/);
  assert.notEqual(winter.n, 0);
});

test('hours are read off the clock of whoever opens the report, not the server', async t => {
  library(t, 'human');
  handleTool('year_report', { human: 'human' });
  getDb().prepare("INSERT INTO book_comments (id, from_who, content, created_at, book_id, paragraph_idx) VALUES (9, '小克', '跨年那句', ?, 1, 8)").run(`${year}-01-01 03:00:00`);
  const url = dataOf(handleTool('year_report', { ready: true })), at = async tz => (await open(`${url}?1&tz=${encodeURIComponent(tz)}`)).window.SLIPS.find(s => s.to === '小机').first.at;
  assert.equal(await at('Asia/Shanghai'), '06.02 10:00');
  assert.equal(await at('America/Chicago'), '06.01 21:00');
  assert.match(await at('Not/AZone'), /^06\.0[12] \d\d:00$/);
  const mine = async tz => (await open(`${url}?1&tz=${encodeURIComponent(tz)}`)).window.SLIPS.find(s => s.to === '小克').sum[1];
  assert.deepEqual([await mine('Asia/Shanghai'), await mine('America/Chicago')], [2, 1]);
});

test('one letter per machine however it spells its name, and a comment without a readable date is left out', async t => {
  library(t, 'human');
  handleTool('year_report', { human: 'human' });
  getDb().prepare("INSERT INTO book_comments (id, from_who, content, created_at, book_id, paragraph_idx) VALUES (9, '小克', '哪天写的不知道', '坏日期', 1, 8)").run();
  handleTool('seal_letter', { content: '头一封', from_who: 'ai' });
  handleTool('seal_letter', { content: '改过的', from_who: 'AI' });
  const { window } = await open(dataOf(handleTool('year_report', { ready: true })));
  assert.deepEqual(window.YEARNOTES.map(n => n.from), ['AI']);
  assert.match(window.YEARNOTES[0].text, /改过的/);
  assert.equal(window.SLIPS.find(s => s.to === '小克').sum[1], 1);
});
