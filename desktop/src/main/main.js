'use strict';
const { app, BrowserWindow, ipcMain, dialog, session: electronSession, shell, powerSaveBlocker } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const log = require('electron-log/main');
const { LocalDB } = require('./db');
const { Session } = require('./auth');
const { Service } = require('./service');
const { SyncClient } = require('./sync');
const { CameraStream, testStream, maskUrl } = require('./rtsp');
const licence = require('../shared/licence');

// ---------- setup ----------
if (process.env.FACELEDGER_DATA_DIR) app.setPath('userData', path.resolve(process.env.FACELEDGER_DATA_DIR));
log.initialize();
log.transports.file.maxSize = 5 * 1024 * 1024;
log.errorHandler.startCatching({ showDialog: false });
process.on('unhandledRejection', (e) => log.error('[process] unhandled rejection', e));

const CONFIG = (() => {
  let c = {};
  try { c = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'config.json'), 'utf8')); } catch (e) { log.warn('[config] config.json missing'); }
  if (process.env.FACELEDGER_SERVER) c.serverUrl = process.env.FACELEDGER_SERVER;
  return c;
})();
const APP_VERSION = app.getVersion();
const ffmpegPath = (() => {
  try { return require('ffmpeg-static').replace('app.asar', 'app.asar.unpacked'); } catch (e) { return 'ffmpeg'; }
})();

const DEFAULT_LOCAL = {
  lang: 'bn',
  cameras: [], // {id, name, kind:'webcam'|'stream', deviceId, url, enabled}
  recognition: { threshold: 0.5, margin: 0.04, mode: 'fast', intervalMs: 250, visitGapMin: 10, sound: true, minFace: 60 },
  idleLockMin: 0,
  printer: { deviceName: '', silent: false, paper: '80mm', autoPrint: false },
};

if (!app.requestSingleInstanceLock()) { app.quit(); process.exit(0); }

let win = null, db = null, svc = null, syncClient = null;
const sess = new Session();
const streams = new Map();
const frameBusy = new Map();

function send(channel, ...args) { if (win && !win.isDestroyed()) win.webContents.send(channel, ...args); }

function licenceStatus() {
  if (!db) return { state: 'none' };
  if (db.kvGet('device.revoked')) return { state: 'readonly', reason: 'revoked' };
  const lic = db.kvGet('licence');
  if (!lic) return { state: 'none' };
  const key = CONFIG.licencePublicKey || db.kvGet('licence.publicKey');
  if (!licence.verify(lic, key)) return { state: 'readonly', reason: 'invalid' };
  return { ...licence.status(lic), shopName: lic.payload.shopName, plan: lic.payload.plan };
}

function localSettings() {
  const s = db.kvGet('local.settings', {});
  return { ...DEFAULT_LOCAL, ...s, recognition: { ...DEFAULT_LOCAL.recognition, ...(s.recognition || {}) }, printer: { ...DEFAULT_LOCAL.printer, ...(s.printer || {}) } };
}

function appState() {
  const lic = licenceStatus();
  return {
    version: APP_VERSION,
    activated: !!db.kvGet('device.token'),
    shop: db.kvGet('shop'),
    licence: lic,
    sync: syncClient ? { ...syncClient.state, pending: db.dirtyCount() } : null,
    me: sess.staff, locked: !!sess.locked,
    permissions: sess.permissions(),
    ownerSetup: svc.needsOwnerSetup(),
    smsUsage: db.kvGet('sms.usage'),
    local: localSettings(),
    serverUrl: CONFIG.serverUrl || '',
  };
}
const pushState = () => send('state', appState());

// ---------- database ----------
function openDatabase() {
  const file = path.join(app.getPath('userData'), 'faceledger.db');
  try {
    db = new LocalDB(file);
  } catch (e) {
    log.error('[db] cannot open database', e);
    const backups = listBackups();
    const choice = dialog.showMessageBoxSync({
      type: 'error', title: 'FaceLedger',
      message: 'The local database could not be opened.',
      detail: e.message + (backups.length ? '\n\nRestore the most recent automatic backup (' + backups[0].name + ')? Data newer than the backup will come back from the cloud on the next sync.' : ''),
      buttons: backups.length ? ['Restore backup', 'Quit'] : ['Quit'],
    });
    if (backups.length && choice === 0) {
      fs.renameSync(file, file + '.damaged-' + Date.now());
      for (const ext of ['-wal', '-shm']) try { fs.unlinkSync(file + ext); } catch (_) {}
      fs.copyFileSync(backups[0].path, file);
      db = new LocalDB(file);
      db.kvSet('sync.cursor', 0);
    } else { app.exit(1); return false; }
  }
  if (!db.kvGet('device.localId')) db.kvSet('device.localId', require('crypto').randomUUID());
  return true;
}

