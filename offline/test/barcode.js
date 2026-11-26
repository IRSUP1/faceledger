#!/usr/bin/env node
/* Barcode scanning in the phone app (Android plugins simulated; Chrome's fake camera shows a barcode):
 *  1. a Scan button sits next to the box in New sale and next to the Barcode field in Add product
 *  2. Google's scanner returns a code -> the product is added to the sale
 *  3. no Google scanner on the phone -> our own scanner reads the barcode from the camera picture
 *  4. Add product: Scan fills the Barcode field
 *  5. a handheld scanner (types the code + Enter) still works
 *   xvfb-run -a node test/barcode.js <barcode.y4m> <code>
 */
'use strict';
const { chromium } = require('../../desktop/node_modules/playwright-core');
const fs = require('fs'); const os = require('os'); const path = require('path');
const { personalise } = require('./personalise');
const Y4M = path.resolve(process.argv[2]); const CODE = process.argv[3];
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'fl-bc-'));
const OUT = path.join(__dirname, 'out'); fs.mkdirSync(OUT, { recursive: true });
const APP = path.join(TMP, 'FaceLedger.htm');
personalise(path.join(__dirname, '..', 'dist', 'FaceLedger-template.htm'), APP, { trialDays: 7, name: 'Rafiq Tech' });
const ok = (m) => console.log('  ✓ ' + m);

const FAKE = () => {
  window.__native = { calls: [], googleScanner: 'ok' };
  window.Capacitor = {
    isNativePlatform: () => true, Plugins: { FLCamera: {}, FLDevice: {} }, addListener() { return { remove() {} }; },
    nativePromise(plugin, method, o) {
      window.__native.calls.push({ plugin, method });
      if (method === 'scanBarcode') {
        if (window.__native.googleScanner === 'missing') return Promise.reject(new Error('scan_unavailable'));
        return Promise.resolve({ code: window.__native.googleCode, format: 32 });
      }
      if (method === 'status') return Promise.resolve({ notifications: true, battery: true, reopen: true, running: true, sdk: 34 });
      return Promise.resolve({});
    },
  };
};

