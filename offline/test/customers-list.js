#!/usr/bin/env node
/* The Customers list: search + sort button, one row of filter chips, three tiles, rows with a
 * last-visit line, a promise tag and a round Call button, and a floating "Add customer".
 *   xvfb-run -a node test/customers-list.js
 */
'use strict';
const { chromium } = require('../../desktop/node_modules/playwright-core');
const fs = require('fs'); const os = require('os'); const path = require('path');
const { personalise } = require('./personalise');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'fl-cl-'));
const OUT = path.join(__dirname, 'out'); fs.mkdirSync(OUT, { recursive: true });
const APP = path.join(TMP, 'FaceLedger.htm');
personalise(path.join(__dirname, '..', 'dist', 'FaceLedger-template.htm'), APP, { trialDays: 7, name: 'Rafiq Tech' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ok = (m) => console.log('  ✓ ' + m);
const FAKE = () => {
  window.__native = { urls: [] };
  window.Capacitor = { isNativePlatform: () => true, Plugins: { FLCamera: {}, FLDevice: {} }, addListener() { return { remove() {} }; },
    nativePromise(plugin, method, o) { if (method === 'openUrl') window.__native.urls.push(o.url); return Promise.resolve(method === 'status' ? { notifications: true, battery: true, reopen: true, running: true, sdk: 34 } : {}); } };
};
(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, userAgent: 'Mozilla/5.0 (Linux; Android 13; SM-A145F) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36' });
  await ctx.addInitScript(FAKE);
  const page = await ctx.newPage();
  const errs = []; page.on('pageerror', (e) => errs.push(e.message));
  const svc = (n, a) => page.evaluate(([n, a]) => window.fl.call('svc.' + n, a), [n, a]);
  const names = () => page.evaluate(() => [...document.querySelectorAll('#custList .crow .cn b')].map((b) => b.textContent));
  const chip = async (label) => { await page.click(`#custChips button:text-is("${label}")`); await sleep(250); };
  const list = async () => { await page.click('#nav [data-tab=counter]'); await page.click('#nav [data-tab=customers]'); await page.waitForSelector('#custList'); await sleep(350); };
  // the app comes back locked after a restart: type the PIN
  const reopen = async () => { await page.reload(); await page.waitForSelector('.lockscreen .pinpad, #camGrid', { timeout: 60000 }); await sleep(500);
    if (await page.$('.lockscreen .pinpad')) { for (const d of '1234') await page.click(`.pinpad [data-k="${d}"]`); await page.click('.pinpad [data-k=ok]').catch(() => {}); await page.waitForSelector('.lockscreen', { state: 'detached', timeout: 15000 }).catch(() => {}); await sleep(500); } };
  const tiles = () => page.evaluate(() => [...document.querySelectorAll('#custSummary .ctile b')].map((b) => b.textContent.trim()));
  // anything pushed past the right edge, or text clipped inside its own box
  const cut = () => page.evaluate(() => [...document.querySelectorAll('.ct-row > *, .ctile, .ctile span, .ctile b, .sortline > *, #custList .crow > *, #custList .crow .cn b, #custList .dtag, #addCust, #addCust span')]
    .filter((e) => e.offsetParent && (e.getBoundingClientRect().right > innerWidth + 1 || e.getBoundingClientRect().left < -1 || (e.matches('.ctile span, .ctile b, .dtag, #addCust span, .chip') && e.scrollWidth > e.clientWidth + 1))).map((e) => e.className + ':' + e.textContent.trim().slice(0, 30)));
  try {
    await page.goto('file://' + APP);
    await page.waitForSelector('#setupForm', { timeout: 60000 });
    await page.evaluate(async () => { await window.fl.call('local.set', { lang: 'en', theme: 'light' }); await window.fl.call('auth.setupOwner', { name: 'Joytun', pin: '1234' }); });
    await page.waitForSelector('#camGrid', { timeout: 30000 });

    // ---- nobody yet
    await list();
    if (!/No customers yet/.test(await page.textContent('#custList')) || !(await page.$('#custList [data-addcust]'))) throw new Error('empty state: "No customers yet" with an Add customer button');
    await page.screenshot({ path: path.join(OUT, 'cl-empty.png') });
    await page.click('#custList [data-addcust]'); await page.waitForSelector('dialog[open]');
    if (await page.locator('#addCust').isVisible()) throw new Error('the floating button must hide while a dialog is open');
    await page.keyboard.press('Escape'); await sleep(300);
    ok('no customers: a message and an Add customer button; the floating button hides behind dialogs');

    const DAY = 86400000, now = Date.now();
    const mk = async (name, phone, due, extra = {}) => {
      const id = (await svc('createCustomer', { name, phone })).id;
      if (due) await svc('createSale', { customerId: id, items: [{ name: 'Rice', qty: 1, price: due }], paid: 0 });
      if (extra.tags) await svc('updateCustomer', { id, name, phone, tags: extra.tags });
      if (extra.promise) await svc('setPromise', { id, at: now + extra.promise * DAY, amount: due });
      return id;
    };
    const karim = await mk('Karim Uddin', '01711223344', 1250000, { tags: 'vip', promise: 3 });
    await mk('Salma Begum', '', 400000, { tags: 'bad-debt' });
    await mk('Abdur Rahman Chowdhury Mohammad', '01811000000', 2380000, { tags: 'vip,wholesale', promise: 1 });
    const jamal = await mk('Jamal', '01911000000', 0);
    await mk('Rina', '01611000000', 90000);
    await list();

    // ---- layout at 390 px
    const lay = await page.evaluate(() => {
      const r = (s) => { const e = document.querySelector(s); return e ? e.getBoundingClientRect() : null; };
      const q = r('#q'), sb = r('.sortbtn'), first = r('#custList .crow'), fab = r('#addCust'), nav = r('#nav'), chips = document.querySelector('#custChips');
      const tl = [...document.querySelectorAll('.ctile')].map((e) => e.getBoundingClientRect());
      return { qh: q.height, sameRow: Math.abs(q.top - sb.top) < 2, sb: [sb.width, sb.height], firstTop: first.top, half: innerHeight / 2, tilesOneRow: tl.every((x) => Math.abs(x.top - tl[0].top) < 1), tw: tl.map((x) => Math.round(x.width)),
        chipsOneRow: new Set([...chips.children].filter((c) => c.offsetParent).map((c) => Math.round(c.getBoundingClientRect().top))).size === 1, chipsScroll: chips.scrollWidth > chips.clientWidth,
        fab: { h: fab.height, right: innerWidth - fab.right, gap: nav.top - fab.bottom }, av: r('#custList .avwrap').width, call: [r('#custList .ccall').width, r('#custList .ccall').height] };
    });
    if (Math.round(lay.qh) !== 50 || !lay.sameRow || lay.sb.some((x) => Math.round(x) !== 50)) throw new Error('search 50 px with a 50x50 sort button beside it: ' + JSON.stringify(lay));
    if (!lay.tilesOneRow || !(lay.tw[2] > lay.tw[0])) throw new Error('three tiles in one row, the last one wider: ' + JSON.stringify(lay.tw));
    if (!lay.chipsOneRow || !lay.chipsScroll) throw new Error('chips: one row that scrolls sideways');
    if (!(lay.firstTop < lay.half)) throw new Error('first customer should start above the middle of the screen: ' + lay.firstTop);
    if (Math.round(lay.fab.h) !== 56 || Math.round(lay.fab.right) !== 16 || Math.abs(lay.fab.gap - 16) > 2) throw new Error('floating button 56 high, 16 from the right, 16 above the tab bar: ' + JSON.stringify(lay.fab));
    if (Math.round(lay.av) !== 44 || lay.call.some((x) => Math.round(x) !== 42)) throw new Error('44 px photo and 42 px Call button');
    let c = await cut(); if (c.length) throw new Error('cut off: ' + c.join(' | '));
    await page.evaluate(() => { document.querySelector('#custChips').scrollLeft = 500; }); await sleep(100);
    if (!(await page.evaluate(() => document.querySelector('#custChips').scrollLeft > 20))) throw new Error('the chip row should scroll sideways');
    await page.evaluate(() => { document.querySelector('#custChips').scrollLeft = 0; });
    ok('search + sort button, chips in one scrolling row, three tiles, first row above the middle, floating Add customer');

    // ---- rows
    let n = await names();
    if (n[0] !== 'Abdur Rahman Chowdhury Mohammad' || n[n.length - 1] !== 'Jamal') throw new Error('default order is highest due first: ' + n);
    const rowTxt = (name) => page.evaluate((name) => [...document.querySelectorAll('#custList .crow')].find((r) => r.querySelector('.cn b').textContent === name).innerText, name);
    let tx = await rowTxt('Karim Uddin');
    if (!/Last visit: Today/.test(tx) || !/Promised by/.test(tx) || /0171/.test(tx) || /No face/i.test(tx)) throw new Error('Karim row: ' + tx);
    if (!/No dues/.test(await rowTxt('Jamal'))) throw new Error('Jamal row: ' + await rowTxt('Jamal'));
    // someone brought in from a backup or a list, never seen and never served
    await page.evaluate(() => { const c = window.__fl.S.customers.find((x) => x.name === 'Jamal'); c.last_visit = null; c.last_tx = null; });
    await page.fill('#q', 'Jam'); await sleep(250);
    if (!/No visits yet/.test(await rowTxt('Jamal'))) throw new Error('never came: ' + await rowTxt('Jamal'));
    await page.fill('#q', ''); await sleep(250);
    if (await page.evaluate(() => [...document.querySelectorAll('#custList .crow')].some((r) => { const b = r.querySelector('.nofacebadge'); return !b || b.getAttribute('aria-label') !== 'No face saved' || b.getBoundingClientRect().width !== 20; }))) throw new Error('every customer without a face gets the 20 px badge, labelled "No face saved"');
    const when = await page.evaluate((DAY) => { const f = window.__fl.visitWhen, n = Date.now(); return [0, 1, 2, 6, 8, 15, 22].map((d) => f(n - d * DAY)); }, DAY);
    if (when.slice(0, 7).join('|') !== 'Today|Yesterday|2 days ago|6 days ago|Last week|2 weeks ago|3 weeks ago') throw new Error('last-visit wording: ' + when.join('|'));
    if (/ago|week|Today/.test(await page.evaluate((DAY) => window.__fl.visitWhen(Date.now() - 40 * DAY), DAY))) throw new Error('older visits show the date');
    ok('rows: last visit, promise tag, no phone number, face badge instead of words, "No dues"');

    // ---- tiles follow the chip and the search
    if ((await tiles()).slice(0, 2).join() !== '5,4') throw new Error('tiles (all): ' + await tiles());
    await chip('With dues'); if ((await names()).length !== 4 || (await tiles())[0] !== '4') throw new Error('With dues');
    await chip('Promised'); n = await names(); if (n.length !== 2 || !n.includes('Karim Uddin')) throw new Error('Promised: ' + n);
    await chip('VIP'); if ((await names()).length !== 2 || (await tiles())[0] !== '2') throw new Error('VIP');
    await chip('Bad debt'); if ((await names()).join() !== 'Salma Begum') throw new Error('Bad debt');
    await chip('wholesale'); if ((await names()).join() !== 'Abdur Rahman Chowdhury Mohammad') throw new Error('other tags get a chip too');
    await chip('Came today'); if ((await names()).length < 4) throw new Error('Came today: everyone who bought today: ' + await names());
    if ((await page.$$('#custChips button.on')).length !== 1) throw new Error('one chip selected at a time');
    await chip('All');
    await page.fill('#q', '0171'); await sleep(250);
    if ((await names()).join() !== 'Karim Uddin' || (await tiles())[0] !== '1') throw new Error('phone numbers stay searchable and the tiles follow the search');
    await page.fill('#q', 'zzz'); await sleep(250);
    if (!/No customers match/.test(await page.textContent('#custList'))) throw new Error('no-match message');
    await page.screenshot({ path: path.join(OUT, 'cl-nomatch.png') });
    await page.click('#custList [data-clear]'); await sleep(250);
    if ((await names()).length !== 5 || (await page.inputValue('#q')) !== '') throw new Error('Clear filter brings everyone back');
    ok('chips: With dues, Came today, Promised, VIP, Bad debt, other tags; search by phone; Clear filter');

    // ---- sort button
    await page.selectOption('#sort', 'name'); await sleep(250);
    n = await names(); if (n.join() !== [...n].sort((a, b) => a.localeCompare(b)).join() || !/Name/.test(await page.textContent('#sortNow'))) throw new Error('sort by name');
    await page.selectOption('#sort', 'recent'); await sleep(200); if (!/Recent visit/.test(await page.textContent('#sortNow'))) throw new Error('sort label');
    await page.selectOption('#sort', 'due'); await sleep(200); if (!/Highest due/.test(await page.textContent('#sortNow'))) throw new Error('sort label');
    ok('the sort button offers the same four choices and the line under the tiles names the one in use');

    // ---- Call: the dialer, not the customer page; no number -> the reminder screen
    await page.click('#custList .crow:has(.cn b:text-is("Karim Uddin")) .ccall'); await sleep(400);
    const u = await page.evaluate(() => window.__native.urls.slice());
    if (u.join() !== 'tel:+8801711223344') throw new Error('Call opens the dialer link: ' + JSON.stringify(u));
    if (await page.evaluate(() => !!window.__fl.S.current)) throw new Error('Call must not open the customer');
    await page.evaluate(() => { window.dispatchEvent(new Event('blur')); }); await sleep(150); await page.evaluate(() => { window.dispatchEvent(new Event('focus')); });
    await page.waitForSelector('#callSheet .call-opt'); await page.click('#callSheet .sheet-skip'); await sleep(300);
    await page.click('#custList .crow:has(.cn b:text-is("Salma Begum")) .ccall'); await page.waitForSelector('dialog[open]'); await sleep(300);
    if ((await page.evaluate(() => window.__native.urls.length)) !== 1) throw new Error('no number: nothing to dial');
    await page.keyboard.press('Escape'); await sleep(300);
    ok('Call on a row: dialer link, after-call sheet on return; no number opens the reminder screen');

    // ---- hide amounts; held bills chip
    await page.evaluate(() => { localStorage.setItem('fl.held', JSON.stringify([{ id: 'h1', items: [], at: Date.now() }])); });
    await list();
    if (!(await page.locator('#heldBtn').isVisible()) || !/1/.test(await page.textContent('#heldBtn'))) throw new Error('Held (1) chip when a bill is on hold');
    await page.evaluate(() => { localStorage.removeItem('fl.held'); }); await list();
    if (await page.locator('#heldBtn').isVisible()) throw new Error('no Held chip without held bills');
    ok('Held chip only while a bill is on hold');

    // ---- four looks
    for (const [lang, theme] of [['en', 'light'], ['en', 'dark'], ['bn', 'light'], ['bn', 'dark']]) {
      await page.evaluate(async ([lang, theme]) => { await window.fl.call('local.set', { lang, theme }); }, [lang, theme]); await sleep(1500);
      await reopen();
      await list(); await sleep(400);
      c = await cut(); if (c.length) throw new Error(`cut off (${lang} ${theme}): ` + c.join(' | '));
      await page.screenshot({ path: path.join(OUT, `cl-${lang}-${theme}.png`) });
      if (lang === 'bn') {
        const body = (await page.textContent('.list-col')).normalize('NFC');
        for (const w of ['সব', 'বাকি আছে', 'আজ এসেছেন', 'কথা দিয়েছেন', 'মন্দ বাকি', 'মোট বাকি', 'শেষ এসেছেন: আজ', 'ক্রেতা যোগ', 'বাকি নেই']) if (!body.includes(w.normalize('NFC'))) throw new Error('Bangla wording missing: ' + w);
        if (/[0-9]/.test((await tiles()).join(''))) throw new Error('Bangla digits in the tiles: ' + await tiles());
        if ((await page.getAttribute('.nofacebadge', 'aria-label')).normalize('NFC') !== 'মুখের ছবি নেই'.normalize('NFC')) throw new Error('badge label in Bangla');
      }
    }
    ok('English and Bangla, light and dark: nothing cut off; Bangla wording and digits');

    // ---- 220 customers: the last row's Call button clears the floating button
    await page.evaluate(async () => { for (let i = 0; i < 220; i++) await window.fl.call('svc.createCustomer', { name: 'Customer ' + String(i).padStart(3, '0'), phone: '017' + String(10000000 + i) }); });
    await list();
    const t0 = Date.now(); await page.fill('#q', 'Customer 1'); await sleep(50); await page.fill('#q', ''); await sleep(200);
    const big = await page.evaluate(async () => {
      const view = document.querySelector('.view:not(.hidden)') || document.scrollingElement; const sc = [...document.querySelectorAll('*')].find((e) => e.scrollHeight > e.clientHeight + 200 && /auto|scroll/.test(getComputedStyle(e).overflowY) && e.contains(document.querySelector('#custList')));
      sc.scrollTop = sc.scrollHeight; await new Promise((r) => setTimeout(r, 300));
      const rows = document.querySelectorAll('#custList .crow'); const last = rows[rows.length - 1].querySelector('.ccall').getBoundingClientRect(); const fab = document.querySelector('#addCust').getBoundingClientRect();
      return { rows: rows.length, lastBottom: last.bottom, fabTop: fab.top, overlap: !(last.bottom <= fab.top || last.right <= fab.left) };
    });
    if (big.rows !== 225 || big.overlap) throw new Error('floating button covers the last Call button: ' + JSON.stringify(big));
    await page.screenshot({ path: path.join(OUT, 'cl-bottom.png') });
    ok(`225 customers render (${Date.now() - t0} ms for two searches); at the bottom the floating button does not cover the last Call button`);

    // ---- wide screen (a computer, not the phone app) keeps the two columns
    // (the computer app needs a licence to start, so the phone app is shown here with the computer layout switched on)
    const wp = page; await page.setViewportSize({ width: 1280, height: 800 }); await reopen();
    await page.evaluate(() => document.documentElement.classList.remove('phone'));
    await list(); await page.click('#custList .crow'); await sleep(600);
    const wide = await wp.evaluate(() => { const v = (e) => e.getBoundingClientRect(); const l = v(document.querySelector('.list-col')), d = v(document.querySelector('#detail-customers')), f = v(document.querySelector('#addCust')), cl = document.querySelector('#custList');
      return { l: [l.left, l.right, l.width], d: [d.left, d.width], side: l.width > 300 && d.width > 300 && d.left >= l.right - 1, fabIn: f.right <= l.right && f.left >= l.left && f.bottom <= innerHeight && f.width > 0, scrolls: cl.scrollHeight > cl.clientHeight,
        cut: [...document.querySelectorAll('.ct-row > *, .ctile, #custList .crow > *')].filter((e) => v(e).right > l.right + 1).length }; });
    if (!wide.side || !wide.fabIn || !wide.scrolls || wide.cut) throw new Error('wide screen: list and customer side by side, button inside the list column: ' + JSON.stringify(wide));
    await wp.screenshot({ path: path.join(OUT, 'cl-wide.png') });
    ok('wide screen: list column and customer page side by side, list scrolls inside its column');

    if (errs.length) throw new Error('page errors: ' + errs.join(' | '));
    console.log('PASS: customers list');
  } catch (e) { await page.screenshot({ path: path.join(OUT, 'cl-fail.png') }).catch(() => {}); console.error('FAIL:', e.message); process.exitCode = 1; } finally { await browser.close(); }
})();
