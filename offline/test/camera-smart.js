#!/usr/bin/env node
/* Camera features in the phone app (Android plugins simulated, frames pushed in like the native reader):
 *  1. DVR/NVR: channel field builds the right address; "+ Next channel" adds the next camera
 *  6. motion check: a still picture is not face-checked every time; movement brings checks back
 *  7. watch zone: drawn on a picture; faces outside it are ignored, inside it are found (right place)
 *  4. a camera whose IP changed after a power cut is found again (and the right one of two)
 *   xvfb-run -a node test/camera-smart.js <face_a.mp4>
 */
'use strict';
const { chromium } = require('../../desktop/node_modules/playwright-core');
const fs = require('fs'); const os = require('os'); const path = require('path');
const { execFileSync } = require('child_process');
const { personalise } = require('./personalise');
const FFMPEG = require(require.resolve('ffmpeg-static', { paths: [path.join(__dirname, '..', '..', 'desktop'), path.join(__dirname, '..', '..', 'bridge')] }));
const VA = path.resolve(process.argv[2]);
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'fl-cs-'));
const OUT = path.join(__dirname, 'out'); fs.mkdirSync(OUT, { recursive: true });
const APP = path.join(TMP, 'FaceLedger.htm');
personalise(path.join(__dirname, '..', 'dist', 'FaceLedger-template.htm'), APP, { trialDays: 7, name: 'Rafiq Tech' });
const ok = (m) => console.log('  ✓ ' + m);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const dir = path.join(TMP, 'f'); fs.mkdirSync(dir);
execFileSync(FFMPEG, ['-loglevel', 'error', '-i', VA, '-vf', 'fps=5,scale=640:-2', '-q:v', '5', path.join(dir, 'f%03d.jpg')]);
const FA = fs.readdirSync(dir).sort().map((f) => fs.readFileSync(path.join(dir, f)).toString('base64'));
execFileSync(FFMPEG, ['-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=0x556070:s=640x360', '-frames:v', '1', path.join(TMP, 'still.jpg')]);
const STILL = fs.readFileSync(path.join(TMP, 'still.jpg')).toString('base64');
execFileSync(FFMPEG, ['-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=640x360', '-frames:v', '1', path.join(TMP, 'other.jpg')]);
const OTHER = fs.readFileSync(path.join(TMP, 'other.jpg')).toString('base64');

const FAKE = (pics) => {
  const listeners = {};
  window.__native = { calls: [], listeners, live: {}, deadIp: '', scan: [], snap: {} };
  window.Capacitor = {
    isNativePlatform: () => true, Plugins: { FLCamera: {}, FLDevice: {} },
    addListener(plugin, event, cb) { (listeners[plugin + ':' + event] = listeners[plugin + ':' + event] || []).push(cb); return { remove() {} }; },
    nativePromise(plugin, method, o) {
      const N = window.__native;
      N.calls.push({ plugin, method, o: JSON.parse(JSON.stringify(o || {})) });
      const emit = (ev, d) => (listeners['FLCamera:' + ev] || []).forEach((cb) => cb(d));
      if (plugin === 'FLCamera' && method === 'start') {
        N.live[o.id] = o.url;
        if (N.deadIp && o.url.includes('@' + N.deadIp + ':')) setTimeout(() => emit('status', { id: o.id, status: 'error', detail: 'cam_err_unreachable' }), 200);
        return Promise.resolve({});
      }
      if (plugin === 'FLCamera' && method === 'stop') { delete N.live[o.id]; return Promise.resolve({}); }
      if (plugin === 'FLCamera' && method === 'scan') return Promise.resolve({ found: N.scan });
      if (plugin === 'FLCamera' && method === 'snapshot') {
        const ip = (o.url.match(/@([\d.]+):/) || [])[1];
        return N.snap[ip] ? Promise.resolve({ jpeg: pics[N.snap[ip]] }) : Promise.reject(new Error('cam_err_unreachable'));
      }
      if (method === 'status') return Promise.resolve({ notifications: true, battery: true, reopen: true, running: true, sdk: 34 });
      return Promise.resolve({});
    },
  };
};