// ---------- backups ----------
const backupDir = () => path.join(app.getPath('userData'), 'backups');
function listBackups() {
  try {
    return fs.readdirSync(backupDir()).filter((f) => /^faceledger-.*\.db$/.test(f)).sort().reverse()
      .map((f) => ({ name: f, path: path.join(backupDir(), f), size: fs.statSync(path.join(backupDir(), f)).size }));
  } catch (e) { return []; }
}
function autoBackup() {
  try {
    const day = new Date(Date.now() + 6 * 3600e3).toISOString().slice(0, 10);
    const file = path.join(backupDir(), `faceledger-${day}.db`);
    if (!fs.existsSync(file)) { db.backupTo(file); log.info('[backup] ' + file); }
    const all = listBackups();
    for (const b of all.slice(14)) fs.unlinkSync(b.path);
  } catch (e) { log.error('[backup] failed', e); }
}

// ---------- cameras (network streams) ----------
function syncStreams() {
  const cams = localSettings().cameras.filter((c) => c.enabled && c.kind === 'stream' && c.url);
  const wanted = new Set(cams.map((c) => c.id));
  for (const [id, s] of streams) if (!wanted.has(id) || s.url !== (cams.find((c) => c.id === id) || {}).url) { s.stop(); streams.delete(id); }
  for (const c of cams) {
    if (streams.has(c.id)) continue;
    const s = new CameraStream({ id: c.id, url: c.url, fps: c.fps || 5, ffmpegPath, log });
    s.on('frame', (jpeg) => {
      if (frameBusy.get(c.id)) return; // renderer still processing the previous frame - drop
      frameBusy.set(c.id, true);
      send('cam-frame', c.id, jpeg);
    });
    s.on('status', (st, detail) => send('cam-status', c.id, st, detail));
    streams.set(c.id, s);
    s.start();
  }
}

// ---------- window ----------
function createWindow() {
  win = new BrowserWindow({
    width: 1440, height: 900, minWidth: 1024, minHeight: 680, show: false, backgroundColor: '#f3f0ea',
    title: 'FaceLedger', autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false, backgroundThrottling: false },
  });
  win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
  win.once('ready-to-show', () => { win.maximize(); win.show(); });
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https:\/\//.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.on('render-process-gone', (e, d) => {
    log.error('[renderer] gone', d);
    if (d.reason !== 'clean-exit') setTimeout(() => win && !win.isDestroyed() && win.reload(), 1000);
  });
  win.webContents.on('unresponsive', () => log.warn('[renderer] unresponsive'));
  win.on('closed', () => { win = null; });
}

// ---------- IPC ----------
function handle(name, fn) {
  ipcMain.handle(name, async (event, args) => {
    if (!win || event.sender !== win.webContents) return { ok: false, error: 'forbidden' };
    try {
      return { ok: true, data: await fn(args || {}) };
    } catch (e) {
      if (!['bad_pin', 'invalid', 'locked', 'consent', 'licence', 'forbidden', 'opt_out', 'not_logged_in'].includes(e.code)) log.error(`[ipc] ${name}`, e);
      return { ok: false, error: e.message, code: e.code || 'error' };
    }
  });
}

