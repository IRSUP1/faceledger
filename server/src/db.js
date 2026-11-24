'use strict';
const { DatabaseSync } = require('node:sqlite');
const path = require('path');
const fs = require('fs');

const MIGRATIONS = [
  // 1: initial
  `
  CREATE TABLE shops (
    id TEXT PRIMARY KEY,
    code TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    owner_name TEXT,
    phone TEXT,
    plan TEXT NOT NULL DEFAULT 'standard',
    valid_until INTEGER NOT NULL,
    suspended INTEGER NOT NULL DEFAULT 0,
    max_devices INTEGER NOT NULL DEFAULT 2,
    sms_quota INTEGER NOT NULL DEFAULT 500,
    activation_key_hash TEXT NOT NULL,
    notes TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE TABLE devices (
    id TEXT PRIMARY KEY,
    shop_id TEXT NOT NULL REFERENCES shops(id),
    name TEXT,
    token_hash TEXT NOT NULL UNIQUE,
    app_version TEXT,
    created_at INTEGER NOT NULL,
    last_seen INTEGER,
    last_ip TEXT,
    revoked INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX devices_shop ON devices(shop_id);
  CREATE TABLE records (
    shop_id TEXT NOT NULL,
    tbl TEXT NOT NULL,
    id TEXT NOT NULL,
    data BLOB NOT NULL,
    updated_at INTEGER NOT NULL,
    deleted INTEGER NOT NULL DEFAULT 0,
    seq INTEGER NOT NULL,
    PRIMARY KEY (shop_id, tbl, id)
  );
  CREATE INDEX records_seq ON records(shop_id, seq);
  CREATE TABLE sms_queue (
    shop_id TEXT NOT NULL,
    record_id TEXT NOT NULL,
    status TEXT NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    next_at INTEGER NOT NULL,
    PRIMARY KEY (shop_id, record_id)
  );
  CREATE INDEX sms_queue_due ON sms_queue(status, next_at);
  CREATE TABLE sms_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    shop_id TEXT NOT NULL,
    record_id TEXT NOT NULL,
    to_phone TEXT,
    parts INTEGER NOT NULL DEFAULT 1,
    status TEXT NOT NULL,
    response TEXT,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX sms_log_shop ON sms_log(shop_id, created_at);
  CREATE TABLE admin_audit (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    action TEXT NOT NULL,
    shop_id TEXT,
    detail TEXT,
    ip TEXT,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE meta (k TEXT PRIMARY KEY, v INTEGER NOT NULL);
  INSERT INTO meta(k, v) VALUES ('seq', 0);
  `,
  // 2: camera bridges + pairing codes
  `
  ALTER TABLE devices ADD COLUMN kind TEXT NOT NULL DEFAULT 'app';
  CREATE TABLE pair_codes (
    code_hash TEXT PRIMARY KEY,
    shop_id TEXT NOT NULL,
    created_by TEXT,
    expires_at INTEGER NOT NULL,
    used INTEGER NOT NULL DEFAULT 0
  );
  `,
  // 3: scheduled due-reminder SMS (opt-in per shop) + a per-customer cooldown log
  `
  ALTER TABLE shops ADD COLUMN reminders_enabled INTEGER NOT NULL DEFAULT 0;
  CREATE TABLE reminder_log (
    shop_id TEXT NOT NULL,
    customer_id TEXT NOT NULL,
    at INTEGER NOT NULL
  );
  CREATE INDEX reminder_log_cust ON reminder_log(shop_id, customer_id, at);
  `,
];

function open(dataDir, file = 'faceledger.db') {
  fs.mkdirSync(dataDir, { recursive: true });
  const db = new DatabaseSync(file === ':memory:' ? ':memory:' : path.join(dataDir, file));
  db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at INTEGER NOT NULL)');
  const current = db.prepare('SELECT COALESCE(MAX(version), 0) v FROM schema_migrations').get().v;
  for (let i = current; i < MIGRATIONS.length; i++) {
    tx(db, () => {
      db.exec(MIGRATIONS[i]);
      db.prepare('INSERT INTO schema_migrations(version, applied_at) VALUES (?, ?)').run(i + 1, Date.now());
    });
  }
  return db;
}

/** Run fn inside a transaction; rolls back on any error. Nested calls join the outer one. */
function tx(db, fn) {
  if (db.__inTx) return fn();
  db.exec('BEGIN IMMEDIATE');
  db.__inTx = true;
  try {
    const r = fn();
    db.exec('COMMIT');
    return r;
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch (_) {}
    throw e;
  } finally {
    db.__inTx = false;
  }
}

function nextSeq(db) {
  return db.prepare("UPDATE meta SET v = v + 1 WHERE k = 'seq' RETURNING v").get().v;
}

module.exports = { open, tx, nextSeq };
