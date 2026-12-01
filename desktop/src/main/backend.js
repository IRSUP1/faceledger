'use strict';
/*
 * The app "backend": everything except windows, cameras-from-ffmpeg, printing
 * and files. The Electron main process and the web app's background worker
 * both run exactly this code, so a shop behaves the same on every platform.
 */
const { Session } = require('./auth');
const { Service } = require('./service');
const { SyncClient } = require('./sync');
const licence = require('../shared/licence');

// a camera stream's picture size and rate, as measured on the phone
const resInfo = (r) => (r && Number.isInteger(r.w) && Number.isInteger(r.h) && r.w > 0 && r.w <= 8192 && r.h > 0 && r.h <= 8192
  ? { w: r.w, h: r.h, fps: Math.max(0, Math.min(240, Math.round(+r.fps || 0))) } : undefined);

const DEFAULT_LOCAL = {
  hdReviewed: false, // phone app: cameras switched to full quality once
  lang: 'bn',
  cameras: [], // {id, name, kind:'webcam'|'stream', deviceId, facing, url, preset, ip, user, pass, sub, bridgeId, enabled, fps}
  recognition: { threshold: 0.5, margin: 0.04, mode: 'fast', intervalMs: 250, visitGapMin: 2, passSec: 10, summaryAt: '21:00', sound: true, minFace: 45, learn: true },
  statsOff: false, // anonymous usage stats to the developer (opt-out); only active if the build has an endpoint
  idleLockMin: 0,
  bioAllowStaff: false, // phone app, this device only: staff (not just the owner) may unlock with a fingerprint
  printer: { deviceName: '', silent: false, paper: '80mm', autoPrint: false },
  bridgeHost: { enabled: false }, // desktop only: share this PC's CCTV cameras with phones/tablets
  hideAmounts: false, // device-only: don't show due amounts on screen, so onlookers can't read them
  theme: 'light', // 'light' | 'dark' | 'auto' (follow the OS)
  // phone app: keep watching the counter with the app in the background / screen off
  background: { watch: true, notify: 'due', newFaces: true }, // notify: 'all' | 'due' | 'off'
};

const QUIET_CODES = ['bad_pin', 'invalid', 'locked', 'consent', 'licence', 'forbidden', 'opt_out', 'not_logged_in', 'offline', 'bad_credentials', 'device_limit'];

/**
 * @param {object} o
 * @param {LocalDB} o.db
 * @param {{serverUrl, licencePublicKey}} o.config
 * @param {string} o.appVersion
 * @param {'desktop'|'web'} o.platform
 * @param {(event:string, ...args)=>void} o.emit   send an event to the UI
 * @param {object} o.log
 * @param {object} [o.fetchImpl]
 */
