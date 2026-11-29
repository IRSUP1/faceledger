#!/usr/bin/env node
/* Background watching (the Android app's logic, tested in Chrome with the two Android plugins faked):
 *  - the phone camera is read natively (frames pushed in by this test, as the plugin does)
 *  - the watch service is started with the camera type once someone is signed in with a camera
 *  - with the page hidden, recognition keeps running (not drawing), cameras are told to slow down, and an arriving customer who owes
 *    money and a new face both produce notifications
 *  - behind the lock screen it keeps watching; tapping an alert opens the customer after unlock
 *  - after the app is restarted it continues as the last user, locked
 *   xvfb-run -a node test/background.js <face_a.mp4> <face_b.mp4>
 */
'use strict';
const { chromium } = require('../../desktop/node_modules/playwright-core');
const fs = require('fs'); const os = require('os'); const path = require('path');
const { execFileSync } = require('child_process');
const { personalise } = require('./personalise');
const FFMPEG = require(require.resolve('ffmpeg-static', { paths: [path.join(__dirname, '..', '..', 'desktop'), path.join(__dirname, '..', '..', 'bridge')] }));
const [VA, VB] = process.argv.slice(2).map((p) => path.resolve(p));
const Y4M = VA.replace(/\.mp4$/, '.y4m'); // the phone's live camera on screen (Chrome's fake camera)
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'fl-bg-'));
const OUT = path.join(__dirname, 'out'); fs.mkdirSync(OUT, { recursive: true });
const APP = path.join(TMP, 'FaceLedger.htm');
personalise(path.join(__dirname, '..', 'dist', 'FaceLedger-template.htm'), APP, { trialDays: 7, name: 'Rafiq Tech' });
const ok = (m) => console.log('  ✓ ' + m);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function frames(video, tag) {
  const dir = path.join(TMP, tag); fs.mkdirSync(dir);
  execFileSync(FFMPEG, ['-loglevel', 'error', '-i', video, '-vf', 'fps=5,scale=640:-2', '-q:v', '5', path.join(dir, 'f%03d.jpg')]);
  return fs.readdirSync(dir).sort().map((f) => fs.readFileSync(path.join(dir, f)).toString('base64'));
}
const FA = frames(VA, 'a'), FB = frames(VB, 'b');

// the two Android plugins, as the page sees them through Capacitor
const FAKE_CAPACITOR = () => {
  const listeners = {};
  window.__native = { calls: [], listeners };
  window.Capacitor = {
    isNativePlatform: () => true,
    Plugins: { FLCamera: {}, FLDevice: {} },
    addListener(plugin, event, cb) { (listeners[plugin + ':' + event] = listeners[plugin + ':' + event] || []).push(cb); return { remove() {} }; },
    nativePromise(plugin, method, o) {
      window.__native.calls.push({ plugin, method, o: JSON.parse(JSON.stringify(o || {})), hidden: document.hidden, at: Date.now() });
      if (plugin === 'FLDevice' && method === 'status') return Promise.resolve({ notifications: true, battery: false, reopen: false, running: true, maker: 'xiaomi', sdk: 34 });
      if (plugin === 'FLDevice' && method === 'backupPickFolder') return Promise.resolve({ uri: 'content://tree/primary%3ADocuments%2FFaceLedger', name: 'FaceLedger backups' });
      if (plugin === 'FLDevice' && method === 'backupFolderOk') return Promise.resolve({ ok: true });
      if (plugin === 'FLDevice' && method === 'backupWrite') return Promise.resolve({ size: atob(o.base64).length, name: o.name });
      return Promise.resolve({});
    },
  };
};

