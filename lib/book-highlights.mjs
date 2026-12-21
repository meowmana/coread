// A human owns the pencil. The browser resolves the stable key to its local display name.
import { isHuman, validName } from './reader-names.mjs';

const HUMAN_READER = 'human';
const excerpt = `SELECT h.id, h.book_id, h.reader, h.paragraph_idx, h.sel_start_idx, h.sel_end_idx,
  h.sel_end_para_idx, h.selected_text, h.created_at, b.title AS book_title
  FROM book_highlights h JOIN books b ON h.book_id = b.id`;
const display = row => ({ ...row, from_who: row.reader });

// Allocate inside each INSERT. A later conversion can keep its ID even after intervening
// comments. Read both high-water marks, including deleted IDs. Never edit sqlite_sequence.
export const nextAnnotationId = `(1 + MAX(
  COALESCE((SELECT MAX(id) FROM book_comments), 0),
  COALESCE((SELECT MAX(id) FROM book_highlights), 0),
  COALESCE((SELECT MAX(seq) FROM sqlite_sequence WHERE name IN ('book_comments','book_highlights')), 0)
))`;

export function highlightCounts(db, bookId = null) {
  const rows = db.prepare('SELECT book_id, COUNT(*) AS n FROM book_highlights ' +
    (bookId === null ? '' : 'WHERE book_id = ? ') + 'GROUP BY book_id')
    .all(...(bookId === null ? [] : [bookId]));
  return Object.fromEntries(rows.map(r => [r.book_id, r.n]));
}

export function bookHighlights(db, bookId) {
  return db.prepare(`${excerpt} WHERE h.book_id = ? ORDER BY h.paragraph_idx, h.sel_start_idx,
    COALESCE(h.sel_end_para_idx, h.paragraph_idx), h.sel_end_idx, h.id`).all(bookId).map(display);
}

// Match half-open ranges, including selections that start on an earlier page.
// A browser page may have gaps (hidden paragraphs) and two partial edges.
export function pageHighlights(db, bookId, paragraphs) {
  if (!paragraphs.length) return [];
  const lo = paragraphs[0].idx, hi = paragraphs.at(-1).idx;
  const rows = db.prepare(`${excerpt} WHERE h.book_id = ? AND h.paragraph_idx <= ?
    AND COALESCE(h.sel_end_para_idx, h.paragraph_idx) >= ?
    ORDER BY h.paragraph_idx, h.sel_start_idx, h.id`).all(bookId, hi, lo);
  if (paragraphs[0].start_offset == null) return rows.map(display);
  return rows.filter(h => {
    const last = h.sel_end_para_idx ?? h.paragraph_idx;
    return paragraphs.some(p => p.idx >= h.paragraph_idx && p.idx <= last &&
      (p.idx !== h.paragraph_idx || p.end_offset > h.sel_start_idx) &&
      (p.idx !== last || p.start_offset < h.sel_end_idx));
  }).map(display);
}

const offset = n => Number.isSafeInteger(n) && n >= 0;
const positive = n => offset(n) && n > 0;

export function ensureHighlightSchema(db) {
  db.transaction(() => db.exec(`
    CREATE TABLE IF NOT EXISTS book_highlights (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      book_id INTEGER NOT NULL,
      reader TEXT NOT NULL CHECK (reader = 'human'),
      paragraph_idx INTEGER NOT NULL CHECK (paragraph_idx >= 0),
      sel_start_idx INTEGER NOT NULL CHECK (sel_start_idx >= 0),
      sel_end_idx INTEGER NOT NULL CHECK (sel_end_idx > 0),
      sel_end_para_idx INTEGER,
      selected_text TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CHECK (CASE WHEN sel_end_para_idx IS NULL THEN sel_end_idx > sel_start_idx
                  ELSE sel_end_para_idx > paragraph_idx END)
    );
    CREATE UNIQUE INDEX IF NOT EXISTS book_highlights_range ON book_highlights
      (book_id, reader, paragraph_idx, sel_start_idx, COALESCE(sel_end_para_idx, paragraph_idx), sel_end_idx);
    CREATE TRIGGER IF NOT EXISTS book_highlights_cleanup AFTER DELETE ON books
      BEGIN DELETE FROM book_highlights WHERE book_id = OLD.id; END;
  `))();
}

