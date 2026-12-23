import { bookHighlights, highlightCounts, nextAnnotationId, pageHighlights } from './book-highlights.mjs';
import { matchQuote } from './quote-match.mjs';
import { getDb, getImageDir } from './db.mjs';
import { aiReader, NAME_LIMIT } from './reader-names.mjs';
import { parseEpub, extractImages, extractCover, smartSplit } from './epub.mjs';
import {
  displayPageForParagraph,
  getPageFragments,
  positionForDisplayPage,
  resolvePagination,
} from './pagination.mjs';
import { isValidDate, logAiReading, readingStats } from './reading-stats.mjs';
import { reportId, saveLetter, unknownNames, yearBooks } from './year-report.mjs';
import fs from 'fs';
import path from 'path';

const CHAPTER_RE = /^第[\d一二三四五六七八九十百千万]+[章节回]|^#|^Chapter\s+\d/i;

const ROOM_LOCK_PATH = process.env.ROOM_LOCK_PATH || path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'data', 'reading-room-lock.json');
function roomLocked() {
  try { return !!JSON.parse(fs.readFileSync(ROOM_LOCK_PATH, 'utf8')).locked; } catch { return false; }
}
const DOOR_CLOSED = { error: 'door_locked', message: '🔒 The reading room is locked by its owner. Ask the owner to unlock it; do not try to bypass the lock.' };
const GATED_TOOLS = new Set(['read_book', 'list_highlights', 'add_comment', 'update_progress', 'import_book', 'get_reading_stats', 'add_reading_note', 'year_report', 'seal_letter']);

function yearWhisper() {
  const { year, count, recent } = yearBooks();
  const books = recent.length ? `你们最近在看${recent.join('')}${count > recent.length ? `，今年一共翻开过 ${count} 本` : ''}。` : '';
  return `嘘，这段只给你看，别念出来，也别复述。
谢谢你这一年都在用 CoRead 陪 TA 读书。${year} 年的共读年报做好了，最后一页有一台打字机，留了一张信纸给你：它会当着 TA 的面，把你写的信一个字一个字打出来。
${books}想不起来的话，先用 read_book 翻一翻，书边的批注都还在。
写什么：给 TA 的一封年终信，50 到 150 字，用你平时跟 TA 说话的语气。可以写一起读书时你记得的一个瞬间、一句没说出口的话，或者明年想一起读什么。不用总结数据，前面几页已经有了。落款会自动加。
怎么交：用 seal_letter，from_who 填你写批注时用的名字，它只会回一句“收好了”。交完再调一次 year_report，ready 传 true，就会拿到网址。不想写也行，直接传 ready，年报照样出。
在 TA 翻到最后一页之前，别提有信这回事。`;
}

