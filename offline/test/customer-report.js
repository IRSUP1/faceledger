#!/usr/bin/env node
/* Customer profile > Report: totals, charts, visits and items for a customer with six months of
 * history (sales, payments and camera visits written at past dates). Portrait, landscape, Bangla.
 *   xvfb-run -a node test/customer-report.js
 */
'use strict';
const { chromium } = require('../../desktop/node_modules/playwright-core');
const fs = require('fs'); const os = require('os'); const path = require('path');
const { personalise } = require('./personalise');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'fl-cr-'));
const OUT = path.join(__dirname, 'out'); fs.mkdirSync(OUT, { recursive: true });
const APP = path.join(TMP, 'FaceLedger.htm');
personalise(path.join(__dirname, '..', 'dist', 'FaceLedger-template.htm'), APP, { trialDays: 400, name: 'Rafiq Tech' });
const ok = (m) => console.log('  ✓ ' + m);

(async () => {
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const ctx = await browser.newContext({ viewport: { width: 390, height: 800 }, isMobile: true, hasTouch: true,
    userAgent: 'Mozilla/5.0 (Linux; Android 13; SM-A145F) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36' });
  await ctx.addInitScript(() => { const real = Date.now.bind(Date); window.__realNow = real; Date.now = () => real() - 171 * 86400000; });
  const page = await ctx.newPage();
  const errs = []; page.on('pageerror', (e) => errs.push(e.message));
  try {
    await page.goto('file://' + APP);
    await page.waitForSelector('#setupForm', { timeout: 60000 });
    const seedErr = await page.evaluate(async () => { try {
      await window.fl.call('local.set', { lang: 'en' });
      await window.fl.call('auth.setupOwner', { name: 'Owner', pin: '1234' });
      // history at past dates: the clock started 171 days ago (see the init script) and only moves forward,
      // as the licence's clock check requires
      const DAY = 86400000, base = window.__realNow();
      const at = (daysAgo, hour) => { const d = new Date(base - daysAgo * DAY); d.setHours(hour, 15, 0, 0); Date.now = () => d.getTime(); };
      at(170, 10);
      const id = (await window.fl.call('svc.createCustomer', { name: 'Karim Mia', phone: '01711000001' })).id;
      const items = (d, q) => [{ name: 'Miniket Rice 5kg', qty: q, price: 38000 }, { name: 'Soybean Oil 1L', qty: 1, price: 19000 }, ...(d % 2 ? [{ name: 'Lux Soap', qty: 2, price: 6000 }] : [])];
      const ev = [];
      for (const [d, h, q, paid] of [[165, 11, 2, 60000], [140, 18, 1, 20000], [118, 10, 3, 0], [95, 19, 1, 38000], [70, 11, 2, 0], [41, 18, 2, 30000], [20, 10, 1, 0]]) ev.push({ d, h, sale: { q, paid } });
      ev.push({ d: 60, h: 17, pay: 50000 });
      for (const [d, h] of [[150, 9], [128, 20], [101, 10], [88, 18], [63, 19], [33, 9], [12, 18], [9, 19], [5, 10], [2, 18]]) ev.push({ d, h });
      ev.sort((x, y) => y.d - x.d);
      for (const e of ev) {
        at(e.d, e.h);
        if (e.pay) { await window.fl.call('svc.createPayment', { customerId: id, amount: e.pay }); continue; }
        await window.fl.call('svc.recordVisit', { id, camera: e.sale ? 'Counter' : 'Door camera', gapMinutes: 10 });
        if (e.sale) await window.fl.call('svc.createSale', { customerId: id, items: items(e.d, e.sale.q), paid: e.sale.paid });
      }
      Date.now = window.__realNow;
      window.__id = id; return null;
    } catch (e) { return String(e && e.message || JSON.stringify(e)); } });
    if (seedErr) throw new Error('seeding: ' + seedErr);
    await page.waitForSelector('#camGrid', { timeout: 30000 });
    await page.click('#nav [data-tab=customers]');
    await page.waitForSelector('#custList .row'); await page.click('#custList .row');
    await page.waitForSelector('#detail-customers [data-view=report]');
    await page.click('#detail-customers [data-view=report]');
    await page.waitForSelector('#detail-customers .crcards');
    const r = await page.evaluate(() => {
      const root = document.querySelector('#detail-customers');
      const tiles = [...root.querySelectorAll('.crcards .stat')].map((s) => s.innerText.replace(/\s+/g, ' '));
      const bars = root.querySelectorAll('.bars').length;
      const tall = [...root.querySelectorAll('.bar')].filter((b) => b.getBoundingClientRect().height > 4).length;
      const items = [...root.querySelectorAll('.critems tbody tr')].map((tr) => tr.innerText.replace(/\s+/g, ' '));
      const visits = root.querySelectorAll('.crlist > div').length;
      return { tiles, bars, tall, items, visits, sideways: document.documentElement.scrollWidth > innerWidth + 1, seen: (root.querySelector('.seen-line') || {}).innerText };
    });
    // 7 sales: rice 12 bags, oil 7, soap 6 (3 sales x 2) = 4,560 + 1,330 + 360 = 6,250; paid 1,480 + 500
    if (!r.tiles[0].includes('6,250')) throw new Error('total bought wrong: ' + r.tiles[0]);
    if (!r.tiles[1].includes('1,980')) throw new Error('total paid wrong: ' + r.tiles[1]);
    if (!r.tiles[2].includes('4,270')) throw new Error('due wrong: ' + r.tiles[2]);
    if (!r.tiles[3].startsWith('18')) throw new Error('visits wrong: ' + r.tiles[3]);
    if (r.bars !== 3 || r.tall < 12) throw new Error('charts missing: ' + JSON.stringify(r));
    if (!/Miniket Rice 5kg 12 7 4,560/.test(r.items[0])) throw new Error('items wrong: ' + r.items[0]);
    if (r.visits !== 12) throw new Error('visit list wrong: ' + r.visits);
    if (r.sideways) throw new Error('report scrolls sideways');
    ok('totals: bought ৳6,250, paid ৳1,980, due ৳4,270, 18 visits; 3 charts; items; latest visits');
    await page.screenshot({ path: path.join(OUT, 'cr-portrait.png'), fullPage: false });
    await page.evaluate(() => { document.querySelector('#v-customers').scrollTop = 520; });
    await page.screenshot({ path: path.join(OUT, 'cr-portrait-2.png') });
    await page.evaluate(() => { document.querySelector('#v-customers').scrollTop = 1150; });
    await page.screenshot({ path: path.join(OUT, 'cr-portrait-3.png') });

    await page.setViewportSize({ width: 800, height: 390 }); await page.waitForTimeout(300);
    if (await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)) throw new Error('landscape scrolls sideways');
    await page.screenshot({ path: path.join(OUT, 'cr-landscape.png') });
    await page.setViewportSize({ width: 390, height: 800 });
    await page.evaluate(async () => { await window.fl.call('local.set', { lang: 'bn' }); await window.fl.call('local.set', { theme: 'dark' }); });
    await page.waitForFunction(() => /কাউন্টার|গ্রাহক/.test(document.querySelector('#nav')?.textContent || ''), null, { timeout: 10000 });
    await page.click('#nav [data-tab=customers]');
    if (!(await page.locator('#detail-customers [data-view=report]').isVisible().catch(() => false))) { await page.waitForSelector('#custList .row'); await page.click('#custList .row'); }
    await page.click('#detail-customers [data-view=report]');
    await page.waitForSelector('#detail-customers .crcards');
    await page.evaluate(() => { document.querySelector('#v-customers').scrollTop = 0; });
    await page.screenshot({ path: path.join(OUT, 'cr-bn-dark.png') });
    ok('landscape, Bangla and dark mode fit');
    // visit history: show all, delete one, delete this customer's, then the whole shop's
    await page.evaluate(async () => { await window.fl.call('local.set', { lang: 'en', theme: 'light' }); });
    await page.click('#nav [data-tab=customers]');
    if (!(await page.locator('#detail-customers [data-view=report]').isVisible().catch(() => false))) { await page.waitForSelector('#custList .row'); await page.click('#custList .row'); }
    await page.click('#detail-customers [data-view=report]');
    await page.waitForSelector('#detail-customers [data-act=allvisits]');
    await page.click('#detail-customers [data-act=allvisits]');
    await page.waitForFunction(() => document.querySelectorAll('#detail-customers .crlist > div').length === 18);
    page.once('dialog', (d) => d.accept());
    await page.locator('#detail-customers [data-act=delvisit]').first().click();
    await page.waitForFunction(() => document.querySelectorAll('#detail-customers .crlist > div').length === 17, null, { timeout: 10000 });
    await page.screenshot({ path: path.join(OUT, 'cr-visits-all.png') });
    ok('all 18 visits listed; one deleted -> 17');
    page.once('dialog', (d) => d.accept());
    await page.click('#detail-customers [data-act=delvisits]');
    await page.waitForSelector('#detail-customers >> text=has not seen this customer yet', { timeout: 10000 });
    if (!(await page.textContent('#detail-customers .crcards')).includes('6,250')) throw new Error('purchases must stay after deleting visits');
    ok("customer's visit history deleted; purchases and account kept");
    await page.evaluate(() => window.fl.call('svc.recordVisit', { id: window.__id, camera: 'Counter', gapMinutes: 2 }));
    await page.click('#nav [data-tab=settings]'); await page.click('[data-st=privacy]');
    await page.waitForSelector('#delAllVisits');
    await page.waitForFunction(() => /^1 visits recorded/.test(document.querySelector('#visitCountTx').textContent), null, { timeout: 10000 });
    page.once('dialog', (d) => d.accept());
    await page.click('#delAllVisits');
    for (let i = 0; i < 20 && (await page.evaluate(() => window.fl.call('svc.visitCount'))) !== 0; i++) await page.waitForTimeout(300);
    if ((await page.evaluate(() => window.fl.call('svc.visitCount'))) !== 0) throw new Error('shop-wide delete failed: ' + (await page.evaluate(() => [window.fl.call ? 'ok' : '', document.querySelector('#toasts') ? document.querySelector('#toasts').innerText : ''].join('|'))) + ' count=' + (await page.evaluate(() => window.fl.call('svc.visitCount'))));
    await page.screenshot({ path: path.join(OUT, 'cr-privacy-visits.png') });
    ok('Settings > Privacy: all visit history deleted');
    await page.click('#nav [data-tab=customers]');
    if (!(await page.locator('#detail-customers [data-view=account]').isVisible().catch(() => false))) { await page.waitForSelector('#custList .row'); await page.click('#custList .row'); }
    // back to Account
    await page.click('#detail-customers [data-view=account]');
    await page.waitForSelector('#detail-customers table.hist');
    ok('Account tab shows the history again');
    if (errs.length) throw new Error('page errors: ' + errs.join(' | '));
    console.log('\nCUSTOMER REPORT TEST PASSED');
  } catch (e) {
    await page.screenshot({ path: path.join(OUT, 'cr-fail.png') }).catch(() => {});
    console.error('FAILED:', e.message, errs);
    process.exitCode = 1;
  } finally { await browser.close(); }
})();
