import { highlightCounts } from './book-highlights.mjs';
import { randomUUID } from 'node:crypto';
import { isHuman, readerKey, UNASSIGNED, validName } from './reader-names.mjs';

export const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isValidDate(date) {
  if (!DATE_RE.test(date)) return false;
  const parsed = new Date(`${date}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date;
}

export function shiftDate(date, days) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function calculateStreaks(rows, today) {
  const dates = [...new Set(rows.filter(row => Number(row.seconds) >= 60).map(row => row.reading_date))].sort();
  const dateSet = new Set(dates);
  let cursor = dateSet.has(today) ? today : shiftDate(today, -1);
  let currentStreak = 0;
  while (dateSet.has(cursor)) {
    currentStreak++;
    cursor = shiftDate(cursor, -1);
  }

  let longestStreak = 0;
  let run = 0;
  let previous = null;
  for (const date of dates) {
    run = previous && shiftDate(previous, 1) === date ? run + 1 : 1;
    longestStreak = Math.max(longestStreak, run);
    previous = date;
  }
  return { currentStreak, longestStreak, readingDays: dates.length };
}

export function mergeReadingBooks(timeRows, finishRows) {
  const books = new Map();
  for (const row of timeRows) books.set(row.id, { ...row, finished_at: null });
  for (const row of finishRows) {
    const current = books.get(row.id) || { id: row.id, title: row.title, total_seconds: 0, last_read_at: null };
    books.set(row.id, { ...current, title: current.title || row.title, finished_at: row.finished_at });
  }
  return [...books.values()].sort((a, b) => String(b.finished_at || b.last_read_at || '').localeCompare(String(a.finished_at || a.last_read_at || '')));
}

// AI reads far faster than 400 chars/minute, so a pure chars estimate can log 80+ hours in a day.
// Each row gets the real gap since the previous row in its session, capped by the chars estimate.
export const AI_CHARS_PER_MIN = 400;
export const AI_FIRST_READ_MAX_SECONDS = 60;

export function aiReadingSeconds(chars, gapSeconds) {
  const byChars = (Number(chars) || 0) / AI_CHARS_PER_MIN * 60;
  if (gapSeconds == null) return Math.min(byChars, AI_FIRST_READ_MAX_SECONDS);
  return Math.min(Math.max(Number(gapSeconds) || 0, 0), byChars);
}

const sqliteUtcMs = (value) => Date.parse(`${String(value).replace(' ', 'T')}Z`);

// rows: reading_log rows ordered by id. Only rows still holding the old chars estimate are rewritten,
// so seconds posted from elsewhere (e.g. /v1/ai-reading-time) stay untouched.
export function recomputeAiReadingRows(rows) {
  const lastSeen = new Map();
  const updates = [];
  for (const row of rows) {
    const at = sqliteUtcMs(row.created_at);
    const key = JSON.stringify([readerKey(row.reader), row.book_id, row.reading_date, row.session_id]);
    const prev = lastSeen.get(key);
    lastSeen.set(key, at);
    const byChars = (Number(row.chars) || 0) / AI_CHARS_PER_MIN * 60;
    if (Math.abs(Number(row.seconds) - byChars) > 0.01) continue;
    const gap = prev == null || Number.isNaN(at) || Number.isNaN(prev) ? null : (at - prev) / 1000;
    const seconds = aiReadingSeconds(row.chars, gap);
    if (Math.abs(seconds - Number(row.seconds)) > 0.001) updates.push({ id: row.id, seconds });
  }
  return updates;
}

// Serialize the lookup and insert across independent stdio, SSE and HTTP connections.
export function logAiReading(db, { reader, bookId, title, paragraphs, chars }, at) {
  db.transaction(() => {
    const now = at ?? new Date();
    const date = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const timestamp = now.toISOString().replace('T', ' ').slice(0, -1);
    const last = db.prepare(`SELECT session_id, created_at FROM reading_log
      WHERE book_id = ? AND reading_date = ? AND reader_key(reader) = ?
      AND created_at >= datetime(?, '-10 minutes') ORDER BY id DESC LIMIT 1`)
      .get(bookId, date, readerKey(reader), timestamp);
    const gap = last ? (now.getTime() - sqliteUtcMs(last.created_at)) / 1000 : null;
    db.prepare(`INSERT INTO reading_log
      (reader, session_id, book_id, book_title, reading_date, start_min, paragraphs, chars, seconds, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(reader, last?.session_id || `ai-${randomUUID()}`,
      bookId, title, date, now.getHours() * 60 + now.getMinutes(), paragraphs, chars, aiReadingSeconds(chars, gap), timestamp);
  }).immediate();
}