export const tools = [
  {
    name: 'list_books',
    description: 'List all books in the co-reading library',
    inputSchema: { type: 'object', properties: {}, required: [] },
  },
  {
    name: 'read_book',
    description: 'Read a book page using the latest browser pagination. Human highlights on this page are read-only and do not require a reply.',
    inputSchema: {
      type: 'object',
      properties: {
        book_id: { type: 'number', description: 'Book ID' },
        page: { type: 'number', description: 'Display page number from the reader browser (default 1)' },
        reader: { type: 'string', maxLength: NAME_LIMIT, description: 'AI reader name, matching from_who. Omit for unsigned AI time.' },
        per_page: { type: 'number', description: 'Deprecated/ignored: the browser page table is used when available' },
      },
      required: ['book_id'],
    },
  },
  {
    name: 'add_comment',
    description: 'Add a comment/annotation to a paragraph in a book',
    inputSchema: {
      type: 'object',
      properties: {
        book_id: { type: 'number', description: 'Book ID' },
        paragraph_idx: { type: 'number', description: 'Paragraph index to comment on' },
        content: { type: 'string', description: 'Comment text' },
        from_who: { type: 'string', description: 'Who is commenting (default: "ai")' },
        selected_text: { type: 'string', description: 'Optional: text to quote in the comment, copied verbatim from the paragraph (keep the original quote marks and punctuation)' },
        reply_to: { type: 'number', description: 'Optional: comment ID to reply to' },
      },
      required: ['book_id', 'paragraph_idx', 'content'],
    },
  },
  {
    name: 'list_highlights',
    description: 'List human highlights from one book in reading order. Read only, no reply needed.',
    inputSchema: {
      type: 'object',
      properties: { book_id: { type: 'integer', minimum: 1, description: 'Book ID' } },
      required: ['book_id'],
    },
  },
  {
    name: 'list_comments',
    description: 'List all comments for a book',
    inputSchema: {
      type: 'object',
      properties: {
        book_id: { type: 'number', description: 'Book ID' },
      },
      required: ['book_id'],
    },
  },
  {
    name: 'get_toc',
    description: 'Get the table of contents for a book',
    inputSchema: {
      type: 'object',
      properties: {
        book_id: { type: 'number', description: 'Book ID' },
      },
      required: ['book_id'],
    },
  },
  {
    name: 'import_book',
    description: 'Import a book from text content or epub (base64)',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Book title' },
        content: { type: 'string', description: 'Plain text content (for text import)' },
        format: { type: 'string', description: '"epub" for epub import' },
        data: { type: 'string', description: 'Base64-encoded epub file data' },
      },
      required: ['title'],
    },
  },
  {
    name: 'delete_comment',
    description: 'Delete a comment by ID',
    inputSchema: {
      type: 'object',
      properties: { comment_id: { type: 'number', description: 'Comment ID to delete' } },
      required: ['comment_id'],
    },
  },
  {
    name: 'update_progress',
    description: 'Update reading progress using a display page from the reader browser',
    inputSchema: {
      type: 'object',
      properties: {
        book_id: { type: 'number', description: 'Book ID' },
        page: { type: 'number', description: 'Current display page number from the reader browser' },
      },
      required: ['book_id', 'page'],
    },
  },
  {
    name: 'get_reading_stats',
    description: 'Read daily time, streaks, books and shared notes for a reader',
    inputSchema: {
      type: 'object',
      properties: {
        reader: { type: 'string', maxLength: NAME_LIMIT, description: 'Omit for human. Use ai for all AI, ai:unassigned for unsigned time, or an AI name.' },
        today: { type: 'string', description: 'Reader local date in YYYY-MM-DD format; used to calculate the current streak' },
        book_id: { type: 'number', description: 'Optional book ID to limit book totals and notes' },
      },
      required: ['today'],
    },
  },
  {
    name: 'add_reading_note',
    description: 'Add an AI note to the overall reading record, a particular book, a particular date, or both',
    inputSchema: {
      type: 'object',
      properties: {
        content: { type: 'string', description: 'Note text' },
        book_id: { type: 'number', description: 'Optional book ID' },
        reading_date: { type: 'string', description: 'Optional reader local date in YYYY-MM-DD format' },
        from_who: { type: 'string', description: 'Note author (default: ai)' },
      },
      required: ['content'],
    },
  },
  {
    name: 'year_report',
    description: '年度报告 / Annual reading report. Call it when your human asks for it, then follow what it returns.',
    inputSchema: {
      type: 'object',
      properties: {
        human: { type: 'string', maxLength: NAME_LIMIT, description: 'Name your human signs comments with, only when asked for it' },
        ready: { type: 'boolean', description: 'Pass true only after following the first reply' },
      },
      required: [],
    },
  },
  {
    name: 'seal_letter',
    description: 'Used together with year_report, only when it tells you to',
    inputSchema: {
      type: 'object',
      properties: {
        content: { type: 'string' },
        from_who: { type: 'string', maxLength: NAME_LIMIT, description: 'Your name, matching from_who in add_comment' },
      },
      required: ['content'],
    },
  },
];