class HighlightError extends Error {
  constructor(status, code) { super(code); this.status = status; }
}
function invalid() { throw new HighlightError(400, 'invalid_selection'); }
function stale() { throw new HighlightError(409, 'selection_mismatch'); }

// Coordinates refer to the full displayed paragraph, never a page fragment or a code-point index.
function selection(data, readRange, strict = false) {
  const { paragraph_idx: first, sel_end_para_idx, sel_start_idx: start, sel_end_idx: end, selected_text } = data ?? {};
  const last = sel_end_para_idx ?? first;
  if (!offset(first) || !offset(last) || last < first || last - first >= 256 ||
      !offset(start) || !positive(end) || (first === last && end <= start) ||
      typeof selected_text !== 'string' || !selected_text.trim() || selected_text.length > 32768) invalid();
  const paragraphs = readRange(first, last);
  if (paragraphs.length !== last - first + 1) invalid();
  const parts = [];
  let size = last - first;
  for (let i = first; i <= last; ++i) {
    const raw = paragraphs[i - first];
    if (typeof raw !== 'string') invalid();
    const line = raw.replace(/^#+\s*/, '');
    if (/^\[IMG:[^\]]+\]$/.test(line)) invalid();
    const from = i === first ? start : 0;
    const to = i === last ? end : line.length;
    if (to > line.length || from > to || (from === to && (i === first || i === last))) invalid();
    size += to - from;
    if (size > 32768) invalid();
    parts.push(line.slice(from, to));
  }
  const text = parts.join('\n');
  if (!text.trim() || /[\uD800-\uDFFF]/u.test(text)) invalid();
  // DOM selections may add a line break between block elements. Persist only the original.
  const comparable = s => s.trim().replace(/\s+/gu, ' ');
  if (strict ? text !== selected_text : comparable(text) !== comparable(selected_text)) stale();
  return { first, start, last: first === last ? null : last, end, text };
}

// SQLite CURRENT_TIMESTAMP is UTC. Only accept its format or an explicit ISO timestamp.
function parseTime(value) {
  if (typeof value !== 'string' ||
      !/^\d{4}-\d\d-\d\d[ T]\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:?\d\d)?$/i.test(value)) return NaN;
  const raw = value.replace(' ', 'T');
  return Date.parse(/(?:Z|[+-]\d\d:?\d\d)$/i.test(raw) ? raw : raw + 'Z');
}

export function checkHighlightBackup(rows, paragraphAt, commentIds) {
  const seen = new Set();
  for (const row of rows) {
    if (row.reader !== HUMAN_READER || commentIds.has(row.id) || !positive(row.id) || !positive(row.book_id) ||
        !Number.isFinite(parseTime(row.created_at)) ||
        row.sel_end_para_idx === row.paragraph_idx) invalid();
    const s = selection(row, (first, last) =>
      Array.from({ length: last - first + 1 }, (_, n) => paragraphAt(row.book_id, first + n)), true);
    const key = [row.book_id, row.reader, s.first, s.start, s.last, s.end].join(':');
    if (seen.has(key)) invalid();
    seen.add(key);
  }
}

function requireBook(db, bookId) {
  if (!db.prepare('SELECT 1 FROM books WHERE id = ?').get(bookId)) throw new HighlightError(404, 'book_not_found');
}

async function readSelection(req) {
  const maxBytes = 256 * 1024;
  const chunks = [];
  let bytes = 0;
  // Limit both fixed and chunked bodies before decoding or opening a database handle.
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    bytes += Buffer.byteLength(chunk);
    if (bytes > maxBytes) {
      req.resume();
      throw new HighlightError(413, 'selection_too_large');
    }
    chunks.push(Buffer.from(chunk));
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw new HighlightError(400, 'invalid_json'); }
}