// Keep both transports on the same snapshot and use the same filter for every chart.
export function readingStats(db, { today, reader = 'human', bookId = null, details = true }) {
  if (!validName(reader)) throw Object.assign(new Error('Invalid reader'), { status: 400 });
  const key = readerKey(reader);
  const human = isHuman(key);
  const aiFilter = "reader_key(reader) NOT IN ('human', 'tongbao', '')";
  const where = [], params = [];
  if (!human) {
    if (key === 'ai') where.push(aiFilter);
    else {
      where.push('reader_key(reader) = ?');
      params.push(key === UNASSIGNED ? 'ai' : key);
    }
  }
  if (bookId != null) { where.push('book_id = ?'); params.push(bookId); }
  const filter = where.length ? 'WHERE ' + where.join(' AND ') : '';
  const dailySrc = human ? `(SELECT * FROM reading_daily ${filter})`
    : `(SELECT book_id, MAX(book_title) AS book_title, reading_date, SUM(seconds) AS seconds
        FROM reading_log ${filter} GROUP BY book_id, reading_date)`;
  const bookFilter = bookId == null ? [] : [bookId];
  return db.transaction(() => {
    const daily = db.prepare(`SELECT reading_date, SUM(seconds) AS seconds FROM ${dailySrc}
      GROUP BY reading_date ORDER BY reading_date DESC`).all(...params);
    const bookTimes = db.prepare(`SELECT d.book_id AS id, COALESCE(MAX(b.title), MAX(d.book_title), '已删除书籍') AS title,
      SUM(d.seconds) AS total_seconds, MIN(d.reading_date) AS first_read_at,
      MAX(d.${human && !details ? 'updated_at' : 'reading_date'}) AS last_read_at
      FROM ${dailySrc} d LEFT JOIN books b ON b.id = d.book_id GROUP BY d.book_id`).all(...params);
    const finishes = human ? db.prepare(`SELECT book_id AS id, book_title AS title, finished_at
      FROM reading_finished ${bookId == null ? '' : 'WHERE book_id = ?'}`).all(...bookFilter) : [];
    // Notes are shared annotations on the book or date, not proof of who read it.
    const notes = db.prepare(`SELECT n.*, COALESCE(b.title, n.book_title) AS book_title
      FROM reading_record_notes n LEFT JOIN books b ON b.id = n.book_id
      ${bookId == null ? '' : 'WHERE n.book_id = ?'} ORDER BY n.created_at DESC, n.id DESC`).all(...bookFilter);
    const marks = human ? highlightCounts(db, bookId) : {};
    const books = mergeReadingBooks(bookTimes, finishes);
    for (const book of books) book.highlight_count = marks[book.id] || 0;
    const result = {
      highlight_count: Object.values(marks).reduce((sum, n) => sum + n, 0), highlight_counts: marks,
      today, today_seconds: Number(daily.find(d => d.reading_date === today)?.seconds || 0),
      total_seconds: daily.reduce((sum, d) => sum + Number(d.seconds || 0), 0),
      ...calculateStreaks(daily, today), daily, books, notes,
    };
    if (details) {
      result.readers = db.prepare(`SELECT MIN(reader) AS name FROM reading_log WHERE ${aiFilter}
        GROUP BY reader_key(reader) ORDER BY MIN(id)`).all().map(r => readerKey(r.name) === 'ai' ? 'ai' : r.name.trim());
      result.by_day = db.prepare(`SELECT d.reading_date, d.book_id, COALESCE(b.title, d.book_title, '已删除书籍') AS title, d.seconds
        FROM ${dailySrc} d LEFT JOIN books b ON b.id = d.book_id ORDER BY d.reading_date DESC`).all(...params);
      result.sessions = db.prepare(human
        ? `SELECT session_id, book_id, reading_date, start_min, elapsed_ms FROM reading_checkpoints ${filter} ORDER BY reading_date DESC`
        : `SELECT reader_key(reader) AS reader, session_id, book_id, reading_date, MIN(start_min) AS start_min,
             CAST(SUM(seconds) * 1000 AS INTEGER) AS elapsed_ms FROM reading_log ${filter}
           GROUP BY reader_key(reader), book_id, reading_date, session_id ORDER BY reading_date DESC`).all(...params);
    }
    return result;
  })();
}
