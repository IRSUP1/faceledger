#!/usr/bin/env node
/*
 * End-to-end smoke test: starts a real server, launches the real Electron app,
 * activates it, creates the owner, connects a "CCTV" camera (a video file read
 * through the ffmpeg stream path), registers a customer from the live face,
 * records a sale, checks recognition, sends an SMS through the server and
 * verifies everything synced.
 *
 *   xvfb-run -a node test/smoke/run.js <video-of-face-A.mp4> [<video-of-face-B.mp4>]
 *
 * Screenshots are written to test/smoke/out/.
 */
'use strict';
const { _electron: electron } = require('playwright-core');
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const VIDEO_A = path.resolve(process.argv[2] || '');
const VIDEO_B = process.argv[3] ? path.resolve(process.argv[3]) : null;
if (!fs.existsSync(VIDEO_A)) { console.error('usage: run.js <face-video.mp4>'); process.exit(2); }
const OUT = path.join(__dirname, 'out');
fs.mkdirSync(OUT, { recursive: true });
const ROOT = path.join(__dirname, '..', '..');
const ADMIN = 'smoke-admin-token-abcdefghijklmnop';
const PORT = 18000 + Math.floor(Math.random() * 1000);
const BASE = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const step = (m) => console.log(`\n▶ ${m}`);
const ok = (m) => console.log(`  ✓ ${m}`);

