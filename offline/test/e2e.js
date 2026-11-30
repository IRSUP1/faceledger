#!/usr/bin/env node
/*
 * End-to-end test of the offline edition, opened straight from disk (file://) in Chrome:
 *  seller sets up Key Generator -> personalises the shop app -> shop sees Install ID ->
 *  seller issues a 30-day key -> shop activates, registers a customer from the webcam,
 *  sells on credit, is recognised -> data survives reload -> day 35: sales paused ->
 *  renewal key -> clock set back is caught -> backup -> "new PC" restores the backup
 *  (needs its own key) -> second tab is refused -> unpersonalised template is refused.
 *
 *   node test/e2e.js <fake-webcam.y4m>
 */
'use strict';
const { chromium } = require('../../desktop/node_modules/playwright-core');
const fs = require('fs');
const os = require('os');
const path = require('path');

const Y4M = path.resolve(process.argv[2] || '');
const DIST = path.join(__dirname, '..', 'dist');
const OUT = path.join(__dirname, 'out');
fs.mkdirSync(OUT, { recursive: true });
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'fl-off-'));
const step = (m) => console.log(`\n▶ ${m}`);
const ok = (m) => console.log(`  ✓ ${m}`);
const DAY = 86400000;
let CUR = null;

async function main() {
  const browser = await chromium.launch({
    executablePath: '/usr/bin/google-chrome',
    args: ['--no-sandbox', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${Y4M}`, '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  });
  const errors = [];
  const watch = (p, tag) => { p.on('pageerror', (e) => errors.push(`${tag} PAGEERROR ${e.message}`)); p.on('console', (m) => { if (m.type() === 'error') errors.push(`${tag} ${m.text()}`); }); };
  const shot = async (p, n) => { await p.screenshot({ path: path.join(OUT, n + '.png') }); ok('screenshot ' + n); };

  // ---------------- seller ----------------
  step('seller: set up Key Generator (opened from disk)');
  const seller = await browser.newContext({ acceptDownloads: true, viewport: { width: 1200, height: 820 } });
  const kg = await seller.newPage(); watch(kg, 'keygen'); CUR = kg;
  await kg.goto('file://' + path.join(DIST, 'FaceLedger-KeyGenerator.htm'));
  await kg.fill('input[name=name]', 'Rafiq Tech Solutions');
  await kg.fill('input[name=phone]', '01700-000111');
  await kg.fill('input[name=p1]', 'seller-secret-1');
  await kg.fill('input[name=p2]', 'seller-secret-1');
  await kg.click('button.primary');
  await kg.waitForSelector('text=Download backup');
  const kgBackup = await Promise.all([kg.waitForEvent('download'), kg.click('#exp')]).then(([d]) => d);
  await kgBackup.saveAs(path.join(TMP, 'kg-backup.json'));
  ok('seller keys created and backup downloaded');

  step('seller: personalise the shop app');
  await kg.click('#nav [data-t=app]');
  await kg.selectOption('select[name=trial]', '0');
  await kg.setInputFiles('input[name=tpl]', path.join(DIST, 'FaceLedger-template.htm'));
  const dl = await Promise.all([kg.waitForEvent('download'), kg.click('#f button.primary')]).then(([d]) => d);
  const APP = path.join(TMP, 'FaceLedger.htm');
  await dl.saveAs(APP);
  if (!fs.readFileSync(APP, 'utf8').includes('"name":"Rafiq Tech Solutions"')) throw new Error('personalisation missing');
  ok('FaceLedger.htm created (' + (fs.statSync(APP).size / 1048576).toFixed(1) + ' MB)');

  const issueKey = async (installId, shop, extra = {}) => {
    await kg.click('#nav [data-t=issue]');
    await kg.fill('#f input[name=id]', installId);
    await kg.fill('#f input[name=shop]', shop);
    await kg.fill('#f input[name=phone]', '01811-222333');
    await kg.fill('#f input[name=price]', '500');
    if (extra.from) { await kg.fill('#f input[name=from]', extra.from); await kg.dispatchEvent('#f input[name=from]', 'change'); }
    await kg.click('#f button.primary');
    return (await kg.textContent('#key')).trim();
  };

  // ---------------- shop ----------------
  step('shop: open FaceLedger.htm from disk');
  const shopCtx = await browser.newContext({ acceptDownloads: true, viewport: { width: 1366, height: 860 }, permissions: ['camera'] });
  const page = await shopCtx.newPage(); watch(page, 'shop'); CUR = page;
  await page.goto('file://' + APP);
  await page.waitForSelector('#licForm', { timeout: 60000 });
  const installId = (await page.textContent('#licId')).trim();
  if (!/^[0-9A-Z]{3}-[0-9A-Z]{3}-[0-9A-Z]{3}$/.test(installId)) throw new Error('bad install id ' + installId);
  await shot(page, 'o01-licence-screen-bn');
  ok('licence screen shows Install ID ' + installId + ' and seller contact');

  step('shop: wrong keys are refused, real key accepted');
  await page.fill('#licForm textarea', 'FL1-ABCDE-FGHJK');
  await page.click('#licForm button.primary');
  await page.waitForFunction(() => document.querySelector('#licErr').textContent.length > 3);
  ok('garbage key refused: ' + (await page.textContent('#licErr')));
  const key1 = await issueKey(installId, 'Bhai Bhai Store');
  await shot(kg, 'o02-keygen-issued');
  ok('seller issued 30-day key (' + key1.length + ' chars)');
  await page.fill('#licForm textarea', key1);
  await page.click('#licForm button.primary');
  await page.waitForSelector('#setupForm', { timeout: 20000 });
  ok('key accepted');
  await page.click('[data-lang=en]');
  await page.waitForSelector('text=Create the owner account');
  await page.fill('input[name=shop]', 'Bhai Bhai Store');
  await page.fill('input[name=name]', 'Jamal Uddin');
  await page.fill('input[name=pin]', '4321');
  await page.fill('input[name=pin2]', '4321');
  await page.click('#setupForm button.primary');
  await page.waitForSelector('#camGrid', { timeout: 60000 });
  ok('owner logged in; top bar shows: ' + (await page.textContent('#syncPill')).trim());

  step('shop: webcam recognition, sale, offline storage');
  await page.evaluate(() => window.fl.call('local.set', { cameras: [{ id: 'cam', name: 'Counter camera', kind: 'webcam', enabled: true }], recognition: { threshold: 0.5, margin: 0.04, mode: 'fast', intervalMs: 300, visitGapMin: 10, sound: false, minFace: 50 } }));
  await page.waitForFunction(() => window.__fl.vision && window.__fl.vision.ready, null, { timeout: 120000 });
  await page.waitForSelector('#unkBar:not(.hidden)', { timeout: 120000 });
  await page.click('#unkReg');
  await page.waitForFunction(() => +document.querySelector('#enCount').textContent >= 3, null, { timeout: 90000 });
  await page.fill('dialog input[name=name]', 'Shirin Akter');
  await page.fill('dialog input[name=phone]', '01712-345678');
  await page.fill('dialog input[name=opening]', '250');
  await page.check('dialog input[name=consent]');
  await page.click('dialog button.primary');
  await page.waitForSelector('#detail-counter h2:has-text("Shirin Akter")');
  await page.click('#detail-counter [data-act=sale]');
  await page.fill('#rows .it:nth-child(1) .nm', 'Atta 2kg');
  await page.fill('#rows .it:nth-child(1) .pr', '130');
  await page.fill('dialog input[name=paid]', '0');
  await page.click('dialog button.primary');
  await page.waitForFunction(() => document.querySelector('#detail-counter .due-box strong')?.textContent.includes('380'));
  await page.click('#detail-counter [data-act=close]');
  await page.waitForSelector('#detail-counter .badge-live', { timeout: 60000 });
  await shot(page, 'o03-recognised');
  ok('registered, sold on credit (due 380), recognised live');
  await page.click('#detail-counter [data-act=sms]');
  const wa = await page.getAttribute('#waGo', 'href');
  if (!/^https:\/\/wa\.me\/8801712345678\?text=/.test(wa)) throw new Error('whatsapp link ' + wa);
  await shot(page, 'o04-reminder');
  await page.click('dialog [data-close]');
  ok('due reminder opens WhatsApp / SMS app with the message ready');

  step('enroll a customer from a photo file (no live capture)');
  await page.click('#nav [data-tab=customers]');
  await page.click('#addCust');
  await page.fill('dialog input[name=name]', 'Jamal Uddin');
  const [chooser0] = await Promise.all([page.waitForEvent('filechooser'), page.click('dialog #fromPhoto')]);
  await chooser0.setFiles(path.join(path.dirname(Y4M), 'face_a.png')); // generated next to the test videos
  await page.waitForFunction(() => /✓/.test(document.querySelector('#photoOk')?.textContent || ''), null, { timeout: 60000 });
  await page.check('dialog input[name=consent]');
  await page.click('dialog button.primary');
  await page.waitForSelector('#detail-customers h2:has-text("Jamal Uddin")');
  const jamalFaces = await page.evaluate(async () => { const c = (await window.fl.call('svc.listCustomers')).find((x) => x.name === 'Jamal Uddin'); return c && c.faces; });
  if (!jamalFaces) throw new Error('photo-enrolled customer has no face stored');
  ok('enrolled a face from a photo file; face stored for recognition');

  await page.evaluate(() => window.fl.flush());
  await page.reload();
  await page.waitForSelector('.staff-tiles', { timeout: 60000 });
  for (const d of '4321') await page.click(`.pinpad [data-k="${d}"]`);
  await page.click('.pinpad [data-k=ok]');
  await page.waitForSelector('#camGrid');
  const due0 = await page.evaluate(async () => (await window.fl.call('svc.listCustomers'))[0].due);
  if (due0 !== 38000) throw new Error('after reload due=' + due0);
  ok('data still there after closing and reopening the file');

  step('shop: backup file');
  // this-device settings must travel in the backup too: a Wi-Fi camera (address, user, password) and the theme
  await page.evaluate(async () => { await window.fl.call('local.set', { theme: 'dark', cameras: [{ id: 'bk1', name: 'Counter cam', kind: 'stream', url: 'rtsp://admin:s3cret@192.168.1.60:554/stream1', ip: '192.168.1.60', user: 'admin', pass: 's3cret', enabled: false }] }); });
  await page.click('#nav [data-tab=settings]');
  await page.click('[data-st=backup]');
  const bk = await Promise.all([page.waitForEvent('download'), page.click('#bExp')]).then(([d]) => d);
  const BACKUP = path.join(TMP, 'shop-backup.db');
  await bk.saveAs(BACKUP);
  ok('backup saved (' + Math.round(fs.statSync(BACKUP).size / 1024) + ' KB)');

  step('time passes: day 35 -> sales paused, payments still allowed');
  await page.evaluate(() => window.fl.flush());
  await shopCtx.clock.install({ time: new Date(Date.now() + 35 * DAY) });
  await shopCtx.clock.resume();
  await page.reload();
  await page.waitForSelector('.staff-tiles', { timeout: 60000 });
  for (const d of '4321') await page.click(`.pinpad [data-k="${d}"]`);
  await page.click('.pinpad [data-k=ok]');
  await page.waitForSelector('#banners .banner.bad');
  const sale = await page.evaluate(async () => { const c = (await window.fl.call('svc.listCustomers'))[0]; return window.fl.call('svc.createSale', { customerId: c.id, items: [{ name: 'X', qty: 1, price: 100 }], paid: 0 }).then(() => 'allowed', (e) => e.code); });
  if (sale !== 'licence') throw new Error('sale after expiry: ' + sale);
  const pay = await page.evaluate(async () => { const c = (await window.fl.call('svc.listCustomers'))[0]; return window.fl.call('svc.createPayment', { customerId: c.id, amount: 8000 }).then(() => 'ok', (e) => e.message); });
  if (pay !== 'ok') throw new Error('payment after expiry: ' + pay);
  await shot(page, 'o05-expired');
  ok('expired: banner shown, new sales blocked, payment accepted');

  step('renewal key from the seller');
  const key2 = await issueKey(installId, 'Bhai Bhai Store'); // continues from the end of the first key
  await page.click('#banners [data-renew]');
  await page.fill('dialog textarea[name=key]', key2);
  await page.click('dialog button.primary');
  await page.waitForFunction(() => !document.querySelector('#banners .banner.bad'));
  ok('renewed: ' + (await page.textContent('#syncPill')).trim());

  step('clock set back is caught');
  await page.evaluate(() => window.fl.flush());
  await shopCtx.clock.setSystemTime(new Date(Date.now() + 25 * DAY));
  await page.reload();
  await page.waitForSelector('.staff-tiles', { timeout: 60000 });
  for (const d of '4321') await page.click(`.pinpad [data-k="${d}"]`);
  await page.click('.pinpad [data-k=ok]');
  await page.waitForSelector('#banners .banner.bad');
  const txt = await page.textContent('#banners');
  if (!/date/i.test(txt)) throw new Error('clock banner: ' + txt);
  await shot(page, 'o06-clock');
  ok('PC date earlier than last use -> sales paused with a clear message');

  step('second tab is refused');
  const tab2 = await shopCtx.newPage(); watch(tab2, 'tab2');
  await tab2.goto('file://' + APP);
  await tab2.waitForSelector('text=already open', { timeout: 60000 });
  await tab2.close();
  ok('second tab shows "already open in another tab"');

  step('new PC: restore backup, licence does not travel with the data');
  const pc2 = await browser.newContext({ acceptDownloads: true, viewport: { width: 1366, height: 860 } });
  const p2 = await pc2.newPage(); watch(p2, 'pc2'); CUR = p2;
  await p2.goto('file://' + APP);
  await p2.waitForSelector('#licForm');
  const id2 = (await p2.textContent('#licId')).trim();
  if (id2 === installId) throw new Error('new PC got same install id');
  const [chooser] = await Promise.all([p2.waitForEvent('filechooser'), p2.click('#licRestore')]);
  // the restore reloads the page: wait for that reload, not for the form that is already on screen
  await Promise.all([p2.waitForEvent('load', { timeout: 60000 }), chooser.setFiles(BACKUP)]);
  await p2.waitForSelector('#licForm', { timeout: 60000 });
  if ((await p2.textContent('#licId')).trim() !== id2) throw new Error('install id changed by restore');
  ok('restored; this PC keeps its own Install ID ' + id2 + ' and still needs a key');
  const key3 = await issueKey(id2, 'Bhai Bhai Store (new PC)');
  await p2.fill('#licForm textarea', key3);
  await p2.click('#licForm button.primary');
  await p2.waitForSelector('.staff-tiles', { timeout: 60000 });
  for (const d of '4321') await p2.click(`.pinpad [data-k="${d}"]`);
  await p2.click('.pinpad [data-k=ok]');
  await p2.waitForSelector('#nav');
  const n2 = await p2.evaluate(async () => (await window.fl.call('svc.listCustomers')).map((c) => c.name + ':' + c.due).sort().join(','));
  if (n2 !== 'Jamal Uddin:0,Shirin Akter:38000') throw new Error('restored data ' + n2);
  ok('owner PIN, customer and dues came across with the backup');
  const loc2 = await p2.evaluate(async () => (await window.fl.call('app.state')).local);
  const cam2 = (loc2.cameras || []).find((c) => c.id === 'bk1');
  if (!cam2 || cam2.ip !== '192.168.1.60' || cam2.user !== 'admin' || cam2.pass !== 's3cret' || !/192\.168\.1\.60/.test(cam2.url)) throw new Error('camera settings not restored: ' + JSON.stringify(loc2.cameras));
  if (loc2.theme !== 'dark' || (await p2.evaluate(() => document.documentElement.dataset.theme)) !== 'dark') throw new Error('theme not restored: ' + loc2.theme);
  ok('camera address/user/password and the theme came across with the backup');

  step('seller register');
  await kg.click('#nav [data-t=shops]');
  await kg.waitForSelector('#tb tr');
  await shot(kg, 'o07-keygen-register');
  const rows = await kg.$$eval('#tb tr:not(.hidden)', (r) => r.length);
  if (rows !== 2) throw new Error('register rows ' + rows);
  ok('register lists both installs with expiry dates');

  step('an unpersonalised template cannot be used');
  const p3 = await (await browser.newContext()).newPage(); CUR = p3;
  await p3.goto('file://' + path.join(DIST, 'FaceLedger-template.htm'));
  await p3.waitForSelector('text=/বিক্রেতা প্রস্তুত করেননি|not been set up by the seller/', { timeout: 60000 });
  ok('template refuses to run without the seller\'s key');

  step('tampered copy: someone swaps in their own seller key');
  {
    const nacl = require('../../desktop/node_modules/tweetnacl');
    const K = require('../../desktop/src/shared/offline-key');
    const attacker = nacl.sign.keyPair();
    const src = fs.readFileSync(APP, 'utf8');
    const m = /window\.FL_SELLER = (\{[^\n]*?\}); \/\*__FL_SELLER__\*\//.exec(src);
    const cfg = JSON.parse(m[1]); cfg.publicKey = Buffer.from(attacker.publicKey).toString('base64');
    const TAMPERED = path.join(TMP, 'FaceLedger-cracked.htm');
    fs.writeFileSync(TAMPERED, src.replace(m[0], () => `window.FL_SELLER = ${JSON.stringify(cfg)}; /*__FL_SELLER__*/`));
    const tctx = await browser.newContext({ viewport: { width: 1200, height: 800 } });
    const tp = await tctx.newPage(); CUR = tp;
    await tp.goto('file://' + TAMPERED);
    await tp.waitForSelector('#licForm');
    const tid = (await tp.textContent('#licId')).trim();
    const day = K.dayOf(Date.now());
    const fake = K.makeKey(nacl, attacker.secretKey, { installId: tid, fromDay: day, untilDay: day + 365, serial: 1 });
    await tp.fill('#licForm textarea', fake);
    await tp.click('#licForm button.primary');
    await tp.waitForSelector('#setupForm', { timeout: 20000 });
    const res = await tp.evaluate(async () => {
      await window.fl.call('auth.setupOwner', { name: 'X', pin: '1111' });
      const c = await window.fl.call('svc.createCustomer', { name: 'Test' }).then(() => 'created', (e) => e.message);
      const faces = await window.fl.call('svc.faces');
      return { c, faces: faces.length };
    });
    if (!/E17/.test(res.c)) throw new Error('cracked copy was able to work: ' + JSON.stringify(res));
    ok('home-made key opens the screen, but the hidden check blocks real use ("' + res.c + '")');
    await tctx.close();
  }

  step('phone-size screen');
  CUR = page;
  await page.setViewportSize({ width: 393, height: 851 });
  await page.click('#nav [data-tab=customers]');
  await page.click('#custList .row');
  await page.waitForTimeout(800);
  await shot(page, 'o08-phone-size');

  const relevant = errors.filter((e) => !/WebGL|GPU stall|swiftshader|Autofill|favicon/i.test(e));
  if (relevant.length) console.log('  ! console errors:\n    ' + relevant.slice(0, 15).join('\n    '));
  await browser.close();
  console.log('\nOFFLINE E2E PASSED');
}

main().catch(async (e) => {
  console.error('\nOFFLINE E2E FAILED:', e);
  if (CUR) { try { await CUR.screenshot({ path: path.join(OUT, 'FAILED.png') }); console.error('body:', (await CUR.textContent('body')).slice(0, 500)); } catch (_) {} }
  process.exit(1);
});