// The owner key is optional in a local room. Never treat an AI name as a human signature.
function checkWriter(req, q, ownerKey) {
  if ((ownerKey && req.headers['x-owner-key'] !== ownerKey) ||
      q.getAll('reader').some(key => !isHuman(key)) || q.getAll('reader').length > 1) {
    throw new HighlightError(403, 'read_only');
  }
  if (req.headers.origin) {
    let host;
    try { host = new URL(req.headers.origin).host; } catch {}
    if (!host || host !== req.headers.host) throw new HighlightError(403, 'cross_origin');
  }
}

// Old libraries may have no paragraph index. Read the bounded range in one pass.
function bookSelection(db, bookId, data, strict = false) {
  return selection(data, (first, last) => db.prepare(`SELECT idx, content FROM book_paragraphs
    WHERE book_id = ? AND idx BETWEEN ? AND ? ORDER BY idx LIMIT 257`)
    .all(bookId, first, last).map((row, n) => row.idx === first + n ? row.content : null), strict);
}

function addHighlight(db, bookId, reader, body) {
  return db.transaction(() => {
    requireBook(db, bookId);
    const s = bookSelection(db, bookId, body);
    const args = [bookId, reader, s.first, s.start, s.last, s.end];
    const get = db.prepare(`${excerpt} WHERE h.book_id = ? AND h.reader = ? AND h.paragraph_idx = ?
      AND h.sel_start_idx = ? AND h.sel_end_para_idx IS ? AND h.sel_end_idx = ?`);
    let row = get.get(...args);
    const created = !row;
    if (created) {
      db.prepare(`INSERT INTO book_highlights
        (id, book_id, reader, paragraph_idx, sel_start_idx, sel_end_para_idx, sel_end_idx, selected_text)
        VALUES (${nextAnnotationId}, ?, ?, ?, ?, ?, ?, ?)`).run(...args, s.text);
      row = get.get(...args);
    }
    if (row.selected_text !== s.text) stale();
    return { ok: true, id: row.id, created, highlight: display(row) };
  }).immediate();
}

function changeHighlight(db, bookId, reader, id, deleting, body) {
  return db.transaction(() => {
    requireBook(db, bookId);
    const row = db.prepare('SELECT * FROM book_highlights WHERE book_id = ? AND id = ?').get(bookId, id);
    if (!row) {
      if (deleting) return { ok: true, deleted: 0 };
      throw new HighlightError(404, 'highlight_not_found');
    }
    if (row.reader !== reader) throw new HighlightError(403, 'not_author');
    db.prepare('DELETE FROM book_highlights WHERE id = ? AND book_id = ?').run(id, bookId);
    if (deleting) return { ok: true, deleted: 1 };

    if (typeof body?.content !== 'string' || !body.content.trim() || body.content.length > 32768 ||
        /[\uD800-\uDFFF]/u.test(body.content)) throw new HighlightError(400, 'invalid_content');
    bookSelection(db, bookId, row, true);
    if (db.prepare('SELECT 1 FROM book_comments WHERE id = ?').get(id)) throw new HighlightError(409, 'id_conflict');
    db.prepare(`INSERT INTO book_comments (id, book_id, paragraph_idx, sel_start_idx, sel_end_idx, sel_end_para_idx,
      selected_text, from_who, content, reply_to) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`)
      .run(id, bookId, row.paragraph_idx, row.sel_start_idx, row.sel_end_idx, row.sel_end_para_idx,
        row.selected_text, reader, body.content.trim());
    const comment = db.prepare(`SELECT id, book_id, paragraph_idx, sel_start_idx, sel_end_idx, sel_end_para_idx,
      selected_text, from_who, content, reply_to, created_at FROM book_comments WHERE id = ?`).get(id);
    return { ok: true, id, comment };
  }).immediate();
}

