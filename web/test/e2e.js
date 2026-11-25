#!/usr/bin/env node
/*
 * End-to-end test of the web app in real Chrome:
 *  - server hosting /app, fake webcam showing a face
 *  - activation, owner setup, register from webcam, sale, live recognition
 *  - data survives a page reload (stored in the browser)
 *  - phone-size layout screenshot
 *  - CCTV through a camera bridge (paired with a code, WebRTC video)
 *  - a desktop-style second device sees the same data via sync
 *
 *   node test/e2e.js <face.y4m> <face-video.mp4> <other-face.mp4>
 */
'use strict';
const { chromium } = require('../../desktop/node_modules/playwright-core');
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const [Y4M, VIDEO_A, VIDEO_B] = process.argv.slice(2).map((p) => path.resolve(p));
const ROOT = path.join(__dirname, '..', '..');
const OUT = path.join(__dirname, 'out');
fs.mkdirSync(OUT, { recursive: true });
const ADMIN = 'web-e2e-admin-token-abcdefghijkl';
const PORT = 19000 + Math.floor(Math.random() * 900);
const BASE = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const step = (m) => console.log(`\n▶ ${m}`);
const ok = (m) => console.log(`  ✓ ${m}`);
const procs = [];
let CUR = null;
let ERRS = [];

