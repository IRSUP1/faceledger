#!/usr/bin/env node
/* Fixes from the b049 review stay fixed (phone app, fake camera plugin):
 *  - a camera that is off or unreachable is not moved to the light stream for good (only "cannot play")
 *  - recording keeps the app and its camera running when the app is left (background watching off)
 *  - after the page reloads, the record button shows the recording that is still running
 *  - "next DVR channel" does not copy channel 1's measured picture sizes
 *  - the "Customer" heading is translated
 *   xvfb-run -a node test/fixes.js <face_a.mp4> <face_b.mp4>
 *
 * (helpers from recognition.js:)
 *  - two customers in view at the same time: both recognised, both visits recorded
 *  - a customer far from the camera (small face): found by the closer second look, recognised
 *  - a new look of a customer seen for certain (head turned) is learned and kept; no one else is taken for them
 *   xvfb-run -a node test/recognition.js <face_a.mp4> <face_b.mp4>
 */
'use strict';
const { chromium } = require('../../desktop/node_modules/playwright-core');
const fs = require('fs'); const os = require('os'); const path = require('path');
const { execFileSync } = require('child_process');
const { personalise } = require('./personalise');
const FFMPEG = require(require.resolve('ffmpeg-static', { paths: [path.join(__dirname, '..', '..', 'desktop'), path.join(__dirname, '..', '..', 'bridge')] }));
const VA = path.resolve(process.argv[2]), VB = path.resolve(process.argv[3]);
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'fl-rec-'));
const OUT = path.join(__dirname, 'out'); fs.mkdirSync(OUT, { recursive: true });
const APP = path.join(TMP, 'FaceLedger.htm');
personalise(path.join(__dirname, '..', 'dist', 'FaceLedger-template.htm'), APP, { trialDays: 7, name: 'Rafiq Tech' });
const ok = (m) => console.log('  ✓ ' + m);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const frames = (name, args) => {
  const dir = path.join(TMP, name); fs.mkdirSync(dir);
  execFileSync(FFMPEG, ['-loglevel', 'error', ...args, '-q:v', '5', path.join(dir, 'f%03d.jpg')]);
  return fs.readdirSync(dir).sort().map((f) => fs.readFileSync(path.join(dir, f)).toString('base64'));
};
const FA = frames('a', ['-i', VA, '-vf', 'fps=5,scale=640:360']);
const FB = frames('b', ['-i', VB, '-vf', 'fps=5,scale=640:360']);
const TWO = frames('two', ['-i', VA, '-i', VB, '-filter_complex', '[0:v]fps=5,scale=640:360[a];[1:v]fps=5,scale=640:360[b];[a][b]hstack,scale=1280:360', '-frames:v', '40']);
// REC_DEBUG=1: compare recognition on the same scenes at the old (640) and new (1280) picture size
const VARS = process.env.REC_DEBUG ? Object.fromEntries(Object.entries({
  'near   640': 'scale=640:360', 'near  1280': 'scale=1280:720',
  'mid    640': 'scale=320:180,pad=640:360:200:100:gray', 'mid   1280': 'scale=640:360,pad=1280:720:400:200:gray',
  'far    640': 'scale=213:120,pad=640:360:300:150:gray', 'far   1280': 'scale=426:240,pad=1280:720:600:300:gray',
  'vfar   640': 'scale=160:90,pad=640:360:300:150:gray', 'vfar  1280': 'scale=320:180,pad=1280:720:600:300:gray',
}).map(([k, f]) => [k, frames('v_' + k.replace(/ +/g, '_'), ['-i', VA, '-vf', 'fps=5,' + f, '-frames:v', '12'])])) : {};
const FAR = frames('far', ['-i', VA, '-vf', 'fps=5,scale=200:-2,pad=640:360:300:150:gray', '-frames:v', '30']);
const VFAR_HD = frames('vfarhd', ['-i', VA, '-vf', 'fps=5,scale=320:180,pad=1280:720:600:300:gray', '-frames:v', '30']);
const SIDE = frames('side', ['-i', VA, '-vf', 'fps=5,scale=640:360,perspective=x0=0:y0=0:x1=W:y1=H*0.12:x2=0:y2=H:x3=W:y3=H*0.88', '-frames:v', '30']);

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
        N.live[o.id] = o.url; N.started = o; N.pullStore = N.pullStore || {};
        if (N.deadIp && o.url.includes('@' + N.deadIp + ':')) setTimeout(() => emit('status', { id: o.id, status: 'error', detail: 'cam_err_unreachable' }), 200);
        return Promise.resolve({});
      }
      if (plugin === 'FLCamera' && method === 'recordState') return Promise.resolve({ list: N.recState || [] });
      if (plugin === 'FLCamera' && method === 'stop') { delete N.live[o.id]; return Promise.resolve({}); }
      // recording, as the app does it: started a moment later; stopped -> a saved file
      if (plugin === 'FLCamera' && method === 'record') {
        N.recs = N.recs || [];
        if (o.on) { N.recOn = Date.now(); setTimeout(() => emit('recording', { id: o.id, on: true, width: 3840, height: 2160, fps: 60 }), 300); }
        else setTimeout(() => { const ms = Date.now() - N.recOn; N.recs.unshift({ uri: 'content://media/external/video/media/' + (100 + N.recs.length), name: 'FaceLedger ' + o.id + ' 2026-11-27 18.45.12.mp4', size: 52_400_000, duration: ms, at: Date.now() }); emit('recording', { id: o.id, on: false, reason: 'stopped', ms, files: 1 }); }, 200);
        return Promise.resolve({});
      }
      if (plugin === 'FLCamera' && method === 'recordings') return Promise.resolve({ list: N.recs || [], used: (N.recs || []).reduce((a, r) => a + r.size, 0), free: 23_500_000_000 });
      if (plugin === 'FLCamera' && method === 'recordingDelete') { N.recs = (N.recs || []).filter((r) => r.uri !== o.uri); return Promise.resolve({}); }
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
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const ctx = await browser.newContext({ viewport: { width: 390, height: 800 }, isMobile: true, hasTouch: true });
  await ctx.addInitScript(FAKE, {});
  const page = await ctx.newPage();
  const errs = []; page.on('pageerror', (e) => errs.push(e.message));
  const calls = (m) => page.evaluate((m) => window.__native.calls.filter((c) => c.method === m).map((c) => c.o), m);
  const cam = (i = 0) => page.evaluate(async (i) => (await window.fl.call('local.get')).cameras[i], i);
  const status = (detail) => page.evaluate((d) => (window.__native.listeners['FLCamera:status'] || []).forEach((cb) => cb({ id: 'door', status: 'error', detail: d })), detail);
  const setCam = (patch) => page.evaluate(async (p) => { try { const l = await window.fl.call('local.get'); await window.fl.call('local.set', { cameras: l.cameras.map((x) => ({ ...x, ...p })) }); } catch (e) { throw new Error('local.set: ' + JSON.stringify(e) + ' ' + (e && e.message)); } }, patch);
  try {
    await page.goto('file://' + APP);
    await page.waitForSelector('#setupForm', { timeout: 60000 });
    await page.evaluate(async () => { await window.fl.call('local.set', { lang: 'en' }); await window.fl.call('auth.setupOwner', { name: 'Owner', pin: '1234' }); });
    await page.waitForSelector('#camGrid', { timeout: 30000 });
    await page.evaluate(() => window.fl.call('local.set', { background: { watch: false }, hdReviewed: false, cameras: [{ id: 'door', name: 'Door', kind: 'stream', preset: 'imou', ip: '192.168.0.47', user: 'admin', pass: 'L2AB34CD', sub: true, channel: 1, enabled: true,
      url: 'rtsp://admin:L2AB34CD@192.168.0.47:554/cam/realmonitor?channel=1&subtype=1' }] }));
    await sleep(2500);
    let c = await cam();
    if (c.sub !== false) throw new Error('upgrade did not move the camera to full quality');

    // 1. a camera that is off or unreachable stays on full quality; only "this phone cannot play it" moves it
    for (const d of ['cam_err_unreachable', 'cam_err_auth']) { await status(d); await sleep(1200); }
    c = await cam();
    if (c.sub !== false) throw new Error('an unreachable camera was moved to the light stream');
    await status('cam_err_decoder'); await sleep(1500);
    c = await cam();
    if (c.sub !== true || !c.mainBad) throw new Error('"cannot play" should move it to the light stream: ' + JSON.stringify({ sub: c.sub, mainBad: c.mainBad }));
    ok('camera off / wrong password: stays on full quality; "this phone cannot play it": light stream');
    await setCam({ sub: false, mainBad: false, hdAuto: true, url: 'rtsp://admin:L2AB34CD@192.168.0.47:554/cam/realmonitor?channel=1&subtype=0' });
    await sleep(1500);

    // 2. recording + leaving the app (background watching off): the camera and the app keep running
    await page.waitForSelector('#recBar .rec-btn');
    await page.click('#recBar .rec-btn');
    await page.evaluate(() => setTimeout(() => (window.__native.listeners['FLCamera:recording'] || []).forEach((cb) => cb({ id: 'door', on: true, width: 1920, height: 1080, fps: 25, since: Date.now() })), 200));
    await page.waitForSelector('#recBar .rec-btn.on .rec-time');
    const keep0 = (await calls('keepRunning')).pop();
    if (!keep0 || !keep0.on) throw new Error('the app is not kept running while recording: ' + JSON.stringify(keep0));
    const stops0 = (await calls('stop')).length;
    await page.evaluate(() => { Object.defineProperty(document, 'hidden', { value: true, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); });
    await sleep(1000);
    if ((await calls('stop')).length > stops0) throw new Error('the camera was stopped when the app was left, cutting the recording');
    await page.evaluate(() => { Object.defineProperty(document, 'hidden', { value: false, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); });
    ok('recording with background watching off: leaving the app keeps the camera and the app running');
    await page.click('#recBar .rec-btn.on');
    await sleep(500);
    const keep1 = (await calls('keepRunning')).pop();
    if (keep1.on) throw new Error('after recording stopped, the app should no longer be kept running (background watching is off)');
    // the camera is switched off in settings while it records: the recording ends and nothing keeps running
    await page.click('#recBar .rec-btn');
    await page.evaluate(() => setTimeout(() => (window.__native.listeners['FLCamera:recording'] || []).forEach((cb) => cb({ id: 'door', on: true, width: 1920, height: 1080, fps: 25, since: Date.now() })), 200));
    await page.waitForSelector('#recBar .rec-btn.on');
    const recOffs = (await calls('record')).filter((o) => !o.on).length;
    await setCam({ enabled: false }); await sleep(1500);
    const keep2 = (await calls('keepRunning')).pop();
    const st2 = { keep: keep2.on, recStops: (await calls('record')).filter((o) => !o.on).length - recOffs, flag: await page.evaluate(() => window.__flRecording) };
    if (st2.keep || st2.recStops < 1 || st2.flag) throw new Error('camera switched off while recording: ' + JSON.stringify(st2));
    await setCam({ enabled: true }); await sleep(1500);
    ok('camera switched off while recording: the recording ends and the app no longer keeps running for it');

    // 3. the page reloads while the phone is still recording: the button shows it
    const since = Date.now() - 65000;
    await page.addInitScript((since) => { window.__native.recState = [{ id: 'door', on: true, since }]; }, since); // the phone (fake) is still recording
    await page.evaluate(() => window.fl.call('app.installUpdate')).catch(() => {});
    await page.waitForSelector('#camGrid', { timeout: 60000 }).catch(() => {});
    const unlock = () => page.evaluate(async () => { const st = await window.fl.call('auth.staff').catch(() => []); const id = (st[0] || {}).id; await window.fl.call('auth.unlock', { pin: '1234', staffId: id }).catch(() => window.fl.call('auth.unlock', { pin: '1234' })); }).catch(() => {});
    await page.waitForSelector('#recBar .rec-btn.on .rec-time', { timeout: 30000 });
    const shown = await page.textContent('#recBar');
    if (!/1:0[5-9]/.test(shown)) throw new Error('recording time after reload: ' + shown);
    ok(`after the page reloads, the record button shows the running recording ("${shown.trim()}")`);

    // (the app opened behind its PIN lock, as it should: unlock to change settings)
    await unlock(); await sleep(800);
    // 3b. the reload button (bottom right, under the picture): the camera is closed and opened again; a recording goes on
    await page.click('#nav [data-tab=counter]').catch(() => {});
    await page.waitForSelector('#recBar [data-reload="door"]', { timeout: 10000 });
    if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
    const n0 = { stop: (await calls('stop')).length, start: (await calls('start')).length, rec: (await calls('record')).length };
    await page.click('#recBar [data-reload="door"]');
    await sleep(3000);
    const stops = (await calls('stop')).slice(n0.stop), starts = (await calls('start')).slice(n0.start), recs = (await calls('record')).slice(n0.rec);
    if (!stops.some((c) => c.id === 'door') || !starts.some((c) => c.id === 'door')) throw new Error('reload did not close and open the camera: ' + JSON.stringify({ stops, starts }));
    if (!(recs.length >= 2 && recs[0].on === false && recs[recs.length - 1].on === true)) throw new Error('reload while recording should stop and start the recording again: ' + JSON.stringify(recs));
    await page.waitForSelector('#recBar .rec-btn.on', { timeout: 10000 });
    ok('reload button: the camera is closed and connected again; its recording goes on in a new file');

    // 4. next DVR channel: its own measurements, not channel 1's
    await setCam({ mainRes: { w: 3840, h: 2160, fps: 25 }, subRes: { w: 704, h: 576, fps: 25 }, hdOk: true });
    await sleep(800);
    await page.click('#nav [data-tab=settings]'); await page.click('[data-st=cameras]');
    await page.waitForSelector('.cnextch');
    await page.click('.cnextch');
    await sleep(500);
    const ch2 = await page.evaluate(() => [...document.querySelectorAll('.cam-cfg')][1].textContent);
    if (/3840/.test(ch2)) throw new Error('channel 2 shows channel 1\'s picture size');
    ok('next DVR channel starts without channel 1\'s measured picture sizes');

    // 5. text
    const tx = await page.evaluate(() => { const I = window.I18N, r = {}; for (const l of ['en', 'bn']) { I.setLang(l); r[l] = I.t('customer'); } I.setLang('en'); return r; }).catch((e) => ({ error: String((e && e.message) || e) }));
    if (tx.en !== 'Customer' || tx.bn === 'customer') throw new Error('customer text: ' + JSON.stringify(tx));
    ok(`"Customer" heading translated (${tx.en} / ${tx.bn})`);
    if (errs.length) throw new Error('page errors: ' + errs.join(' | '));
    console.log('FIXES TEST PASSED');
  } catch (e) {
    console.error('FAILED:', e.message);
    await page.screenshot({ path: path.join(OUT, 'fixes-fail.png') }).catch(() => {});
    process.exitCode = 1;
  } finally { await browser.close(); }
})();