async function main() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fl-smoke-'));
  step('start server');
  const serverLog = fs.openSync(path.join(OUT, 'server.log'), 'w');
  const server = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', path.join(ROOT, '..', 'server', 'src', 'index.js')], {
    env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', DATA_DIR: path.join(tmp, 'server'), ADMIN_TOKEN: ADMIN, SMS_PROVIDER: 'console', SMS_WORKER_INTERVAL_MS: '1000' },
    stdio: ['ignore', serverLog, serverLog],
  });
  for (let i = 0; i < 50; i++) { try { if ((await fetch(BASE + '/healthz')).ok) break; } catch (e) {} await sleep(200); }
  const admin = async (method, p, body) => (await fetch(BASE + '/api/admin' + p, { method, headers: { authorization: 'Bearer ' + ADMIN, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })).json();
  const { shop, activationKey } = await admin('POST', '/shops', { name: 'Rahman General Store', ownerName: 'Mr Rahman', months: 12, maxDevices: 2, smsQuota: 100 });
  ok(`shop ${shop.code} created`);

  step('launch desktop app');
  const app = await electron.launch({
    executablePath: require(path.join(ROOT, 'node_modules', 'electron')),
    args: [ROOT, '--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
    env: { ...process.env, FACELEDGER_DATA_DIR: path.join(tmp, 'desktop'), FACELEDGER_SERVER: BASE },
    timeout: 60000,
  });
  const page = await app.firstWindow();
  const consoleErrors = [];
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') consoleErrors.push(m.text()); });
  page.on('pageerror', (e) => consoleErrors.push('PAGEERROR ' + e.message));
  await page.setViewportSize({ width: 1440, height: 900 }).catch(() => {});
  const shot = async (n) => { await page.screenshot({ path: path.join(OUT, n + '.png') }); ok('screenshot ' + n); };

  await page.waitForSelector('#actForm', { timeout: 30000 });
  await shot('01-activation-bn');
  await page.fill('input[name=code]', shop.code);
  await page.fill('input[name=key]', activationKey);
  await page.click('#actForm button.primary');
  await page.waitForSelector('#setupForm', { timeout: 30000 });
  ok('activated');

  step('owner setup');
  await page.click('[data-lang=en]');
  await page.waitForSelector('#setupForm');
  await page.fill('input[name=name]', 'Abdur Rahman');
  await page.fill('input[name=pin]', '2468');
  await page.fill('input[name=pin2]', '2468');
  await page.click('#setupForm button.primary');
  await page.waitForSelector('#camGrid', { timeout: 30000 });
  ok('logged in as owner');

  step('connect CCTV stream camera');
  await page.evaluate(async (url) => { await window.fl.call('local.set', { cameras: [{ id: 'cam-door', name: 'Door CCTV', kind: 'stream', url, fps: 5, enabled: true }], recognition: { threshold: 0.5, margin: 0.04, mode: 'fast', intervalMs: 300, visitGapMin: 10, sound: false, minFace: 60 } }); }, VIDEO_A);
  await page.waitForFunction(() => window.__fl.vision && window.__fl.vision.ready, null, { timeout: 120000 });
  ok('face models loaded, backend=' + (await page.evaluate(() => window.__fl.vision.backend)));
  await page.waitForSelector('#unkBar:not(.hidden)', { timeout: 120000 });
  await shot('02-unknown-face');
  ok('unknown face detected from stream');

  step('register customer from camera');
  await page.click('#unkReg');
  await page.waitForSelector('#enCount');
  await page.waitForFunction(() => +document.querySelector('#enCount').textContent >= 3, null, { timeout: 90000 });
  await page.fill('dialog input[name=name]', 'Nusrat Jahan');
  await page.fill('dialog input[name=phone]', '01711-223344');
  await page.fill('dialog input[name=opening]', '1500');
  await shot('03-register');
  await page.click('dialog button.primary');
  await page.waitForSelector('dialog .err:has-text("agreed")', { timeout: 5000 });
  ok('consent is enforced');
  await page.check('dialog input[name=consent]');
  await page.click('dialog button.primary');
  await page.waitForSelector('#detail-counter h2:has-text("Nusrat Jahan")', { timeout: 15000 });
  ok('customer registered');

  step('new sale on credit');
  await page.click('#detail-counter [data-act=sale]');
  await page.fill('#rows .it:nth-child(1) .nm', 'Miniket Rice 5kg');
  await page.fill('#rows .it:nth-child(1) .qt', '2');
  await page.fill('#rows .it:nth-child(1) .pr', '410');
  await page.click('#addRow');
  await page.fill('#rows .it:nth-child(2) .nm', 'Soybean Oil 1L');
  await page.fill('#rows .it:nth-child(2) .pr', '189.50');
  await page.fill('dialog input[name=paid]', '500');
  await shot('04-sale');
  await page.click('dialog button.primary');
  await page.waitForFunction(() => document.querySelector('#detail-counter .due-box strong')?.textContent.includes('2,009.5'), null, { timeout: 10000 });
    const due = await page.textContent('#detail-counter .due-box strong');
  if (!due.includes('2,009.5')) throw new Error('unexpected due ' + due);
  ok('due shown: ' + due.trim());

  step('payment');
  await page.click('#detail-counter [data-act=pay]');
  await page.fill('dialog input[name=amount]', '509.50');
  await page.click('dialog button.primary');
  await page.waitForFunction(() => document.querySelector('#detail-counter .due-box strong')?.textContent.includes('1,500'), null, { timeout: 10000 });
  ok('payment reduces due to 1,500');

  step('live recognition of the registered face');
  await page.click('#detail-counter [data-act=close]');
  await page.waitForSelector('#detail-counter .badge-live', { timeout: 60000 });
  await shot('05-recognised');
  ok('customer recognised from camera');

  if (VIDEO_B) {
    step('a different person is NOT recognised as the customer');
    await page.evaluate(async (url) => { const s = await window.fl.call('local.get'); s.cameras[0].url = url; await window.fl.call('local.set', { cameras: s.cameras }); }, VIDEO_B);
    await page.waitForSelector('#unkBar:not(.hidden)', { timeout: 90000 });
    const wrong = await page.evaluate(() => [...document.querySelectorAll('.badge-live')].length && window.__fl.S.live && Date.now() - window.__fl.S.liveSince < 3000);
    if (wrong) throw new Error('stranger matched as customer');
    await shot('06-stranger');
    ok('stranger flagged as new face');
    await page.click('#unkDis');
  }

  step('SMS reminder through server');
  await page.click('.arr');
  await page.waitForSelector('#detail-counter [data-act=sms]');
  await page.click('#detail-counter [data-act=sms]');
  await page.waitForSelector('dialog textarea');
  await shot('07-sms');
  await page.click('dialog button.primary');
  let smsStatus = null;
  for (let i = 0; i < 30 && smsStatus !== 'sent'; i++) {
    await sleep(1500);
    await page.evaluate(() => window.fl.call('sync.now'));
    smsStatus = await page.evaluate(async () => { const id = window.__fl.S.current; const d = await window.fl.call('svc.getCustomer', { id }); return d.sms[0] && d.sms[0].status; });
  }
  if (smsStatus !== 'sent') throw new Error('sms status ' + smsStatus);
  ok('SMS sent by server and status synced back');

  step('reports, customers, settings, Bangla');
  await page.click('#nav [data-tab=reports]');
  await page.waitForSelector('.cards .stat');
  await shot('08-reports');
  await page.click('#nav [data-tab=customers]');
  await page.waitForSelector('#custList .row');
  await page.click('#custList .row');
  await shot('09-customers');
  await page.click('#nav [data-tab=settings]');
  await page.click('[data-st=cameras]');
  await page.waitForSelector('.cam-cfg');
  await shot('10-settings-cameras');
  await page.click('[data-st=staff]');
  await page.click('#addStaff');
  await page.fill('dialog input[name=name]', 'Karim (cashier)');
  await page.fill('dialog input[name=pin]', '1111');
  await page.click('dialog button.primary');
  await page.waitForSelector('#sbody td:has-text("Karim")');
  ok('cashier added');
  await page.evaluate(() => window.fl.call('local.set', { lang: 'bn' }));
  await sleep(800);
  await page.click('#nav [data-tab=counter]');
  await page.click('.arr');
  await sleep(1500);
  await shot('11-counter-bangla');

  step('cashier permissions');
  await page.click('#logoutBtn');
  await page.waitForSelector('.staff-tiles');
  await page.click('.staff-tiles button:has-text("Karim")');
  for (const d of '1111') await page.click(`.pinpad [data-k="${d}"]`);
  await page.click('.pinpad [data-k=ok]');
  await page.waitForSelector('#camGrid');
  const navTabs = await page.$$eval('#nav [data-tab]', (b) => b.map((x) => x.dataset.tab));
  if (navTabs.includes('reports')) throw new Error('cashier can see reports');
  const denied = await page.evaluate(() => window.fl.call('svc.report', { from: 0, to: Date.now() }).then(() => 'allowed', (e) => e.code));
  if (denied !== 'forbidden') throw new Error('cashier report access: ' + denied);
  ok('cashier cannot open reports (UI and main process)');

  step('this PC as a camera bridge for phones/tablets');
  await page.click('#logoutBtn');
  await page.waitForSelector('.staff-tiles');
  await page.click('.staff-tiles button:has-text("Abdur")');
  for (const d of '2468') await page.click(`.pinpad [data-k="${d}"]`);
  await page.click('.pinpad [data-k=ok]');
  await page.waitForSelector('#camGrid');
  await page.evaluate(() => window.fl.call('local.set', { bridgeHost: { enabled: true } }));
  let online = false;
  for (let i = 0; i < 30 && !online; i++) { await sleep(1000); online = await page.evaluate(async () => (await window.fl.call('bridge.list')).some((b) => b.online)); }
  if (!online) throw new Error('desktop bridge host did not come online');
  ok('desktop app paired itself as a camera bridge and is online');

  step('final sync check on server');
  await page.evaluate(() => window.fl.call('sync.now'));
  const shops = await admin('GET', '/shops');
  const s = shops.find((x) => x.id === shop.id);
  if (s.customers !== 1) throw new Error('server customers = ' + s.customers);
  ok(`server has ${s.customers} customer, ${s.devices} PC, SMS used ${s.smsUsed}`);

  const missing = await page.evaluate(() => [...I18N.missing]);
  if (missing.length) console.log('  ! missing translations:', missing.join(', '));
  const relevant = consoleErrors.filter((e) => !/ExperimentalWarning|Electron Security Warning|GPU stall|swiftshader|WebGL|Autofill/i.test(e));
  if (relevant.length) console.log('  ! console messages:\n    ' + relevant.slice(0, 20).join('\n    '));
  await app.close();
  server.kill('SIGTERM');
  console.log('\nSMOKE TEST PASSED');
}

main().catch((e) => { console.error('\nSMOKE TEST FAILED:', e); process.exit(1); });