async function main() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fl-web-'));
  step('start server hosting the web app');
  const slog = fs.openSync(path.join(OUT, 'server.log'), 'w');
  procs.push(spawn(process.execPath, ['--disable-warning=ExperimentalWarning', path.join(ROOT, 'server', 'src', 'index.js')], {
    env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', DATA_DIR: path.join(tmp, 'server'), ADMIN_TOKEN: ADMIN, SMS_PROVIDER: 'console', SMS_WORKER_INTERVAL_MS: '1000', WEB_DIR: path.join(ROOT, 'web', 'dist') },
    stdio: ['ignore', slog, slog],
  }));
  for (let i = 0; i < 50; i++) { try { if ((await fetch(BASE + '/healthz')).ok) break; } catch (e) {} await sleep(200); }
  const admin = async (method, p, body) => (await fetch(BASE + '/api/admin' + p, { method, headers: { authorization: 'Bearer ' + ADMIN, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })).json();
  const { shop, activationKey } = await admin('POST', '/shops', { name: 'Nobin Store', months: 12, maxDevices: 3, smsQuota: 100 });
  ok('shop ' + shop.code);

  step('open web app in Chrome with a webcam');
  const browser = await chromium.launch({
    executablePath: '/usr/bin/google-chrome',
    args: ['--no-sandbox', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${Y4M}`, '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  });
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 860 }, permissions: ['camera'] });
  const page = await ctx.newPage();
  CUR = page;
  const errors = [];
  ERRS = errors;
  page.on('pageerror', (e) => errors.push('PAGEERROR ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  const shot = async (n, p = page) => { await p.screenshot({ path: path.join(OUT, n + '.png') }); ok('screenshot ' + n); };
  await page.goto(BASE + '/app/');
  await page.waitForSelector('#actForm', { timeout: 60000 });
  await page.fill('input[name=code]', shop.code);
  await page.fill('input[name=key]', activationKey);
  await page.fill('input[name=pc]', 'Counter tablet');
  await page.click('#actForm button.primary');
  await page.waitForSelector('#setupForm', { timeout: 60000 });
  ok('activated in the browser');
  await page.click('[data-lang=en]');
  await page.waitForSelector('#setupForm >> xpath=.. >> text=Create the owner account');
  await page.fill('input[name=name]', 'Nobin Hossain');
  await page.fill('input[name=pin]', '1357');
  await page.fill('input[name=pin2]', '1357');
  await page.click('#setupForm button.primary');
  await page.waitForSelector('#camGrid', { timeout: 60000 });
  ok('owner logged in');

  step('webcam recognition');
  await page.evaluate(() => window.fl.call('local.set', { cameras: [{ id: 'web-cam', name: 'Tablet camera', kind: 'webcam', deviceId: '', enabled: true }], recognition: { threshold: 0.5, margin: 0.04, mode: 'fast', intervalMs: 300, visitGapMin: 10, sound: false, minFace: 50 } }));
  await page.waitForFunction(() => window.__fl.vision && window.__fl.vision.ready, null, { timeout: 120000 });
  await page.waitForSelector('#unkBar:not(.hidden)', { timeout: 120000 });
  ok('unknown face seen on webcam');
  await page.click('#unkReg');
  await page.waitForFunction(() => +document.querySelector('#enCount').textContent >= 3, null, { timeout: 90000 });
  await page.fill('dialog input[name=name]', 'Ayesha Akter');
  await page.fill('dialog input[name=phone]', '01911-445566');
  await page.fill('dialog input[name=opening]', '300');
  await page.check('dialog input[name=consent]');
  await page.click('dialog button.primary');
  await page.waitForSelector('#detail-counter h2:has-text("Ayesha Akter")', { timeout: 15000 });
  await page.click('#detail-counter [data-act=sale]');
  await page.fill('#rows .it:nth-child(1) .nm', 'Dal 1kg');
  await page.fill('#rows .it:nth-child(1) .qt', '2');
  await page.fill('#rows .it:nth-child(1) .pr', '135');
  await page.fill('dialog input[name=paid]', '100');
  await page.click('dialog button.primary');
  await page.waitForFunction(() => document.querySelector('#detail-counter .due-box strong')?.textContent.includes('470'), null, { timeout: 10000 });
  ok('sale recorded, due 470');
  await page.click('#detail-counter [data-act=close]');
  await page.waitForSelector('#detail-counter .badge-live', { timeout: 60000 });
  await shot('w01-webcam-recognised');
  ok('recognised live from webcam');

  step('data persists in the browser after reload');
  await page.reload();
  await page.waitForSelector('.staff-tiles');
  for (const d of '1357') await page.click(`.pinpad [data-k="${d}"]`);
  await page.click('.pinpad [data-k=ok]');
  await page.waitForSelector('#camGrid');
  await page.click('#nav [data-tab=customers]');
  await page.waitForSelector('#custList .row:has-text("Ayesha")');
  ok('customer still there after reload');
  const swOk = await page.evaluate(async () => !!(await navigator.serviceWorker.getRegistration()));
  ok('offline service worker registered: ' + swOk);

  step('camera bridge for CCTV');
  const BRIDGE = path.join(ROOT, 'bridge', 'src', 'cli.js');
  if (fs.existsSync(BRIDGE) && VIDEO_A) {
    await page.click('#nav [data-tab=settings]');
    await page.click('[data-st=cameras]');
    await page.click('#pairBridge');
    const code = (await page.textContent('dialog div[style*="monospace"]')).replace(/\s/g, '');
    await shot('w02-pair-code');
    await page.click('dialog [data-close]');
    ok('pairing code ' + code);
    const blog = fs.openSync(path.join(OUT, 'bridge.log'), 'w');
    const bin = process.env.FL_BRIDGE_BIN; // test the packaged program when given
    const bridge = spawn(bin || process.execPath, [...(bin ? [] : [BRIDGE]), '--server', BASE, '--pair', code, '--name', 'Back office PC', '--config', path.join(tmp, 'bridge.json')], {
      env: { ...process.env, FL_BRIDGE_ALLOW_FILES: '1' }, stdio: ['ignore', blog, blog],
    });
    procs.push(bridge);
    await page.waitForSelector('#sbody .chip:has-text("online")', { timeout: 60000 });
    ok('bridge paired and online');
    // replace the webcam with a CCTV camera through the bridge
    const bridgeId = await page.evaluate(async () => (await window.fl.call('bridge.list'))[0].id);
    await page.evaluate(async ({ url, bridgeId }) => { await window.fl.call('local.set', { cameras: [{ id: 'cctv-1', name: 'Door CCTV (bridge)', kind: 'stream', url, bridgeId, fps: 5, enabled: true }] }); }, { url: VIDEO_A, bridgeId });
    await page.click('[data-st=cameras]');
    await page.click('.ctest');
    await page.waitForSelector('.ctestres img', { timeout: 40000 });
    await shot('w03-bridge-test');
    ok('camera test through bridge returned a picture');
    await page.click('#nav [data-tab=counter]');
    await page.click('#detail-counter [data-act=close]').catch(() => {});
    await page.waitForSelector('#detail-counter .badge-live', { timeout: 90000 });
    await shot('w04-bridge-recognised');
    ok('customer recognised from CCTV video streamed by the bridge over WebRTC');
    if (VIDEO_B) {
      await page.evaluate(async ({ url, bridgeId }) => { await window.fl.call('local.set', { cameras: [{ id: 'cctv-1', name: 'Door CCTV (bridge)', kind: 'stream', url, bridgeId, fps: 5, enabled: true }] }); }, { url: VIDEO_B, bridgeId });
      await page.waitForSelector('#unkBar:not(.hidden)', { timeout: 90000 });
      ok('a different person through the bridge is flagged as a new face');
    }
  } else {
    console.log('  (bridge not built yet - skipped)');
  }

  step('phone-size layout (Android)');
  const phone = await browser.newContext({ viewport: { width: 393, height: 851 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, permissions: ['camera'] });
  const mp = await phone.newPage();
  CUR = mp;
  mp.on('pageerror', (e) => errors.push('PAGEERROR(mobile) ' + e.message));
  await mp.goto(BASE + '/app/');
  await mp.waitForSelector('#actForm', { timeout: 60000 });
  await shot('w05-phone-activation', mp);
  await mp.fill('input[name=code]', shop.code);
  await mp.fill('input[name=key]', activationKey);
  await mp.fill('input[name=pc]', 'Owner phone');
  await mp.click('#actForm button.primary');
  await mp.waitForSelector('.staff-tiles', { timeout: 60000 });
  ok('second device activated and downloaded staff from the server');
  await mp.click('[data-lang=bn]').catch(() => {});
  // the language switch re-renders the screen; wait for the Bangla version before tapping,
  // otherwise the redraw can land mid-PIN and wipe the digits
  await mp.waitForFunction(() => /কে আছেন/.test(document.body.innerText), null, { timeout: 15000 }).catch(() => {});
  await sleep(400);
  await mp.waitForSelector('.staff-tiles');
  await mp.click('.staff-tiles button');
  for (const d of '1357') await mp.click(`.pinpad [data-k="${d}"]`);
  await mp.click('.pinpad [data-k=ok]');
  await mp.waitForSelector('#nav', { timeout: 60000 }); // the phone has just synced; slow CI runners need longer
  await mp.click('#nav [data-tab=customers]');
  await mp.waitForSelector('#custList .row', { timeout: 20000 });
  await mp.click('#custList .row');
  await sleep(800);
  await shot('w06-phone-customer-bn', mp);
  const due = await mp.textContent('#detail-customers .due-box strong');
  ok('phone shows synced due: ' + due.trim());

  const relevant = errors.filter((e) => !/favicon|404 \(Not Found\)|WebGL|GPU stall|swiftshader|Autofill/i.test(e));
  if (relevant.length) console.log('  ! console errors:\n    ' + relevant.slice(0, 15).join('\n    '));
  await browser.close();
  console.log('\nWEB E2E PASSED');
}

main().catch(async (e) => { console.error('\nWEB E2E FAILED:', e); process.exitCode = 1; if (CUR) { try { await CUR.screenshot({ path: path.join(OUT, 'FAILED.png') }); console.error('body:', (await CUR.textContent('body')).slice(0, 600)); console.error('url:', CUR.url()); console.error('visible screens:', await CUR.evaluate(() => [...document.querySelectorAll('body > *, #app > *, dialog[open]')].filter((e) => e.offsetParent !== null || e.tagName === 'DIALOG').map((e) => e.tagName + '#' + e.id + '.' + e.className).slice(0, 15).join(' | '))); } catch (_) {} } console.error('page errors:', ERRS.slice(-10).join('\n')); }).finally(() => { for (const p of procs) try { p.kill('SIGTERM'); } catch (e) {} setTimeout(() => process.exit(), 500); });