(async () => {
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const ctx = await browser.newContext({ viewport: { width: 390, height: 800 }, isMobile: true, hasTouch: true,
    userAgent: 'Mozilla/5.0 (Linux; Android 13; SM-A145F) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36' });
  await ctx.addInitScript(FAKE, { face: FA[10], other: OTHER });
  await ctx.addInitScript(() => { window.__flSceneAfterMs = 3000; });
  const page = await ctx.newPage();
  const errs = []; page.on('pageerror', (e) => errs.push(e.message));
  let feed = null, fi = 0;
  const pump = setInterval(async () => {
    if (!feed) return;
    const jpeg = feed[fi++ % feed.length];
    await page.evaluate((j) => { const N = window.__native; for (const [id, url] of Object.entries(N.live)) if (!(N.deadIp && url.includes('@' + N.deadIp + ':'))) for (const cb of (window.__native.listeners['FLCamera:frame'] || [])) cb({ id, jpeg: j }); }, jpeg).catch(() => {});
  }, 200);
  // wait until an async check in the page is true (waitForFunction does not wait for promises)
  const until = async (fn, arg, ms, what) => { const end = Date.now() + ms; while (Date.now() < end) { if (await page.evaluate(fn, arg).catch(() => false)) return; await sleep(400); } throw new Error('timed out: ' + what); };
  const stats = () => page.evaluate(() => ({ ...window.__fl.vision.stats }));
  try {
    await page.goto('file://' + APP);
    await page.waitForSelector('#setupForm', { timeout: 60000 });
    await page.evaluate(async () => { await window.fl.call('local.set', { lang: 'en' }); await window.fl.call('auth.setupOwner', { name: 'Owner', pin: '1234' }); });
    await page.waitForSelector('#camGrid', { timeout: 30000 });

    // ---- 1. DVR channels ----
    await page.click('#nav [data-tab=settings]'); await page.click('[data-st=cameras]');
    await page.click('#addStream'); await page.waitForSelector('.cpreset');
    await page.selectOption('.cpreset', 'cpplus');
    await page.fill('.cip', '192.168.0.50'); await page.fill('.cpass', 'dvr12345');
    await page.fill('.cch', '3');
    await page.click('.cnextch');
    await page.waitForSelector('.cam-cfg[data-i="1"] .cch');
    if ((await page.inputValue('.cam-cfg[data-i="1"] .cch')) !== '4') throw new Error('next channel should be 4');
    await page.click('#camSave');
    await until(async () => ((await window.fl.call('local.get')).cameras || []).length === 2, null, 10000, 'two cameras saved');
    const urls = await page.evaluate(async () => (await window.fl.call('local.get')).cameras.map((c) => c.url));
    if (urls[0] !== 'rtsp://admin:dvr12345@192.168.0.50:554/cam/realmonitor?channel=3&subtype=0' || urls[1] !== 'rtsp://admin:dvr12345@192.168.0.50:554/cam/realmonitor?channel=4&subtype=0') throw new Error('DVR urls: ' + urls);
    await page.screenshot({ path: path.join(OUT, 'cs-dvr.png') });
    ok('DVR: channel 3, "+ Next channel" -> channel 4, both saved with the right addresses');

    // one camera from here on, at 192.168.0.47
    await page.evaluate(() => window.fl.call('local.set', { cameras: [{ id: 'door', name: 'Door', kind: 'stream', preset: 'imou', ip: '192.168.0.47', user: 'admin', pass: 'L2AB34CD', sub: true, channel: 1, enabled: true,
      url: 'rtsp://admin:L2AB34CD@192.168.0.47:554/cam/realmonitor?channel=1&subtype=1' }],
      recognition: { threshold: 0.5, margin: 0.04, mode: 'fast', intervalMs: 300, visitGapMin: 10, sound: false, minFace: 40 } }));
    await page.click('#nav [data-tab=counter]');
    feed = [STILL];
    await page.waitForFunction(() => window.__fl.vision && window.__fl.vision.ready, null, { timeout: 120000, polling: 250 });

    // ---- 6. motion check ----
    await sleep(2000);
    const m0 = await stats(); await sleep(10000); const m1 = await stats();
    const det = m1.detections - m0.detections, skip = m1.skipped - m0.skipped;
    if (!(skip > det * 2) || det < 1) throw new Error(`still picture should mostly be skipped: ${det} checks, ${skip} skipped`);
    ok(`still picture: ${det} face checks, ${skip} skipped in 10 s (a full check still every few seconds)`);
    feed = FA;
    await page.waitForFunction(() => window.__fl.vision.stats.faces > 0, null, { timeout: 30000, polling: 250 });
    const f0 = await stats(); await sleep(6000); const f1 = await stats();
    if (f1.detections - f0.detections < 6) throw new Error('movement should bring checks back: ' + (f1.detections - f0.detections));
    const faceBox = await page.evaluate(() => (window.__fl.vision.lastFaces || [])[0]);
    if (!faceBox) throw new Error('no face box');
    ok(`movement + a face: ${f1.detections - f0.detections} checks in 6 s, face found`);

    // ---- 7. watch zone: drawn away from the face -> ignored ----
    const W = 640, H = await page.evaluate(() => [...window.__fl.vision.views.values()][0].height);
    const fb = faceBox.box;
    const faceLeft = fb.x + fb.width / 2 < W / 2;
    await page.click('#nav [data-tab=settings]'); await page.click('[data-st=cameras]');
    await page.waitForSelector('.czone'); await page.click('.czone');
    await page.waitForSelector('#zonePic img');
    await page.waitForFunction(() => document.querySelector('#zonePic img').naturalWidth > 0);
    const r = await page.locator('#zonePic').boundingBox();
    // a box on the other half of the picture from the face
    const x1 = r.x + r.width * (faceLeft ? 0.75 : 0.05), x2 = r.x + r.width * (faceLeft ? 0.95 : 0.25);
    await page.mouse.move(x1, r.y + r.height * 0.1); await page.mouse.down();
    await page.mouse.move((x1 + x2) / 2, r.y + r.height * 0.5); await page.mouse.move(x2, r.y + r.height * 0.9); await page.mouse.up();
    await page.screenshot({ path: path.join(OUT, 'cs-zone-dialog.png') });
    await page.click('#zoneSave');
    await until(async () => !!(await window.fl.call('local.get')).cameras[0].zone, null, 5000, 'zone saved');
    await page.click('#nav [data-tab=counter]');
    await sleep(1500);
    const z0 = await stats(); await sleep(8000); const z1 = await stats();
    if (z1.faces - z0.faces > 0) throw new Error('face outside the watch zone was found');
    ok('watch zone drawn away from the face: face ignored');
    await page.screenshot({ path: path.join(OUT, 'cs-zone-counter.png') });

    // zone around the face -> found, box in the right place on the full picture
    await page.evaluate(({ fb, W, H }) => window.fl.call('local.get').then((l) => { const c = l.cameras[0];
      c.zone = { x: Math.max(0, (fb.x - fb.width) / W), y: Math.max(0, (fb.y - fb.height) / H), w: Math.min(1, (fb.width * 3) / W), h: Math.min(1, (fb.height * 3) / H) };
      c.zone.w = Math.min(c.zone.w, 1 - c.zone.x); c.zone.h = Math.min(c.zone.h, 1 - c.zone.y);
      return window.fl.call('local.set', { cameras: [c] }); }), { fb, W, H });
    await page.waitForFunction((fx) => { const f = (window.__fl.vision.lastFaces || [])[0]; return f && Math.abs(f.box.x - fx) < 60; }, fb.x, { timeout: 20000, polling: 250 });
    ok('watch zone around the face: found, at the same place in the full picture');

    // ---- 4. the camera's IP changed ----
    await page.evaluate(() => { window.__flRefindAfterMs = 1500; const N = window.__native;
      N.deadIp = '192.168.0.47';
      N.scan = [{ ip: '192.168.0.1', ports: [80], guess: 'http' }, { ip: '192.168.0.61', ports: [554, 37777], guess: 'imou' }, { ip: '192.168.0.62', ports: [554, 37777], guess: 'imou' }];
      N.snap = { '192.168.0.61': 'other', '192.168.0.62': 'face' }; });   // both accept the password; .62 shows the shop
    // the app has learnt what the camera normally sees
    await until(async () => !!(await window.fl.call('local.get')).cameras[0].sceneHash, null, 15000, 'scene fingerprint remembered');
    ok('the camera\'s usual picture is remembered (fingerprint)');
    // power cut: the camera restarts on a new address
    await page.evaluate(() => window.fl.call('local.get').then((l) => { const c = l.cameras[0]; c.name = 'Door'; return window.fl.call('local.set', { cameras: [{ ...c, enabled: false }] }).then(() => window.fl.call('local.set', { cameras: [{ ...c, enabled: true }] })); }));
    await sleep(2500);
    await page.evaluate(() => window.__flRefind());
    await until(async () => (await window.fl.call('local.get')).cameras[0].ip === '192.168.0.62', null, 20000, 'found again at .62');
    const tried = await page.evaluate(() => window.__native.calls.filter((c) => c.method === 'snapshot').map((c) => c.o.url.replace(/.*@/, '').replace(/:554.*/, '')));
    if (tried.includes('192.168.0.1')) throw new Error('tried the router');
    await page.waitForFunction(() => Object.values(window.__native.live).some((u) => u.includes('@192.168.0.62:')), null, { timeout: 10000, polling: 250 }).catch(async () => { throw new Error('not reconnected: ' + JSON.stringify(await page.evaluate(async () => ({ live: window.__native.live, cams: (await window.fl.call('local.get')).cameras.map((c) => [c.ip, c.url, c.enabled]), calls: window.__native.calls.filter((c) => c.plugin === 'FLCamera' && c.method !== 'ack').slice(-6).map((c) => c.method + ' ' + (c.o.url || '')) })))); });
    ok('IP changed after a power cut: found again at 192.168.0.62 (the one showing the shop, not .61), reconnected');

    if (errs.length) throw new Error('page errors: ' + errs.join(' | '));
    console.log('\nCAMERA SMART TEST PASSED');
  } catch (e) {
    await page.screenshot({ path: path.join(OUT, 'cs-fail.png') }).catch(() => {});
    console.error('FAILED:', e.message, errs);
    process.exitCode = 1;
  } finally { clearInterval(pump); await browser.close(); }
})();