(async () => {
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome',
    args: ['--no-sandbox', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${Y4M}`] });
  const ctx = await browser.newContext({ viewport: { width: 390, height: 800 }, isMobile: true, hasTouch: true, permissions: ['camera'],
    userAgent: 'Mozilla/5.0 (Linux; Android 13; SM-A145F) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36' });
  await ctx.addInitScript(FAKE);
  const page = await ctx.newPage();
  const errs = []; page.on('pageerror', (e) => errs.push(e.message));
  try {
    await page.goto('file://' + APP);
    await page.waitForSelector('#setupForm', { timeout: 60000 });
    await page.evaluate(async (code) => {
      await window.fl.call('local.set', { lang: 'en' });
      await window.fl.call('auth.setupOwner', { name: 'Owner', pin: '1234' });
      window.__cid = (await window.fl.call('svc.createCustomer', { name: 'Shirin', phone: '' })).id;
      await window.fl.call('svc.saveProduct', { name: 'Miniket Rice 5kg', price: 38000, cost: 35000, unit: 'bag', barcode: code });
      await window.fl.call('svc.saveProduct', { name: 'Lux Soap', price: 6000, unit: 'pcs', barcode: '1111111111116' });
    }, CODE);
    await page.waitForSelector('#camGrid', { timeout: 30000 });
    await page.evaluate(() => window.__fl.showCustomer(window.__cid));
    await page.waitForSelector('#detail-counter [data-act=sale]');

    // 1 + 2: New sale, Scan button, Google's scanner
    await page.click('#detail-counter [data-act=sale]');
    await page.waitForSelector('#scanCam');
    await page.screenshot({ path: path.join(OUT, 'bc-sale-button.png') });
    ok('New sale: a Scan button next to the box');
    await page.evaluate(() => { window.__native.googleCode = '1111111111116'; });
    await page.click('#scanCam');
    await page.waitForFunction(() => [...document.querySelectorAll('#rows .nm')].some((i) => i.value === 'Lux Soap'), null, { timeout: 10000 });
    ok("Google's scanner -> Lux Soap added");

    // 3: no Google scanner -> our own scanner reads the barcode from the camera
    await page.evaluate(() => { window.__native.googleScanner = 'missing'; });
    await page.click('#scanCam');
    await page.waitForSelector('dialog.scan-dlg[open] video', { timeout: 10000 });
    await page.waitForTimeout(1200);
    await page.screenshot({ path: path.join(OUT, 'bc-own-scanner.png') });
    await page.waitForFunction(() => [...document.querySelectorAll('#rows .nm')].some((i) => i.value === 'Miniket Rice 5kg'), null, { timeout: 20000 });
    if (await page.locator('dialog.scan-dlg').count()) throw new Error('scanner screen did not close');
    ok('no Google scanner: our own scanner read the barcode -> Miniket Rice 5kg added');

    // scanning the same product again adds to its quantity
    await page.click('#scanCam');
    await page.waitForFunction(() => { const r = [...document.querySelectorAll('#rows .it')].find((x) => x.querySelector('.nm').value === 'Miniket Rice 5kg'); return r && r.querySelector('.qt').value === '2'; }, null, { timeout: 20000 });
    ok('scanned again -> quantity 2');

    // 5: handheld scanner: types the code and Enter
    await page.fill('#scan', '');
    await page.type('#scan', '1111111111116'); await page.keyboard.press('Enter');
    await page.waitForFunction(() => { const r = [...document.querySelectorAll('#rows .it')].find((x) => x.querySelector('.nm').value === 'Lux Soap'); return r && r.querySelector('.qt').value === '2'; }, null, { timeout: 10000 });
    ok('handheld scanner (code + Enter) still works');
    await page.screenshot({ path: path.join(OUT, 'bc-sale-rows.png') });

    // an unknown barcode: add the product right there, then it is in the sale with name and price
    await page.evaluate(() => { window.__native.googleScanner = 'ok'; window.__native.googleCode = '8941100500012'; });
    await page.click('#scanCam');
    await page.waitForSelector('#qsNew:not(.hidden)', { timeout: 10000 });
    if ((await page.textContent('#qsNewCode')).trim() !== '8941100500012') throw new Error('new-product form lacks the scanned code');
    await page.screenshot({ path: path.join(OUT, 'bc-new-product.png') });
    await page.fill('#qsNewName', 'Pran Mango Juice 250ml');
    await page.fill('#qsNewPrice', '30');
    await page.click('#qsNewSave');
    await page.waitForFunction(() => { const r = [...document.querySelectorAll('#rows .it')].find((x) => x.querySelector('.nm').value === 'Pran Mango Juice 250ml'); return r && r.querySelector('.pr').value === '30' && document.querySelector('#qsNew').classList.contains('hidden'); }, null, { timeout: 10000 });
    ok('unknown barcode -> name + price once -> added to the sale with its price');
    await page.click('#scanCam');
    await page.waitForFunction(() => { const r = [...document.querySelectorAll('#rows .it')].find((x) => x.querySelector('.nm').value === 'Pran Mango Juice 250ml'); return r && r.querySelector('.qt').value === '2'; }, null, { timeout: 10000 });
    ok('next scan of that barcode finds the product (quantity 2)');

    // the same code with an extra leading zero (UPC-A read as EAN-13) still matches
    await page.evaluate(() => { window.__native.googleCode = '0' + '8941100500012'; });
    await page.click('#scanCam');
    await page.waitForFunction(() => { const r = [...document.querySelectorAll('#rows .it')].find((x) => x.querySelector('.nm').value === 'Pran Mango Juice 250ml'); return r && r.querySelector('.qt').value === '3'; }, null, { timeout: 10000 });
    ok('same code with a leading zero still matches');
    await page.screenshot({ path: path.join(OUT, 'bc-sale-after-new.png') });
    await page.evaluate(() => document.querySelector('dialog[open]').close());

    // 4: Add product: Scan fills the Barcode field
    await page.click('#nav [data-tab=settings]'); await page.click('[data-st=products]');
    await page.click('#addProd'); await page.waitForSelector('#barcodeCam');
    await page.evaluate(() => { window.__native.googleScanner = 'ok'; window.__native.googleCode = '4006381333931'; });
    await page.click('#barcodeCam');
    await page.waitForFunction(() => document.querySelector('dialog[open] input[name=barcode]').value === '4006381333931', null, { timeout: 10000 });
    await page.screenshot({ path: path.join(OUT, 'bc-product.png') });
    ok('Add product: Scan fills the Barcode field');

    if (errs.length) throw new Error('page errors: ' + errs.join(' | '));
    console.log('\nBARCODE TEST PASSED');
  } catch (e) {
    await page.screenshot({ path: path.join(OUT, 'bc-fail.png') }).catch(() => {});
    console.error('FAILED:', e.message, errs);
    process.exitCode = 1;
  } finally { await browser.close(); }
})();
