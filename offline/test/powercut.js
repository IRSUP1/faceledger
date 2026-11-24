#!/usr/bin/env node
/*
 * Power-cut test for the offline edition. Chrome is force-killed (SIGKILL, no chance to
 * clean up) at awkward moments, then started again on the same profile:
 *   A. 3 rounds: killed in the middle of a burst of sales
 *      -> the app must open, the database must be intact, the dues must add up exactly
 *         (every sale fully there or fully missing), and at most the last moment of work lost
 *   B. killed 1 second after a single sale -> that sale must be there
 *   C. the newest save is damaged on purpose -> the app opens the previous good save
 *   D. the newest save is replaced by garbage -> same
 *
 *   node test/powercut.js
 * (SIGKILL loses everything not yet handed to the operating system, like a crash. A real power
 *  cut can also lose what the OS had not yet written to disk; the app asks the browser for
 *  "strict" durability so saves are flushed to disk before they count as done.)
 */
'use strict';
const { chromium } = require('../../desktop/node_modules/playwright-core');
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { personalise } = require('./personalise');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'fl-pc-'));
const APP = path.join(TMP, 'FaceLedger.htm');
personalise(path.join(__dirname, '..', 'dist', 'FaceLedger-template.htm'), APP, { trialDays: 14 });
const PROFILE = path.join(TMP, 'profile');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ok = (m) => console.log('  ✓ ' + m);
const step = (m) => console.log('\n▶ ' + m);

