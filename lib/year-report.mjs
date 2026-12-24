import crypto from 'crypto';
import { getDb } from './db.mjs';
import { isHuman, readerKey } from './reader-names.mjs';

export const LETTER_LIMIT = 200;
const HUMAN = '你';

const pad = n => String(n).padStart(2, '0');
const utc = s => new Date(String(s).replace(' ', 'T').replace(/(Z|[+-]\d\d:?\d\d)?$/, z => z || 'Z'));
// a moment as the clock on the wall of `zone` shows it, kept in the UTC fields; the reader's zone, since the server may sit in another country
function wallClock(zone) {
  const make = timeZone => new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' });
  let f; try { f = make(zone || undefined); } catch { f = make(); }
  return date => { if (Number.isNaN(+date)) return date; const v = Object.fromEntries(f.formatToParts(date).map(p => [p.type, Number(p.value)])); return new Date(Date.UTC(v.year, v.month - 1, v.day, v.hour, v.minute, v.second)); };
}
const esc = s => s.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const len = s => [...s].length;
const cut = (s, n) => [...s].slice(0, n).join('');
const short = t => t.split(/\s*[(（=【]|(?<=.)\s-/)[0].trim() || t.trim();
const book = (t, n = 12) => { const s = short(t); return `《${esc(len(s) <= n ? s : cut(s, n - 1) + '…')}》`; };
const day = d => `${pad(d.getUTCMonth() + 1)}.${pad(d.getUTCDate())}`;
const dateKey = d => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
const when = c => `${day(c.at)} ${pad(c.at.getUTCHours())}:${pad(c.at.getUTCMinutes())}`;
const maxBy = (list, score) => list.reduce((best, x) => {
  if (best === undefined) return x;
  const a = [score(x)].flat(), b = [score(best)].flat(), i = a.findIndex((v, k) => v !== b[k]);
  return i >= 0 && a[i] > b[i] ? x : best;
}, undefined);
const median = v => { const s = [...v].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

function clip(text, n, tail = false) {
  const s = (text.replace(/（[^）]*）/g, '').trim() || text).replace(/\s+/g, ' ').trim();
  if (len(s) <= n) return s;
  const parts = s.match(/[^。！？]+[。！？]?/g) || [s];
  let out = '';
  for (const p of tail ? parts.reverse() : parts) {
    if (out && len(out) + len(p) > n) break;
    out = tail ? p + out : out + p;
  }
  return len(out) <= n * 2 ? out : cut(out, n) + '…';
}

function waitText(sec) {
  const [, size, unit] = [[60, 1, '秒'], [3600, 60, '分钟'], [86400, 3600, '小时'], [Infinity, 86400, '天']].find(([top, unit]) => Math.round(sec / unit) * unit < top);
  return [Math.max(1, Math.round(sec / size)), unit];
}

function collect(db, year, human, zone) {
  const wall = wallClock(zone);
  const Y = String(year), titles = new Map(db.prepare('SELECT id, title FROM books').all().map(b => [b.id, b.title]));
  const all = new Map(), names = new Map();
  const nameOf = who => {
    if (isHuman(who, human)) return HUMAN;
    const key = readerKey(who) || 'ai';
    if (!names.has(key)) names.set(key, key === 'ai' ? 'AI' : who.trim());
    return names.get(key);
  };
  for (const c of db.prepare("SELECT * FROM book_comments WHERE TRIM(content) != '' ORDER BY id").all()) {
    if (!titles.has(c.book_id)) continue;
    const sent = utc(c.created_at);
    all.set(c.id, { id: c.id, parent: c.reply_to, who: nameOf(c.from_who), text: c.content.trim(), sent, at: wall(sent), book: c.book_id, para: c.paragraph_idx, sel: c.selected_text || '' });
  }
  const notes = [...all.values()].filter(c => c.at.getUTCFullYear() === year);

  const seen = new Map(), see = (d, b, who) => { const k = `${d}|${b}`; if (!seen.has(k)) seen.set(k, { d, b, who: new Set() }); seen.get(k).who.add(who); };
  for (const c of notes) see(dateKey(c.at), c.book, c.who);
  for (const r of db.prepare('SELECT reading_date d, book_id b FROM reading_daily WHERE seconds > 0').all()) if (r.d.startsWith(Y) && titles.has(r.b)) see(r.d, r.b, HUMAN);
  for (const r of db.prepare('SELECT DISTINCT reading_date d, book_id b, reader FROM reading_log WHERE seconds > 0').all()) if (r.d.startsWith(Y) && titles.has(r.b)) see(r.d, r.b, nameOf(r.reader));
  const rows = [...seen.values()], opened = new Set(rows.map(r => r.b)), crowd = new Map(), last = new Map();
  for (const r of rows) {
    crowd.set(r.b, new Set([...(crowd.get(r.b) || []), ...r.who]));
    if (r.d > (last.get(r.b) || '')) last.set(r.b, r.d);
  }

  const done = new Set(), shut = new Set(), marks = new Map();
  const finish = (b, at) => { if (!at || !titles.has(b)) return; shut.add(b); if (wall(utc(at)).getUTCFullYear() === year) done.add(b); };
  for (const r of db.prepare('SELECT book_id, finished_at FROM reading_finished').all()) finish(r.book_id, r.finished_at.length === 10 ? r.finished_at + ' 12:00:00' : r.finished_at);
  for (const p of db.prepare('SELECT p.*, b.total_paragraphs total FROM book_progress p JOIN books b ON b.id = p.book_id').all()) {
    finish(p.book_id, p.finished_at);
    if (p.page && p.total) marks.set(p.book_id, { at: p.last_opened_at || p.updated_at || '', pct: Math.min(99, Math.max(1, Math.round(p.page / p.total * 100))) });
  }
  for (const b of done) opened.add(b);
  let left = [...marks.keys()].filter(b => opened.has(b) && !shut.has(b));
  const shared = left.filter(b => crowd.get(b).size > 1);
  left = (shared.length ? shared : left).sort((a, b) => marks.get(b).at < marks.get(a).at ? -1 : 1);

  const gaps = notes.filter(c => all.has(c.parent) && all.get(c.parent).who !== c.who && c.sent >= all.get(c.parent).sent).map(c => (c.sent - all.get(c.parent).sent) / 1000);
  const spots = new Map();
  for (const c of notes) { const k = `${c.book}|${c.para}`; spots.set(k, [...(spots.get(k) || []), c]); }
  const voices = s => new Set(s.map(c => c.who)).size;
  return { titles, all, notes, opened, crowd, last, done, left, marks, gaps, days: new Set(rows.map(r => r.d)).size, together: new Set(rows.filter(r => r.who.size > 1).map(r => r.d)).size,
    crowded: maxBy([...spots.values()].filter(s => voices(s) > 1), s => [voices(s), s.length, s.reduce((n, c) => n + c.text.length, 0)]) };
}

function seasons(R) {
  const n = v => `<i>${v}</i>`, chars = R.notes.reduce((k, c) => k + len(c.text), 0), out = {};
  out.spring = { lead: '这一年，你们翻开了', n: R.opened.size, unit: '本书',
    sub: (R.done.size ? `读完 ${n(R.done.size)} 本<br>` : '') + (R.together ? `有 ${n(R.together)} 天，翻的是同一本` : `有 ${n(R.days)} 天，听得见翻页声`) };
  let sub = `一共 ${n(R.notes.length)} 条<br>散落在 ${n(new Set(R.notes.map(c => c.book)).size)} 本书里`;
  if (R.gaps.length) { const [v, unit] = waitText(median(R.gaps)); sub = `有 ${n(R.gaps.length)} 句，是接着对方的话写的<br>通常 ${n(v)} ${unit}，就有人接上`; }
  out.summer = { lead: '书页边上，你们写了', n: chars >= 10000 ? (chars / 10000).toFixed(1) : chars, unit: chars >= 10000 ? '万字' : '字', sub };
  if (R.crowded) out.autumn = { lead: '有一段话，旁边挤了', n: R.crowded.length, unit: '条批注', sub: `在${book(R.titles.get(R.crowded[0].book))}里` };
  else {
    const tally = new Map(); for (const c of R.notes) tally.set(c.book, (tally.get(c.book) || 0) + 1);
    const [b, k] = maxBy([...tally], e => e[1]) || [null, 0];
    out.autumn = { lead: '写得最满的那本，有', n: k, unit: '条批注', sub: b === null ? '明年写第一条' : `在${book(R.titles.get(b))}里` };
  }
  if (R.left.length) {
    const b = R.left.find(x => R.marks.get(x).pct >= 10) ?? R.left[0];
    out.winter = { lead: '夹着书签的，还有', n: R.left.length, unit: '本书', sub: `${book(R.titles.get(b))}停在 ${n(R.marks.get(b).pct + '%')}<br>不急，明年接着读` };
  } else if (!R.done.size) out.winter = { lead: '下雪之前，你们翻了', n: R.days, unit: '天书', sub: '书都还摊着<br>不急，明年接着读' };
  else out.winter = { lead: '今年读完的', n: R.done.size, unit: '本', sub: '没有夹着书签的了<br>书架空出第一格，明年接着读' };
  return out;
}

function receipt(R, who) {
  const me = R.notes.filter(c => c.who === who).sort((a, b) => a.sent - b.sent || a.id - b.id), title = c => short(R.titles.get(c.book));
  const books = new Map();
  for (const c of me) { if (!books.has(c.book)) books.set(c.book, [day(c.at), title(c), 0]); books.get(c.book)[2]++; }
  const root = id => { const path = new Set(); while (R.all.has(R.all.get(id).parent) && !path.has(id)) { path.add(id); id = R.all.get(id).parent; } return id; };
  const floors = new Map();
  for (const c of R.notes) { const k = root(c.id); floors.set(k, [...(floors.get(k) || []), c]); }
  const hot = (maxBy([...floors.values()].filter(f => f.some(c => c.who === who) && f.some(c => c.who !== who)), f => f.length) || []).sort((a, b) => a.sent - b.sent || a.id - b.id);
  const first = me[0], used = new Set([...hot.map(c => c.id), first.id]);
  const night = c => (c.at.getUTCHours() * 60 + c.at.getUTCMinutes() + 1440 - 330) % 1440;
  const pick = (list, score) => maxBy(list.length ? list : me, score);
  const late = pick(me.filter(c => !used.has(c.id)), night), long = pick(me.filter(c => !used.has(c.id) && c !== late), c => len(c.text));
  return { to: who, span: [`${first.at.getUTCFullYear()}.${day(first.at)}`, day(me.at(-1).at)], books: [...books.values()],
    first: { at: when(first), book: title(first), on: clip(first.sel, 24), say: clip(first.text, 60) },
    late: { at: when(late), book: title(late), say: clip(late.text, 70) },
    hot: hot.length ? { at: when(hot[0]), book: title(hot[0]), n: hot.length, talk: (hot.length > 2 ? hot.slice(-3, -1) : hot).map(c => [c.who, clip(c.text, 46, true)]) } : null,
    long: { at: when(long), book: title(long), n: len(long.text), say: clip(long.text, 90) },
    sum: [books.size, me.length, me.reduce((k, c) => k + len(c.text), 0)] };
}

export function reportYear(now = new Date()) {
  return now.getMonth() === 0 ? now.getFullYear() - 1 : now.getFullYear();
}

export function yearNumbers(db, year, human = '', zone = '') {
  const R = collect(db, year, human, zone), wrote = new Map();
  for (const c of R.notes) if (c.who !== HUMAN) wrote.set(c.who, (wrote.get(c.who) || 0) + 1);
  return { year, copy: seasons(R), slips: [...wrote].sort((a, b) => b[1] - a[1]).map(([who]) => receipt(R, who)) };
}

export function yearBooks(now = new Date()) {
  const db = getDb();
  try {
    const year = reportYear(now), R = collect(db, year, humanName(db)), shared = [...R.opened].filter(b => R.crowd.get(b)?.size > 1);
    const last = b => R.last.get(b) || '';
    const recent = (shared.length ? shared : [...R.opened]).sort((a, b) => last(b).localeCompare(last(a)));
    return { year, count: R.opened.size, recent: recent.slice(0, 3).map(b => `《${short(R.titles.get(b))}》`) };
  } finally { db.close(); }
}

const HUMAN_KEY = 'year-report-human';
const humanName = db => db.prepare('SELECT value FROM config WHERE key = ?').get(HUMAN_KEY)?.value || '';
const ensure = db => db.exec("CREATE TABLE IF NOT EXISTS year_letters (year INTEGER NOT NULL, from_who TEXT NOT NULL, content TEXT NOT NULL, created_at TEXT DEFAULT (datetime('now')), PRIMARY KEY (year, from_who))");

export function saveLetter({ content, from_who = 'ai' }, now = new Date()) {
  const text = String(content || '').trim(), who = String(from_who).trim() || 'ai';
  if (!text) return { error: 'empty' };
  if (len(text) > LETTER_LIMIT) return { error: `too long: ${len(text)} characters, the sheet holds ${LETTER_LIMIT}` };
  const db = getDb();
  try {
    if (isHuman(who, humanName(db))) return { error: 'from_who must be your own name' };
    ensure(db);
    db.prepare("INSERT INTO year_letters (year, from_who, content) VALUES (?, ?, ?) ON CONFLICT(year, from_who) DO UPDATE SET content = excluded.content, created_at = datetime('now')").run(reportYear(now), who, text);
    db.prepare('DELETE FROM year_letters WHERE year = ? AND from_who != ? AND reader_key(from_who) = reader_key(?)').run(reportYear(now), who, who);
    return { ok: true };
  } finally { db.close(); }
}

export function unknownNames(human) {
  const db = getDb();
  try {
    if (human) db.prepare('INSERT INTO config (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(HUMAN_KEY, String(human).trim());
    if (humanName(db)) return [];
    const names = db.prepare("SELECT DISTINCT TRIM(from_who) n FROM book_comments WHERE TRIM(content) != ''").all().map(r => r.n).filter(Boolean);
    const others = names.filter(n => !isHuman(n)).length;
    return others > 1 || others === names.length ? names : [];
  } finally { db.close(); }
}

export function reportId(now = new Date()) {
  const db = getDb(), key = `year-report-${reportYear(now)}`;
  try {
    const id = db.prepare('SELECT value FROM config WHERE key = ?').get(key)?.value || crypto.randomBytes(12).toString('hex');
    db.prepare('INSERT OR IGNORE INTO config (key, value) VALUES (?, ?)').run(key, id);
    return id;
  } finally { db.close(); }
}

export function reportScript(id, zone = '') {
  if (!/^[a-f0-9]{24}$/.test(id)) return null;
  const db = getDb();
  try {
    const row = db.prepare("SELECT key FROM config WHERE key LIKE 'year-report-%' AND value = ?").get(id);
    if (!row) return null;
    ensure(db);
    const year = Number(row.key.slice(12)), { copy, slips } = yearNumbers(db, year, humanName(db), zone), wall = wallClock(zone);
    const letters = db.prepare('SELECT from_who, content, created_at FROM year_letters WHERE year = ? ORDER BY created_at').all(year);
    const notes = letters.map(l => { const d = wall(utc(l.created_at)), from = readerKey(l.from_who) === 'ai' ? 'AI' : l.from_who; return { from, text: `${d.getUTCFullYear()}.${day(d)}\n\n${l.content}\n\n——${from}` }; });
    const js = v => JSON.stringify(v).replace(/</g, '\\u003c');
    return `window.YEAR=${js({ year, copy })};\nwindow.SLIPS=${js(slips)};\nwindow.YEARNOTES=${js(notes)};\n`;
  } finally { db.close(); }
}
