import { createRequire } from 'module';
const require = createRequire(import.meta.url);

function loadNodeSqlite() {
  if (process.env.COREAD_SQLITE === 'better-sqlite3') return null;
  try { return require('node:sqlite').DatabaseSync; } catch { return null; }
}

const DatabaseSync = loadNodeSqlite();
export const sqliteBackend = DatabaseSync ? 'node:sqlite' : 'better-sqlite3';

// better-sqlite3 binds undefined as NULL; node:sqlite throws.
const value = v => v === undefined ? null : v;
const bind = args => args.map(a => a && typeof a === 'object' && !ArrayBuffer.isView(a)
  ? Object.fromEntries(Object.entries(a).map(([k, v]) => [k, value(v)]))
  : value(a));

// node:sqlite rows have a null prototype and BLOBs come back as Uint8Array.
function row(r) {
  if (!r) return r;
  const out = {};
  for (const k in r) {
    const v = r[k];
    out[k] = v instanceof Uint8Array && !Buffer.isBuffer(v) ? Buffer.from(v.buffer, v.byteOffset, v.byteLength) : v;
  }
  return out;
}

class Statement {
  constructor(stmt) { this.stmt = stmt; }
  run(...args) { return this.stmt.run(...bind(args)); }
  get(...args) { return row(this.stmt.get(...bind(args))); }
  all(...args) { return this.stmt.all(...bind(args)).map(row); }
}

class NodeDatabase {
  constructor(file, { readonly = false } = {}) {
    this.db = new DatabaseSync(file, { readOnly: readonly });
    // better-sqlite3 waits 5s on a locked database by default; node:sqlite fails immediately.
    this.db.exec('PRAGMA busy_timeout = 5000');
    this.depth = 0;
  }
  function(name, options, fn) { this.db.function(name, options, fn); }
  prepare(sql) { return new Statement(this.db.prepare(sql)); }
  exec(sql) { this.db.exec(sql); return this; }
  close() { this.db.close(); }
  pragma(source) { return this.prepare(`PRAGMA ${source}`).all(); }

  transaction(fn) {
    const wrap = begin => (...args) => {
      const savepoint = this.depth > 0 ? `coread_sp_${this.depth}` : null;
      this.db.exec(savepoint ? `SAVEPOINT ${savepoint}` : begin);
      this.depth++;
      let result;
      try {
        result = fn(...args);
      } catch (e) {
        this.depth--;
        if (savepoint) this.db.exec(`ROLLBACK TO ${savepoint}; RELEASE ${savepoint}`);
        else try { this.db.exec('ROLLBACK'); } catch {}
        throw e;
      }
      this.depth--;
      if (savepoint) { this.db.exec(`RELEASE ${savepoint}`); return result; }
      try { this.db.exec('COMMIT'); } catch (e) { try { this.db.exec('ROLLBACK'); } catch {} throw e; }
      return result;
    };
    const run = wrap('BEGIN');
    run.deferred = run;
    run.immediate = wrap('BEGIN IMMEDIATE');
    run.exclusive = wrap('BEGIN EXCLUSIVE');
    return run;
  }
}

export function openDatabase(file, options = {}) {
  if (DatabaseSync) return new NodeDatabase(file, options);
  const Database = require('better-sqlite3');
  return new Database(file, options);
}
