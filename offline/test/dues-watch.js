#!/usr/bin/env node
/* Watching dues (phone app, fake native plugins):
 *  - walked past (short, door camera) vs came in (long, or a counter camera, or bought / paid)
 *  - the "Walked past, not paying" list, with a one-tap reminder that opens WhatsApp and is remembered
 *  - promise to pay: set, shown, missed -> an urgent alert when they walk past; paid in full -> kept
 *  - the day's summary (and its notification at the chosen time)
 *  - "Not this person?": the wrong visit is taken back, the right customer gets it, accuracy is counted
 *   xvfb-run -a node test/dues-watch.js
 */
'use strict';
const { chromium } = require('../../desktop/node_modules/playwright-core');
const fs = require('fs'); const os = require('os'); const path = require('path');
const { personalise } = require('./personalise');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'fl-dues-'));
const OUT = path.join(__dirname, 'out'); fs.mkdirSync(OUT, { recursive: true });
const APP = path.join(TMP, 'FaceLedger.htm');
personalise(path.join(__dirname, '..', 'dist', 'FaceLedger-template.htm'), APP, { trialDays: 7, name: 'Rafiq Tech' });
const ok = (m) => console.log('  ✓ ' + m);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const FAKE = () => {
  window.__native = { calls: [] };
  // the test moves the clock forward (the service runs in the page)
  const realNow = Date.now.bind(Date); window.__shift = new Date().getHours() >= 21 ? -4 * 3600000 : 0; /* late evening: start earlier, so the pretend clock never crosses midnight while the real one has not */ Date.now = () => realNow() + window.__shift;
  window.__listeners = {};
  window.__update = { canInstall: true, build: 60 }; // the test tweaks these
  // the app now really reaches GitHub (CSP allows it): stop the boot auto-check opening a dialog mid-test
  try { localStorage.setItem('fl.updateCheck', String(Date.now())); } catch (e) {}
  window.Capacitor = {
    isNativePlatform: () => true, Plugins: { FLCamera: {}, FLDevice: {} },
    addListener(plugin, event, cb) { const k = plugin + ':' + event; (window.__listeners[k] = window.__listeners[k] || []).push(cb); return { remove() {} }; },
    nativePromise(plugin, method, o) {
      window.__native.calls.push({ plugin, method, o: JSON.parse(JSON.stringify(o || {})) });
      if (method === 'status') return Promise.resolve({ notifications: true, battery: true, reopen: true, running: true, sdk: 34 });
      if (method === 'recordState') return Promise.resolve({ list: [] });
      if (method === 'recordings') return Promise.resolve({ list: [], used: 0, free: 1e10 });
      if (method === 'appBuild') return Promise.resolve({ build: window.__update.build, versionName: '1.2.0 · b060', canInstall: window.__update.canInstall });
      if (method === 'openInstallSettings') { window.__update.canInstall = true; return Promise.resolve({}); }
      if (method === 'installUpdate') {
        if (!window.__update.canInstall) return Promise.reject(new Error('need_permission'));
        const fire = (d) => (window.__listeners['FLDevice:update'] || []).forEach((cb) => cb(d));
        let pct = 0;
        const iv = setInterval(() => { pct += 50; if (pct <= 100) fire({ state: 'downloading', pct }); }, 40);
        setTimeout(() => { clearInterval(iv); fire({ state: 'installing', pct: 100 }); fire({ state: 'confirm' }); window.__update.installedUrl = o.url; }, 180);
        return Promise.resolve({});
      }
      return Promise.resolve({});
    },
  };
};