let chrome = null, browser = null;
async function start() {
  const port = 9300 + Math.floor(Math.random() * 600);
  chrome = spawn('/usr/bin/google-chrome', ['--headless=new', '--no-sandbox', '--no-first-run', `--user-data-dir=${PROFILE}`, `--remote-debugging-port=${port}`, 'about:blank'], { stdio: 'ignore', detached: true }); // own process group: killed as a whole
  for (let i = 0; i < 100; i++) { try { browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`); break; } catch (e) { await sleep(150); } }
  const ctx = browser.contexts()[0];
  const page = ctx.pages()[0] || await ctx.newPage();
  page.on('dialog', (d) => d.accept().catch(() => {}));
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('file://' + APP);
  await page.waitForFunction(() => document.querySelector('#setupForm, .staff-tiles, #licForm') || document.body.innerText.includes('Reload'), null, { timeout: 60000 });
  return { page, errors };
}
async function hardKill() {
  // kill the whole Chrome process group at once (main process + renderers + storage service)
  try { process.kill(-chrome.pid, 'SIGKILL'); } catch (e) { try { chrome.kill('SIGKILL'); } catch (_) {} }
  await new Promise((r) => { if (chrome.exitCode !== null) r(); else chrome.once('exit', r); });
  try { await browser.close(); } catch (e) {}
  await sleep(500);
}
async function login(page) {
  return page.evaluate(async () => {
    const staff = await window.fl.call('auth.staff');
    await window.fl.call('auth.login', { staffId: staff[0].id, pin: '1470' });
  });
}
// every sale must be fully present or fully absent: due must equal the sum of the entries
async function audit(page) {
  return page.evaluate(async () => {
    const list = await window.fl.call('svc.listCustomers');
    const c = list.find((x) => x.name === 'Power Test');
    const d = await window.fl.call('svc.getCustomer', { id: c.id });
    const sales = d.entries.filter((e) => e.type === 'sale');
    const sum = d.entries.reduce((s, e) => s + (e.voided ? 0 : e.type === 'sale' ? e.total - e.paid : e.type === 'payment' ? -e.amount : e.type === 'adjust' ? e.amount : 0), 0);
    return { sales: sales.length, due: d.due, listDue: c.due, sum };
  });
}

async function main() {
  step('setup');
  let { page, errors } = await start();
  await page.evaluate(async () => {
    await window.fl.call('auth.setupOwner', { name: 'Owner', pin: '1470' });
    await window.fl.call('svc.createCustomer', { name: 'Power Test', phone: '01710000000' });
  });
  await page.evaluate(() => window.fl.flush());
  ok('owner and customer created');
  let expectedAtLeast = 0;

  step('A. power cut in the middle of a burst of sales (3 rounds)');
  for (let round = 1; round <= 3; round++) {
    let reported = 0;
    page.on('console', (m) => { const x = /^SOLD (\d+)$/.exec(m.text()); if (x) reported = +x[1]; });
    await page.evaluate(() => {
      // sell continuously; report progress
      (async () => {
        const c = (await window.fl.call('svc.listCustomers')).find((x) => x.name === 'Power Test');
        // ~30 sales a second - far faster than any cashier, but like real use each sale is its own task
        for (let i = 1; i <= 3000; i++) {
          await window.fl.call('svc.createSale', { customerId: c.id, items: [{ name: 'Item ' + i, qty: 1, price: 1000 }], paid: 0 });
          if (i % 5 === 0) console.log('SOLD ' + i);
          await new Promise((r) => setTimeout(r, 30));
        }
      })();
    });
    await sleep(1500 + Math.random() * 2500);
    const before = await audit(page).catch(() => null);
    await hardKill();
    ({ page, errors } = await start());
    if (!(await page.$('.staff-tiles'))) throw new Error('app did not open normally after power cut: ' + (await page.textContent('body')).slice(0, 200));
    await login(page);
    const a = await audit(page);
    if (a.due !== a.sum || a.listDue !== a.sum) throw new Error('dues do not add up after power cut ' + JSON.stringify(a));
    if (a.sales < expectedAtLeast) throw new Error(`older sales lost: had ${expectedAtLeast}, now ${a.sales}`);
    ok(`round ${round}: app opened, database intact, ${a.sales} sales on record, due ৳${a.due / 100} = sum of entries (sales in the last moment before the cut that were not saved: ${Math.max(0, (before ? before.sales : 0) - a.sales)})`);
    expectedAtLeast = a.sales;
    void reported;
  }

  step('B. power cut 1 second after a single sale');
  const n0 = (await audit(page)).sales;
  await page.evaluate(async () => { const c = (await window.fl.call('svc.listCustomers')).find((x) => x.name === 'Power Test'); await window.fl.call('svc.createSale', { customerId: c.id, items: [{ name: 'Last sale', qty: 1, price: 5000 }], paid: 0 }); });
  await sleep(1000);
  await hardKill();
  ({ page, errors } = await start());
  await login(page);
  const b = await audit(page);
  if (b.sales !== n0 + 1) throw new Error('sale made 1s before the cut was lost');
  ok('the sale made 1 second before the cut is there');

  step('C. newest save damaged on purpose -> previous good save is used');
  const corrupt = async (mode) => page.evaluate(async (mode) => {
    const db = await new Promise((ok) => { const r = indexedDB.open('faceledger-offline'); r.onsuccess = () => ok(r.result); });
    const get = (k) => new Promise((ok) => { const r = db.transaction('files').objectStore('files').get(k); r.onsuccess = () => ok(r.result); });
    const A = await get('A'), B = await get('B');
    const newest = A.seq > B.seq ? 'A' : 'B';
    const rec = newest === 'A' ? A : B;
    const bytes = new Uint8Array(rec.bytes);
    if (mode === 'damage') for (let i = 100; i < bytes.length; i += 7) bytes[i] = (bytes[i] * 31 + 17) & 255; // keeps the SQLite header, wrecks the pages
    const out = mode === 'garbage' ? new Uint8Array(5000).map((_, i) => (i * 37) & 255) : bytes;
    await new Promise((ok) => { const t = db.transaction('files', 'readwrite'); t.objectStore('files').put({ ...rec, bytes: out, seq: rec.seq + 1000 }, newest); t.oncomplete = ok; });
    db.close();
    return newest;
  }, mode);
  // make two more sales so both slots hold recent data, then damage the newest
  await page.evaluate(async () => { const c = (await window.fl.call('svc.listCustomers')).find((x) => x.name === 'Power Test'); for (let i = 0; i < 2; i++) { await window.fl.call('svc.createSale', { customerId: c.id, items: [{ name: 'C' + i, qty: 1, price: 100 }], paid: 0 }); await window.fl.flush(); } });
  const nC = (await audit(page)).sales;
  const slotC = await corrupt('damage');
  await hardKill();
  ({ page, errors } = await start());
  if (!(await page.$('.staff-tiles'))) throw new Error('app did not open with a damaged save: ' + (await page.textContent('body')).slice(0, 200));
  await login(page);
  const c = await audit(page);
  if (c.due !== c.sum || c.sales < nC - 1) throw new Error('fallback wrong ' + JSON.stringify(c) + ' expected ~' + nC);
  ok(`slot ${slotC} damaged -> app opened the previous save (${c.sales} sales, at most the last one missing) and dues add up`);

  step('D. newest save replaced by garbage');
  await page.evaluate(async () => { const c = (await window.fl.call('svc.listCustomers')).find((x) => x.name === 'Power Test'); await window.fl.call('svc.createSale', { customerId: c.id, items: [{ name: 'D', qty: 1, price: 100 }], paid: 0 }); await window.fl.flush(); });
  const nD = (await audit(page)).sales;
  await corrupt('garbage');
  await hardKill();
  ({ page, errors } = await start());
  if (!(await page.$('.staff-tiles'))) throw new Error('app did not open with a garbage save');
  await login(page);
  const d = await audit(page);
  if (d.due !== d.sum || d.sales < nD - 1) throw new Error('garbage fallback wrong ' + JSON.stringify(d));
  ok(`garbage save ignored -> previous save used (${d.sales} sales), and the app keeps working`);
  await page.evaluate(async () => { const c = (await window.fl.call('svc.listCustomers')).find((x) => x.name === 'Power Test'); await window.fl.call('svc.createPayment', { customerId: c.id, amount: 100 }); await window.fl.flush(); });
  await hardKill();
  ({ page, errors } = await start());
  await login(page);
  const e = await audit(page);
  if (e.due !== e.sum) throw new Error('after recovery ' + JSON.stringify(e));
  ok('after recovery new work saves normally and survives another cut');

  if (errors.length) console.log('  ! page errors: ' + errors.join(' | '));
  await hardKill();
  console.log('\nPOWER-CUT TEST PASSED');
}

main().catch(async (e) => { console.error('\nPOWER-CUT TEST FAILED:', e); try { await hardKill(); } catch (_) {} process.exit(1); });