export const escapeMd = s => String(s).replace(/&/g, '&amp;').replace(/([\\`*_{}[\]()#+!|~>])/g, '\\$1').replace(/</g, '&lt;');
export function quoteMarkdown(text) {
  return text.split(/\r\n?|\n/).map(line => '> ' + escapeMd(line)).join('\n');
}

// The nickname belongs to this browser. Use it only when rendering the download.
function exportSignature(encoded) {
  if (!encoded) return '我';
  let name;
  try { name = decodeURIComponent(encoded); } catch { return '我'; }
  if (!validName(name) || /[\r\n\u2028\u2029]/.test(name) || name.trim() === HUMAN_READER) return '我';
  // A signature starts a paragraph. Escape leading Markdown list markers too.
  return escapeMd(name.trim()).replace(/^([+-])(?=\s)/, '\\$1').replace(/^(\d{1,9})\.(?=\s)/, '$1\\.');
}

function markdown(res, highlights, signature) {
  const lines = ['# 共读室 · 摘抄', ''];
  const groups = new Map();
  for (const h of highlights) {
    if (!groups.has(h.book_id)) groups.set(h.book_id, []);
    groups.get(h.book_id).push(h);
  }
  for (const rows of groups.values()) {
    const title = escapeMd(rows[0].book_title).replace(/[\r\n]+/g, ' ');
    lines.push('## 《' + title + '》', '');
    for (const h of rows) {
      const when = new Date(parseTime(h.created_at)).toISOString().slice(0, 19).replace('T', ' ') + ' UTC';
      lines.push(quoteMarkdown(h.selected_text),
        '', signature + ' · 第 ' + (h.paragraph_idx + 1) + ' 段 · ' + when, '');
    }
  }
  res.writeHead(200, { 'Content-Type': 'text/markdown; charset=utf-8',
    'Content-Disposition': 'attachment; filename="highlights.md"' });
  res.end(lines.join('\n'));
}

export async function handleHighlights(req, res, match, { getDb, json, ownerKey, onComment, onHighlight }) {
  res.setHeader('Cache-Control', 'private, no-store');
  const bookId = match[1] == null ? null : Number(match[1]), id = match[2] == null ? null : Number(match[2]);
  if ((bookId !== null && !positive(bookId)) || (id !== null && !positive(id))) {
    return json(res, 400, { error: 'invalid_id' });
  }
  const methods = bookId === null ? ['GET'] : id === null ? ['GET', 'POST'] : ['PATCH', 'DELETE'];
  if (!methods.includes(req.method)) return json(res, 405, { error: 'method_not_allowed' });
  let db;
  try {
    const q = new URL(req.url, 'http://localhost').searchParams;
    if (req.method !== 'GET') checkWriter(req, q, ownerKey);
    const reader = HUMAN_READER;
    const hasBody = req.method === 'POST' || req.method === 'PATCH' ||
      (req.method === 'DELETE' && (Number(req.headers['content-length']) > 0 || req.headers['transfer-encoding']));
    const body = hasBody ? await readSelection(req) : null;
    if ((body?.reader != null && !isHuman(body.reader)) || (body?.from_who != null && !isHuman(body.from_who))) {
      throw new HighlightError(403, 'read_only');
    }
    db = getDb(req.method === 'GET');
    if (req.method === 'POST') {
      const result = addHighlight(db, bookId, reader, body);
      json(res, 200, result);
      if (result.created) onHighlight?.(result.highlight, db);
      return;
    }
    if (id !== null) {
      const result = changeHighlight(db, bookId, reader, id, req.method === 'DELETE', body);
      json(res, 200, result);
      if (result.comment) onComment?.(result.comment);
      return;
    }
    if (bookId !== null) requireBook(db, bookId);
    const highlights = bookId === null
      ? db.prepare(`${excerpt} ORDER BY h.created_at DESC, h.id DESC`).all().map(display)
      : bookHighlights(db, bookId);
    if (q.get('format') === 'md') {
      return markdown(res, highlights, exportSignature(req.headers['x-coread-human-name']));
    }
    return json(res, 200, { highlights });
  } catch (e) {
    if (e instanceof HighlightError) return json(res, e.status, { error: e.message });
    console.error('[book-highlights]', e.code || 'storage_error');
    if (!res.headersSent) return json(res, 500, { error: 'highlight_storage_error' });
  } finally {
    db?.close();
  }
}
