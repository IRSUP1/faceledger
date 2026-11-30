#!/usr/bin/env node
/* Fingerprint unlock (the Android plugin is simulated; its own rules are in FLBioPlugin.java).
 * Checks what the page and the app's own rules must do: who may turn it on, the lock screen, one
 * automatic prompt per lock, PIN fall-backs, staff permission, PIN change, and sensitive actions.
 *   xvfb-run -a node test/fingerprint.js
 */
'use strict';
const { chromium } = require('../../desktop/node_modules/playwright-core');
const fs = require('fs'); const os = require('os'); const path = require('path');
const { personalise } = require('./personalise');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'fl-fp-'));
const OUT = path.join(__dirname, 'out'); fs.mkdirSync(OUT, { recursive: true });
const APP = path.join(TMP, 'FaceLedger.htm');
personalise(path.join(__dirname, '..', 'dist', 'FaceLedger-template.htm'), APP, { trialDays: 7, name: 'Rafiq Tech' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ok = (m) => console.log('  ✓ ' + m);

// The phone side, simulated: same answers the real plugin gives.
const FAKE = () => {
  const B = window.__bio = { supported: true, users: {}, next: 'ok', prompts: 0, last: null };
  const U = (id) => (B.users[id] = B.users[id] || { on: false, fail: false, changed: false, ask: false, pinOk: false });
  window.__native = { calls: [] };
  window.Capacitor = {
    isNativePlatform: () => true, Plugins: { FLCamera: {}, FLDevice: {}, FLBio: {} }, addListener() { return { remove() {} }; },
    nativePromise(plugin, method, o) {
      if (plugin !== 'FLBio') return Promise.resolve(method === 'status' ? { notifications: true, battery: true, reopen: true, running: true, sdk: 34 } : {});
      const u = U(o.userId || '_');
      const ask = (enabling) => {
        B.prompts++; B.last = { title: o.title, subtitle: o.subtitle, negative: o.negative, userId: o.userId };
        const r = B.next;
        if (r === 'ok' && enabling) u.on = true;
        if ((r === 'failed3' || r === 'lockout') && !enabling) u.fail = true;
        return { result: r };
      };
      switch (method) {
        case 'status': { const on = B.supported && u.on; const why = !on ? '' : u.fail ? 'failed' : !u.pinOk ? 'restart' : ''; return Promise.resolve({ supported: B.supported, enabled: on, needPin: !!why, reason: why, changed: u.changed, ask: u.ask }); }
        case 'pinEntered': u.pinOk = true; u.fail = false; u.changed = false; return Promise.resolve({});
        case 'setAsk': u.ask = !!o.on; return Promise.resolve({});
        case 'disable': { const was = u.on; u.on = false; u.fail = false; u.changed = false; return Promise.resolve({ wasEnabled: was }); }
        case 'disableOthers': { const off = Object.keys(B.users).filter((id) => B.users[id].on && !(o.keep || []).includes(id)); off.forEach((id) => { B.users[id].on = false; }); return Promise.resolve({ disabled: off }); }
        case 'enable': return Promise.resolve(B.supported ? ask(true) : { result: 'unavailable' });
        case 'prompt': {
          if (!B.supported) return Promise.resolve({ result: 'unavailable' });
          if (!u.on) return Promise.resolve({ result: 'off' });
          if (B.next === 'invalidated') { u.on = false; u.changed = true; return Promise.resolve({ result: 'invalidated' }); }
          if (u.fail || !u.pinOk) return Promise.resolve({ result: 'pin', reason: u.fail ? 'failed' : 'restart' });
          return Promise.resolve(ask(false));
        }
        default: return Promise.resolve({});
      }
    },
  };
};

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, userAgent: 'Mozilla/5.0 (Linux; Android 13; SM-A145F) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36' });
  await ctx.addInitScript(FAKE);
  const page = await ctx.newPage();
  const errs = []; page.on('pageerror', (e) => errs.push(e.message));
  const bio = () => page.evaluate(() => JSON.parse(JSON.stringify(window.__bio)));
  const set = (patch) => page.evaluate((p) => Object.assign(window.__bio, p), patch);
  const setUser = (id, patch) => page.evaluate(([id, p]) => Object.assign(window.__bio.users[id], p), [id, patch]);
  const pin = async (digits) => { for (const d of digits) await page.click(`.pinpad [data-k="${d}"]`); await page.click('.pinpad [data-k=ok]'); };
  const state = () => page.evaluate(() => window.fl.call('app.state'));
  const openFp = async () => {
    await page.evaluate(() => { window.__fl.S.settingsOpen = false; });
    await page.click('#nav [data-tab=counter]'); await page.click('#nav [data-tab=settings]');
    await page.click('[data-st=privacy]:visible'); await page.waitForSelector('#hideAmt');
    if (!(await page.$('#bioOpen'))) return false;
    await page.click('#bioOpen'); await page.waitForSelector('.bio-rows'); return true;
  };
  const lock = async () => { await page.click('#lockBtn'); await page.waitForSelector('.lockscreen .lock-head'); await sleep(700); };
  try {
    await page.goto('file://' + APP);
    await page.waitForSelector('#setupForm', { timeout: 60000 });
    await page.evaluate(async () => { await window.fl.call('local.set', { lang: 'en', theme: 'light' }); await window.fl.call('auth.setupOwner', { name: 'Joytun Begum', pin: '1234' }); });
    await page.waitForSelector('#camGrid', { timeout: 30000 });
    await page.evaluate(async () => { window.__fl.S.settings = await window.fl.call('svc.saveSettings', { key: 'shop', value: { name: 'Rafiq Store' } }); });
    const owner = (await state()).me.id;
    const cashier = (await page.evaluate(() => window.fl.call('svc.saveStaff', { name: 'Rahim', role: 'cashier', pin: '5678' }))).id;
    const cust = (await page.evaluate(() => window.fl.call('svc.createCustomer', { name: 'Karim' }))).id;

    // ---- turning it on: own PIN, then one fingerprint check
    if (!(await openFp())) throw new Error('the Fingerprint unlock page should be offered on a phone with a fingerprint');
    const rows = await page.$$eval('.bio-row b', (els) => els.map((e) => e.textContent));
    if (rows.length !== 4) throw new Error('owner should see 4 rows, saw ' + rows.join(' | '));
    await page.screenshot({ path: path.join(OUT, 'fp-settings.png'), fullPage: true });
    await page.click('#bioOn + i');
    await page.waitForSelector('#dlg[open] input[name=pin]');
    await page.fill('#dlg input[name=pin]', '9999'); await page.click('#dlg button[type=submit]');
    await page.waitForFunction(() => /wrong pin/i.test(document.querySelector('#dlg .err').textContent), null, { timeout: 5000 });
    if ((await bio()).prompts !== 0 || (await bio()).users[owner].on) throw new Error('a wrong PIN must not reach the fingerprint check');
    await page.fill('#dlg input[name=pin]', '1234'); await page.click('#dlg button[type=submit]');
    await page.waitForFunction(() => document.getElementById('bioOn') && document.getElementById('bioOn').checked && !document.getElementById('dlg').open, null, { timeout: 8000 });
    let b = await bio();
    if (!b.users[owner].on || b.prompts !== 1) throw new Error('fingerprint should be on after PIN + one check: ' + JSON.stringify(b));
    if (b.last.title !== 'Unlock FaceLedger' || b.last.negative !== 'Use PIN' || !/Joytun Begum · Rafiq Store/.test(b.last.subtitle)) throw new Error('prompt texts: ' + JSON.stringify(b.last));
    ok('turning it on needs the user\'s own PIN, then one fingerprint check; the sheet says who and which shop');

    // ---- the screen locks: the sheet opens by itself, once
    await set({ next: 'cancel' });
    let p0 = (await bio()).prompts;
    await lock();
    if ((await bio()).prompts !== p0 + 1) throw new Error('the sheet should open by itself when the screen locks');
    const head = await page.evaluate(() => document.querySelector('.lock-head').innerText);
    if (!/Joytun Begum/.test(head) || !/Owner · Screen locked/.test(head) || !(await page.$('.lock-head .lock-av'))) throw new Error('lock header: ' + head);
    if (!(await page.$('#bioBtn:not([disabled])')) || !/or enter your PIN/.test(await page.textContent('.bio-or'))) throw new Error('the "Use fingerprint" button and the divider should show');
    await page.screenshot({ path: path.join(OUT, 'fp-lock.png') });
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); await sleep(900);
    if ((await bio()).prompts !== p0 + 1) throw new Error('after Cancel the sheet must not open again by itself');
    if (!(await state()).locked) throw new Error('Cancel must leave the screen locked');
    await set({ next: 'ok' });
    await page.click('#bioBtn');
    await page.waitForFunction(() => !document.querySelector('.lockscreen'), null, { timeout: 6000 });
    let st = await state();
    if (st.locked || st.me.id !== owner || (await bio()).prompts !== p0 + 2) throw new Error('the button should reopen the sheet and unlock as the same user');
    ok('lock -> the sheet opens once by itself; Cancel does not loop; the button reopens it and unlocks the same user');

    // ---- three wrong fingers: PIN only
    await set({ next: 'failed3' });
    await lock();
    await page.waitForSelector('.bio-msg');
    if (!/didn’t match 3 times/.test(await page.textContent('.bio-msg')) || !(await page.$('#bioBtn[disabled]'))) throw new Error('after 3 failures: message and a greyed-out button');
    await page.screenshot({ path: path.join(OUT, 'fp-failed.png') });
    p0 = (await bio()).prompts;
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); await sleep(600);
    if ((await bio()).prompts !== p0) throw new Error('no prompt while the PIN is required');
    await pin('1234');
    await page.waitForFunction(() => !document.querySelector('.lockscreen'), null, { timeout: 6000 });
    if ((await bio()).users[owner].fail) throw new Error('the right PIN should allow fingerprint again');
    ok('3 failed tries -> message, greyed-out button, PIN required; the PIN re-arms fingerprint');

    // ---- phone restarted since the last PIN: nothing is offered
    await setUser(owner, { pinOk: false }); await set({ next: 'ok' });
    p0 = (await bio()).prompts;
    await lock();
    if (await page.$('#bioBtn')) throw new Error('after a restart no fingerprint button should be offered');
    if ((await bio()).prompts !== p0) throw new Error('after a restart the sheet must not open');
    await pin('1234'); await page.waitForFunction(() => !document.querySelector('.lockscreen'));
    ok('after a phone restart only the PIN is asked');

    // ---- fingerprints on the phone changed: turned off, PIN, message
    await set({ next: 'invalidated' });
    await lock();
    await page.waitForSelector('.bio-msg');
    if (!/Fingerprints on this phone changed/.test(await page.textContent('.bio-msg')) || (await page.$('#bioBtn'))) throw new Error('changed fingerprints: message and no button');
    if ((await bio()).users[owner].on) throw new Error('changed fingerprints must turn the feature off');
    await pin('1234'); await page.waitForFunction(() => !document.querySelector('.lockscreen'));
    await openFp();
    if (await page.evaluate(() => document.getElementById('bioOn').checked)) throw new Error('settings should show it off after fingerprints changed');
    ok('fingerprints changed on the phone -> turned off for that user, PIN required, asked to turn it on again');

    // ---- activity log
    const log = await page.evaluate(() => window.fl.call('svc.auditLog', { limit: 100 }).then((r) => r.map((x) => x.action)));
    for (const a of ['fingerprint.on', 'fingerprint.off', 'unlock.fingerprint']) if (!log.includes(a)) throw new Error('activity log is missing ' + a + ': ' + log.slice(0, 12));
    ok('turning it on/off and fingerprint unlocks are written to the activity log');

    // ---- staff: not offered until the owner allows it; switching it off turns theirs off
    await set({ next: 'ok' });
    const login = async (name, digits) => { await page.click('#logoutBtn'); await page.click('#dlg button[type=submit]'); await page.waitForSelector('.staff-tiles'); await page.click(`.staff-tiles button:has-text("${name}")`); await pin(digits); await page.waitForSelector('#camGrid'); await sleep(300); };
    await login('Rahim', '5678');
    if (!(await openFp())) throw new Error('staff should still reach the page (sensitive actions, auto-lock)');
    if (await page.$('#bioOn')) throw new Error('staff must not be offered fingerprint while the owner switch is off');
    if (await page.$('#bioStaff')) throw new Error('only the owner sees the staff switch');
    if (!(await page.$('#bioLock[disabled]'))) throw new Error('staff should not be able to change the auto-lock time');
    let refused = false; try { await page.evaluate(() => window.fl.call('bio.enable', { pin: '5678' })); } catch (e) { refused = true; }
    if (!refused || (await bio()).users[cashier].on) throw new Error('the app must refuse to turn it on for staff while not allowed');
    await login('Joytun', '1234');
    await openFp(); await page.click('#bioStaff + i'); await sleep(600);
    await login('Rahim', '5678');
    await openFp(); await page.click('#bioOn + i'); await page.fill('#dlg input[name=pin]', '5678'); await page.click('#dlg button[type=submit]');
    await page.waitForFunction(() => document.getElementById('bioOn') && document.getElementById('bioOn').checked && !document.getElementById('dlg').open, null, { timeout: 8000 });
    p0 = (await bio()).prompts;
    await page.click('#lockBtn');
    await page.waitForFunction((n) => window.__bio.prompts === n + 1 && !document.querySelector('.lockscreen'), p0, { timeout: 8000 });
    if ((await state()).locked || (await state()).me.id !== cashier) throw new Error('fingerprint must unlock the user who was locked, nobody else');
    await login('Joytun', '1234');
    await openFp(); await page.click('#bioStaff + i'); await sleep(600);
    if ((await bio()).users[cashier].on) throw new Error('switching staff fingerprints off must turn the cashier\'s off');
    ok('staff: no fingerprint option until the owner allows it on this phone; switching it off turns theirs off');

    // ---- Switch user always needs that user's PIN
    await openFp(); await page.click('#bioOn + i'); await page.fill('#dlg input[name=pin]', '1234'); await page.click('#dlg button[type=submit]');
    await page.waitForFunction(() => document.getElementById('bioOn') && document.getElementById('bioOn').checked && !document.getElementById('dlg').open, null, { timeout: 8000 });
    await set({ next: 'cancel' }); await lock();
    p0 = (await bio()).prompts;
    await page.click('#switchUser'); await page.waitForSelector('.staff-tiles');
    await page.click('.staff-tiles button:has-text("Rahim")'); await sleep(700);
    if ((await bio()).prompts !== p0 || (await state()).me) throw new Error('Switch user must never be answered by a fingerprint');
    await pin('5678'); await page.waitForSelector('#camGrid');
    ok('Switch user always asks for that user\'s PIN');

    // ---- a changed PIN turns that user's fingerprint off
    await login('Joytun', '1234');
    await page.evaluate((id) => window.fl.call('svc.saveStaff', { id, name: 'Joytun Begum', role: 'owner', pin: '4321' }), owner);
    if ((await bio()).users[owner].on) throw new Error('changing a PIN must turn that user\'s fingerprint off');
    ok('changing a user\'s PIN turns their fingerprint off');

    // ---- "Ask again for sensitive actions"
    await set({ next: 'ok' });
    await openFp(); await page.click('#bioOn + i'); await page.fill('#dlg input[name=pin]', '4321'); await page.click('#dlg button[type=submit]');
    await page.waitForFunction(() => document.getElementById('bioOn') && document.getElementById('bioOn').checked && !document.getElementById('dlg').open, null, { timeout: 8000 });
    await page.click('#bioAsk + i'); await sleep(500);
    page.on('dialog', (d) => d.accept());
    await page.click('#nav [data-tab=customers]'); await page.evaluate((id) => window.__fl.showCustomer(id), cust); await sleep(500);
    const del = () => page.evaluate(() => document.querySelector('#detail-customers .menu [data-act=delete]').click());
    await set({ next: 'cancel' }); await del(); await sleep(700);
    if (!(await page.evaluate((id) => window.fl.call('svc.listCustomers').then((l) => l.some((c) => c.id === id)), cust))) throw new Error('a cancelled check must not delete the customer');
    await set({ next: 'usePin' }); await del();
    await page.waitForSelector('#dlg[open] input[name=pin]');
    await page.fill('#dlg input[name=pin]', '4321'); await page.click('#dlg button[type=submit]');
    await page.waitForFunction((id) => window.fl.call('svc.listCustomers').then((l) => !l.some((c) => c.id === id)), cust, { timeout: 8000 });
    ok('sensitive actions: a cancelled check stops the action; "Use PIN" asks for the PIN and then goes ahead');

    // ---- Bangla, dark: nothing cut off on the lock card and the settings page
    await page.evaluate(() => window.fl.call('local.set', { lang: 'bn', theme: 'dark' })); await sleep(600);
    await openFp();
    const cut = () => page.evaluate(() => [...document.querySelectorAll('.bio-row *, .bio-note *, .lock-head *, .bio-btn *, .bio-or *, .bio-msg')].filter((e) => e.offsetParent && (e.getBoundingClientRect().right > innerWidth + 1 || (e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflowX !== 'visible' && getComputedStyle(e).display !== 'inline'))).map((e) => e.className + ':' + e.textContent.slice(0, 20)));
    let c = await cut(); if (c.length) throw new Error('cut off in Bangla settings: ' + c.join(' | '));
    await page.screenshot({ path: path.join(OUT, 'fp-settings-bn.png'), fullPage: true });
    await set({ next: 'failed3' }); await lock(); await page.waitForSelector('.bio-msg');
    c = await cut(); if (c.length) throw new Error('cut off on the Bangla lock card: ' + c.join(' | '));
    if (!/৩ বার মেলেনি/.test(await page.textContent('.bio-msg')) || !/ফিঙ্গারপ্রিন্ট ব্যবহার করুন/.test(await page.textContent('#bioBtn'))) throw new Error('Bangla lock texts');
    await page.screenshot({ path: path.join(OUT, 'fp-lock-bn.png') });
    await pin('4321'); await page.waitForFunction(() => !document.querySelector('.lockscreen'));
    ok('Bangla + dark at 390 px: nothing cut off on the lock card or the settings page');

    // ---- a phone with no fingerprint: every option hidden, no errors
    await set({ supported: false });
    if (await openFp()) throw new Error('no fingerprint on the phone -> the page must not be offered');
    await lock();
    if ((await page.$('#bioBtn')) || (await page.$('.bio-msg'))) throw new Error('no fingerprint on the phone -> nothing on the lock card');
    await pin('4321'); await page.waitForFunction(() => !document.querySelector('.lockscreen'));
    ok('a phone with no fingerprint: every option is hidden and nothing complains');

    if (errs.length) throw new Error('page errors: ' + errs.join(' | '));
    console.log('\nFINGERPRINT TEST PASSED');
  } catch (e) {
    console.error('\nFINGERPRINT TEST FAILED:', e.message);
    await page.screenshot({ path: path.join(OUT, 'fp-fail.png') }).catch(() => {});
    process.exitCode = 1;
  } finally { await browser.close(); }
})();
