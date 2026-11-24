'use strict';
const { TABLES, validateRow, wins } = require('./shared/schema');
const { tx, nextSeq } = require('./db');
const { encrypt, decrypt } = require('./crypto');

const MAX_FUTURE_MS = 5 * 60 * 1000;

function getRecord(ctx, shopId, tbl, id) {
  const r = ctx.db.prepare('SELECT data, updated_at FROM records WHERE shop_id = ? AND tbl = ? AND id = ?').get(shopId, tbl, id);
  return r ? JSON.parse(decrypt(ctx.keys.dataKey, r.data)) : null;
}

function putRecord(ctx, shopId, tbl, row) {
  const seq = nextSeq(ctx.db);
  ctx.db.prepare(
    `INSERT INTO records (shop_id, tbl, id, data, updated_at, deleted, seq) VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (shop_id, tbl, id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at, deleted = excluded.deleted, seq = excluded.seq`
  ).run(shopId, tbl, row.id, encrypt(ctx.keys.dataKey, JSON.stringify(row)), row.updated_at, row.deleted ? 1 : 0, seq);
  return seq;
}

/**
 * Apply rows pushed by a device. Every row is validated; bad rows are reported
 * back individually and never block the good ones.
 */
function applyPush(ctx, shopId, changes, now = Date.now()) {
  const result = { accepted: 0, ignored: 0, rejected: [] };
  if (!Array.isArray(changes)) return result;
  tx(ctx.db, () => {
    for (const ch of changes) {
      const t = ch && ch.t;
      if (!TABLES[t]) { result.rejected.push({ t, id: ch && ch.r && ch.r.id, error: 'unknown table' }); continue; }
      const v = validateRow(t, ch.r);
      if (!v.ok) { result.rejected.push({ t, id: ch.r && ch.r.id, error: v.error }); continue; }
      const row = v.row;
      if (row.updated_at > now + MAX_FUTURE_MS) row.updated_at = now; // a PC with a wrong clock must not win forever
      const existing = getRecord(ctx, shopId, t, row.id);

      if (t === 'sms') {
        // Only the server decides delivery status.
        if (existing) { result.ignored++; continue; }
        if (row.status !== 'queued') { result.rejected.push({ t, id: row.id, error: 'sms must be created as queued' }); continue; }
      }
      if (!wins(t, row, existing)) { result.ignored++; continue; }
      putRecord(ctx, shopId, t, row);
      if (t === 'sms' && !row.deleted) {
        ctx.db.prepare('INSERT OR IGNORE INTO sms_queue (shop_id, record_id, status, attempts, next_at) VALUES (?, ?, ?, 0, ?)').run(shopId, row.id, 'queued', now);
      }
      result.accepted++;
    }
  });
  return result;
}

/** Rows changed after `cursor`, in order, paged by count and size. */
function pull(ctx, shopId, cursor, { limit = 500, maxBytes = 8 * 1024 * 1024 } = {}) {
  const rows = ctx.db.prepare('SELECT tbl, data, seq FROM records WHERE shop_id = ? AND seq > ? ORDER BY seq LIMIT ?').all(shopId, cursor || 0, limit + 1);
  const changes = [];
  let bytes = 0, last = cursor || 0, hasMore = false;
  for (let i = 0; i < rows.length; i++) {
    if (i === limit) { hasMore = true; break; }
    const json = decrypt(ctx.keys.dataKey, rows[i].data);
    bytes += json.length;
    if (bytes > maxBytes && changes.length) { hasMore = true; break; }
    changes.push({ t: rows[i].tbl, r: JSON.parse(json) });
    last = rows[i].seq;
  }
  return { changes, cursor: last, hasMore };
}

/** Server-side update of a record (e.g. SMS status). Keeps LWW ordering. */
function serverUpdate(ctx, shopId, tbl, id, patch) {
  return tx(ctx.db, () => {
    const existing = getRecord(ctx, shopId, tbl, id);
    if (!existing) return null;
    const row = { ...existing, ...patch, updated_at: Math.max(Date.now(), existing.updated_at + 1) };
    putRecord(ctx, shopId, tbl, row);
    return row;
  });
}

module.exports = { applyPush, pull, getRecord, putRecord, serverUpdate };
