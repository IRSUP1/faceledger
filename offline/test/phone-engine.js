#!/usr/bin/env node
/* The phone app's own face engine (YuNet + SFace), with real faces. The engine itself is played by
 * test/face-server.py (same models, same steps, same answers as FaceEngine.java).
 *  - recognition runs on the phone engine (not the classic one)
 *  - a customer registered earlier with the classic engine only is recognised and moved over automatically
 *  - two people at once, far away: recognised by the phone engine directly
 *  - a new customer registered on the phone keeps both kinds of face code
 *   xvfb-run -a node test/phone-engine.js <face_a.mp4> <face_b.mp4>   (face-server.py running)
 *
 * (from recognition.js:)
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
      // the phone engine: answered by test/face-server.py with the real models
      if (plugin === 'FLCamera' && method === 'faceCodes') {
        const jpeg = N.pullStore && N.pullStore[o.id + '/' + o.seq];
        if (!jpeg) return Promise.reject(new Error('no_picture'));
        N.codeCalls = (N.codeCalls || 0) + 1;
        return fetch('http://127.0.0.1:47321/codes', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jpeg, faces: o.faces }) }).then((r) => r.json());
      }
      if (plugin === 'FLCamera' && (method === 'faceEngine' || method === 'faces')) {
        if (method === 'faceEngine') return Promise.resolve({ ready: true, engine: 'yunet+sface', loadMs: 5 });
        let jpeg = o.jpeg, seq = o.seq || 0;
        if (!jpeg) { jpeg = N.pullStore && N.pullStore[o.id + '/' + o.seq]; if (!jpeg) { seq = N.seq; jpeg = N.pullStore[o.id + '/' + N.seq]; } }
        if (!jpeg) return Promise.reject(new Error('no_picture'));
        N.engineCalls = (N.engineCalls || 0) + 1;
        return fetch('http://127.0.0.1:47321/faces', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jpeg, width: o.width, score: o.score, roi: o.roi, features: o.features }) })
          .then((r) => r.json()).then((r) => ({ ...r, seq }));
      }
      if (plugin === 'FLCamera' && method === 'start') {
        N.live[o.id] = o.url; N.started = o; N.pullStore = N.pullStore || {};
        if (N.deadIp && o.url.includes('@' + N.deadIp + ':')) setTimeout(() => emit('status', { id: o.id, status: 'error', detail: 'cam_err_unreachable' }), 200);
        return Promise.resolve({});
      }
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
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const ctx = await browser.newContext({ viewport: { width: 390, height: 800 }, isMobile: true, hasTouch: true,
    userAgent: 'Mozilla/5.0 (Linux; Android 13; SM-A145F) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36' });
  await ctx.addInitScript(FAKE, {});
  await ctx.addInitScript(() => {
    const real = window.fetch.bind(window);
    window.fetch = (u, o) => {
      const m = String(u).match(/^\/_flcam\/(.+)$/);
      if (!m) return real(u, o);
      const N = window.__native; const b64 = N.pullStore && N.pullStore[decodeURIComponent(m[1].split('/')[0]) + '/' + m[1].split('/')[1]];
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
    await page.evaluate((j) => { const N = window.__native; for (const id of Object.keys(N.live)) {
      const seq = (N.seq = (N.seq || 0) + 1); N.pullStore[id + '/' + seq] = j; delete N.pullStore[id + '/' + (seq - 6)];
      for (const cb of (N.listeners['FLCamera:frame'] || [])) cb({ id, seq }); } }, jpeg).catch(() => {});
  }, 200);
  const until = async (fn, arg, ms, what) => { const end = Date.now() + ms; while (Date.now() < end) { if (await page.evaluate(fn, arg).catch(() => false)) return; await sleep(400); } throw new Error('timed out: ' + what); };
  const facesOf = (id) => page.evaluate(async (id) => (await window.fl.call('svc.faces')).find((f) => f.id === id), id);
  try {
    await page.goto('file://' + APP);
    await page.waitForSelector('#setupForm', { timeout: 60000 });
    await page.evaluate(async () => { await window.fl.call('local.set', { lang: 'en' }); await window.fl.call('auth.setupOwner', { name: 'Owner', pin: '1234' }); });
    await page.waitForSelector('#camGrid', { timeout: 30000 });
    await page.evaluate(() => window.fl.call('local.set', { cameras: [{ id: 'door', name: 'Door', kind: 'stream', preset: 'imou', ip: '192.168.0.47', user: 'admin', pass: 'L2AB34CD', sub: false, channel: 1, enabled: true,
      url: 'rtsp://admin:L2AB34CD@192.168.0.47:554/cam/realmonitor?channel=1&subtype=0' }], hdReviewed: true,
      recognition: { threshold: 0.5, margin: 0.04, mode: 'fast', intervalMs: 300, visitGapMin: 2, gapReviewed: true, sound: false, minFace: 40, learn: true } }));
    await page.waitForFunction(() => window.__fl.vision && window.__fl.vision.ready, null, { timeout: 120000, polling: 250 });
    const backend = await page.evaluate(() => window.__fl.vision.backend);
    if (!/YuNet/.test(backend)) throw new Error('not on the phone engine: ' + backend);
    ok('recognition runs on the phone engine: ' + backend);

    // Karim: registered earlier on a PC (classic face code only). Shirin: registered on the phone (both kinds).
    const ids = await page.evaluate(async ({ a, b }) => {
      const v = window.__fl.vision, eng = await v.classic();
      const img = async (j) => { const i = new Image(); i.src = 'data:image/jpeg;base64,' + j; await i.decode(); const c = document.createElement('canvas'); c.width = i.naturalWidth; c.height = i.naturalHeight; c.getContext('2d').drawImage(i, 0, 0); return c; };
      const classic = async (j) => Array.from((await eng.detect(await img(j), { inputSize: 416, scoreThreshold: 0.5 }))[0].descriptor);
      const phone = async (j) => Array.from((await v.engine.detect(await img(j), {}))[0].descriptor);
      const k = await window.fl.call('svc.createCustomer', { name: 'Karim', descriptors: [await classic(a[0]), await classic(a[1])], photo: '', consent: true });
      const s = await window.fl.call('svc.createCustomer', { name: 'Shirin', descriptors: [await classic(b[0])], sface: [await phone(b[0]), await phone(b[1])], photo: '', consent: true });
      v.setIndex(await window.fl.call('svc.faces'));
      return { karim: k.id, shirin: s.id, toMove: v.stats.toMove };
    }, { a: FA.slice(0, 2), b: FB.slice(0, 2) });
    if (ids.toMove !== 1) throw new Error('Karim should be waiting to be moved: ' + JSON.stringify(ids));

    // ---- both in view: Shirin by the phone engine at once; Karim found by the classic engine, then moved ----
    feed = TWO;
    await until(async ({ karim, shirin }) => (await window.fl.call('svc.getCustomer', { id: karim })).visits > 0 && (await window.fl.call('svc.getCustomer', { id: shirin })).visits > 0, ids, 60000, 'both customers recorded');
    await until(async (k) => ((await window.fl.call('svc.faces')).find((f) => f.id === k).sface || []).length > 0, ids.karim, 30000, 'Karim moved to the phone engine');
    const st = await page.evaluate(() => ({ ...window.__fl.vision.stats }));
    ok(`two customers in view: both recognised and recorded; Karim (classic code only) recognised by the classic engine and moved over automatically (${st.moved} moved, ${st.oldChecks} classic checks)`);
    // now the phone engine knows Karim by itself
    const before = st.oldChecks;
    await sleep(6000);
    const named = await page.evaluate((k) => (window.__fl.vision.lastFaces || []).some((f) => f.id === k), ids.karim);
    const after = await page.evaluate(() => window.__fl.vision.stats.oldChecks);
    if (!named) throw new Error('Karim not recognised by the phone engine after moving');
    const cr = await page.evaluate(() => ({ coded: window.__fl.vision.stats.coded, reused: window.__fl.vision.stats.reused }));
    if (!(cr.reused > cr.coded)) throw new Error('face codes should mostly be reused while the same people stay: ' + JSON.stringify(cr));
    ok(`face codes made only when needed: ${cr.coded} made, ${cr.reused} reused for people still in place`);
    if (await page.evaluate(() => !!window.__fl.vision.classicP)) throw new Error('the classic engine should be unloaded once everyone has moved');
    ok(`after moving, the phone engine recognises Karim by itself (classic checks since: ${after - before}); toMove = ${await page.evaluate(() => window.__fl.vision.stats.toMove)}; classic engine unloaded`);
    await page.screenshot({ path: path.join(OUT, 'pe-two.png') });

    // ---- far away: no second look needed ----
    const count = async (k, ms) => { let n = 0, t = 0; const end = Date.now() + ms; while (Date.now() < end) { n += await page.evaluate((k) => (window.__fl.vision.lastFaces || []).some((f) => f.id === k) ? 1 : 0, k); t++; await sleep(300); } return [n, t]; };
    feed = FAR; await sleep(2500);
    const [nf, tf] = await count(ids.karim, 8000);
    feed = VFAR_HD; await sleep(2500);
    const [nv, tv] = await count(ids.karim, 8000);
    const ems = await page.evaluate(() => window.__fl.vision.stats.engineMs);
    if (nf < 3 || nv < 3) throw new Error(`far faces: ${nf}/${tf}, ${nv}/${tv}`);
    ok(`far from the camera: recognised in ${nf}/${tf} (face ~40 px) and ${nv}/${tv} (very far, HD) moments, no second look (engine: ${JSON.stringify(ems)})`);

    // ---- a new customer registered on the phone gets phone-engine codes only (Android only for now) ----
    await page.evaluate(async (s) => { await window.fl.call('svc.removeFace', { id: s }); window.__fl.vision.setIndex(await window.fl.call('svc.faces')); }, ids.shirin);
    feed = FB;
    await page.waitForSelector('#unkBar:not(.hidden)', { timeout: 30000 });
    await sleep(2500);
    await page.click('#unkReg');
    await page.waitForSelector('dialog[open] input[name=name]');
    await page.fill('dialog[open] input[name=name]', 'Shirin Akter');
    await sleep(4000); // samples
    await page.check('dialog[open] input[name=consent]');
    await page.click('dialog[open] button.primary');
    await until(() => !document.querySelector('dialog[open]'), null, 15000, 'registered');
    const nw = await page.evaluate(async () => { const c = (await window.fl.call('svc.listCustomers')).find((x) => x.name === 'Shirin Akter'); return (await window.fl.call('svc.faces')).find((f) => f.id === c.id); });
    if (!nw || !nw.sface.length || (nw.descriptors || []).length) throw new Error('new customer face codes: ' + JSON.stringify(nw && { s: nw.sface.length, c: (nw.descriptors || []).length }));
    ok(`new customer registered on the phone: ${nw.sface.length} phone-engine codes and no classic codes (Android only: the old engine is not used for new faces)`);
    if (errs.length) throw new Error('page errors: ' + errs.join(' | '));
    console.log('PHONE ENGINE TEST PASSED');
  } catch (e) {
    console.error('FAILED:', e.message);
    await page.screenshot({ path: path.join(OUT, 'pe-fail.png') }).catch(() => {});
    process.exitCode = 1;
  } finally { clearInterval(pump); await browser.close(); }
})();
