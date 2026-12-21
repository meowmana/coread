// Group new marks by book for three minutes. A restore may reuse every old ID.
export function highlightNotices(getDb, notify, timers = globalThis) {
  const batches = new Map();
  const generation = db => db.prepare("SELECT value FROM config WHERE key='library_generation'").get()?.value;
  async function flush(bookId, batch) {
    batches.delete(bookId);
    try {
      const db = getDb(true);
      let count;
      try {
        count = db.transaction(() => {
          if (generation(db) !== batch.generation) return 0;
          return db.prepare(`SELECT COUNT(*) AS n FROM book_highlights
            WHERE book_id = ? AND id IN (SELECT value FROM json_each(?))`)
            .get(bookId, JSON.stringify([...batch.ids])).n;
        })();
      } finally { db.close(); }
      if (count) await notify({
        book_id: bookId, from_who: 'human', event: 'highlight', highlight_count: count,
        content: `新划了 ${count} 句喜欢的话，不用回复。`,
      });
    } catch (err) { console.error('Highlight notification failed:', err.code || 'unknown'); }
  }
  return function enqueue({ book_id: bookId, id }, db) {
    const current = generation(db);
    let batch = batches.get(bookId);
    if (!batch || batch.generation !== current) {
      if (batch) timers.clearTimeout(batch.timer);
      batch = { generation: current, ids: new Set() };
      batch.timer = timers.setTimeout(() => flush(bookId, batch), 3 * 60_000);
      batch.timer.unref?.();
      batches.set(bookId, batch);
    }
    batch.ids.add(id);
  };
}
