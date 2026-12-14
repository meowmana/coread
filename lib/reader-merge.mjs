import { createHash, randomUUID } from 'node:crypto';
import { getDb } from './db.mjs';
import { aiReader, isHuman, readerKey, validName } from './reader-names.mjs';

const previews = new Map();
const sources = [
  ['reading_log', 'reader'],
  ['book_comments', 'from_who'],
  ['reading_record_notes', 'from_who'],
];

function fail(message, status = 400) {
  throw Object.assign(new Error(message), { status });
}

function checkMoves({ moves, humanName }) {
  if (!validName(humanName) || !Array.isArray(moves) || !moves.length || moves.length > 400) {
    fail('请提供人类名字、原名和新名字');
  }
  const fromKeys = new Set(moves.map(m => readerKey(m?.from)));
  if (fromKeys.size !== moves.length) fail('原名重复');
  return moves.map(move => {
    const { from, to } = move || {};
    if (![from, to].every(n => validName(n) && aiReader(n) && !isHuman(n, humanName)) ||
        readerKey(to) === 'ai' || fromKeys.has(readerKey(to))) {
      fail('不能使用人类名字、保留名或同时交换名字');
    }
    return { from: readerKey(from), to: to.trim() };
  });
}

// Include row identities as well as counts so a replacement at equal count invalidates the preview.
function inspect(db, moves) {
  const hash = createHash('sha256');
  hash.update(db.prepare("SELECT value FROM config WHERE key='library_generation'").get()?.value || 'initial');
  const counts = {};
  let total = 0;
  for (const [table, column] of sources) {
    const rows = db.prepare(`SELECT id, ${column} AS name FROM ${table} WHERE reader_key(${column}) = ? ORDER BY id`);
    counts[table] = 0;
    for (const { from } of moves) {
      const matches = rows.all(from);
      hash.update(JSON.stringify(matches));
      counts[table] += matches.length;
      total += matches.length;
    }
  }
  return { counts, total, revision: hash.digest('hex') };
}

export function mergeReaders(body) {
  const now = Date.now();
  for (const [token, p] of previews) if (p.expires <= now) previews.delete(token);
  if (body?.dryRun === true) {
    const moves = checkMoves(body);
    const db = getDb(true);
    try {
      const { counts, total, revision } = db.transaction(() => inspect(db, moves))();
      const token = randomUUID();
      if (previews.size >= 32) previews.delete(previews.keys().next().value);
      previews.set(token, { moves, revision, expires: now + 300000 });
      return { token, counts, total };
    } finally { db.close(); }
  }
  const preview = previews.get(body?.token);
  if (!preview || body.confirmed !== true) fail('请重新预览并确认合并', 409);
  previews.delete(body.token);
  const db = getDb();
  try {
    return db.transaction(() => {
      const { counts, total, revision } = inspect(db, preview.moves);
      if (revision !== preview.revision) fail('记录已变化，请重新预览', 409);
      for (const [table, column] of sources) {
        const update = db.prepare(`UPDATE ${table} SET ${column} = ? WHERE reader_key(${column}) = ?`);
        for (const { from, to } of preview.moves) update.run(to, from);
      }
      return { ok: true, counts, total };
    }).immediate();
  } finally { db.close(); }
}
