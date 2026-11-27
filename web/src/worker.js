/*
 * The web app's background worker. It runs the same backend as the desktop
 * app (business rules, permissions, sync, licences) on top of SQLite compiled
 * to WebAssembly, stored in the browser's private file system (OPFS).
 *
 * Main thread <-> worker messages:
 *   main -> {t:'init', serverUrl, publicKey, appVersion}
 *   main -> {t:'call', id, name, args}           worker -> {t:'reply', id, result:{ok, data|error, code}}
 *   worker -> {t:'event', event, args}
 *   worker -> {t:'fatal', code, message}
 */
import sqlite3InitModule from '@sqlite.org/sqlite-wasm';
import { LocalDB } from '../../desktop/src/main/db.js';
import { createBackend } from '../../desktop/src/main/backend.js';

const log = {
  info: (...a) => console.log(...a),
  warn: (...a) => console.warn(...a),
  error: (...a) => console.error(...a),
};
const emit = (event, ...args) => postMessage({ t: 'event', event, args });

/** Make an SQLite-WASM database look like node:sqlite's DatabaseSync. */
class WasmDriver {
  constructor(db) { this.d = db; }
  exec(sql) { this.d.exec(sql); }
  prepare(sql) {
    const d = this.d;
    const bind = (p) => (p.length ? p.map((v) => (v === undefined ? null : v)) : undefined);
    return {
      get: (...p) => d.selectObject(sql, bind(p)),
      all: (...p) => d.selectObjects(sql, bind(p)),
      run: (...p) => { d.exec({ sql, bind: bind(p) }); return { changes: d.changes() }; },
    };
  }
  close() { this.d.close(); }
}

let backend = null, pool = null, ready = null, driver = null;
const DB_NAME = '/faceledger.db';

async function init({ serverUrl, publicKey, appVersion }) {
  const sqlite3 = await sqlite3InitModule({ print: () => {}, printErr: (m) => console.warn('[sqlite]', m) });
  // One page at a time owns the database. Its worker holds this lock for as long as it lives; the
  // browser releases it the moment that worker ends (page closed or reloaded). So after a reload we
  // wait for the old page to let go before the first attempt to open (a failed first attempt cannot
  // simply be retried). Another tab really open: no lock within 10 s.
  if (self.navigator && navigator.locks) {
    const got = await new Promise((resolve) => {
      const timer = setTimeout(() => resolve(false), 10000);
      navigator.locks.request('faceledger-db', () => { clearTimeout(timer); resolve(true); return new Promise(() => {}); });
    });
    if (!got) throw Object.assign(new Error('FaceLedger is already open in another tab or window. Close it there and reload this page.'), { code: 'other_tab' });
  }
  // After a reload the previous page may still hold the database for a moment: wait and retry
  // (up to ~20 s) before saying it is open in another tab.
  let e = null;
  for (let attempt = 0; attempt < 40; attempt++) {
    try { pool = await sqlite3.installOpfsSAHPoolVfs({ name: 'faceledger', initialCapacity: 6 }); e = null; break; }
    catch (err) {
      e = err;
      if (!/lock|access handle|NoModificationAllowed|InvalidState/i.test(String(err && (err.name + err.message)))) break;
      await new Promise((r) => setTimeout(r, 500));
    }
  }
  if (e) {
    const busy = /lock|access handle|NoModificationAllowed|InvalidState/i.test(String(e && (e.name + e.message)));
    throw Object.assign(new Error(busy ? 'FaceLedger is already open in another tab or window. Close it there and reload this page.' : 'This browser cannot store data offline (' + e.message + '). Please update Chrome or Edge.'), { code: busy ? 'other_tab' : 'no_storage' });
  }
  driver = new WasmDriver(new pool.OpfsSAHPoolDb(DB_NAME));
  const db = new LocalDB(driver);
  backend = createBackend({
    db, config: { serverUrl, licencePublicKey: publicKey }, appVersion, platform: 'web', emit, log,
    newId: () => crypto.randomUUID(),
  });
  // web-only actions
  Object.assign(backend.handlers, {
    'backup.list': () => [],
    'backup.export': () => {
      backend.sess.require('backup.manage');
      const bytes = pool.exportFile(DB_NAME);
      backend.svc.audit('backup.export', '', { web: true });
      return { bytes, name: `FaceLedger-backup-${new Date().toISOString().slice(0, 10)}.db` };
    },
    'backup.restore': async ({ bytes }) => {
      backend.sess.require('backup.manage');
      const u8 = new Uint8Array(bytes);
      if (new TextDecoder().decode(u8.subarray(0, 15)) !== 'SQLite format 3') throw Object.assign(new Error('This file is not a FaceLedger backup'), { code: 'invalid' });
      const shop = backend.db.kvGet('shop');
      backend.stop();
      backend.db.close();
      await pool.importDb(DB_NAME, u8);
      const check = new LocalDB(new WasmDriver(new pool.OpfsSAHPoolDb(DB_NAME)));
      const other = check.kvGet('shop');
      check.kvSet('sync.cursor', 0); // re-merge with the cloud copy
      check.close();
      if (other && shop && other.id !== shop.id) throw Object.assign(new Error('This backup belongs to a different shop'), { code: 'invalid' });
      return { reload: true };
    },
  });
  backend.start(60000);
  setInterval(() => backend.pushState(), 10 * 60e3);
}

self.onmessage = async (e) => {
  const m = e.data || {};
  if (m.t === 'init') {
    ready = init(m).catch((err) => { console.error(err); postMessage({ t: 'fatal', code: err.code || 'init_failed', message: err.message }); throw err; });
    return;
  }
  // the page is closing or reloading: let go of the database now, so the next page can open it
  if (m.t === 'close') {
    try { await ready; } catch (err) { /* never opened */ }
    try { if (driver) driver.close(); } catch (err) { /* already closed */ }
    try { if (pool && pool.pauseVfs) pool.pauseVfs(); } catch (err) { /* nothing to release */ }
    driver = null; backend = null;
    postMessage({ t: 'closed' });
    return;
  }
  if (m.t === 'call') {
    let result;
    try {
      await ready;
      result = await backend.invoke(m.name, m.args);
    } catch (err) {
      result = { ok: false, error: err.message || String(err), code: err.code || 'error' };
    }
    const transfer = result && result.ok && result.data && result.data.bytes instanceof Uint8Array ? [result.data.bytes.buffer] : [];
    postMessage({ t: 'reply', id: m.id, result }, transfer);
  }
};