(async () => {
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const ctx = await browser.newContext({ viewport: { width: 390, height: 800 }, isMobile: true, hasTouch: true });
  await ctx.addInitScript(FAKE);
  const page = await ctx.newPage();
  const errs = []; page.on('pageerror', (e) => errs.push(e.message));
  const calls = (m) => page.evaluate((m) => window.__native.calls.filter((c) => c.method === m).map((c) => c.o), m);
  const svc = (name, args) => page.evaluate(([n, a]) => window.fl.call('svc.' + n, a), [name, args]);
  const seen = (id, cam) => page.evaluate(([id, cam]) => window.__fl.recognized(id, cam), [id, cam]);
  const DOOR = { id: 'door', name: 'Door', kind: 'stream', role: 'door' }, COUNTER = { id: 'phone', name: 'Counter', kind: 'webcam' };
  try {
    await page.goto('file://' + APP);
    await page.waitForSelector('#setupForm', { timeout: 60000 });
    await page.evaluate(async () => { await window.fl.call('local.set', { lang: 'en' }); await window.fl.call('auth.setupOwner', { name: 'Owner', pin: '1234' }); });
    await page.waitForSelector('#camGrid', { timeout: 30000 });
    await page.evaluate(() => window.fl.call('local.set', { background: { watch: false, notify: 'all' }, cameras: [] }));
    const code = (k) => Array.from({ length: 128 }, (_, i) => Math.sin(i * k) * 0.04);
    const karim = (await svc('createCustomer', { name: 'Karim', phone: '01711223344', openingDue: 50000, descriptors: [code(1)], consent: true, photo: '' })).id;
    const rahim = (await svc('createCustomer', { name: 'Rahim', phone: '01811223344', openingDue: 20000, descriptors: [code(2)], consent: true, photo: '' })).id;
    const later = (min) => page.evaluate((m) => { window.__shift += m * 60000; window.__fl.S.lastVisitCall.clear(); }, min);
    await page.waitForFunction(([a, b]) => window.__fl.S.byId.has(a) && window.__fl.S.byId.has(b), [karim, rahim]);
    await later(60); // (sightings in the same half hour as the last dealing do not count)

    // 1. Karim walks past the door three times (a moment each); Rahim is seen at the counter
    for (let i = 0; i < 3; i++) { await seen(karim, DOOR); await sleep(200); await later(5); }
    let k = await svc('getCustomer', { id: karim });
    if (k.visitLog.filter((v) => v.kind === 'pass').length !== 3) throw new Error('a short door sighting should be a pass: ' + JSON.stringify(k.visitLog));
    await seen(rahim, COUNTER); await sleep(400);
    const r = await svc('getCustomer', { id: rahim });
    if (r.visitLog[0].kind !== 'came') throw new Error('a counter camera sighting should be "came in": ' + JSON.stringify(r.visitLog[0]));
    ok('door camera, a moment in view: walked past; counter camera: came in');

    // 2. the "Walked past, not paying" list with a one-tap WhatsApp reminder
    await page.evaluate(() => window.__fl.S.lastVisitCall.clear());
    await page.click('#nav [data-tab=customers]');
    await page.waitForSelector('#sort');
    await page.selectOption('#sort', 'avoid');
    await sleep(300);
    const listTxt = await page.textContent('#custList');
    if (!/Karim/.test(listTxt) || /Rahim/.test(listTxt) || !/walk(ed|ing) past/.test(listTxt)) throw new Error('avoiding list: ' + listTxt);
    await page.click(`[data-remind1="${karim}"]`);
    await page.waitForSelector('#waGo');
    await sleep(800);
    await page.click('#waGo');
    await sleep(800);
    const opened = (await calls('openUrl')).pop();
    if (!opened || !/^https:\/\/wa\.me\/8801711223344\?text=/.test(opened.url)) throw new Error('WhatsApp not opened through the phone: ' + JSON.stringify(opened));
    const cust = (await svc('listCustomers')).find((c) => c.id === karim);
    if (!cust.reminded_at) throw new Error('reminder not remembered');
    await page.keyboard.press('Escape'); await sleep(300);
    ok('"Walked past, not paying" lists Karim; 💬 opens WhatsApp with the due message and remembers the reminder');

    // 3. promise to pay, set from the customer card
    await page.evaluate((id) => window.__fl.showCustomer(id), karim);
    await page.waitForSelector('#detail-customers [data-act=promise]');
    await page.click('#detail-customers [data-act=promise]');
    await page.waitForSelector('[data-days="3"]');
    await page.click('[data-days="3"]');
    await page.fill('input[name=amount]', '300');
    await page.click('#dlgForm .dlg-foot button.primary');
    await page.waitForSelector('.promise-line >> visible=true');
    const pl = await page.textContent('.promise-line >> visible=true');
    if (!/promised ৳\s?300/.test(pl)) throw new Error('promise line: ' + pl);
    ok(`promise shown on the card ("${pl.trim().replace(/\s+/g, ' ').replace(' ✕', '')}")`);
    // the date passes (pretend: move the promise into the past); Karim walks past -> urgent alert
    await page.evaluate((id) => { const d = new Date(Date.now()); d.setHours(0, 0, 0, 0); return window.fl.call('svc.setPromise', { id, at: d.getTime() - 1000, amount: 30000 }); }, karim);
    await page.evaluate(() => { Object.defineProperty(document, 'hidden', { value: true, configurable: true }); });
    // a new visit: forget the open one
    await later(5);
    await seen(karim, DOOR); await sleep(600);
    await page.evaluate(() => { Object.defineProperty(document, 'hidden', { value: false, configurable: true }); });
    const note = (await calls('notify')).filter((n) => n.customerId === karim).pop();
    if (!note || !note.urgent || !/promise/.test(note.body)) throw new Error('missed promise alert: ' + JSON.stringify(note));
    ok(`missed promise + walks past: urgent alert ("${note.body}")`);

    // 4. the day's summary
    await page.click('#nav [data-tab=customers]');
    await page.click('#todayBtn');
    await page.waitForSelector('#sumOther');
    const sum = await page.textContent('#dlgForm');
    if (!/Karim/.test(sum) || !/Promises missed/.test(sum)) throw new Error('summary: ' + sum);
    await page.keyboard.press('Escape'); await sleep(300);
    // the notification at the chosen time (set it to now)
    const hm = await page.evaluate(() => { const d = new Date(Date.now() - 60000); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; });
    await page.evaluate(async (hm) => { const l = await window.fl.call('local.get'); await window.fl.call('local.set', { recognition: { ...l.recognition, summaryAt: hm } }); localStorage.removeItem('fl.summaryDay'); }, hm);
    await page.waitForFunction(() => window.__native.calls.some((c) => c.method === 'notify' && /walked past today/.test(c.o.body || '')), null, { timeout: 70000 });
    ok("today's summary lists who owes money and walked past, and missed promises; its notification comes at the chosen time");

    // 5. paid in full -> the promise is kept and cleared; the visit becomes "came in"
    await svc('createPayment', { customerId: karim, amount: 30000 });
    k = await svc('getCustomer', { id: karim });
    if (k.promise) throw new Error('promise not kept after paying: ' + JSON.stringify(k.promise));
    if (k.visitLog[0].kind !== 'came') throw new Error('paying should make the visit "came in"');
    ok('paid in full: the promise is kept and cleared; the visit counts as came in');

    // 6. "Not this person?": the camera opened Karim, but it was Rahim
    await svc('deleteVisits', { customerId: karim });
    await later(5);
    await page.click('#nav [data-tab=counter]');
    const rv0 = (await svc('getCustomer', { id: rahim })).visits;
    await seen(karim, DOOR); await sleep(800);
    await page.waitForSelector('[data-act=notme] >> visible=true', { timeout: 10000 });
    await page.click('[data-act=notme] >> visible=true');
    await page.waitForSelector(`[data-right="${rahim}"]`);
    await page.click(`[data-right="${rahim}"]`);
    await sleep(1000);
    k = await svc('getCustomer', { id: karim });
    const rv1 = (await svc('getCustomer', { id: rahim })).visits;
    if (k.visits !== 0 || rv1 !== rv0 + 1) throw new Error('correction: ' + JSON.stringify({ karim: k.visits, rahim: [rv0, rv1] }));
    const acc = await page.evaluate(() => JSON.parse(localStorage.getItem('fl.accuracy') || '{}'));
    const day = Object.values(acc)[0] || {};
    if (!(day.corr === 1 && day.rec >= 2)) throw new Error('accuracy counts: ' + JSON.stringify(acc));
    await page.click('#nav [data-tab=settings]'); await page.click('[data-st=recognition]');
    await page.waitForSelector('.acc-box');
    const accTxt = await page.textContent('.acc-box');
    if (!/1 corrected/.test(accTxt)) throw new Error('accuracy in settings: ' + accTxt);
    ok(`"Not this person?" moves the visit to Rahim; settings show "${accTxt.split('Last')[1].trim().split('Last')[0]}"`);

    // 7. texts in Bangla exist for everything new
    const miss = await page.evaluate(() => { const I = window.I18N, keys = ['passed_n', 'promise_set', 'not_this_person', 'today_summary', 'acc_line', 'cam_role', 'rec_pass_sec', 'notif_summary']; I.setLang('bn'); const r = keys.filter((k) => !I.t(k) || I.t(k) === k || /[a-z]{4}/.test(I.t(k).replace(/\{[a-z]+\}|WhatsApp|SMS/g, ''))); I.setLang('en'); return r; });
    if (miss.length) throw new Error('missing Bangla: ' + miss.join(', '));
    ok('Bangla texts present');
    // 8. product photo: take a photo or pick from the gallery
    await page.click('#nav [data-tab=settings]'); await page.click('[data-st=products]');
    await page.waitForSelector('#addProd'); await page.click('#addProd');
    await page.waitForSelector('#ppGalIn', { state: 'attached' });
    const inputs = await page.evaluate(() => ({ cam: document.getElementById('ppCamIn').getAttribute('capture'), camAccept: document.getElementById('ppCamIn').accept, gal: document.getElementById('ppGalIn').hasAttribute('capture'), buttons: [document.getElementById('ppCam').textContent, document.getElementById('ppGal').textContent] }));
    if (inputs.cam !== 'environment' || inputs.gal || inputs.camAccept !== 'image/*') throw new Error('photo inputs: ' + JSON.stringify(inputs));
    // a 1200x900 picture, as from the gallery
    const big = await page.evaluate(async () => { const c = document.createElement('canvas'); c.width = 1200; c.height = 900; const x = c.getContext('2d'); x.fillStyle = '#c33'; x.fillRect(0, 0, 1200, 900); x.fillStyle = '#fff'; x.font = '200px sans-serif'; x.fillText('RICE', 300, 500); return c.toDataURL('image/jpeg', 0.9).split(',')[1]; });
    await page.setInputFiles('#ppGalIn', { name: 'rice.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(big, 'base64') });
    await page.waitForSelector('#ppBox img');
    await page.fill('dialog[open] input[name=name]', 'Miniket Rice');
    await page.fill('dialog[open] input[name=price]', '75');
    if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
    await page.click('#dlgForm .dlg-foot button.primary');
    await page.waitForSelector('.prodtbl img.pimg[src^="data:image/jpeg"]', { timeout: 10000 });
    const prod = (await svc('listProducts', {})).find((x) => x.name === 'Miniket Rice');
    const ph = (await svc('productPhotos', { ids: [prod.id] }))[prod.id];
    const dim = await page.evaluate((src) => new Promise((ok) => { const i = new Image(); i.onload = () => ok([i.width, i.height]); i.src = src; }), ph.photo);
    if (!prod.pv || dim[0] !== 640 || dim[1] !== 480 || ph.photo.length > 200000) throw new Error('saved product photo: ' + JSON.stringify({ pv: prod.pv, dim, len: ph.photo.length }));
    // tap the picture in the product list: shown big; tap again: closed
    await page.click('.prodtbl img.pimg');
    await page.waitForSelector('#zoomDlg[open] img');
    const zw = await page.evaluate(() => document.querySelector('#zoomDlg img').getBoundingClientRect().width);
    if (zw < 300) throw new Error('enlarged picture only ' + zw + ' px wide');
    if (process.env.SHOT2) await page.screenshot({ path: process.env.SHOT2 });
    await page.click('#zoomDlg'); await sleep(300);
    if (await page.evaluate(() => document.getElementById('zoomDlg').open)) throw new Error('enlarged picture did not close');
    // sold to Karim: the picture shows in his buying history and "usually buys"; a tap there enlarges it too
    await svc('createSale', { customerId: karim, items: [{ name: 'Miniket Rice', qty: 2, price: 7500, product_id: prod.id }], paid: 0 });
    await page.evaluate(async () => { window.__fl.S.catalog = await window.fl.call('svc.listProducts'); });
    await page.click('#nav [data-tab=customers]');
    await page.evaluate((id) => window.__fl.showCustomer(id), karim);
    await page.waitForSelector('#detail-customers table.hist img.pimg[src^="data:image/jpeg"]', { timeout: 10000 });
    await page.waitForSelector('#detail-customers .chips img.pimg[src^="data:image/jpeg"]', { timeout: 10000 });
    if (process.env.SHOT3) await page.screenshot({ path: process.env.SHOT3, fullPage: true });
    await page.click('#detail-customers .chips img.pimg');
    await page.waitForSelector('#zoomDlg[open] img');
    if (await page.evaluate(() => !!document.querySelector('#dlg[open]'))) throw new Error('tapping the picture in usually-buys opened the sale dialog');
    await page.click('#zoomDlg'); await sleep(300);
    await page.click('#nav [data-tab=settings]'); await page.click('[data-st=products]');
    await page.waitForSelector(`[data-edit="${prod.id}"]`);
    // edit: the photo is shown; remove it
    await page.click(`[data-edit="${prod.id}"]`);
    await page.waitForSelector('#ppBox img');
    await page.click('#ppDel');
    await page.click('#dlgForm .dlg-foot button.primary');
    await sleep(800);
    if ((await svc('listProducts', {})).find((x) => x.id === prod.id).pv) throw new Error('photo not removed');
    ok(`product photo: "${inputs.buttons.join('" / "').replace(/\s+/g, ' ')}" buttons; a gallery picture is saved at (${dim.join('×')}, ${Math.round(ph.photo.length / 1024)} KB), shown in the product list, the buying history and usually-buys; a tap shows it big; it can be removed`);
    // 9. new sale: products appear as you type any part of the name, with their pictures; one tap adds
    await svc('saveProduct', { id: prod.id, name: 'Miniket Rice', price: 7500, photo: ph.photo });
    for (const [name, price] of [['chips', 2000], ['cips', 30000], ['alu', 1000], ['Potato chips big', 5000]]) await svc('saveProduct', { name, price });
    // stock never limits a sale: a product at 0 (and one already below 0) can still be sold, through the sale box
    {
      const zp = await svc('saveProduct', { name: 'Zero stock soap', price: 4000 });
      await svc('adjustStock', { productId: zp.id, qty: 0, note: 'count' });
      const kz = (await svc('listCustomers')).find((c) => c.name === 'Karim') || (await svc('listCustomers'))[0];
      await svc('createSale', { customerId: kz.id, items: [{ product_id: zp.id, name: 'Zero stock soap', qty: 3, price: 4000 }], paid: 12000 });
      await svc('createSale', { customerId: kz.id, items: [{ product_id: zp.id, name: 'Zero stock soap', qty: 2, price: 4000 }], paid: 8000 });
      const lv = (await svc('stockLevels'))[zp.id];
      if (lv !== -5) throw new Error('selling at zero stock: level is ' + lv + ', expected -5');
      ok('a product with 0 stock (and below 0) can still be sold; the count goes negative');
      // profit counts only lines whose cost is known (a line with no cost is not pure profit)
      const day0 = new Date(); day0.setHours(0, 0, 0, 0);
      const range = { from: day0.getTime() - 86400000, to: day0.getTime() + 2 * 86400000 };
      const before = (await svc('report', range)).totals;
      const cp = await svc('saveProduct', { name: 'Costed biscuit', price: 2000, cost: 1500 });
      await svc('createSale', { customerId: kz.id, items: [{ product_id: cp.id, name: 'Costed biscuit', qty: 2, price: 2000 }, { name: 'Loose rice no cost', qty: 1, price: 100000 }], paid: 104000 });
      const after = (await svc('report', range)).totals;
      if (after.profit - before.profit !== 1000) throw new Error('profit should rise by 10.00 (2 × (20 − 15)), rose by ' + (after.profit - before.profit) / 100);
      if (after.uncostedRevenue - before.uncostedRevenue !== 100000) throw new Error('uncosted revenue should rise by 1000.00, rose by ' + (after.uncostedRevenue - before.uncostedRevenue) / 100);
      ok('profit counts only items with a cost price');
    }
    await page.evaluate(async () => { window.__fl.S.catalog = await window.fl.call('svc.listProducts'); });
    await page.click('#nav [data-tab=customers]');
    await page.evaluate((id) => window.__fl.showCustomer(id), rahim);
    await page.click('#detail-customers [data-act=sale]');
    await page.waitForSelector('#scan');
    // dark mode: the Scan button keeps its accent background, so its dark label shows
    if (await page.$('#scanCam')) {
      await page.evaluate(() => { document.documentElement.dataset.themeWas = document.documentElement.dataset.theme || ''; document.documentElement.dataset.theme = 'dark'; });
      const sc = await page.evaluate(() => { const cs = getComputedStyle(document.getElementById('scanCam')); return [cs.backgroundColor, cs.color]; });
      await page.evaluate(() => { document.documentElement.dataset.theme = document.documentElement.dataset.themeWas; });
      if (sc[0] === sc[1] || !/rgb\((\d+), (\d+), (\d+)\)/.test(sc[0]) || (() => { const m = /rgb\((\d+), (\d+), (\d+)\)/.exec(sc[0]); return +m[1] + +m[2] + +m[3] < 250; })()) throw new Error('dark mode Scan button is unreadable: ' + sc.join(' on '));
      ok('dark mode: the Scan button label is readable');
    }
    const typed = async (sel, text) => { await page.fill(sel, ''); await page.type(sel, text, { delay: 30 }); await sleep(250); };
    const names = (root) => page.$$eval(root + ' .psug-row:not(.psug-new) .psug-name > span', (els) => els.map((e) => e.textContent));
    // with the "Products" catalogue open, typing must still list the matching products (it used to say "No products yet")
    await page.click('#qsToggle');
    await page.waitForSelector('#qsGrid:not(.hidden) .qsp');
    await typed('#scan', 'chi');
    if (!(await names('#scanSug')).includes('chips')) throw new Error('typing with the catalogue open should list matching products');
    if (await page.evaluate(() => /No products yet/.test(document.querySelector('#dlg').innerText))) throw new Error('"No products yet" shown while products exist');
    await typed('#scan', 'zzzq');
    if (!(await page.evaluate(() => /No product matches/.test(document.getElementById('scanSug').innerText) && !!document.querySelector('#scanSug .psug-new')))) throw new Error('no match should say so and offer to add the text as an item');
    await page.fill('#scan', ''); await sleep(250);
    if (!(await page.$('#qsGrid:not(.hidden) .qsp'))) throw new Error('clearing the box should bring the open catalogue back');
    await page.click('#qsToggle');
    // a product added elsewhere after the list was read is still found (the list is read again when the sale opens)
    ok('typing lists matching products even with the catalogue open; no match says so and offers to add it');
    await typed('#scan', 'chi');
    let got = await names('#scanSug');
    if (got[0] !== 'chips' || !got.includes('Potato chips big') || got.includes('alu')) throw new Error('"chi" should list chips first, then Potato chips big: ' + JSON.stringify(got));
    await typed('#scan', 'ips');
    got = await names('#scanSug');
    if (!['chips', 'cips', 'Potato chips big'].every((n) => got.includes(n))) throw new Error('"ips" (middle of the name) should list all three: ' + JSON.stringify(got));
    await typed('#scan', 'chps');
    got = await names('#scanSug');
    if (!got.includes('chips')) throw new Error('"chps" (a letter missing) should still find chips: ' + JSON.stringify(got));
    await typed('#scan', 'big pot');
    got = await names('#scanSug');
    if (got[0] !== 'Potato chips big') throw new Error('"big pot" (words in any order): ' + JSON.stringify(got));
    await typed('#scan', 'ric');
    await page.waitForSelector('#scanSug .psug-row img.pimg[src^="data:image/jpeg"]', { timeout: 8000 });
    if (process.env.SHOT4) await page.screenshot({ path: process.env.SHOT4 });
    await page.click('#scanSug .psug-row');
    await sleep(300);
    let bill = await page.$$eval('#rows .it', (rows) => rows.map((r) => [r.querySelector('.nm').value, r.querySelector('.qt').value, r.querySelector('.pr').value, r.dataset.pid]));
    if (!(bill.length === 1 && bill[0][0] === 'Miniket Rice' && bill[0][2] === '75' && bill[0][3] === prod.id)) throw new Error('tap on a suggestion should add the product: ' + JSON.stringify(bill));
    if (await page.evaluate(() => !document.getElementById('scanSug').classList.contains('hidden') || document.getElementById('scan').value)) throw new Error('the list should close and the box clear after a tap');
    // Enter takes the first match
    await typed('#scan', 'al'); await page.keyboard.press('Enter'); await sleep(300);
    // typing in an item line works the same way
    await page.click('#addRow');
    await typed('#rows .it:last-child .nm', 'cip');
    await page.waitForSelector('#rows .psug .psug-row');
    await page.click('#rows .psug .psug-row');
    await sleep(300);
    bill = await page.$$eval('#rows .it', (rows) => rows.map((r) => [r.querySelector('.nm').value, r.querySelector('.pr').value]));
    if (JSON.stringify(bill) !== JSON.stringify([['Miniket Rice', '75'], ['alu', '10'], ['cips', '300']])) throw new Error('bill after search: ' + JSON.stringify(bill));
    // nothing matches: say so, and offer to add it as an item
    await typed('#scan', 'zzzz');
    const none = await page.textContent('#scanSug');
    if (!/No product matches/.test(none) || !/Add .zzzz. as an item/.test(none)) throw new Error('no-match text: ' + none);
    await page.fill('#scan', '');
    await page.click('#dlgForm .dlg-foot button.primary'); await sleep(800);
    const sold = (await svc('getCustomer', { id: rahim })).entries.find((e) => e.type === 'sale' && e.items.length === 3);
    if (!sold || sold.total !== 7500 + 1000 + 30000) throw new Error('sale from searched products: ' + JSON.stringify(sold && sold.total));
    ok('new sale: typing any part of a name lists matching products with pictures (start, middle, words in any order, one letter off); a tap or Enter adds; works in item lines too');
    // 10. pays more than the bill, no change in the drawer: kept as change the shop owes; handed back later
    const before = (await svc('getCustomer', { id: rahim })).due;
    await page.click('#detail-customers [data-act=sale]');
    await page.waitForSelector('#scan');
    await typed('#scan', 'alu'); await page.keyboard.press('Enter'); await sleep(200);
    const pay = Math.round(Math.max(0, before) / 100) + 10 + 300; // the bill (10), the old due, and 300 more
    await page.fill('dialog[open] input[name=paid]', String(pay)); await sleep(250);
    const extraTxt = await page.textContent('#sExtra');
    if (!/Change to give later: ৳\s?300/.test(extraTxt)) throw new Error('sale screen should show the change to give later: ' + extraTxt);
    if (process.env.SHOT5) await page.screenshot({ path: process.env.SHOT5 });
    await page.click('#dlgForm .dlg-foot button.primary'); await sleep(900);
    if ((await svc('getCustomer', { id: rahim })).due !== -30000) throw new Error('shop should owe 300: ' + (await svc('getCustomer', { id: rahim })).due);
    await page.waitForSelector('#detail-customers [data-act=changeback]');
    const box = await page.textContent('#detail-customers .due-box');
    if (!/Shop owes/.test(box) || !/300/.test(box)) throw new Error('card should show what the shop owes: ' + box);
    await page.click('#detail-customers [data-act=changeback]');
    await page.waitForSelector('dialog[open] input[name=amount]');
    await page.click('#dlgForm .dlg-foot button.primary'); await sleep(900);
    const after = await svc('getCustomer', { id: rahim });
    if (after.due !== 0 || !after.entries.some((e) => e.type === 'adjust' && e.note === '#change-back' && e.amount === 30000)) throw new Error('change given back: ' + after.due);
    if (await page.$('#detail-customers [data-act=changeback]')) throw new Error('the change button should go once nothing is owed');
    const histTxt = await page.textContent('#detail-customers table.hist');
    if (!/Change given back/.test(histTxt) || !/Extra money kept/.test(histTxt)) throw new Error('history should name both steps: ' + histTxt.slice(0, 300));
    ok('paid more than the bill: the sale screen shows "Change to give later", the card shows what the shop owes, and "Change given back" clears it');
    // 11. motion: screens and dialogs animate briefly, and never when the phone asks for less motion
    const anim = await page.evaluate(() => { const d = getComputedStyle(document.querySelector('.view:not(.hidden)')); return [d.animationName, parseFloat(d.animationDuration)]; });
    if (anim[0] === 'none' || !(anim[1] > 0 && anim[1] <= 0.25)) throw new Error('screen transition: ' + JSON.stringify(anim));
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const still = await page.evaluate(() => parseFloat(getComputedStyle(document.querySelector('.view:not(.hidden)')).animationDuration));
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    if (still > 0.001) throw new Error('reduced motion not respected: ' + still);
    ok(`transitions: screens ${anim[1] * 1000} ms (${anim[0]}); none when the phone is set to reduce motion`);

    // 11b. no internal/sensitive details shown in the app (engine, github/drive links)
    await page.click('#nav [data-tab=settings]');
    await page.evaluate(() => { const b = document.querySelector('[data-st=about]'); if (b) b.click(); });
    await page.waitForSelector('.kv');
    const aboutTxt = await page.textContent('#sbody');
    if (/YuNet|SFace|phone engine|classic engine|github|google|drive/i.test(aboutTxt)) throw new Error('About leaks internals: ' + aboutTxt);
    await page.evaluate(() => { const b = document.querySelector('[data-st=recognition]'); if (b) b.click(); });
    await page.waitForSelector('select[name=mode]');
    if (await page.$('select[name=engine]')) throw new Error('engine selector should be hidden');
    const recTxt = await page.textContent('#sbody');
    if (/YuNet|SFace|phone engine|classic engine/i.test(recTxt)) throw new Error('Recognition settings leak the engine: ' + recTxt);
    ok('no internal details shown in the app: no face-engine name, no engine selector, no github/drive links, no seller release notes');
    // 12. in-app update: check GitHub, download with a progress bar, hand to the installer
    const APK = 'https://objects.example/app.apk';
    // the list also holds the seller's Key Generator release (newest, and wrongly flagged latest), a draft and
    // an older build: the app must pick the newest published SHOP build and never the Key Generator
    const relJson = (build) => JSON.stringify([
      { tag_name: 'keygen', name: 'Keys', assets: [{ name: 'FaceLedger-KeyGenerator-b999.apk', browser_download_url: 'https://objects.example/keygen.apk', size: 5 }] },
      { tag_name: 'build-' + (build + 5), draft: true, assets: [{ name: 'FaceLedger-b0' + (build + 5) + '-v1.2.0.apk', browser_download_url: 'https://objects.example/draft.apk', size: 5 }] },
      { tag_name: 'build-' + (build - 1), name: 'old', assets: [{ name: 'FaceLedger-b0' + (build - 1) + '-v1.2.0.apk', browser_download_url: 'https://objects.example/old.apk', size: 5 }] },
      { tag_name: 'build-' + build, name: 'b0' + build, body: 'What is new in this build.', assets: [{ name: 'FaceLedger-b0' + build + '-v1.2.0.apk', browser_download_url: APK, size: 40000000 }] },
    ]);
    const fakeGithub = (build) => page.evaluate((body) => {
      if (!window.__origFetch) window.__origFetch = window.fetch;
      window.fetch = (u, o) => (String(u).includes('api.github.com') ? Promise.resolve(new Response(body, { status: 200, headers: { 'Content-Type': 'application/json' } })) : window.__origFetch(u, o));
    }, relJson(build));
    // the app's own CSP must let the update check reach GitHub and the stats endpoint (a stubbed fetch
    // hides this, so assert the policy directly — this is what broke "Check for updates" on a real phone)
    const csp = await page.evaluate(() => { const m = document.querySelector('meta[http-equiv="Content-Security-Policy"]'); return m ? m.getAttribute('content') : ''; });
    const conn = (/connect-src([^;]*)/.exec(csp) || [, ''])[1];
    if (!/api\.github\.com/.test(conn)) throw new Error('CSP connect-src must allow https://api.github.com (update check): ' + conn);
    if (!/script\.google\.com/.test(conn)) throw new Error('CSP connect-src must allow https://script.google.com (stats): ' + conn);
    await fakeGithub(65);
    await page.evaluate(() => { window.__update = { canInstall: true, build: 60 }; localStorage.removeItem('fl.updateCheck'); });
    await page.click('#nav [data-tab=settings]');
    await page.click('[data-st=about]').catch(() => {});
    await page.waitForSelector('#abUpd');
    await page.click('#abUpd');
    await page.waitForSelector('#dlg[open] #upGo', { timeout: 8000 });
    const head = await page.textContent('#dlg h2');
    const fromto = await page.textContent('#dlg .muted');
    if (!/Update available/.test(head) || !/ready to install/i.test(fromto)) throw new Error('update dialog: ' + head + ' / ' + fromto);
    // the dev release notes and build numbers must NOT be shown to shops
    const dlgText = await page.textContent('#dlg');
    if (/What is new|b60|b65|github|Key Generator|Apps Script/i.test(dlgText)) throw new Error('update dialog leaked internal detail: ' + dlgText.slice(0, 200));
    if (await page.$('#dlg .update-notes')) throw new Error('release notes should not be shown');
    await page.click('#upGo');
    await page.waitForFunction(() => /Tap Update/.test((document.querySelector('#upMsg') || {}).textContent || ''), null, { timeout: 5000 });
    if (await page.evaluate(() => document.getElementById('upFill').style.width) !== '100%') throw new Error('progress bar did not fill');
    const inst = (await calls('installUpdate')).pop();
    if (!inst || inst.url !== APK) throw new Error('installUpdate not called with the APK url: ' + JSON.stringify(inst));
    await page.keyboard.press('Escape'); await sleep(300);
    // "already latest" when the installed build is not older
    await page.evaluate(() => { window.__update.build = 65; localStorage.removeItem('fl.updateCheck'); document.querySelectorAll('.toast').forEach((x) => x.remove()); });
    await page.click('#abUpd');
    await page.waitForFunction(() => [...document.querySelectorAll('.toast')].some((x) => /latest version/.test(x.textContent)), null, { timeout: 5000 });
    if (await page.$('#dlg[open]')) throw new Error('no dialog when already latest');
    await sleep(200);
    // permission path: Android hasn't allowed installs yet
    await page.evaluate(() => { window.__update = { canInstall: false, build: 60 }; localStorage.removeItem('fl.updateCheck'); });
    await page.click('#abUpd');
    await page.waitForSelector('#dlg[open] #upGo', { timeout: 8000 });
    await page.click('#upGo');
    await page.waitForFunction(() => /Allow FaceLedger/.test((document.querySelector('#dlg .err') || {}).textContent || ''), null, { timeout: 4000 });
    if (!(await calls('openInstallSettings')).length) throw new Error('should open the install-permission settings');
    await page.click('#upGo');
    await page.waitForFunction(() => window.__native.calls.filter((c) => c.method === 'installUpdate').length >= 2, null, { timeout: 4000 });
    await page.keyboard.press('Escape'); await sleep(200);
    ok('in-app update: checks GitHub, generic "update available" (no build numbers or seller notes), downloads with a progress bar, hands the APK to Android; asks to allow installs first when needed; says "latest" when up to date');

    // 13. anonymous, de-identified usage stats: counts only, never customer names/phones; opt-out works
    await page.evaluate(() => {
      window.__stats = [];
      window.FL_STATS = { url: 'https://script.google.com/macros/s/TEST/exec', token: 'tok' };
      if (!window.__sfetch) { window.__sfetch = window.fetch; window.fetch = (u, o) => { if (String(u).includes('script.google.com')) { try { window.__stats.push(JSON.parse(o.body)); } catch (e) {} return Promise.resolve(new Response('', { status: 200 })); } return window.__sfetch(u, o); }; }
      localStorage.removeItem('fl.statsSent'); localStorage.removeItem('fl.statsNoticed'); localStorage.setItem('fl.errlog', '[]');
      window.__fl.S.app.local.statsOff = false;
    });
    // first call: shows the one-time notice, sends nothing
    await page.evaluate(() => window.__fl.maybeSendStats());
    await page.waitForSelector('#dlg[open]');
    if (!/improve FaceLedger/i.test(await page.textContent('#dlg'))) throw new Error('stats notice not shown');
    if (await page.evaluate(() => window.__stats.length)) throw new Error('stats sent before the notice was acknowledged');
    await page.click('#dlg .dlg-foot .primary'); await sleep(200);
    // second call: sends the de-identified payload
    await page.evaluate(() => window.__fl.maybeSendStats());
    await page.waitForFunction(() => window.__stats.length === 1, null, { timeout: 4000 });
    const body = await page.evaluate(() => window.__stats[0]);
    const raw = JSON.stringify(body);
    // Karim / Rahim were created earlier with phones 01711223344 / 01811223344
    for (const leak of ['Karim', 'Rahim', '01711223344', '01811223344', 'Miniket Rice']) if (raw.includes(leak)) throw new Error('stats payload leaked PII: ' + leak);
    if (!(body.token === 'tok' && typeof body.customers === 'number' && body.sales30 && typeof body.dueTotal === 'number' && body.aging && Array.isArray(body.categories))) throw new Error('stats payload shape: ' + raw.slice(0, 300));
    if (body.installId == null) throw new Error('stats missing installId');
    // sending again within the day does nothing
    await page.evaluate(() => window.__fl.maybeSendStats());
    await sleep(300);
    if (await page.evaluate(() => window.__stats.length) !== 1) throw new Error('stats sent twice in one day');
    // opt-out stops it
    await page.evaluate(() => { localStorage.removeItem('fl.statsSent'); window.__fl.S.app.local.statsOff = true; });
    await page.evaluate(() => window.__fl.maybeSendStats());
    await sleep(300);
    if (await page.evaluate(() => window.__stats.length) !== 1) throw new Error('opt-out did not stop stats');
    // the Privacy screen shows the toggle, reflecting opt-out
    await page.click('#nav [data-tab=settings]'); await page.click('[data-st=privacy]');
    await page.waitForSelector('#statsOn');
    if (await page.evaluate(() => document.getElementById('statsOn').checked)) throw new Error('toggle should be off after opt-out');
    ok(`anonymous stats: one-time notice first; then a de-identified payload (${Object.keys(body).length} fields, counts only, no names/phones); once a day; opt-out and the Privacy toggle both stop it`);

    // 14. pictures in Reports (top items, who owe, slow payers, by staff) and a staff photo from the gallery
    await page.keyboard.press('Escape').catch(() => {});
    await svc('saveProduct', { id: prod.id, name: 'Miniket Rice', price: 7500, photo: ph.photo });
    await page.evaluate(async () => { window.__fl.S.catalog = await window.fl.call('svc.listProducts'); });
    const face = await page.evaluate(() => { const c = document.createElement('canvas'); c.width = 200; c.height = 200; const x = c.getContext('2d'); x.fillStyle = '#285'; x.fillRect(0, 0, 200, 200); return c.toDataURL('image/jpeg', 0.8); });
    await svc('addFace', { id: karim, sface: [Array.from({ length: 128 }, (_, i) => Math.cos(i) * 0.03)], photo: face, setPhoto: true, consent: true });
    await svc('createSale', { customerId: karim, items: [{ name: 'Miniket Rice', qty: 1, price: 7500, product_id: prod.id }], paid: 0 });
    await page.click('#nav [data-tab=customers]');
    await page.waitForFunction((id) => { const c = window.__fl.S.byId.get(id); return c && c.has_photo !== 0; }, karim, { timeout: 8000 });
    await page.evaluate(() => window.__fl.S.photos.clear());
    // staff photo: Settings > Staff > edit > From gallery
    await page.click('#nav [data-tab=settings]');
    await page.evaluate(() => { const b = document.querySelector('[data-st=staff]'); if (b) b.click(); });
    await page.waitForSelector('[data-sid]');
    await page.evaluate(() => document.querySelector('[data-sid]').click());
    await page.waitForSelector('#spGalIn', { state: 'attached' });
    const sIn = await page.evaluate(() => [document.getElementById('spCamIn').getAttribute('capture'), document.getElementById('spGalIn').hasAttribute('capture')]);
    if (sIn[0] !== 'user' || sIn[1]) throw new Error('staff photo inputs: ' + JSON.stringify(sIn));
    await page.setInputFiles('#spGalIn', { name: 'me.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(face.split(',')[1], 'base64') });
    await page.waitForSelector('#spBox img');
    await page.click('#dlgForm .dlg-foot button.primary'); await sleep(800);
    await page.waitForSelector('#sbody img.pimg.round[src^="data:image/jpeg"]');
    // Reports
    await page.click('#nav [data-tab=reports]');
    await page.waitForSelector('#v-reports .rep-grid');
    await page.waitForSelector('#v-reports .rep-grid img.pimg[src^="data:image/jpeg"]', { timeout: 10000 }); // top item picture
    const repPics = await page.evaluate(() => {
      const secs = [...document.querySelectorAll('#v-reports .rep-grid section.panel')];
      const has = (title, sel) => { const sec = secs.find((x) => (x.querySelector('h3') || {}).textContent === title); return sec ? sec.querySelectorAll(sel).length : -1; };
      return { owe: has('Customers who owe', 'img.av'), staff: has('By staff', 'img.pimg.round'), top: has('Top items', 'img.pimg') };
    });
    if (!(repPics.owe >= 1 && repPics.staff >= 1 && repPics.top >= 1)) throw new Error('report pictures: ' + JSON.stringify(repPics));
    if (process.env.SHOT6) await page.screenshot({ path: process.env.SHOT6, fullPage: true });
    ok('pictures in Reports: top items (product), customers who owe (customer), by staff (staff); staff photo set from the gallery in Settings');
    // a tap on a customer's photo shows it big (and does not open the customer instead)
    await page.click('#v-reports .rep-grid img.av');
    await page.waitForSelector('#zoomDlg[open] img');
    const czw = await page.evaluate(() => document.querySelector('#zoomDlg img').getBoundingClientRect().width);
    if (czw < 150) throw new Error('enlarged customer photo is only ' + czw + ' px wide');
    if (!(await page.evaluate(() => document.querySelector('#nav [data-tab=reports]').classList.contains('active') || document.getElementById('v-reports').offsetParent !== null))) throw new Error('the tap left the Reports screen');
    await page.click('#zoomDlg'); await sleep(300);
    if (await page.evaluate(() => document.getElementById('zoomDlg').open)) throw new Error('enlarged customer photo did not close');
    ok('a tap on a customer photo shows it big; a tap closes it');
    // log out asks first; Cancel stays signed in. English times are 12-hour; Bangla numbers use Bangla digits
    await page.click('#logoutBtn');
    await page.waitForSelector('#dlg[open] .dlg-foot button.primary');
    await page.click('#dlg [data-close]'); await sleep(300);
    if (!(await page.$('#v-reports .hero2'))) throw new Error('Cancel on "Log out?" should stay signed in');
    const fmts = await page.evaluate(() => { const at = new Date(2026, 10, 30, 16, 33).getTime(), was = window.I18N.getLang(); window.I18N.setLang('en'); const en = window.I18N.fmtTime(at); window.I18N.setLang('bn'); const bn = [window.I18N.digits(25) + '%', window.I18N.fmtNum(1234)]; window.I18N.setLang(was); return { en, bn }; });
    if (fmts.en !== '4:33 PM' || fmts.bn[0] !== '২৫%' || /[0-9]/.test(fmts.bn[1])) throw new Error('number/time formats: ' + JSON.stringify(fmts));
    ok('log out asks first; English time is 4:33 PM; Bangla numbers use Bangla digits');
    // sales and credit first: two large tiles, a debtor's row has one-tap "Receive payment", the counter shows today's line
    const hero = await page.evaluate(() => [...document.querySelectorAll('#v-reports .hero2 .stat.hero b')].map((x) => x.textContent.trim()));
    if (hero.length !== 2 || !/\d/.test(hero[0]) || !/\d/.test(hero[1])) throw new Error('report hero tiles: ' + JSON.stringify(hero));
    if (await page.evaluate(() => { const g = document.querySelector('#v-reports .rep-grid'); return !g.firstElementChild.classList.contains('debtors'); })) throw new Error('"Customers who owe" must be the first section');
    await page.click('#v-reports .debt-row [data-rpay]');
    await page.waitForSelector('#dlg[open] input[name=amount]');
    if (await page.evaluate(() => document.getElementById('v-reports').offsetParent === null)) throw new Error('Receive payment left the Reports screen');
    await page.click('#dlg [data-close]'); await sleep(300);
    await page.click('#nav [data-tab=counter]');
    await page.waitForFunction(() => { const e = document.getElementById('todayStrip'); return e && !e.classList.contains('hidden') && e.querySelectorAll('b').length === 2 && /\d/.test(e.textContent); }, null, { timeout: 10000 });
    await page.click('#todayStrip');
    await page.waitForSelector('#v-reports .hero2', { timeout: 10000 });
    ok('sales and credit first: two large tiles in Reports, "Customers who owe" on top with one-tap Receive payment, and today\'s line on the counter opens Reports');

    // 15. update check: at every start and hourly; "Later" leaves a line with an Update button instead of asking again
    await fakeGithub(99);
    await page.evaluate(() => { window.__update = { canInstall: true, build: 60 }; localStorage.removeItem('fl.updateCheck'); window.__fl.S.updateAsked = null; });
    await page.evaluate(() => window.__fl.maybeCheckUpdate(false));
    await page.waitForSelector('#dlg[open] #upGo');
    await page.click('#dlg [data-close]'); await sleep(300);
    await page.waitForSelector('#updNow');
    await page.evaluate(() => window.__fl.maybeCheckUpdate(false, true)); // the hourly check
    await sleep(500);
    if (await page.$('#dlg[open]')) throw new Error('the hourly check must not ask again after "Later"');
    await page.click('#updNow');
    await page.waitForSelector('#dlg[open] #upGo');
    await page.click('#dlg [data-close]'); await sleep(200);
    ok('update check: runs at start and hourly; after "Later" a line with an Update button stays, without asking again');

    if (errs.length) throw new Error('page errors: ' + errs.join(' | '));
    console.log('DUES WATCH TEST PASSED');
  } catch (e) {
    console.error('FAILED:', e.message);
    await page.screenshot({ path: path.join(OUT, 'dues-watch-fail.png') }).catch(() => {});
    process.exitCode = 1;
  } finally { await browser.close(); }
})();
