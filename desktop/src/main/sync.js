'use strict';
/*
 * Keeps this PC in step with the central server. Works offline: everything is
 * saved locally first and pushed whenever the internet is back.
 */
const licence = require('../shared/licence');
const { SCHEMA_VERSION } = require('../shared/schema');

class SyncClient {
  constructor({ db, serverUrl, publicKey, appVersion, log, onStatus, onChanged, onLicence, fetchImpl }) {
    Object.assign(this, { db, serverUrl: (serverUrl || '').replace(/\/+$/, ''), publicKey, appVersion, log, onStatus, onChanged, onLicence });
    this.fetch = fetchImpl || ((...a) => fetch(...a)); // browsers reject fetch called as a method of another object
    this.timer = null;
    this.running = false;
    this.again = false;
    this.failures = 0;
    this.state = { state: 'idle', lastOk: db.kvGet('sync.lastOk', 0), error: '', pending: 0, clockSkew: 0 };
  }

  get token() { return this.db.kvGet('device.token'); }
  pubKey() { return this.publicKey || this.db.kvGet('licence.publicKey'); }

  emit(patch) {
    Object.assign(this.state, patch, { pending: this.db.dirtyCount() });
    try { this.onStatus && this.onStatus({ ...this.state }); } catch (e) {}
  }

  async request(path, body) {
    const res = await this.fetch(this.serverUrl + path, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + (this.token || ''), 'x-app-version': this.appVersion },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(45000),
    });
    let data = null;
    try { data = await res.json(); } catch (e) {}
    if (!res.ok) {
      const e = new Error((data && data.error) || `Server error ${res.status}`);
      e.status = res.status; e.code = data && data.code;
      throw e;
    }
    return data;
  }

  async activate({ shopCode, activationKey, deviceName }) {
    const res = await this.fetch(this.serverUrl + '/api/v1/activate', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ shopCode, activationKey, deviceName, appVersion: this.appVersion }),
      signal: AbortSignal.timeout(30000),
    }).catch((e) => { throw Object.assign(new Error('Cannot reach the FaceLedger server. Check the internet connection.'), { code: 'offline', cause: e }); });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(data.error || 'Activation failed'), { code: data.code || 'activation_failed' });
    const key = this.publicKey || data.publicKey;
    if (!licence.verify(data.licence, key)) throw Object.assign(new Error('Server licence signature is invalid. Is the server address correct?'), { code: 'bad_signature' });
    this.db.tx(() => {
      this.db.kvSet('device.id', data.deviceId);
      this.db.kvSet('device.token', data.token);
      this.db.kvSet('shop', data.shop);
      this.db.kvSet('licence', data.licence);
      if (!this.publicKey) this.db.kvSet('licence.publicKey', data.publicKey);
      this.db.kvSet('sync.cursor', 0);
    });
    this.onLicence && this.onLicence(data.licence);
    return data.shop;
  }

  storeLicence(lic) {
    if (!lic) return;
    if (!licence.verify(lic, this.pubKey())) { this.log.warn('[sync] ignoring licence with bad signature'); return; }
    const cur = this.db.kvGet('licence');
    if (cur && cur.payload && cur.payload.issuedAt > lic.payload.issuedAt) return;
    this.db.kvSet('licence', lic);
    this.onLicence && this.onLicence(lic);
  }

  /** Push local changes and pull remote ones until both sides are up to date. */
  async syncNow() {
    if (!this.token || !this.serverUrl) return;
    if (this.running) { this.again = true; return; }
    this.running = true;
    this.emit({ state: 'syncing', error: '' });
    const changedTables = new Set();
    try {
      for (let round = 0; round < 200; round++) {
        const batch = this.db.dirtyRows(300);
        const cursor = this.db.kvGet('sync.cursor', 0);
        const res = await this.request('/api/v1/sync', { schema: SCHEMA_VERSION, cursor, changes: batch });
        const rejected = new Set((res.pushed && res.pushed.rejected || []).map((r) => r.t + ':' + r.id));
        this.db.tx(() => {
          for (const ch of batch) {
            if (rejected.has(ch.t + ':' + ch.r.id)) {
              const why = res.pushed.rejected.find((r) => r.t === ch.t && r.id === ch.r.id);
              this.db.run('INSERT INTO sync_errors (tbl, row_id, error, at) VALUES (?, ?, ?, ?)', ch.t, ch.r.id, why ? why.error : 'rejected', Date.now());
              this.log.warn(`[sync] server rejected ${ch.t}/${ch.r.id}: ${why && why.error}`);
            }
            this.db.markClean(ch.t, ch.r.id, ch.r.updated_at);
          }
          for (const ch of res.changes || []) if (this.db.applyRemote(ch.t, ch.r)) changedTables.add(ch.t);
          this.db.kvSet('sync.cursor', res.cursor);
        });
        this.storeLicence(res.licence);
        if (res.sms) this.db.kvSet('sms.usage', res.sms);
        this.state.clockSkew = res.serverTime ? res.serverTime - Date.now() : 0;
        if (!res.hasMore && this.db.dirtyCount() === 0) break;
        if (!res.hasMore && batch.length === 0) break;
      }
      this.failures = 0;
      const now = Date.now();
      this.db.kvSet('sync.lastOk', now);
      this.emit({ state: 'ok', lastOk: now, error: '' });
    } catch (e) {
      this.failures++;
      const offline = !e.status;
      if (e.code === 'device_revoked') this.db.kvSet('device.revoked', true);
      this.log.warn('[sync] failed: ' + e.message);
      this.emit({ state: e.code === 'device_revoked' ? 'revoked' : offline ? 'offline' : 'error', error: e.message });
    } finally {
      this.running = false;
      if (changedTables.size) try { this.onChanged && this.onChanged([...changedTables]); } catch (e) {}
      if (this.again) { this.again = false; setTimeout(() => this.syncNow(), 500); }
    }
  }

  /** Periodic sync with backoff while offline; also called (debounced) after every local change. */
  start(intervalMs = 60000) {
    const loop = async () => {
      await this.syncNow();
      const backoff = this.failures ? Math.min(5 * 60000, 15000 * 2 ** Math.min(this.failures - 1, 4)) : intervalMs;
      this.timer = setTimeout(loop, backoff);
    };
    this.timer = setTimeout(loop, 2000);
  }
  stop() { clearTimeout(this.timer); clearTimeout(this.debounce); }
  poke() {
    clearTimeout(this.debounce);
    this.debounce = setTimeout(() => this.syncNow(), 3000);
  }
}

module.exports = { SyncClient };