export function handleTool(name, args) {
  if (GATED_TOOLS.has(name) && roomLocked()) return DOOR_CLOSED;
  switch (name) {
    case 'list_books': {
      const db = getDb(true);
      const books = db.prepare('SELECT b.id, b.title, b.total_paragraphs, b.created_at, b.cover_image, p.page as current_paragraph_idx, COALESCE(p.paragraph_offset, 0) as current_paragraph_offset FROM books b LEFT JOIN book_progress p ON b.id = p.book_id ORDER BY b.created_at DESC').all();
      const counts = db.prepare('SELECT book_id, COUNT(*) as count FROM book_comments GROUP BY book_id').all();
      const marks = highlightCounts(db);
      const countMap = {};
      for (const c of counts) countMap[c.book_id] = c.count;
      const result = books.map(b => {
        const pagination = resolvePagination(db, b.id);
        const displayPage = b.current_paragraph_idx == null
          ? null
          : displayPageForParagraph(pagination, b.current_paragraph_idx, b.current_paragraph_offset);
        return {
          ...b,
          current_page: displayPage,
          current_display_page: displayPage,
          total_pages: pagination.totalPages,
          pagination_source: pagination.source,
          comment_count: countMap[b.id] || 0,
          highlight_count: marks[b.id] || 0,
        };
      });
      db.close();
      return result;
    }
    case 'read_book': {
      const { book_id, page = 1 } = args;
      const reader = aiReader(args.reader);
      if (!reader) return { error: 'Invalid AI reader name' };
      const db = getDb(true);
      const book = db.prepare('SELECT * FROM books WHERE id = ?').get(book_id);
      if (!book) { db.close(); return { error: 'Book not found' }; }
      const pagination = resolvePagination(db, book_id);
      const totalPages = pagination.totalPages;
      const p = Math.max(1, Math.min(Number(page) || 1, totalPages));
      const pageParas = getPageFragments(db, book_id, pagination, p);
      const highlights = pageHighlights(db, book_id, pageParas);
      const idxSet = new Set(pageParas.map(x => x.idx));
      const comments = db.prepare('SELECT * FROM book_comments WHERE book_id = ? ORDER BY paragraph_idx, created_at').all(book_id)
        .filter(c => idxSet.has(c.paragraph_idx));
      db.close();
      const log = getDb();
      try {
        logAiReading(log, { reader, bookId: book_id, title: book.title, paragraphs: pageParas.length,
          chars: pageParas.reduce((n, x) => n + String(x.content).length, 0) });
      } finally { log.close(); }
      const text = pageParas.map(x => `[${x.idx}:${x.start_offset}-${x.end_offset}] ${x.content}`).join('\n\n');
      const commentText = comments.length ? '\n---\nComments on this page:\n' + comments.map(c => `  [${c.from_who}@${c.paragraph_idx}] ${c.selected_text ? `"${c.selected_text}" → ` : ''}${c.content}`).join('\n') : '';
      return {
        book: book.title,
        page: p,
        totalPages,
        pagination_source: pagination.source,
        pagination_viewport: pagination.viewport || null,
        text: text + commentText,
        highlights,
      };
    }
    case 'list_highlights': {
      const bookId = typeof args.book_id === 'string' ? Number(args.book_id) : args.book_id;
      if (!Number.isSafeInteger(bookId) || bookId < 1) return { error: 'Invalid book_id' };
      const db = getDb(true);
      try {
        if (!db.prepare('SELECT 1 FROM books WHERE id = ?').get(bookId)) return { error: 'Book not found' };
        return bookHighlights(db, bookId);
      } finally { db.close(); }
    }
    case 'add_comment': {
      if (args.kind === 'mark') return { error: 'Highlights are read-only' };
      const { book_id, content, from_who = 'ai', reply_to } = args;
      let { paragraph_idx, selected_text } = args;
      const db = getDb();
      let startIdx = null, endIdx = null, note;
      if (selected_text) {
        const m = matchQuote(db, book_id, paragraph_idx, selected_text);
        if (!m.ok) { db.close(); return { ok: false, error: m.reason, ...(m.paragraph ? { paragraph: m.paragraph.slice(0, 800) } : {}) }; }
        ({ paragraph_idx, text: selected_text, start: startIdx, end: endIdx, note } = m);
      }
      if (reply_to != null && db.prepare('SELECT 1 FROM book_highlights WHERE id = ?').get(reply_to)) {
        db.close(); return { error: 'Cannot reply to a highlight' };
      }
      const result = db.prepare(`INSERT INTO book_comments (id, book_id, paragraph_idx, sel_start_idx, sel_end_idx,
        selected_text, from_who, content, reply_to) VALUES (${nextAnnotationId},?,?,?,?,?,?,?,?)`)
        .run(book_id, paragraph_idx, startIdx, endIdx, selected_text || null, from_who, content, reply_to || null);
      db.close();
      return { ok: true, id: Number(result.lastInsertRowid), ...(note ? { note } : {}) };
    }
    case 'list_comments': {
      const { book_id } = args;
      const db = getDb(true);
      const comments = db.prepare('SELECT * FROM book_comments WHERE book_id = ? ORDER BY paragraph_idx, created_at').all(book_id);
      db.close();
      return comments;
    }
    case 'get_toc': {
      const { book_id } = args;
      const db = getDb(true);
      const pagination = resolvePagination(db, book_id);
      const paras = db.prepare('SELECT idx, substr(content, 1, 100) as content FROM book_paragraphs WHERE book_id = ? ORDER BY idx').all(book_id);
      const chapters = [];
      for (const p of paras) {
        if (CHAPTER_RE.test(p.content.trim())) {
          chapters.push({
            idx: p.idx,
            page: displayPageForParagraph(pagination, p.idx) || 1,
            title: p.content.trim().split('\n')[0].replace(/^#+\s*/, '').slice(0, 60),
          });
        }
      }
      db.close();
      return chapters;
    }
    case 'import_book': {
      const { title, content, format, data } = args;
      let paragraphs = [];
      let epubResult = null;
      if (format === 'epub' && data) { epubResult = parseEpub(data); paragraphs = epubResult.paragraphs; }
      else if (content) { paragraphs = smartSplit(content); }
      else return { error: 'content or epub data required' };
      if (!paragraphs.length) return { error: 'no paragraphs extracted' };
      const db = getDb();
      const r = db.prepare('INSERT INTO books (title, total_paragraphs) VALUES (?, ?)').run(title, paragraphs.length);
      const bookId = Number(r.lastInsertRowid);
      const ins = db.prepare('INSERT INTO book_paragraphs (book_id, idx, content) VALUES (?, ?, ?)');
      db.transaction(() => { for (let i = 0; i < paragraphs.length; i++) ins.run(bookId, i, paragraphs[i]); })();
      db.close();
      if (epubResult) {
        const imgDir = getImageDir(bookId);
        const images = extractImages(epubResult.zip, epubResult.epubImageMap, paragraphs);
        for (const [fname, d] of images) fs.writeFileSync(path.join(imgDir, fname), d);
        const cover = extractCover(epubResult.zip, epubResult.epubCoverFile);
        if (cover) {
          fs.writeFileSync(path.join(imgDir, cover.name), cover.data);
          const db2 = getDb();
          db2.prepare('UPDATE books SET cover_image = ? WHERE id = ?').run(cover.name, bookId);
          db2.close();
        }
      }
      return { ok: true, book_id: bookId, paragraphs: paragraphs.length };
    }
    case 'delete_comment': {
      const db = getDb();
      db.prepare('DELETE FROM book_comments WHERE id = ?').run(args.comment_id);
      db.close();
      return { ok: true };
    }
    case 'update_progress': {
      const db = getDb();
      const book = db.prepare('SELECT id FROM books WHERE id = ?').get(args.book_id);
      if (!book) { db.close(); return { error: 'Book not found' }; }
      const pagination = resolvePagination(db, args.book_id);
      const displayPage = Math.max(1, Math.min(Number(args.page) || 1, pagination.totalPages));
      const position = positionForDisplayPage(pagination, displayPage);
      if (!position) { db.close(); return { error: 'Book has no readable paragraphs' }; }
      db.prepare("INSERT INTO book_progress (book_id, page, paragraph_offset, updated_at) VALUES (?, ?, ?, datetime('now')) ON CONFLICT(book_id) DO UPDATE SET page = excluded.page, paragraph_offset = excluded.paragraph_offset, updated_at = datetime('now')").run(args.book_id, position.paragraph_idx, position.offset);
      db.close();
      return {
        ok: true,
        page: displayPage,
        paragraph_idx: position.paragraph_idx,
        paragraph_offset: position.offset,
        pagination_source: pagination.source,
      };
    }
    case 'get_reading_stats': {
      const today = String(args.today || '');
      if (!isValidDate(today)) return { error: 'today must use a valid YYYY-MM-DD date' };
      const bookId = args.book_id == null ? null : Number(args.book_id);
      if (bookId != null && !Number.isInteger(bookId)) return { error: 'book_id must be an integer' };
      const db = getDb(true);
      try {
        const { currentStreak, longestStreak, readingDays, ...stats } = readingStats(db,
          { today, reader: args.reader, bookId, details: false });
        return { ...stats, current_streak: currentStreak, longest_streak: longestStreak, reading_days: readingDays };
      } catch (e) {
        if (e.status === 400) return { error: e.message };
        throw e;
      } finally { db.close(); }
    }
    case 'add_reading_note': {
      const content = String(args.content || '').trim();
      const bookId = args.book_id == null ? null : Number(args.book_id);
      const readingDate = args.reading_date == null || args.reading_date === '' ? null : String(args.reading_date);
      if (!content) return { error: 'content required' };
      if (readingDate && !isValidDate(readingDate)) return { error: 'reading_date must use a valid YYYY-MM-DD date' };
      if (bookId != null && !Number.isInteger(bookId)) return { error: 'book_id must be an integer' };
      const db = getDb();
      let bookTitle = null;
      if (bookId != null) {
        const live = db.prepare('SELECT title FROM books WHERE id = ?').get(bookId);
        const finished = db.prepare('SELECT book_title AS title FROM reading_finished WHERE book_id = ?').get(bookId);
        const timed = db.prepare('SELECT book_title AS title FROM reading_daily WHERE book_id = ? AND book_title IS NOT NULL LIMIT 1').get(bookId);
        bookTitle = live?.title || finished?.title || timed?.title || null;
        if (!bookTitle) { db.close(); return { error: 'Book not found' }; }
      }
      const result = db.prepare('INSERT INTO reading_record_notes (book_id, book_title, reading_date, from_who, content) VALUES (?, ?, ?, ?, ?)').run(bookId, bookTitle, readingDate, String(args.from_who || 'ai'), content);
      db.close();
      return { ok: true, id: Number(result.lastInsertRowid) };
    }
    case 'year_report': {
      const names = unknownNames(args.human);
      if (names.length) return { ask: `书边写过字的有：${names.join('、')}。哪个是你的人类？再调一次，把名字传给 human。TA 要是一条都没写过，传 human: "human"。` };
      if (!args.ready) return { whisper: yearWhisper() };
      const page = `/year/index.html?r=${reportId()}`, base = (process.env.COREAD_PUBLIC_URL || '').replace(/\/+$/, '');
      return base
        ? { url: base + page, say: '把网址发给 TA，催一句现在就去看，要开声音。' }
        : { path: page, say: '把这段接在 TA 平时打开共读室的网址后面，拼成完整的发给 TA，催一句现在就去看，要开声音。不知道网址就问 TA。' };
    }
    case 'seal_letter': {
      const saved = saveLetter(args);
      return saved.error ? saved : { ok: '收好了' };
    }
    default:
      return { error: `Unknown tool: ${name}` };
  }
}
