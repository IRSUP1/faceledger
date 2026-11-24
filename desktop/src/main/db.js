'use strict';
/*
 * Local database on the shop PC (SQLite via Node's built-in driver - no native
 * add-ons to break on Windows). Every synced row carries a `dirty` flag; the
 * sync client pushes dirty rows and clears the flag only if the row was not
 * edited again in the meantime.
 */
const { TABLES, columnsOf, wins } = require('../shared/schema');

const JSON_COLS = {};
for (const [t, def] of Object.entries(TABLES)) JSON_COLS[t] = Object.entries(def.columns).filter(([, c]) => c.type === 'json').map(([n]) => n);

function ddl() {
  const out = [];
  for (const [t, def] of Object.entries(TABLES)) {
    const cols = Object.entries(def.columns).map(([n, c]) => `${n} ${c.type === 'int' ? 'INTEGER' : 'TEXT'}`);
    out.push(`CREATE TABLE IF NOT EXISTS ${t} (id TEXT PRIMARY KEY, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, deleted INTEGER NOT NULL DEFAULT 0, dirty INTEGER NOT NULL DEFAULT 0, ${cols.join(', ')})`);
    out.push(`CREATE INDEX IF NOT EXISTS ${t}_dirty ON ${t}(dirty) WHERE dirty = 1`);
  }
  out.push('CREATE INDEX IF NOT EXISTS entries_customer ON entries(customer_id, created_at)');
  out.push('CREATE INDEX IF NOT EXISTS entries_created ON entries(created_at)');
  out.push('CREATE INDEX IF NOT EXISTS entries_ref ON entries(ref_id) WHERE ref_id IS NOT NULL');
  out.push('CREATE INDEX IF NOT EXISTS visits_customer ON visits(customer_id, at)');
  out.push('CREATE INDEX IF NOT EXISTS visits_at ON visits(at)');
  out.push('CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT)');
  out.push('CREATE TABLE IF NOT EXISTS sync_errors (id INTEGER PRIMARY KEY AUTOINCREMENT, tbl TEXT, row_id TEXT, error TEXT, at INTEGER)');
  return out;
}

class LocalDB {
  /**
   * @param {string|object} fileOrDriver  a file path (Node/Electron, uses node:sqlite) or a driver
   *   object with the same shape as node:sqlite's DatabaseSync: { prepare(sql) -> {get, all, run}, exec(sql), close() }
   *   (the web app passes an adapter around SQLite-WASM).
   */
  constructor(fileOrDriver) {
    if (typeof fileOrDriver === 'string') {
      const fs = require('fs'), path = require('path');
      const { DatabaseSync } = require('node:sqlite');
      if (fileOrDriver !== ':memory:') fs.mkdirSync(path.dirname(fileOrDriver), { recursive: true });
      this.file = fileOrDriver;
      this.db = new DatabaseSync(fileOrDriver);
      this.db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 5000;');
    } else {
      this.file = null;
      this.db = fileOrDriver;
    }
    const check = this.db.prepare('PRAGMA quick_check').get();
    if (check && Object.values(check)[0] !== 'ok') throw Object.assign(new Error('Database is damaged: ' + Object.values(check)[0]), { code: 'db_corrupt' });
    for (const s of ddl()) this.db.exec(s);
    // additive migration: when a shop opens a newer build, add any columns its tables are missing
    // (new tables are handled by CREATE TABLE IF NOT EXISTS above). Columns are nullable; code treats
    // a missing value as 0 / empty, so no back-fill is needed.
    for (const [t, def] of Object.entries(TABLES)) {
      let have;
      try { have = new Set(this.db.prepare(`PRAGMA table_info(${t})`).all().map((r) => r.name)); } catch (e) { continue; }
      for (const [n, c] of Object.entries(def.columns)) {
        if (!have.has(n)) this.db.exec(`ALTER TABLE ${t} ADD COLUMN ${n} ${c.type === 'int' ? 'INTEGER' : 'TEXT'}`);
      }
    }
    this.stmts = new Map();
    this.inTx = false;
  }

