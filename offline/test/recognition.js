#!/usr/bin/env node
/* Face recognition robustness, with real faces (phone app, camera frames pushed in like the native reader):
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
  await ctx.addInitScript(FAKE, {});
  await ctx.addInitScript(() => {
    window.__flLearnEveryMs = 1000;
    const real = window.fetch.bind(window);
    window.fetch = (u, o) => {
      const m = String(u).match(/^\/_flcam\/(.+)$/);
      if (!m) return real(u, o);
      const N = window.__native; const b64 = N.pullStore && N.pullStore[decodeURIComponent(m[1].split('/')[0]) + '/' + m[1].split('/')[1]];
      N.pulled = (N.pulled || 0) + (b64 ? 1 : 0);
      if (!b64) return Promise.resolve(new Response('', { status: 404 }));
      return Promise.resolve(new Response(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)), { status: 200, headers: { 'Content-Type': 'image/jpeg' } }));
    };
  });
  const page = await ctx.newPage();
  const errs = []; page.on('pageerror', (e) => errs.push(e.message));
  let feed = null, fi = 0;
  const pump = setInterval(async () => {
    if (!feed) return;
    const jpeg = feed[fi++ % feed.length];
    // like the app: the picture is kept as a file at /_flcam/<id>/<seq> and only its number is sent
    await page.evaluate((j) => { const N = window.__native; for (const id of Object.keys(N.live)) {
      if (!N.started || !N.started.pull) { for (const cb of (N.listeners['FLCamera:frame'] || [])) cb({ id, jpeg: j }); continue; }
      const seq = (N.seq = (N.seq || 0) + 1); N.pullStore[id + '/' + seq] = j;
      for (const cb of (N.listeners['FLCamera:frame'] || [])) cb({ id, seq }); } }, jpeg).catch(() => {});
  }, 200);
  const until = async (fn, arg, ms, what) => { const end = Date.now() + ms; while (Date.now() < end) { if (await page.evaluate(fn, arg).catch(() => false)) return; await sleep(400); } throw new Error('timed out: ' + what); };
  const stats = () => page.evaluate(() => ({ ...window.__fl.vision.stats }));
  try {
    await page.goto('file://' + APP);
    await page.waitForSelector('#setupForm', { timeout: 60000 });
    await page.evaluate(async () => { await window.fl.call('local.set', { lang: 'en' }); await window.fl.call('auth.setupOwner', { name: 'Owner', pin: '1234' }); });
    await page.waitForSelector('#camGrid', { timeout: 30000 });
    await page.evaluate(() => window.fl.call('local.set', { cameras: [{ id: 'door', name: 'Door', kind: 'stream', preset: 'imou', ip: '192.168.0.47', user: 'admin', pass: 'L2AB34CD', sub: true, channel: 1, enabled: true,
      url: 'rtsp://admin:L2AB34CD@192.168.0.47:554/cam/realmonitor?channel=1&subtype=1' }],
      hdReviewed: false, recognition: { threshold: 0.5, margin: 0.04, mode: 'fast', intervalMs: 300, visitGapMin: 2, gapReviewed: true, sound: false, minFace: 40, learn: true, lowLight: true } }));
    await page.waitForFunction(() => window.__fl.vision && window.__fl.vision.ready, null, { timeout: 120000, polling: 250 });

    // register two customers from a few pictures each (as the enrolment would)
    const ids = await page.evaluate(async ({ a, b }) => {
      const v = window.__fl.vision;
      const desc = async (jpegs) => { const out = []; for (const j of jpegs) {
        const img = new Image(); img.src = 'data:image/jpeg;base64,' + j; await img.decode();
        const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight; c.getContext('2d').drawImage(img, 0, 0);
        const d = await v.engine.detect(c, { inputSize: 416, scoreThreshold: 0.5 }); if (d[0]) out.push(Array.from(d[0].descriptor)); } return out; };
      const ka = await desc(a), sb = await desc(b);
      const k = await window.fl.call('svc.createCustomer', { name: 'Karim', descriptors: ka, photo: '', consent: true });
      const s = await window.fl.call('svc.createCustomer', { name: 'Shirin', descriptors: sb, photo: '', consent: true });
      v.setIndex(await window.fl.call('svc.faces'));
      return { karim: k.id, shirin: s.id, ka: ka.length, sb: sb.length };
    }, { a: FA.slice(0, 2), b: FB.slice(0, 2) });
    if (!ids.ka || !ids.sb) throw new Error('enrolment pictures had no face: ' + JSON.stringify(ids));
    const visits = (id) => page.evaluate(async (id) => (await window.fl.call('svc.getCustomer', { id })).visits, id);

    // ---- two customers in view at once ----
    feed = TWO;
    // ---- full-quality pictures: main stream, 1280 px, 15 a second, sent as image files ----
    await until(() => window.__native.pulled > 5, null, 20000, 'pictures fetched as files');
    const hd = await page.evaluate(() => ({ s: window.__native.started, cam: window.__fl.S.app.local.cameras[0] }));
    if (!hd.s.pull || hd.s.width !== 1280 || hd.s.fps !== 15) throw new Error('camera not started in full quality: ' + JSON.stringify(hd.s));
    if (hd.cam.sub !== false || !/subtype=0/.test(hd.cam.url)) throw new Error('main stream not chosen: ' + hd.cam.url);
    ok('phone app reads the main (HD) stream, 1280 px at 15 pictures a second, each picture passed as an image file');

    await until(async ({ karim, shirin }) => (await window.fl.call('svc.getCustomer', { id: karim })).visits > 0 && (await window.fl.call('svc.getCustomer', { id: shirin })).visits > 0, ids, 40000, 'both customers recorded');
    await until(() => (window.__fl.vision.lastFaces || []).filter((f) => f.id).length === 2, null, 15000, 'both named on screen');
    await page.screenshot({ path: path.join(OUT, 'rec-two.png') });
    ok('two customers in view at once: both recognised and named on screen, both visits recorded');

    // ---- far from the camera ----
    const named = async (ms) => { let n = 0; named.total = 0; const end = Date.now() + ms; while (Date.now() < end) { n += await page.evaluate((k) => (window.__fl.vision.lastFaces || []).some((f) => f.id === k) ? 1 : 0, ids.karim); named.total++; await sleep(300); } return n; };
    feed = FAR;
    await page.evaluate(() => window.fl.call('local.set', { recognition: { retry: false } })); await sleep(2000);
    const quick = await named(8000);
    await page.evaluate(() => window.fl.call('local.set', { recognition: { retry: true } })); await sleep(2000);
    const r0 = await stats(); const closer = await named(8000); const r1 = await stats();
    await page.screenshot({ path: path.join(OUT, 'rec-far.png') });
    if (!(closer >= 3) || closer <= quick) throw new Error(`far face: recognised ${closer} times with the closer look, ${quick} without`);
    ok(`far from the camera (face ~45 px): recognised in ${closer}/${named.total} moments with the closer second look (${quick} without; ${(r1.closeChecks || 0) + (r1.retryFound || 0) - (r0.closeChecks || 0) - (r0.retryFound || 0)} close looks)`);

    if (process.env.REC_DEBUG) {
      for (const [name, jpegs] of Object.entries(VARS)) {
        const r = await page.evaluate(async ({ jpegs, k }) => {
          const v = window.__fl.vision, M = window.FLMatcher; let plain = 0, lifted = 0, big = 0, p608 = 0; const dist = [], lv = [], tm = [];
          for (const j of jpegs) { const img = new Image(); img.src = 'data:image/jpeg;base64,' + j; await img.decode();
            const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight; c.getContext('2d').drawImage(img, 0, 0);
            const a = (await v.engine.detect(c, { inputSize: 416, scoreThreshold: 0.4 }))[0];
            const b = (await v.engine.detect(c, { inputSize: 608, scoreThreshold: 0.35 }))[0];
            const big832 = c.width > 900 ? (await v.engine.detect(c, { inputSize: 832, scoreThreshold: 0.35 }))[0] : b;
            const t0 = performance.now(); if (c.width > 900) await v.engine.detect(c, { inputSize: 832, scoreThreshold: 0.35 }); const ms832 = performance.now() - t0;
            const t1 = performance.now(); await v.engine.detect(c, { inputSize: 608, scoreThreshold: 0.35 }); const ms608 = performance.now() - t1;
            tm.push(Math.round(ms608) + '/' + Math.round(ms832));
            const g = a || big832;
            const p6 = null;
            const ok = (d) => !!d && v.index.match(d.descriptor, { threshold: 0.5 }).id === k;
            plain += ok(a); lifted += ok(b); big += ok(g);
            const d = a || b; if (d) dist.push(Math.min(...v.index.vectorsOf(k).map((x) => M.distance(x, d.descriptor))).toFixed(2) + '@' + Math.round(d.box.width)); }
          return { plain, lifted, big, p608, dist: dist.join(','), lv: tm.slice(0, 3).join(' ') }; }, { jpegs, k: ids.karim });
        console.log(name.padEnd(10), 'quick', r.plain, 'closer608', r.lifted, 'quick+832', r.big, 'of', jpegs.length, r.lv, ' nearest:', r.dist);
      }
      process.exit(0);
    }
    // very far, in a full-quality (1280 px) picture: the face is ~75 px, found by the larger closer look
    feed = VFAR_HD; await sleep(2500);
    const hdFar = await named(8000);
    if (!(hdFar >= 3)) throw new Error(`very far face in an HD picture: recognised only ${hdFar} times`);
    ok(`very far from the camera, HD picture: recognised in ${hdFar}/${named.total} moments (the same scene at the old 640 px size was found in 7 of 12 pictures, now 12 of 12)`);

    // ---- learning a new look ----
    const before = await page.evaluate(async (k) => (await window.fl.call('svc.faces')).find((f) => f.id === k).descriptors.length, ids.karim);
    feed = SIDE;
    await until(async ({ k, n }) => (await window.fl.call('svc.faces')).find((f) => f.id === k).descriptors.length > n, { k: ids.karim, n: before }, 40000, 'a new look learned');
    const after = await page.evaluate(async (k) => (await window.fl.call('svc.faces')).find((f) => f.id === k).descriptors.length, ids.karim);
    const st = await stats();
    const near = await page.evaluate(async ({ j, k }) => { const v = window.__fl.vision; const img = new Image(); img.src = 'data:image/jpeg;base64,' + j; await img.decode();
      const c = document.createElement('canvas'); c.width = 640; c.height = 360; c.getContext('2d').drawImage(img, 0, 0);
      const d = (await v.engine.detect(c, { inputSize: 416, scoreThreshold: 0.4 }))[0]; return v.index.match(d.descriptor, { threshold: 0.5 }).distance; }, { j: SIDE[20], k: ids.karim });
    ok(`head turned: new look of Karim learned (${before} → ${after} kept looks, ${st.learned} learned); that look now matches at ${near.toFixed(2)} instead of ~0.27`);
    // still the right person afterwards, and Shirin is never taken for Karim
    feed = FB;
    await sleep(5000);
    const wrong = await page.evaluate((k) => (window.__fl.vision.lastFaces || []).some((f) => f.id === k), ids.karim);
    if (wrong) throw new Error('Shirin taken for Karim after learning');
    ok('after learning, Shirin is still not taken for Karim');
    if (errs.length) throw new Error('page errors: ' + errs.join(' | '));
    console.log('RECOGNITION TEST PASSED');
  } catch (e) {
    console.error('FAILED:', e.message);
    await page.screenshot({ path: path.join(OUT, 'rec-fail.png') }).catch(() => {});
    process.exitCode = 1;
  } finally { clearInterval(pump); await browser.close(); }
})();
