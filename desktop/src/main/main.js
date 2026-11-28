'use strict';
const { app, BrowserWindow, ipcMain, dialog, session: electronSession, shell, powerSaveBlocker } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');
const log = require('electron-log/main');
const { LocalDB } = require('./db');
const { createBackend } = require('./backend');
const { CameraStream, testStream, maskUrl } = require('./rtsp');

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

if (!app.requestSingleInstanceLock()) { app.quit(); process.exit(0); }

let win = null, db = null, backend = null, bridgeHost = null;
const streams = new Map();
const frameBusy = new Map();

function send(channel, ...args) { if (win && !win.isDestroyed()) win.webContents.send(channel, ...args); }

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
    for (const b of listBackups().slice(14)) fs.unlinkSync(b.path);
  } catch (e) { log.error('[backup] failed', e); }
}

// ---------- cameras read by this PC (CCTV via ffmpeg) ----------
function syncStreams() {
  const cams = backend.localSettings().cameras.filter((c) => c.enabled && c.kind === 'stream' && c.url && !c.bridgeId);
  const wanted = new Map(cams.map((c) => [c.id, c]));
  for (const [id, s] of streams) if (!wanted.has(id) || s.url !== wanted.get(id).url) { s.stop(); streams.delete(id); }
  for (const c of cams) {
    if (streams.has(c.id)) continue;
    const s = new CameraStream({ id: c.id, url: c.url, fps: c.fps || 5, ffmpegPath, log });
    s.on('frame', (jpeg) => {
      if (frameBusy.get(c.id)) return; // the page is still processing the previous frame - drop this one
      frameBusy.set(c.id, true);
      send('cam-frame', c.id, jpeg);
    });
    s.on('status', (st, detail) => send('cam-status', c.id, st, detail));
    streams.set(c.id, s);
    s.start();
  }
}