function registerIpc() {
  ipcMain.on('cam-ack', (e, id) => frameBusy.set(id, false));

  handle('app.state', () => appState());
  handle('app.openLogs', () => shell.showItemInFolder(log.transports.file.getFile().path));
  handle('app.installUpdate', () => { try { require('electron-updater').autoUpdater.quitAndInstall(); } catch (e) {} });

  handle('activation.activate', async (a) => {
    const shop = await syncClient.activate({ shopCode: String(a.shopCode || '').trim(), activationKey: String(a.activationKey || ''), deviceName: String(a.deviceName || os.hostname()).slice(0, 80) });
    db.kvDel('device.revoked');
    await syncClient.syncNow(); // pull existing staff/customers if this shop already has data
    pushState();
    return shop;
  });

  handle('auth.staff', () => svc.staffForLogin());
  handle('auth.setupOwner', (a) => { const r = svc.setupOwner(a); pushState(); return r; });
  handle('auth.login', (a) => { const r = svc.login(a); pushState(); return r; });
  handle('auth.unlock', (a) => { const r = svc.unlock(a); pushState(); return r; });
  handle('auth.lock', () => { sess.lock(); pushState(); return true; });
  handle('auth.logout', () => { svc.logout(); pushState(); return true; });

  const svcCalls = ['listStaff', 'saveStaff', 'listCustomers', 'photos', 'getCustomer', 'faces', 'createCustomer', 'updateCustomer', 'addFace', 'removeFace',
    'deleteCustomer', 'recordVisit', 'createSale', 'createPayment', 'adjustDue', 'voidEntry', 'getEntry', 'products', 'getSettings', 'saveSettings',
    'smsPreview', 'sendSms', 'smsBulkTargets', 'report', 'auditLog'];
  for (const m of svcCalls) handle('svc.' + m, (a) => svc[m](a));

  handle('local.get', () => localSettings());
  handle('local.set', (a) => {
    const cur = localSettings();
    const allowed = ['lang', 'cameras', 'recognition', 'idleLockMin', 'printer'];
    const adminOnly = ['cameras', 'recognition', 'printer'];
    for (const k of Object.keys(a)) {
      if (!allowed.includes(k)) continue;
      if (adminOnly.includes(k)) sess.require('cameras.manage');
      if (k === 'idleLockMin') sess.require('settings.manage');
      cur[k] = a[k];
    }
    if (Array.isArray(cur.cameras)) cur.cameras = cur.cameras.slice(0, 8).map((c) => ({ id: String(c.id || require('crypto').randomUUID()), name: String(c.name || 'Camera').slice(0, 60), kind: c.kind === 'stream' ? 'stream' : 'webcam', deviceId: String(c.deviceId || ''), url: String(c.url || '').slice(0, 500), enabled: !!c.enabled, fps: Math.min(10, Math.max(1, +c.fps || 5)) }));
    db.kvSet('local.settings', cur);
    syncStreams();
    pushState();
    return cur;
  });
  handle('camera.test', async ({ url }) => {
    sess.require('cameras.manage');
    const jpeg = await testStream(ffmpegPath, String(url));
    return 'data:image/jpeg;base64,' + jpeg.toString('base64');
  });
  handle('camera.status', () => Object.fromEntries([...streams].map(([id, s]) => [id, s.status])));

  handle('sync.now', async () => { await syncClient.syncNow(); return syncClient.state; });
  handle('sync.errors', () => db.all('SELECT * FROM sync_errors ORDER BY id DESC LIMIT 100'));

  handle('backup.list', () => { sess.require('backup.manage'); return listBackups().map((b) => ({ name: b.name, size: b.size })); });
  handle('backup.export', async () => {
    sess.require('backup.manage');
    const r = await dialog.showSaveDialog(win, { title: 'Save backup', defaultPath: `FaceLedger-backup-${new Date().toISOString().slice(0, 10)}.db`, filters: [{ name: 'FaceLedger backup', extensions: ['db'] }] });
    if (r.canceled || !r.filePath) return null;
    db.backupTo(r.filePath);
    svc.audit('backup.export', '', { file: path.basename(r.filePath) });
    return r.filePath;
  });
  handle('backup.restore', async ({ name }) => {
    sess.require('backup.manage');
    let src;
    if (name) src = listBackups().find((b) => b.name === name)?.path;
    else {
      const r = await dialog.showOpenDialog(win, { title: 'Restore backup', properties: ['openFile'], filters: [{ name: 'FaceLedger backup', extensions: ['db'] }] });
      if (r.canceled || !r.filePaths[0]) return null;
      src = r.filePaths[0];
    }
    if (!src) throw new Error('Backup not found');
    // validate before replacing anything
    const test = new LocalDB(src);
    const ok = test.get("SELECT COUNT(*) n FROM sqlite_master WHERE name IN ('customers','entries','kv')").n === 3;
    const sameShop = JSON.stringify(test.kvGet('shop')) === JSON.stringify(db.kvGet('shop')) || !test.kvGet('shop');
    test.close();
    if (!ok) throw new Error('This file is not a FaceLedger backup');
    if (!sameShop) throw new Error('This backup belongs to a different shop');
    const live = db.file;
    autoBackup();
    db.backupTo(live + '.before-restore');
    db.close();
    for (const ext of ['-wal', '-shm']) try { fs.unlinkSync(live + ext); } catch (_) {}
    fs.copyFileSync(src, live);
    db = new LocalDB(live);
    db.kvSet('sync.cursor', 0); // re-merge with the cloud copy
    app.relaunch(); app.exit(0);
    return true;
  });

  handle('print.html', async ({ html, paper }) => {
    sess.require('receipt.print');
    const p = localSettings().printer;
    const pw = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true, javascript: false } });
    try {
      await pw.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(String(html)));
      const widthMicrons = { '58mm': 58000, '80mm': 80000 }[paper || p.paper];
      const opts = { silent: !!p.silent, printBackground: true, deviceName: p.deviceName || undefined, margins: { marginType: 'none' } };
      if (widthMicrons) opts.pageSize = { width: widthMicrons, height: 297000 };
      await new Promise((resolve, reject) => pw.webContents.print(opts, (ok, reason) => (ok || reason === 'cancelled' ? resolve() : reject(new Error('Printing failed: ' + reason)))));
    } finally { pw.destroy(); }
    return true;
  });
  handle('print.printers', async () => (win ? (await win.webContents.getPrintersAsync()).map((p) => ({ name: p.name, isDefault: p.isDefault })) : []));
  handle('file.saveText', async ({ name, content, ext }) => {
    const r = await dialog.showSaveDialog(win, { defaultPath: String(name || 'export'), filters: [{ name: (ext || 'csv').toUpperCase(), extensions: [ext || 'csv'] }] });
    if (r.canceled || !r.filePath) return null;
    fs.writeFileSync(r.filePath, (ext === 'csv' ? '﻿' : '') + String(content)); // BOM so Excel shows Bangla correctly
    return r.filePath;
  });
}

