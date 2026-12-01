#!/usr/bin/env node
/* Product pictures on the customer page, after a cold start.
 * The phone app comes back LOCKED after it is restarted; while locked it is refused the product
 * list, so the list (and which products have photos) must be read again after the PIN. Also: the
 * first-letter square when there is no photo, and the 28 px square in "Usually buys".
 *   xvfb-run -a node test/product-photos.js
 */
'use strict';
const { chromium } = require('../../desktop/node_modules/playwright-core');
const fs = require('fs'); const os = require('os'); const path = require('path');
const { personalise } = require('./personalise');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'fl-pp-'));
const OUT = path.join(__dirname, 'out'); fs.mkdirSync(OUT, { recursive: true });
const APP = path.join(TMP, 'FaceLedger.htm');
personalise(path.join(__dirname, '..', 'dist', 'FaceLedger-template.htm'), APP, { trialDays: 7, name: 'Rafiq Tech' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ok = (m) => console.log('  ✓ ' + m);
const FAKE = () => {
  window.__native = { calls: [] };
  window.Capacitor = { isNativePlatform: () => true, Plugins: { FLCamera: {}, FLDevice: {} }, addListener() { return { remove() {} }; },
    nativePromise(plugin, method, o) { window.__native.calls.push({ plugin, method, o }); return Promise.resolve(method === 'status' ? { notifications: true, battery: true, reopen: true, running: true, sdk: 34 } : {}); } };
};
(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, userAgent: 'Mozilla/5.0 (Linux; Android 13; SM-A145F) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36' });
  await ctx.addInitScript(FAKE);
  const page = await ctx.newPage();
  const errs = []; page.on('pageerror', (e) => errs.push(e.message));
  const svc = (n, a) => page.evaluate(([n, a]) => window.fl.call('svc.' + n, a), [n, a]);
  const pin = async () => { for (const k of ['1', '2', '3', '4', 'ok']) await page.click(`.lockscreen [data-k="${k}"]`); };
  try {
    await page.goto('file://' + APP);
    await page.waitForSelector('#setupForm', { timeout: 60000 });
    await page.evaluate(async () => { await window.fl.call('local.set', { lang: 'en', theme: 'light' }); await window.fl.call('auth.setupOwner', { name: 'Joytun', pin: '1234' }); });
    await page.waitForSelector('#camGrid', { timeout: 30000 });
    // a wide (non-square) picture, to catch squeezing
    const photo = await page.evaluate(() => { const c = document.createElement('canvas'); c.width = 320; c.height = 120; const g = c.getContext('2d'); g.fillStyle = '#c0392b'; g.fillRect(0, 0, 320, 120); g.fillStyle = '#fff'; g.fillRect(130, 30, 60, 60); return c.toDataURL('image/jpeg', 0.8); });
    const chips = await svc('saveProduct', { name: 'Chips', price: 2000, photo });
    const soap = await svc('saveProduct', { name: 'Soap', price: 4000 });
    const karim = (await svc('createCustomer', { name: 'Karim', phone: '01711223344' })).id;
    for (let i = 0; i < 2; i++) await svc('createSale', { customerId: karim, items: [{ product_id: chips.id, name: 'Chips', qty: 2, price: 2000 }, { product_id: soap.id, name: 'Soap', qty: 1, price: 4000 }, { name: 'লুজ চাল', qty: 1, price: 6000 }], paid: 0 });

    // what the page needs from the app
    const lp = await svc('listProducts');
    if (!(lp.find((p) => p.id === chips.id).pv > 0) || lp.find((p) => p.id === soap.id).pv) throw new Error('listProducts must give pv only for products with a photo');
    const ph = await svc('productPhotos', { ids: [chips.id, soap.id] });
    if (!ph[chips.id] || !/^data:image\/jpeg/.test(ph[chips.id].photo) || ph[soap.id]) throw new Error('productPhotos must return the photo for products that have one');
    ok('the app gives "pv" for products with a photo, and the photo itself when asked');

    // ---- cold start: the app comes back locked; unlock; open the customer
    await page.reload();
    await page.waitForSelector('.lockscreen .pinpad', { timeout: 60000 });
    await sleep(800);
    await pin();
    await page.waitForFunction(() => !document.querySelector('.lockscreen'), null, { timeout: 10000 });
    const check = async (root, where) => {
      await page.waitForFunction((root) => { const im = document.querySelector(root + ' .hitem img[data-pphoto]'); return im && im.getAttribute('src') && im.complete && im.naturalWidth > 0; }, root, { timeout: 10000 }).catch(() => { throw new Error(where + ': the product photo did not appear in History after a cold start'); });
      const r = await page.evaluate((root) => {
        const box = (e) => { const b = e.getBoundingClientRect(); return [Math.round(b.width), Math.round(b.height)]; };
        const q = (s) => [...document.querySelectorAll(root + ' ' + s)].filter((e) => e.offsetParent);
        return {
          histImg: q('.hitem img[data-pphoto]').map((e) => [box(e), !!e.getAttribute('src'), getComputedStyle(e).objectFit]),
          histPh: q('.hitem .pph').map((e) => [e.textContent, box(e), getComputedStyle(e).borderRadius]),
          chipImg: q('.chips img[data-pphoto]').map((e) => [box(e), !!e.getAttribute('src') && e.naturalWidth > 0, getComputedStyle(e).objectFit]),
          chipPh: q('.chips .pph').map((e) => [e.textContent, box(e)]),
        };
      }, root);
      if (!r.histImg.length || r.histImg.some((x) => x[0][0] !== 28 || x[0][1] !== 28 || !x[1])) throw new Error(where + ' history photo: ' + JSON.stringify(r.histImg));
      if (r.histPh.length < 2 || r.histPh.some((x) => x[1][0] !== 28 || x[1][1] !== 28 || x[2] !== '6px') || !r.histPh.some((x) => x[0] === 'S') || !r.histPh.some((x) => x[0] === 'লু')) throw new Error(where + ' history placeholders: ' + JSON.stringify(r.histPh));
      if (r.chipImg.length !== 1 || r.chipImg[0][0][0] !== 28 || r.chipImg[0][0][1] !== 28 || !r.chipImg[0][1] || r.chipImg[0][2] !== 'cover') throw new Error(where + ' "Usually buys" photo must be a 28x28 square: ' + JSON.stringify(r.chipImg));
      if (r.chipPh.length !== 2 || r.chipPh.some((x) => x[1][0] !== 28 || x[1][1] !== 28)) throw new Error(where + ' "Usually buys" placeholders: ' + JSON.stringify(r.chipPh));
    };
    await page.click('#nav [data-tab=customers]'); await page.click(`#v-customers [data-open="${karim}"]`);
    await check('#detail-customers', 'Customers tab');
    await page.screenshot({ path: path.join(OUT, 'pp-customer.png'), fullPage: true });
    ok('after a cold start (locked, then PIN): photos show in History and "Usually buys" on the Customers tab');
    await page.click('#v-customers .backbtn').catch(() => {});
    await page.click('#nav [data-tab=counter]'); await page.evaluate((id) => window.__fl.showCustomer(id), karim);
    await check('#detail-counter', 'Counter tab');
    ok('the same on the Counter tab');
    ok('no photo, or a typed item that is not a product: a 28 px square with the first letter; the chip photo is a 28 px square');

    // ---- New sale search list
    await page.click('#detail-counter [data-act=sale]'); await page.waitForSelector('#scan');
    await page.fill('#scan', 's'); await page.waitForSelector('#scanSug .psug-row');
    const sg = await page.evaluate(() => [...document.querySelectorAll('#scanSug .psug-row[data-id]')].map((r) => { const ph = r.querySelector('.pph'), im = r.querySelector('img[data-pphoto]'); const e = ph || im; const b = e.getBoundingClientRect(); return [r.querySelector('.psug-name').textContent.trim().slice(0, 6), ph ? ph.textContent : 'img', Math.round(b.width), Math.round(b.height)]; }));
    if (!sg.some((x) => /Soap/.test(x[0]) && x[1] === 'S' && x[2] === 40 && x[3] === 40) || !sg.some((x) => /Chips/.test(x[0]) && x[1] === 'img' && x[2] === 40)) throw new Error('New sale search list: ' + JSON.stringify(sg));
    await sleep(500); await page.screenshot({ path: path.join(OUT, 'pp-search.png') });
    await page.click('#dlg [data-close]'); await sleep(300);
    ok('New sale search list: the photo, or the first-letter square at the same size');

    // ---- Bangla + dark
    await page.evaluate(() => window.fl.call('local.set', { lang: 'bn', theme: 'dark' })); await sleep(600);
    await page.click('#nav [data-tab=customers]'); await page.evaluate((id) => window.__fl.showCustomer(id), karim); await sleep(600);
    await check('#detail-customers', 'Bangla dark');
    const off = await page.evaluate(() => [...document.querySelectorAll('#detail-customers .hitem, #detail-customers .chips button')].filter((e) => e.offsetParent && e.getBoundingClientRect().right > innerWidth + 1).length);
    if (off) throw new Error('Bangla: ' + off + ' items run off the screen');
    await page.screenshot({ path: path.join(OUT, 'pp-customer-bn.png'), fullPage: true });
    ok('Bangla + dark at 390 px: the same, nothing off the screen');

    if (errs.length) throw new Error('page errors: ' + errs.join(' | '));
    console.log('\nPRODUCT PHOTOS TEST PASSED');
  } catch (e) {
    console.error('\nPRODUCT PHOTOS TEST FAILED:', e.message);
    await page.screenshot({ path: path.join(OUT, 'pp-fail.png') }).catch(() => {});
    process.exitCode = 1;
  } finally { await browser.close(); }
})();