  prep(sql) {
    let s = this.stmts.get(sql);
    if (!s) { s = this.db.prepare(sql); this.stmts.set(sql, s); }
    return s;
  }
  all(sql, ...p) { return this.prep(sql).all(...p); }
  get(sql, ...p) { return this.prep(sql).get(...p); }
  run(sql, ...p) { return this.prep(sql).run(...p); }

  tx(fn) {
    if (this.inTx) return fn();
    this.db.exec('BEGIN IMMEDIATE');
    this.inTx = true;
    try { const r = fn(); this.db.exec('COMMIT'); return r; }
    catch (e) { try { this.db.exec('ROLLBACK'); } catch (_) {} throw e; }
    finally { this.inTx = false; }
  }

  // ----- key/value (device-local, never synced) -----
  kvGet(k, def = null) { const r = this.get('SELECT v FROM kv WHERE k = ?', k); return r ? JSON.parse(r.v) : def; }
  kvSet(k, v) { this.run('INSERT INTO kv (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v', k, JSON.stringify(v)); }
  kvDel(k) { this.run('DELETE FROM kv WHERE k = ?', k); }

  // ----- rows -----
  decode(table, r) {
    if (!r) return r;
    const out = { ...r };
    for (const c of JSON_COLS[table]) if (out[c] != null) { try { out[c] = JSON.parse(out[c]); } catch (e) { out[c] = null; } }
    delete out.dirty;
    return out;
  }
  getRow(table, id) { return this.decode(table, this.get(`SELECT * FROM ${table} WHERE id = ?`, id)); }

  writeRow(table, row, dirty) {
    const cols = columnsOf(table);
    const vals = cols.map((c) => {
      const v = row[c];
      if (JSON_COLS[table].includes(c)) return v == null ? null : JSON.stringify(v);
      return v === undefined ? null : v;
    });
    const sql = `INSERT INTO ${table} (${cols.join(', ')}, dirty) VALUES (${cols.map(() => '?').join(', ')}, ?)
      ON CONFLICT(id) DO UPDATE SET ${cols.filter((c) => c !== 'id').map((c) => `${c} = excluded.${c}`).join(', ')}, dirty = excluded.dirty`;
    this.run(sql, ...vals, dirty ? 1 : 0);
  }

  /** A change made on this PC. Stamps updated_at so it always moves forward. */
  saveLocal(table, row) {
    const now = Date.now();
    const existing = this.get(`SELECT updated_at FROM ${table} WHERE id = ?`, row.id);
    const full = { deleted: 0, created_at: now, ...row, updated_at: Math.max(now, existing ? existing.updated_at + 1 : 0) };
    this.writeRow(table, full, true);
    return full;
  }

  /** A change from the server. Returns true if it was applied. */
  applyRemote(table, row) {
    if (!TABLES[table]) return false;
    const existing = this.getRow(table, row.id);
    if (existing && !wins(table, row, existing)) return false;
    this.writeRow(table, row, false);
    return true;
  }

  dirtyRows(limit = 500) {
    const out = [];
    for (const t of Object.keys(TABLES)) {
      if (out.length >= limit) break;
      for (const r of this.all(`SELECT * FROM ${t} WHERE dirty = 1 LIMIT ?`, limit - out.length)) out.push({ t, r: this.decode(t, r) });
    }
    return out;
  }
  dirtyCount() {
    let n = 0;
    for (const t of Object.keys(TABLES)) n += this.get(`SELECT COUNT(*) n FROM ${t} WHERE dirty = 1`).n;
    return n;
  }
  markClean(table, id, updatedAt) { this.run(`UPDATE ${table} SET dirty = 0 WHERE id = ? AND updated_at = ?`, id, updatedAt); }

  /** Consistent copy of the database (safe while the app is running). */
  backupTo(file) {
    const fs = require('fs'), path = require('path');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    if (fs.existsSync(file)) fs.unlinkSync(file);
    this.db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
  }
  close() { try { this.db.close(); } catch (e) {} }
}

module.exports = { LocalDB };