// ---------- updates ----------
function setupUpdates() {
  if (!app.isPackaged || !CONFIG.updateUrl) return;
  try {
    const { autoUpdater } = require('electron-updater');
    autoUpdater.logger = log;
    autoUpdater.setFeedURL({ provider: 'generic', url: CONFIG.updateUrl });
    autoUpdater.autoInstallOnAppQuit = true;
    autoUpdater.on('update-downloaded', (i) => send('update', { version: i.version }));
    const check = () => autoUpdater.checkForUpdates().catch((e) => log.warn('[update] ' + e.message));
    setTimeout(check, 30e3);
    setInterval(check, 6 * 3600e3);
  } catch (e) { log.warn('[update] disabled: ' + e.message); }
}

// ---------- lifecycle ----------
app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });

app.whenReady().then(() => {
  if (!openDatabase()) return;
  const deviceId = () => db.kvGet('device.id') || db.kvGet('device.localId');
  svc = new Service(db, {
    session: sess, deviceId, log,
    licenceState: () => licenceStatus().state,
    onChange: (tables) => { send('data-changed', tables); syncClient && syncClient.poke(); },
  });
  syncClient = new SyncClient({
    db, serverUrl: CONFIG.serverUrl, publicKey: CONFIG.licencePublicKey, appVersion: APP_VERSION, log,
    onStatus: (s) => send('sync-status', s),
    onChanged: (tables) => { send('data-changed', tables); if (tables.includes('staff')) pushState(); },
    onLicence: () => pushState(),
  });

  // camera permission only for our own page
  electronSession.defaultSession.setPermissionRequestHandler((wc, permission, cb) => cb(permission === 'media' && wc === (win && win.webContents)));
  electronSession.defaultSession.setPermissionCheckHandler((wc, permission) => permission === 'media');

  registerIpc();
  createWindow();
  syncStreams();
  syncClient.start(60000);
  autoBackup();
  setInterval(autoBackup, 3600e3);
  setInterval(pushState, 10 * 60e3); // refresh licence countdown
  setupUpdates();
  powerSaveBlocker.start('prevent-display-sleep'); // counter screen stays on
  log.info(`[app] FaceLedger ${APP_VERSION} started, data in ${app.getPath('userData')}, ffmpeg ${ffmpegPath}`);
  if (CONFIG.serverUrl) log.info('[app] server ' + maskUrl(CONFIG.serverUrl));
});

app.on('window-all-closed', () => app.quit());
app.on('before-quit', () => {
  for (const s of streams.values()) s.stop();
  if (syncClient) syncClient.stop();
  if (db) { try { autoBackup(); } catch (e) {} db.close(); }
});