(async () => {
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', headless: false,
    args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
      '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${Y4M}`,
      ] });
  const ctx = await browser.newContext({ viewport: { width: 390, height: 800 }, userAgent: 'Mozilla/5.0 (Linux; Android 13; SM-A145F) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36', permissions: ['camera'] });
  await ctx.addInitScript(FAKE_CAPACITOR);
  let page = await ctx.newPage();
  const errs = []; page.on('pageerror', (e) => errs.push(e.message));
  let feeding = null, feedFrames = null, fi = 0;
  const feed = (list) => { feedFrames = list; };
  const pump = () => { feeding = setInterval(async () => {
    if (!feedFrames) return;
    const jpeg = feedFrames[fi++ % feedFrames.length];
    await page.evaluate((j) => { for (const cb of (window.__native.listeners['FLCamera:frame'] || [])) cb({ id: 'ph', jpeg: j }); }, jpeg).catch(() => {});
  }, 200); };
  const calls = (method) => page.evaluate((m) => window.__native.calls.filter((c) => c.method === m), method);
  const stats = () => page.evaluate(() => ({ ...window.__fl.vision.stats }));
  // the page as Android leaves it with the app in the background: hidden (this virtual display cannot
  // hide a real tab, so the hidden state is set in the page; the Android emulator test covers the rest)
  const setHidden = (h) => page.evaluate((h) => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => h });
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (h ? 'hidden' : 'visible') });
    document.dispatchEvent(new Event('visibilitychange'));
  }, h);
  const hide = () => setHidden(true);
  const show = () => setHidden(false);
  try {
    await page.goto('file://' + APP);
    await page.waitForSelector('#setupForm', { timeout: 60000 });
    await page.click('[data-lang=en]'); await page.waitForSelector('text=Create the owner account');
    await page.fill('input[name=shop]', 'Rahim Store'); await page.fill('input[name=name]', 'Owner');
    await page.fill('input[name=pin]', '1234'); await page.fill('input[name=pin2]', '1234');
    await page.click('#setupForm button.primary');
    await page.waitForSelector('#camGrid', { timeout: 30000 });

    // the phone's own camera; on Android it is read natively
    await page.evaluate(() => window.fl.call('local.set', { cameras: [{ id: 'ph', name: 'Phone camera', kind: 'webcam', facing: 'environment', enabled: true }],
      recognition: { threshold: 0.5, margin: 0.04, mode: 'fast', intervalMs: 300, visitGapMin: 1, sound: false, minFace: 50 } }));
    // on screen the phone camera is live video in the page (smooth), not the native reader
    await page.waitForFunction(() => document.querySelector('#camGrid video.display'), null, { timeout: 15000, polling: 250 });
    if ((await calls('start')).some((c) => c.o.url === 'phone:back')) throw new Error('native phone camera started while on screen');
    ok('on screen: the phone camera is live video');
    await page.waitForFunction(() => window.__native.calls.some((c) => c.method === 'keepRunning' && c.o.on && c.o.camera), null, { timeout: 10000, polling: 250 });
    ok('watch service started with the camera type');
    // the watch service's "are you there?" is answered (its watchdog reopens or reloads a page that is not)
    await page.evaluate(() => window.__flBeat());
    await page.waitForFunction(() => window.__native.calls.some((c) => c.method === 'watchBeat'), null, { timeout: 5000 });
    ok('the page answers the watch service (watchdog heartbeat)');

    pump();
    await page.waitForFunction(() => window.__fl.vision && window.__fl.vision.ready, null, { timeout: 120000, polling: 250 });
    // smooth picture: recognition runs in a worker, so the page is never blocked while it checks faces
    const smooth = await page.evaluate(() => new Promise((resolve) => {
      let longest = 0, blocked = 0;
      const po = new PerformanceObserver((l) => { for (const e of l.getEntries()) { longest = Math.max(longest, e.duration); if (e.duration > 100) blocked++; } });
      po.observe({ type: 'longtask', buffered: false });
      const v = document.querySelector('#camGrid video.display'); let frames = 0;
      const tick = () => { frames++; if (v.requestVideoFrameCallback) v.requestVideoFrameCallback(tick); };
      if (v.requestVideoFrameCallback) v.requestVideoFrameCallback(tick);
      const d0 = window.__fl.vision.stats.detections;
      setTimeout(() => { po.disconnect(); resolve({ longest: Math.round(longest), blocked, frames, checks: window.__fl.vision.stats.detections - d0, engine: window.__fl.vision.backend }); }, 8000);
    }));
    if (!/worker/.test(smooth.engine)) throw new Error('recognition should run in a worker on the phone, got ' + smooth.engine);
    if (smooth.checks < 5) throw new Error('too few face checks: ' + JSON.stringify(smooth));
    if (smooth.blocked > 1 || smooth.longest > 250) throw new Error('the page froze while recognising: ' + JSON.stringify(smooth));
    ok(`smooth: ${smooth.checks} face checks in 8 s in a worker (${smooth.engine}); page never blocked > ${smooth.longest} ms; ${Math.round(smooth.frames / 8)} video frames/s shown`);
    await page.waitForSelector('#unkBar:not(.hidden)', { timeout: 120000 });
    await page.click('#unkReg');
    await page.waitForFunction(() => +document.querySelector('#enCount').textContent >= 3, null, { timeout: 90000, polling: 250 });
    await page.fill('dialog input[name=name]', 'Karim Mia');
    await page.fill('dialog input[name=opening]', '500');
    await page.check('dialog input[name=consent]');
    await page.click('dialog button.primary');
    await page.waitForSelector('#detail-counter h2:has-text("Karim")', { timeout: 30000 });
    const registeredAt = Date.now();
    ok('customer registered from the live phone camera');
    const eng = await page.evaluate(() => ({ backend: window.__fl.vision.backend, ms: window.__fl.vision.stats.lastMs }));
    if (!/^wasm/.test(eng.backend)) throw new Error('Android app should use the WebAssembly face engine, got ' + eng.backend);
    ok(`face engine: ${eng.backend} (one check ${eng.ms} ms on this machine)`);
    feed(null); // nobody at the counter

    // minimise: this page is now hidden, as when the phone app is in the background
    await hide();
    await page.waitForFunction(() => window.__native.calls.some((c) => c.method === 'setBackground' && c.o.on === true), null, { timeout: 10000, polling: 250 });
    await page.waitForFunction(() => window.__native.calls.some((c) => c.method === 'start' && c.o.url === 'phone:back' && c.hidden), null, { timeout: 10000, polling: 250 });
    ok('hidden: the phone camera moves to the native reader; cameras slow down');
    await sleep(3000);
    const s0 = await stats();
    feed(FB); // a stranger walks in
    await sleep(20000);
    const s1 = await stats();
    const bgDet = s1.background - s0.background;
    if (bgDet < 5) throw new Error(`recognition starved while hidden: only ${bgDet} detections in 20 s`);
    ok(`hidden: still recognising (${bgDet} detections in 20 s, nothing drawn)`);
    const nf = (await calls('notify')).filter((c) => c.hidden && /New face/.test(c.o.title));
    if (!nf.length) throw new Error('no "new face" notification while hidden');
    ok('new face while hidden -> notification');

    // the registered customer comes back after the visit gap
    feed(null); await sleep(4000);
    const wait = 75000 - (Date.now() - registeredAt); // out of sight for over the 1-minute visit gap
    if (wait > 0) await sleep(wait);
    feed(FA);
    await page.waitForFunction(() => window.__native.calls.some((c) => c.method === 'notify' && /Karim/.test(c.o.title) && c.hidden), null, { timeout: 45000, polling: 250 });
    const kn = (await calls('notify')).find((c) => /Karim/.test(c.o.title));
    if (!/500/.test(kn.o.body)) throw new Error('arrival notification lacks the due: ' + kn.o.body);
    ok(`arrival while hidden -> "${kn.o.title}: ${kn.o.body}"`);
    feed(null);

    // automatic backup on the phone: Android's folder picker, then a real backup written there
    await show();
    // one slim "Finish setup" line (not banners), a dot on Settings, a checklist sheet
    await page.waitForSelector('#setupOpen', { timeout: 15000 });
    if (await page.locator('.banner').count()) throw new Error('setup tasks should not be banners: ' + await page.locator('.banner').first().innerText());
    if (!(await page.locator('#nav [data-tab=settings].dot').count())) throw new Error('no dot on Settings while setup is unfinished');
    await page.screenshot({ path: path.join(OUT, 'bg-setup-strip.png') });
    await page.click('#setupOpen');
    await page.waitForSelector('#dlg [data-task=backup]');
    await page.screenshot({ path: path.join(OUT, 'bg-setup-sheet.png') });
    await page.click('#dlg [data-task=backup]');
    await page.waitForFunction(() => window.__native.calls.some((c) => c.method === 'backupWrite'), null, { timeout: 15000, polling: 250 });
    const bw = (await calls('backupWrite'))[0];
    const head = Buffer.from(bw.o.base64.slice(0, 24), 'base64').toString('latin1');
    if (!/^FaceLedger-backup\.db$/.test(bw.o.name) || !head.startsWith('SQLite format 3')) throw new Error('bad backup: ' + bw.o.name + ' ' + head);
    await page.waitForSelector('text=Backup saved to', { timeout: 10000 });
    await page.waitForSelector('#dlg .bg-row.ok', { timeout: 10000 });   // one step left: the sheet shows the done one
    await page.screenshot({ path: path.join(OUT, 'bg-setup-sheet-done.png') });
    await page.click('#dlg [data-close]');
    // "Remind me later" hides the line for 3 days; the Settings dot stays
    if (await page.locator('#setupOpen').count()) {
      await page.click('#setupOpen'); await page.click('#setupLater');
      await page.waitForFunction(() => !document.querySelector('#setupOpen'), null, { timeout: 5000, polling: 250 });
      if (!(await page.locator('#nav [data-tab=settings].dot').count())) throw new Error('Settings dot gone after Remind me later');
    }
    ok('setup: one slim line + checklist sheet, Remind me later hides it, dot on Settings');
    ok(`automatic backup: Android folder picker, ${bw.o.name} written (${Math.round(atob(bw.o.base64).length / 1024)} KB, a real database)`);

    // back to the app, lock it, hide again: still watching behind the lock
    await show();
    await page.click('#lockBtn');
    await page.waitForSelector('.lockscreen');
    await hide();
    const l0 = await stats(); feed(FB); await sleep(12000); const l1 = await stats();
    if (l1.detections - l0.detections < 3) {
      const d = await page.evaluate(() => { const v = window.__fl.vision; return { running: v.running, views: [...v.views.values()].map((x) => ({ ready: x.ready, fresh: x.fresh, w: x.width, can: x.canDetect() })), watch: window.fl.watchInBackground(), locked: window.__fl.S.app.locked, stats: v.stats }; });
      throw new Error('stopped watching behind the lock screen ' + JSON.stringify(d) + JSON.stringify([l0, l1]));
    }
    ok(`locked + hidden: still watching (${l1.detections - l0.detections} detections in 12 s)`);
    feed(null);

    // the owner taps the Karim alert: after the PIN the customer opens
    const kid = kn.o.customerId;
    await show();
    await page.evaluate((id) => { for (const cb of window.__native.listeners['FLDevice:open'] || []) cb({ customerId: id }); }, kid);
    for (const k of ['1', '2', '3', '4', 'ok']) await page.click(`.lockscreen [data-k="${k}"]`);
    await page.waitForSelector('#detail-counter h2:has-text("Karim")', { timeout: 15000 });
    ok('tapping the alert opens the customer after unlocking');

    // Android restarts the app: it continues as the last user, locked, and watching
    clearInterval(feeding);
    await page.reload();
    await page.waitForSelector('.lockscreen .pinpad', { timeout: 60000 });
    await page.waitForFunction(() => window.__native.calls.some((c) => c.method === 'keepRunning' && c.o.on), null, { timeout: 30000, polling: 250 });
    ok('after a restart: back as the last user, locked, watch service on');
    await page.screenshot({ path: path.join(OUT, 'bg-restart-locked.png') });

    // settings screen for background running
    for (const k of ['1', '2', '3', '4', 'ok']) await page.click(`.lockscreen [data-k="${k}"]`);
    await page.waitForSelector('#nav');
    await page.click('#nav [data-tab=settings]');
    await page.click('[data-st=background]');
    await page.waitForSelector('#bgWatch');
    await page.waitForSelector('[data-bgopen=battery]');
    await page.click('[data-bgopen=battery]');
    await page.waitForFunction(() => window.__native.calls.some((c) => c.method === 'openSettings' && c.o.what === 'battery', null, { polling: 250 }));
    await page.screenshot({ path: path.join(OUT, 'bg-settings.png'), fullPage: true });
    ok('Keep running settings: status rows and Allow buttons open Android settings');

    if (errs.length) throw new Error('page errors: ' + errs.join(' | '));
    console.log('\nBACKGROUND TEST PASSED');
  } catch (e) {
    await page.screenshot({ path: path.join(OUT, 'bg-fail.png') }).catch(() => {});
    console.error('FAILED:', e.message, errs);
    process.exitCode = 1;
  } finally { clearInterval(feeding); await browser.close(); }
})();