function createBackend({ db, config, appVersion, platform, emit, log, fetchImpl, newId, offline = false, licenceProvider = null, seller = null }) {
  const sess = new Session();
  if (!db.kvGet('device.localId')) db.kvSet('device.localId', newId());
  const deviceId = () => db.kvGet('device.id') || db.kvGet('device.localId');
  let syncClient = null, purgeTimer = null;

  const svc = new Service(db, {
    session: sess, deviceId, log,
    licenceState: () => licenceStatus().state,
    onChange: (tables) => { emit('data-changed', tables); if (syncClient) syncClient.poke(); },
  });

  function licenceStatus() {
    if (licenceProvider) return licenceProvider.status();
    if (db.kvGet('device.revoked')) return { state: 'readonly', reason: 'revoked' };
    const lic = db.kvGet('licence');
    if (!lic) return { state: 'none' };
    const key = config.licencePublicKey || db.kvGet('licence.publicKey');
    if (!licence.verify(lic, key)) return { state: 'readonly', reason: 'invalid' };
    return { ...licence.status(lic), shopName: lic.payload.shopName, plan: lic.payload.plan };
  }

  function localSettings() {
    const s = db.kvGet('local.settings', {});
    return {
      ...DEFAULT_LOCAL, ...s,
      // visits: 10 minutes was the old default; every visit is now recorded (2 minutes out of sight)
      recognition: ((r) => ({ ...r, ...(r.visitGapMin === 10 && !r.gapReviewed ? { visitGapMin: 2 } : {}), ...(r.minFace === 60 ? { minFace: 45 } : {}) }))({ ...DEFAULT_LOCAL.recognition, ...(s.recognition || {}) }),
      background: { ...DEFAULT_LOCAL.background, ...(s.background || {}) },
      printer: { ...DEFAULT_LOCAL.printer, ...(s.printer || {}) },
      bridgeHost: { ...DEFAULT_LOCAL.bridgeHost, ...(s.bridgeHost || {}) },
    };
  }

  // remember who is signed in (setup, login or unlock), so the phone app can resume after a restart
  let resumeId;
  function rememberUser() {
    const id = sess.staff ? sess.staff.id : null;
    if (id && id !== resumeId) { resumeId = id; db.kvSet('resume.staff', id); }
  }
  function appState() {
    rememberUser();
    return {
      version: appVersion, platform,
      activated: offline || !!db.kvGet('device.token'),
      offline, seller,
      deviceId: deviceId(),
      shop: db.kvGet('shop'),
      licence: licenceStatus(),
      sync: syncClient ? { ...syncClient.state, pending: db.dirtyCount() } : null,
      me: sess.staff, locked: !!sess.locked,
      permissions: sess.permissions(),
      ownerSetup: svc.needsOwnerSetup(),
      smsUsage: db.kvGet('sms.usage'),
      local: localSettings(),
      serverUrl: config.serverUrl || '',
    };
  }
  const pushState = () => emit('state', appState());

  if (!offline) syncClient = new SyncClient({
    db, serverUrl: config.serverUrl, publicKey: config.licencePublicKey, appVersion, log, fetchImpl,
    onStatus: (s) => emit('sync-status', s),
    onChanged: (tables) => { emit('data-changed', tables); if (tables.includes('staff')) pushState(); },
    onLicence: () => pushState(),
  });

  const handlers = {
    'app.state': () => appState(),
    'activation.activate': async (a) => {
      const shop = await syncClient.activate({ shopCode: String(a.shopCode || '').trim(), activationKey: String(a.activationKey || ''), deviceName: String(a.deviceName || 'Shop device').slice(0, 80) });
      db.kvDel('device.revoked');
      await syncClient.syncNow(); // pull existing staff/customers if this shop already has data
      pushState();
      return shop;
    },
    'auth.staff': () => svc.staffForLogin(),
    'auth.setupOwner': (a) => { const r = svc.setupOwner(a); pushState(); return r; },
    'auth.login': (a) => { const r = svc.login(a); pushState(); return r; },
    // phone app restarted by Android (reboot / swiped away): continue watching as the last user, locked
    'auth.resumeLast': () => {
      if (sess.staff) return true;
      const id = db.kvGet('resume.staff');
      const row = id ? db.getRow('staff', id) : null;
      const ok = sess.resumeLocked(row);
      if (ok) pushState();
      return ok;
    },
    'auth.unlock': (a) => { const r = svc.unlock(a); pushState(); return r; },
    'auth.lock': () => { sess.lock(); pushState(); return true; },
    'auth.logout': () => { svc.logout(); resumeId = null; db.kvSet('resume.staff', null); pushState(); return true; },
    'local.get': () => localSettings(),
    'local.set': (a) => {
      const cur = localSettings();
      const adminOnly = ['cameras', 'recognition', 'printer', 'bridgeHost', 'background'];
      for (const k of Object.keys(a || {})) {
        if (!(k in DEFAULT_LOCAL)) continue;
        if (adminOnly.includes(k)) sess.require('cameras.manage');
        if (k === 'idleLockMin') sess.require('settings.manage');
        if (k === 'bioAllowStaff' && !(sess.staff && !sess.locked && sess.staff.role === 'owner')) throw Object.assign(new Error('Only the owner can change this'), { code: 'forbidden' });
        cur[k] = a[k];
      }
      cur.hideAmounts = !!cur.hideAmounts;
      if (Array.isArray(cur.cameras)) {
        cur.cameras = cur.cameras.slice(0, 8).map((c) => ({
          id: String(c.id || newId()), name: String(c.name || 'Camera').slice(0, 60), kind: c.kind === 'stream' ? 'stream' : 'webcam',
          deviceId: String(c.deviceId || ''), url: String(c.url || '').slice(0, 500), bridgeId: String(c.bridgeId || ''), enabled: !!c.enabled,
          fps: Math.min(10, Math.max(1, +c.fps || 5)),
          // Wi-Fi camera form (brand preset + address) and the phone's lens choice
          preset: ['imou', 'cpplus', 'hikvision', 'tapo', 'reolink', 'ipwebcam', 'droidcam', 'custom'].includes(c.preset) ? c.preset : (c.kind === 'stream' ? 'custom' : ''),
          channel: Math.min(64, Math.max(1, Math.round(+c.channel || 1))), // camera number on a DVR/NVR
          // watch zone (fractions of the picture) and a tiny picture fingerprint to find the camera again
          zone: c.zone && [c.zone.x, c.zone.y, c.zone.w, c.zone.h].every((n) => Number.isFinite(+n) && +n >= 0 && +n <= 1) && +c.zone.w > 0.02 && +c.zone.h > 0.02
            ? { x: +c.zone.x, y: +c.zone.y, w: Math.min(+c.zone.w, 1 - +c.zone.x), h: Math.min(+c.zone.h, 1 - +c.zone.y) } : null,
          sceneHash: /^[0-9a-f]{16}$/.test(String(c.sceneHash || '')) ? String(c.sceneHash) : '',
          ip: String(c.ip || '').trim().slice(0, 100), user: String(c.user || '').slice(0, 100), pass: String(c.pass || '').slice(0, 200),
          sub: c.sub !== false, hdAuto: !!c.hdAuto, hdOk: !!c.hdOk, mainBad: !!c.mainBad,
          res: ['auto', '2160', '1440', '1080', '720', 'low'].includes(c.res) ? c.res : undefined,
          mainRes: resInfo(c.mainRes), subRes: resInfo(c.subRes), facing: c.facing === 'user' ? 'user' : 'environment',
        }));
      }
      cur.bridgeHost = { enabled: !!(cur.bridgeHost && cur.bridgeHost.enabled) };
      const bg = { ...DEFAULT_LOCAL.background, ...(cur.background || {}) };
      cur.background = { watch: bg.watch !== false, notify: ['all', 'due', 'off'].includes(bg.notify) ? bg.notify : 'due', newFaces: bg.newFaces !== false };
      db.kvSet('local.settings', cur);
      pushState();
      return cur;
    },
    'sync.now': async () => { if (!syncClient) return null; await syncClient.syncNow(); return syncClient.state; },
    'sync.errors': () => db.all('SELECT * FROM sync_errors ORDER BY id DESC LIMIT 100'),
    // camera bridges (pairing + list go through the server)
    'bridge.pairCode': async () => { sess.require('cameras.manage'); return syncClient.request('/api/v1/bridge/pair-code', {}); },
    'bridge.remove': async ({ id }) => { sess.require('cameras.manage'); return syncClient.request(`/api/v1/bridges/${encodeURIComponent(id)}/remove`, {}); },
    'bridge.list': async () => {
      sess.require('customer.view');
      const res = await (fetchImpl || fetch)(config.serverUrl.replace(/\/+$/, '') + '/api/v1/bridges', { headers: { authorization: 'Bearer ' + db.kvGet('device.token') }, signal: AbortSignal.timeout(15000) });
      if (!res.ok) throw Object.assign(new Error('Could not load camera bridges'), { code: 'offline' });
      return res.json();
    },
    'bridge.token': () => { sess.require('customer.view'); return { token: db.kvGet('device.token'), serverUrl: config.serverUrl }; },
  };
  if (licenceProvider) {
    handlers['licence.apply'] = ({ key }) => { const st = licenceProvider.apply(key); svc.audit('licence.apply', '', { until: st.validUntil }); pushState(); return st; };
    handlers['licence.info'] = () => licenceProvider.info();
  }
  handlers['privacy.purgeNow'] = () => { const r = svc.purgeFacesNow(); pushState(); return r; };

  function maybePurge() {
    try {
      if (svc.needsOwnerSetup()) return; // nothing set up yet
      if (Date.now() - db.kvGet('privacy.lastPurge', 0) < 20 * 3600e3) return;
      const r = svc.purgeExpiredFaces();
      if (r.purged) { log.info(`[privacy] erased face data for ${r.purged} customer(s) not seen for ${r.months} months`); pushState(); }
    } catch (e) { log.warn('[privacy] purge failed: ' + e.message); }
  }
  const svcCalls = ['listStaff', 'saveStaff', 'listCustomers', 'photos', 'productPhotos', 'getCustomer', 'faces', 'createCustomer', 'updateCustomer', 'addFace', 'removeFace',
    'deleteCustomer', 'recordVisit', 'learnFace', 'moveFace', 'setPromise', 'clearPromise', 'giveChange', 'logReminder', 'logCall', 'daySummary', 'correctRecognition', 'logRecording', 'deleteVisits', 'visitCount', 'createSale', 'createReturn', 'createPayment', 'adjustDue', 'voidEntry', 'getEntry', 'products', 'getSettings', 'saveSettings',
    'listProducts', 'findByBarcode', 'saveProduct', 'archiveProduct', 'deleteProduct',
    'stockLevels', 'adjustStock', 'stockReport', 'listSuppliers', 'getSupplier', 'saveSupplier', 'deleteSupplier', 'createPurchase', 'paySupplier', 'voidPurchase',
    'customerStatement', 'exportData', 'analytics',
    'addExpense', 'deleteExpense', 'listExpenses', 'smsPreview', 'sendSms', 'smsBulkTargets', 'report', 'auditLog', 'usageStats'];
  for (const m of svcCalls) handlers['svc.' + m] = (a) => svc[m](a || {});

  /** Run a handler and wrap the result the way the UI expects. */
  async function invoke(name, args) {
    const fn = handlers[name];
    if (!fn) return { ok: false, error: 'Unknown action ' + name, code: 'unknown' };
    try {
      return { ok: true, data: await fn(args || {}) };
    } catch (e) {
      if (!QUIET_CODES.includes(e.code)) log.error(`[action] ${name}`, e);
      return { ok: false, error: e.message || String(e), code: e.code || 'error' };
    }
  }

  return {
    db, svc, sess, handlers, invoke, appState, pushState, licenceStatus, localSettings,
    get sync() { return syncClient; },
    start(intervalMs = 60000) {
      if (syncClient) syncClient.start(intervalMs);
      setTimeout(maybePurge, 8000);
      purgeTimer = setInterval(maybePurge, 12 * 3600e3);
      if (purgeTimer.unref) purgeTimer.unref();
    },
    stop() { if (syncClient) syncClient.stop(); clearInterval(purgeTimer); },
  };
}

module.exports = { createBackend, DEFAULT_LOCAL };
