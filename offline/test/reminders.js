#!/usr/bin/env node
/* Due reminders: call or message (the Android side is simulated).
 * Call opens the dialer link only; back in the app one sheet asks what happened; a missing number
 * can be added on the reminder screen; tags show promises and "called today, no answer".
 *   xvfb-run -a node test/reminders.js
 */
'use strict';
const { chromium } = require('../../desktop/node_modules/playwright-core');
const fs = require('fs'); const os = require('os'); const path = require('path');
const { personalise } = require('./personalise');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'fl-rm-'));
const OUT = path.join(__dirname, 'out'); fs.mkdirSync(OUT, { recursive: true });
const APP = path.join(TMP, 'FaceLedger.htm');
personalise(path.join(__dirname, '..', 'dist', 'FaceLedger-template.htm'), APP, { trialDays: 7, name: 'Rafiq Tech' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ok = (m) => console.log('  ✓ ' + m);
const FAKE = () => {
  window.__native = { calls: [], urls: [] };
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
  const urls = () => page.evaluate(() => window.__native.urls.slice());
  const audit = () => svc('auditLog', { limit: 200 }).then((r) => r.map((x) => x.action));
  const leaveAndReturn = async () => { await page.evaluate(() => { window.dispatchEvent(new Event('blur')); }); await sleep(150); await page.evaluate(() => { window.dispatchEvent(new Event('focus')); }); await sleep(700); };
  const reports = async () => { await page.click('#nav [data-tab=counter]'); await page.click('#nav [data-tab=reports]'); await page.waitForSelector('.debt-row'); await sleep(300); };
  const row = (name) => `.debt-row:has(.dn b:text-is("${name}"))`;
  const overflow = (sel) => page.evaluate((sel) => [...document.querySelectorAll(sel)].filter((e) => e.offsetParent && (e.getBoundingClientRect().right > innerWidth + 1 || (e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflowX !== 'visible' && getComputedStyle(e).display !== 'inline'))).map((e) => e.tagName + '.' + e.className + ':' + e.textContent.trim().slice(0, 18)), sel);
  try {
    await page.goto('file://' + APP);
    await page.waitForSelector('#setupForm', { timeout: 60000 });
    await page.evaluate(async () => { await window.fl.call('local.set', { lang: 'en', theme: 'light' }); await window.fl.call('auth.setupOwner', { name: 'Joytun', pin: '1234' }); });
    await page.waitForSelector('#camGrid', { timeout: 30000 });
    const karim = (await svc('createCustomer', { name: 'Karim', phone: '01711223344' })).id;
    const salma = (await svc('createCustomer', { name: 'Salma' })).id;
    await svc('createSale', { customerId: karim, items: [{ name: 'Rice', qty: 1, price: 150000 }], paid: 0 });
    await svc('createSale', { customerId: salma, items: [{ name: 'Oil', qty: 1, price: 40000 }], paid: 0 });

    // ---- the list: three buttons on one row
    await reports();
    const lay = await page.evaluate(() => [...document.querySelectorAll('.debt-row')].map((r) => { const b = [...r.querySelectorAll('.da button')].map((x) => x.getBoundingClientRect()); return { n: b.length, oneRow: new Set(b.map((x) => Math.round(x.top))).size === 1, h: Math.round(Math.min(...b.map((x) => x.height))), right: Math.round(Math.max(...b.map((x) => x.right))) }; }));
    if (lay.some((l) => l.n !== 3 || !l.oneRow || l.h < 48 || l.right > 390)) throw new Error('list buttons: ' + JSON.stringify(lay));
    let cut = await overflow('.debt-row .da button, .debt-row .da button span'); if (cut.length) throw new Error('cut off in the list: ' + cut.join(' | '));
    await page.screenshot({ path: path.join(OUT, 'rm-list.png') });
    ok('Customers who owe: Receive payment, Call and Message on one row, nothing cut off');

    // ---- Call opens the dialer link and nothing else; back in the app the sheet asks once
    await page.click(row('Karim') + ' [data-rcall]'); await sleep(400);
    let u = await urls();
    if (u.length !== 1 || u[0] !== 'tel:+8801711223344') throw new Error('Call should open tel:+8801711223344 only, got ' + JSON.stringify(u));
    if (await page.$('#callSheet')) throw new Error('the sheet must wait until the shopkeeper comes back to the app');
    await leaveAndReturn();
    await page.waitForSelector('#callSheet .call-opt');
    if (!/You called Karim/.test(await page.textContent('#callSheet h2')) || (await page.$$('#callSheet .call-opt')).length !== 3) throw new Error('after-call sheet content');
    await page.screenshot({ path: path.join(OUT, 'rm-sheet.png') });
    const before = (await audit()).length;
    await page.click('#callSheet .sheet-skip'); await sleep(300);
    await leaveAndReturn();
    if (await page.$('#callSheet')) throw new Error('the sheet must show only once per call');
    if ((await audit()).length !== before || (await svc('listCustomers')).find((c) => c.id === karim).promise_at) throw new Error('Skip must save nothing');
    ok('Call opens the dialer link only; returning shows one sheet, once; Skip saves nothing');

    // ---- tapping outside closes it too
    await page.click(row('Karim') + ' [data-rcall]'); await sleep(300); await leaveAndReturn(); await page.waitForSelector('#callSheet');
    await page.mouse.click(195, 40); await sleep(300);
    if (await page.$('#callSheet')) throw new Error('a tap outside should close the sheet');

    // ---- Didn't answer -> a note for today and a tag
    await page.click(row('Karim') + ' [data-rcall]'); await sleep(300); await leaveAndReturn();
    await page.click('#callSheet [data-o=no_answer]');
    await page.waitForSelector(row('Karim') + ' .dtag.noans', { timeout: 8000 });
    if (!/Called today · no answer/.test(await page.textContent(row('Karim') + ' .dtag.noans'))) throw new Error('no-answer tag text');
    if (!(await audit()).includes('call.no_answer')) throw new Error('activity log should note "didn\'t answer"');
    ok('"Didn\'t answer" writes a note for today and shows the grey tag');

    // ---- Promised to pay -> the existing promise, and a tag
    await page.click(row('Karim') + ' [data-rcall]'); await sleep(300); await leaveAndReturn();
    await page.click('#callSheet [data-o=promised]');
    await page.waitForSelector('#callSheet .call-chips');
    if ((await page.$$('#callSheet .call-chips button')).length !== 4) throw new Error('four date chips expected');
    if ((await page.inputValue('#callAmt')) !== '1500') throw new Error('amount should be pre-filled with the full due, got ' + (await page.inputValue('#callAmt')));
    await page.click('#callSheet [data-d="1"]');
    if (!(await page.$('#callSheet [data-d="1"].on'))) throw new Error('the chosen chip should be marked');
    await page.screenshot({ path: path.join(OUT, 'rm-promise.png') });
    await page.click('#callSave');
    await page.waitForSelector(row('Karim') + ' .dtag.promise', { timeout: 8000 });
    const kc = (await svc('listCustomers')).find((c) => c.id === karim);
    const tomorrow = new Date(Date.now() + 86400000);
    if (!kc.promise_at || new Date(kc.promise_at).getDate() !== tomorrow.getDate() || kc.promise_amount !== 150000) throw new Error('promise not saved through the promise feature: ' + JSON.stringify([kc.promise_at, kc.promise_amount]));
    if (!/Promised by/.test(await page.textContent(row('Karim') + ' .dtag.promise'))) throw new Error('promise tag text');
    const log = await audit();
    if (!log.includes('promise.set') || !log.includes('call.promised')) throw new Error('activity log: ' + log.slice(0, 8));
    ok('"Promised to pay" saves through the existing promise feature and shows the amber tag');

    // ---- Paying now -> Receive payment
    await page.click(row('Karim') + ' [data-rcall]'); await sleep(300); await leaveAndReturn();
    await page.click('#callSheet [data-o=paying]');
    await page.waitForSelector('#dlg[open] input[name=amount]');
    await page.click('#dlg [data-close]'); await sleep(300);
    ok('"Paying now" opens Receive payment');

    // ---- Message -> the reminder screen
    await page.click(row('Karim') + ' [data-rsms]');
    await page.waitForSelector('#dlg[open] #rmCall');
    const scr = await page.evaluate(() => ({ title: document.querySelector('#dlg h2').textContent, due: document.querySelector('.rm-due b').textContent, num: document.querySelector('.rm-num b').textContent, sms: document.getElementById('smsGo').getAttribute('href'), wa: document.getElementById('waGo').getAttribute('href'), waText: document.getElementById('waGo').textContent.trim(), callH: Math.round(document.getElementById('rmCall').getBoundingClientRect().height), hs: document.getElementById('dlgForm').scrollWidth > document.getElementById('dlgForm').clientWidth + 1 }));
    if (scr.title !== 'Remind — Karim' || !/1,500/.test(scr.due) || scr.num !== '01711223344' || scr.callH !== 58 || scr.hs) throw new Error('reminder screen: ' + JSON.stringify(scr));
    if (!/^sms:\+8801711223344\?body=/.test(scr.sms) || !/^https:\/\/wa\.me\/8801711223344\?text=/.test(scr.wa) || scr.waText !== 'WhatsApp') throw new Error('message links: ' + JSON.stringify(scr));
    // the WhatsApp button: the logo image at 20px, 8px before the word, on one line beside SMS
    const waBtn = () => page.evaluate(() => { const a = document.getElementById('waGo'), im = a.querySelector('img.wa-logo'), sp = a.querySelector('span'), sm = document.getElementById('smsGo'); if (!im) return null; const r = im.getBoundingClientRect(), w = sp.getBoundingClientRect(); return { loaded: im.complete && im.naturalWidth === 96 && im.naturalHeight === 96, w: Math.round(r.width), h: Math.round(r.height), gap: Math.round(w.left - r.right), word: sp.textContent, sameLine: Math.abs((r.top + r.height / 2) - (w.top + w.height / 2)) < 3, beside: Math.abs(a.getBoundingClientRect().top - sm.getBoundingClientRect().top) < 2, fits: a.scrollWidth <= a.clientWidth + 1 && a.getBoundingClientRect().right <= innerWidth, data: im.src.slice(0, 22) }; });
    let wb = await waBtn();
    if (!wb || !wb.loaded || wb.w !== 20 || wb.h !== 20 || wb.gap !== 8 || wb.word !== 'WhatsApp' || !wb.sameLine || !wb.beside || !wb.fits || wb.data !== 'data:image/png;base64,') throw new Error('WhatsApp button logo: ' + JSON.stringify(wb));
    await sleep(700); await page.screenshot({ path: path.join(OUT, 'rm-screen.png') });
    await page.click('#smsGo'); await sleep(400);
    u = await urls();
    if (!/^sms:\+8801711223344\?body=/.test(u[u.length - 1]) || !(await audit()).includes('reminder.sent')) throw new Error('SMS should open the message app and be recorded');
    await page.click('#rmCall'); await sleep(300);
    u = await urls(); if (u[u.length - 1] !== 'tel:+8801711223344') throw new Error('the big Call button should open the dialer');
    await page.evaluate(() => localStorage.removeItem('fl.lastCall'));
    await page.click('#dlg .rm-close'); await sleep(300);
    ok('reminder screen: amount due, number, big Call, SMS and WhatsApp links with the message; sending is recorded');

    // ---- no number: add it on the spot
    const n0 = (await urls()).length;
    await page.click(row('Salma') + ' [data-rcall]');
    await page.waitForSelector('#dlg[open] #rmPhone');
    if ((await urls()).length !== n0) throw new Error('no number -> nothing may be opened');
    const dis = await page.evaluate(() => ({ note: document.querySelector('#dlg .bio-msg').textContent, call: document.getElementById('rmCall').disabled, sms: getComputedStyle(document.getElementById('smsGo')).pointerEvents, op: getComputedStyle(document.getElementById('waGo')).opacity }));
    if (!/no mobile number/.test(dis.note) || !dis.call || dis.sms !== 'none' || dis.op !== '0.35') throw new Error('no-number state: ' + JSON.stringify(dis));
    wb = await waBtn(); if (!wb || !wb.loaded || wb.w !== 20) throw new Error('the logo should also show on the disabled button: ' + JSON.stringify(wb));
    await sleep(700); await page.screenshot({ path: path.join(OUT, 'rm-nonumber.png') });
    await page.fill('#rmPhone', '12345'); await page.click('#rmSave');
    await page.waitForFunction(() => /valid mobile number/.test(document.getElementById('rmErr').textContent));
    await page.fill('#rmPhone', '+8801811000222'); await page.click('#rmSave');
    await page.waitForSelector('#dlg[open] .rm-num b');
    if ((await page.textContent('.rm-num b')) !== '01811000222' || (await page.$('#rmPhone')) || (await page.evaluate(() => document.getElementById('rmCall').disabled))) throw new Error('after saving the number the same screen should be ready to call');
    if ((await svc('listCustomers')).find((c) => c.id === salma).phone !== '01811000222') throw new Error('the number was not saved to the customer');
    await page.click('#dlg .rm-close'); await sleep(300);
    ok('no number: red notice, buttons disabled, a bad number is refused, a good one is saved and the screen switches');

    // ---- customer page: the Remind tile opens the same screen; tags show there too
    await page.click('#nav [data-tab=customers]'); await page.evaluate((id) => window.__fl.showCustomer(id), karim); await sleep(600);
    if (!(await page.$('#detail-customers .dtag.noans'))) throw new Error('customer page should show the "called today" tag');
    await page.click('#detail-customers [data-act=sms]');
    await page.waitForSelector('#dlg[open] #rmCall'); await page.click('#dlg .rm-close'); await sleep(300);
    ok('customer page: the Remind tile opens the new screen; the tag shows there too');

    // ---- an untouched old Bangla template gets the new wording; an edited one is left alone
    const OLD = 'প্রিয় {name}, {shop} এ আপনার বকেয়া {due}। অনুগ্রহ করে পরিশোধ করুন। ধন্যবাদ।';
    const cur = (await svc('getSettings')).sms;
    await svc('saveSettings', { key: 'sms', value: { ...cur, template_bn: OLD } });
    let tx = (await svc('smsPreview', { customerId: karim, lang: 'bn' })).text.normalize('NFC');
    if (tx.includes('বকেয়া'.normalize('NFC')) || !tx.includes('বাকি')) throw new Error('old default template should now say বাকি: ' + tx);
    await svc('saveSettings', { key: 'sms', value: { ...cur, template_bn: OLD + ' — রফিক' } });
    tx = (await svc('smsPreview', { customerId: karim, lang: 'bn' })).text.normalize('NFC');
    if (!tx.includes('বকেয়া'.normalize('NFC'))) throw new Error('an edited template must be left as the owner wrote it');
    ok('old default Bangla template -> new wording; an edited template is untouched');

    // ---- Bangla + dark
    await page.evaluate(() => window.fl.call('local.set', { lang: 'bn', theme: 'dark' })); await sleep(600);
    await reports();
    cut = await overflow('.debt-row .da button, .debt-row .da button span, .dtag'); if (cut.length) throw new Error('cut off in the Bangla list: ' + cut.join(' | '));
    const one = await page.evaluate(() => [...document.querySelectorAll('.debt-row')].every((r) => new Set([...r.querySelectorAll('.da button')].map((x) => Math.round(x.getBoundingClientRect().top))).size === 1));
    if (!one) throw new Error('Bangla: the three buttons should stay on one row');
    await page.screenshot({ path: path.join(OUT, 'rm-list-bn.png') });
    await page.click(row('Karim') + ' [data-rsms]'); await page.waitForSelector('#dlg[open] #rmCall');
    if (await page.evaluate(() => document.getElementById('dlgForm').scrollWidth > document.getElementById('dlgForm').clientWidth + 1)) throw new Error('Bangla reminder screen scrolls sideways');
    cut = await overflow('#dlg button, #dlg a, #dlg b, #dlg span'); if (cut.length) throw new Error('cut off on the Bangla reminder screen: ' + cut.join(' | '));
    wb = await waBtn(); if (!wb || !wb.loaded || wb.w !== 20 || wb.gap !== 8 || !wb.sameLine || !wb.beside || !wb.fits) throw new Error('WhatsApp button logo (Bangla, dark): ' + JSON.stringify(wb));
    await sleep(700); await page.screenshot({ path: path.join(OUT, 'rm-screen-bn.png') });
    ok('Bangla + dark at 390 px: three buttons on one row, reminder screen fits');
    await page.click('#dlg .rm-close'); await sleep(300);
    for (const [lang, theme] of [['bn', 'light'], ['en', 'dark']]) {
      await page.evaluate(([l, t]) => window.fl.call('local.set', { lang: l, theme: t }), [lang, theme]); await sleep(600);
      await reports();
      await page.click(row('Karim') + ' [data-rsms]'); await page.waitForSelector('#dlg[open] #rmCall');
      wb = await waBtn(); if (!wb || !wb.loaded || wb.w !== 20 || wb.gap !== 8 || !wb.sameLine || !wb.beside || !wb.fits) throw new Error(`WhatsApp button logo (${lang}, ${theme}): ` + JSON.stringify(wb));
      await sleep(700); await page.screenshot({ path: path.join(OUT, `rm-wa-${lang}-${theme}.png`) });
      await page.click('#dlg .rm-close'); await sleep(300);
    }
    ok('the WhatsApp logo shows at 20 px, 8 px before the word, beside SMS: English and Bangla, light and dark, and when disabled');

    if (errs.length) throw new Error('page errors: ' + errs.join(' | '));
    console.log('\nREMINDERS TEST PASSED');
  } catch (e) {
    console.error('\nREMINDERS TEST FAILED:', e.message);
    await page.screenshot({ path: path.join(OUT, 'rm-fail.png') }).catch(() => {});
    process.exitCode = 1;
  } finally { await browser.close(); }
})();