// ---------- this PC as a camera bridge for phones/tablets ----------
async function syncBridgeHost() {
  const want = backend.localSettings().bridgeHost.enabled && db.kvGet('device.token') && CONFIG.serverUrl;
  if (!want) { if (bridgeHost) { bridgeHost.stop(); bridgeHost = null; } return; }
  if (bridgeHost) return;
  try {
    let token = db.kvGet('bridgeHost.token');
    if (!token) {
      // pair this PC as a bridge of its own shop, automatically
      const { code } = await backend.sync.request('/api/v1/bridge/pair-code', {});
      const res = await fetch(CONFIG.serverUrl.replace(/\/+$/, '') + '/api/v1/bridge/pair', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code, name: os.hostname() + ' (FaceLedger app)', appVersion: APP_VERSION }) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'pairing failed');
      token = data.token;
      db.kvSet('bridgeHost.token', token);
    }
    const { CameraBridge } = require('./bridge');
    bridgeHost = new CameraBridge({ serverUrl: CONFIG.serverUrl, token, ffmpegPath, log, version: APP_VERSION,
      onRevoked: () => { db.kvDel('bridgeHost.token'); bridgeHost = null; } });
    bridgeHost.start();
    log.info('[bridge-host] sharing cameras with the shop\'s web devices');
  } catch (e) {
    log.warn('[bridge-host] ' + e.message);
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
function registerIpc() {
  ipcMain.on('cam-ack', (e, id) => frameBusy.set(id, false));
  const platform = {
    'app.openLogs': () => shell.showItemInFolder(log.transports.file.getFile().path),
    'app.installUpdate': () => { try { require('electron-updater').autoUpdater.quitAndInstall(); } catch (e) {} },
    'camera.test': async ({ url }) => {
      backend.sess.require('cameras.manage');
      const jpeg = await testStream(ffmpegPath, String(url));
      return 'data:image/jpeg;base64,' + jpeg.toString('base64');
    },
    'camera.status': () => Object.fromEntries([...streams].map(([id, s]) => [id, s.status])),
    'camera.scan': async () => { backend.sess.require('cameras.manage'); return { found: await require('./lanscan').scanLan() }; },
    'camera.helper': () => ({ native: true, available: true }),
    'backup.list': () => { backend.sess.require('backup.manage'); return listBackups().map((b) => ({ name: b.name, size: b.size })); },
    'backup.export': async () => {
      backend.sess.require('backup.manage');
      const r = await dialog.showSaveDialog(win, { title: 'Save backup', defaultPath: `FaceLedger-backup-${new Date().toISOString().slice(0, 10)}.db`, filters: [{ name: 'FaceLedger backup', extensions: ['db'] }] });
      if (r.canceled || !r.filePath) return null;
      db.backupTo(r.filePath);
      backend.svc.audit('backup.export', '', { file: path.basename(r.filePath) });
      return r.filePath;
    },
    'backup.restore': async ({ name }) => {
      backend.sess.require('backup.manage');
      let src;
      if (name) src = (listBackups().find((b) => b.name === name) || {}).path;
      else {
        const r = await dialog.showOpenDialog(win, { title: 'Restore backup', properties: ['openFile'], filters: [{ name: 'FaceLedger backup', extensions: ['db'] }] });
        if (r.canceled || !r.filePaths[0]) return null;
        src = r.filePaths[0];
      }
      if (!src) throw new Error('Backup not found');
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
      const fresh = new LocalDB(live);
      fresh.kvSet('sync.cursor', 0); // re-merge with the cloud copy
      fresh.close();
      app.relaunch(); app.exit(0);
      return true;
    },
    'print.html': async ({ html, paper }) => {
      backend.sess.require('receipt.print');
      const p = backend.localSettings().printer;
      const pw = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true, javascript: false } });
      try {
        await pw.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(String(html)));
        const widthMicrons = { '58mm': 58000, '80mm': 80000 }[paper || p.paper];
        const opts = { silent: !!p.silent, printBackground: true, deviceName: p.deviceName || undefined, margins: { marginType: 'none' } };
        if (widthMicrons) opts.pageSize = { width: widthMicrons, height: 297000 };
        await new Promise((resolve, reject) => pw.webContents.print(opts, (ok, reason) => (ok || reason === 'cancelled' ? resolve() : reject(new Error('Printing failed: ' + reason)))));
      } finally { pw.destroy(); }
      return true;
    },
    'open.url': async ({ url }) => { const u = String(url || ''); if (!/^(https:\/\/wa\.me\/|sms:|tel:)/.test(u)) throw new Error('bad_url'); await shell.openExternal(u); return true; },
    'print.printers': async () => (win ? (await win.webContents.getPrintersAsync()).map((p) => ({ name: p.name, isDefault: p.isDefault })) : []),
    'file.saveText': async ({ name, content, ext }) => {
      const r = await dialog.showSaveDialog(win, { defaultPath: String(name || 'export'), filters: [{ name: (ext || 'csv').toUpperCase(), extensions: [ext || 'csv'] }] });
      if (r.canceled || !r.filePath) return null;
      fs.writeFileSync(r.filePath, (ext === 'csv' ? '﻿' : '') + String(content)); // BOM so Excel shows Bangla correctly
      return r.filePath;
    },
  };
  const all = new Set([...Object.keys(backend.handlers), ...Object.keys(platform)]);
  for (const name of all) {
    ipcMain.handle(name, async (event, args) => {
      if (!win || event.sender !== win.webContents) return { ok: false, error: 'forbidden' };
      if (platform[name]) {
        try { return { ok: true, data: await platform[name](args || {}) }; }
        catch (e) { if (!['forbidden', 'not_logged_in', 'locked'].includes(e.code)) log.error(`[ipc] ${name}`, e); return { ok: false, error: e.message, code: e.code || 'error' }; }
      }
      const r = await backend.invoke(name, args);
      if (name === 'local.set' && r.ok) { syncStreams(); syncBridgeHost(); }
      if (name === 'activation.activate' && r.ok) syncBridgeHost();
      return r;
    });
  }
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
  backend = createBackend({
    db, config: CONFIG, appVersion: APP_VERSION, platform: 'desktop', log,
    emit: (event, ...args) => send(event, ...args),
    newId: () => crypto.randomUUID(),
  });

  // camera permission only for our own page
  electronSession.defaultSession.setPermissionRequestHandler((wc, permission, cb) => cb(permission === 'media' && wc === (win && win.webContents)));
  electronSession.defaultSession.setPermissionCheckHandler((wc, permission) => permission === 'media');

  registerIpc();
  createWindow();
  syncStreams();
  syncBridgeHost();
  backend.start(60000);
  autoBackup();
  setInterval(autoBackup, 3600e3);
  setInterval(() => backend.pushState(), 10 * 60e3); // refresh licence countdown
  setupUpdates();
  powerSaveBlocker.start('prevent-display-sleep'); // counter screen stays on
  log.info(`[app] FaceLedger ${APP_VERSION} started, data in ${app.getPath('userData')}, ffmpeg ${ffmpegPath}`);
  if (CONFIG.serverUrl) log.info('[app] server ' + maskUrl(CONFIG.serverUrl));
});

app.on('window-all-closed', () => app.quit());
app.on('before-quit', () => {
  for (const s of streams.values()) s.stop();
  if (bridgeHost) bridgeHost.stop();
  if (backend) backend.stop();
  if (db) { try { autoBackup(); } catch (e) {} db.close(); }
});
