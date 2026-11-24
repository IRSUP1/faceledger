#!/usr/bin/env node
/* At-rest encryption lifecycle (camera-free): turn on protection, reload into the lock screen,
 * unlock with the passcode and with the recovery code, confirm data survives, then turn it off. */
'use strict';
const { chromium } = require('../../desktop/node_modules/playwright-core');
const fs = require('fs'); const os = require('os'); const path = require('path');
const { personalise } = require('./personalise');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'fl-enc-'));
const OUT = path.join(__dirname, 'out'); fs.mkdirSync(OUT, { recursive: true });
const APP = path.join(TMP, 'FaceLedger.htm');
personalise(path.join(__dirname, '..', 'dist', 'FaceLedger-template.htm'), APP, { trialDays: 7, name: 'Rafiq Tech' });
const ok = (m) => console.log('  ✓ ' + m);

async function login(p) {
  await p.waitForSelector('.staff-tiles, #camGrid', { timeout: 30000 });
  if (await p.$('.staff-tiles')) {
    await p.click('.staff-tiles .staff, .staff-tiles button');
    for (const d of '1234') await p.click(`.pinpad [data-k="${d}"]`);
    await p.click('.pinpad [data-k=ok]');
  }
  await p.waitForSelector('#camGrid', { timeout: 30000 });
}
const dueOf = async (p) => p.evaluate(async () => (await window.fl.call('svc.listCustomers'))[0].due);

(async () => {
  const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const p = await b.newPage({ viewport: { width: 1280, height: 880 } });
  const errs = []; p.on('pageerror', (e) => errs.push(e.message)); p.on('console', (m) => m.type() === 'error' && errs.push(m.text()));
  p.on('dialog', (d) => d.accept());
  await p.goto('file://' + APP);
  await p.waitForSelector('#setupForm', { timeout: 60000 });
  await p.click('[data-lang=en]'); await p.waitForSelector('text=Create the owner account');
  await p.fill('input[name=shop]', 'Secure Shop'); await p.fill('input[name=name]', 'Owner'); await p.fill('input[name=pin]', '1234'); await p.fill('input[name=pin2]', '1234');
  await p.click('#setupForm button.primary');
  await p.waitForSelector('#camGrid', { timeout: 30000 });

  // a customer with a due, so there is data to protect
  await p.click('#nav [data-tab=customers]');
  await p.click('#addCust');
  await p.fill('dialog input[name=name]', 'Karim Mia');
  await p.fill('dialog input[name=opening]', '500');
  await p.click('dialog button.primary');
  await p.waitForSelector('#custList .row:has-text("Karim")');
  if (await dueOf(p) !== 50000) throw new Error('setup due wrong');
  ok('shop set up with a customer owing 500');

  // turn on device protection
  await p.click('#nav [data-tab=settings]');
  await p.click('[data-st=privacy]');
  await p.waitForSelector('#vOn');
  await p.click('#vOn');
  await p.fill('dialog input[name=p1]', '2580');
  await p.fill('dialog input[name=p2]', '2580');
  await p.click('dialog button.primary');
  await p.waitForSelector('dialog .keybox');
  const recovery = (await p.textContent('dialog .keybox')).trim();
  if (!/^[2-9A-Z]{4}(-[2-9A-Z]{4}){4}$/.test(recovery)) throw new Error('recovery code format: ' + recovery);
  await p.check('dialog input[name=saved]');
  await p.click('dialog button.primary');
  await p.waitForFunction(() => /protected/i.test(document.querySelector('#vaultBox')?.textContent || ''), null, { timeout: 8000 });
  ok('protection on; recovery code issued (' + recovery + ')');

  // reload -> the lock screen appears; wrong secret is rejected
  await p.reload();
  await p.waitForSelector('#flLock', { timeout: 30000 });
  await p.fill('#flPass', 'wrong-pass');
  await p.click('#flLockForm button');
  await p.waitForFunction(() => /Wrong/i.test(document.querySelector('#flPassErr')?.textContent || ''), null, { timeout: 6000 });
  ok('lock screen shown after reload; wrong passcode rejected');

  // correct passcode unlocks, data intact
  await p.fill('#flPass', '2580');
  await p.click('#flLockForm button');
  await login(p);
  if (await dueOf(p) !== 50000) throw new Error('due lost after unlock');
  ok('passcode unlocked the device; data intact (due still 500)');

  // reload again -> unlock with the RECOVERY CODE
  await p.reload();
  await p.waitForSelector('#flLock', { timeout: 30000 });
  await p.fill('#flPass', recovery);
  await p.click('#flLockForm button');
  await login(p);
  if (await dueOf(p) !== 50000) throw new Error('recovery unlock lost data');
  ok('recovery code unlocked the device; data intact');

  // confirm the stored slots are actually encrypted (no sqlite header, has an envelope)
  const encState = await p.evaluate(() => new Promise((res, rej) => {
    const r = indexedDB.open('faceledger-offline');
    r.onerror = () => rej(new Error('idb open failed'));
    r.onsuccess = () => {
      const db = r.result;
      if (!db.objectStoreNames.contains('files')) return rej(new Error('no files store'));
      const tx = db.transaction('files').objectStore('files').getAll();
      tx.onerror = () => rej(tx.error);
      tx.onsuccess = () => res(tx.result.map((v) => ({ enc: !!(v && v.enc), hasBytes: !!(v && v.bytes) })));
    };
  }));
  if (!encState.some((s) => s.enc)) throw new Error('slots not encrypted at rest');
  ok('database slots are encrypted at rest in IndexedDB');

  // turn protection off -> reload no longer locks
  await p.click('#nav [data-tab=settings]');
  await p.click('[data-st=privacy]');
  await p.waitForSelector('#vOff');
  await p.click('#vOff');
  await p.fill('dialog input[name=secret]', '2580');
  await p.click('dialog button.primary');
  await p.waitForFunction(() => /Turn on protection|turn on/i.test(document.querySelector('#vaultBox')?.textContent || ''), null, { timeout: 8000 });
  await p.reload();
  await login(p); // boots straight to login, no lock screen
  if (await dueOf(p) !== 50000) throw new Error('data lost after turning protection off');
  ok('protection turned off; app boots without the lock screen; data intact');

  await p.screenshot({ path: path.join(OUT, 'enc-done.png') });
  const bad = errs.filter((e) => !/WebGL|swiftshader|GPU|favicon/i.test(e));
  if (bad.length) throw new Error('page errors: ' + bad.join(' | '));
  console.log('\nENCRYPTION TEST PASSED');
  await b.close();
})().catch((e) => { console.error('\nENCRYPTION TEST FAILED:', e.message); process.exit(1); });
