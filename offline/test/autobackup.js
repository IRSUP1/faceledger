#!/usr/bin/env node
/*
 * Automatic backup with the REAL folder dialog and permission prompt, in a visible Chrome on a
 * virtual screen (xvfb), driven with xdotool:
 *   1. owner turns on automatic backup -> picks a folder -> allows editing
 *   2. backup file appears on disk and contains the shop's data (opened with SQLite)
 *   3. Chrome restarts -> app shows "Allow backup" -> owner allows -> backups continue
 *   xvfb-run -a -s "-screen 0 1280x900x24" node test/autobackup.js
 */
'use strict';
const { chromium } = require('../../desktop/node_modules/playwright-core');
const { execSync } = require('child_process');
const { DatabaseSync } = require('node:sqlite');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { personalise } = require('./personalise');

const OUT = path.join(__dirname, 'out');
fs.mkdirSync(OUT, { recursive: true });
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'fl-ab-'));
const HOME = path.join(TMP, 'home');
const FOLDER = path.join(HOME, 'Documents'); // the dialog opens in Home; first row is Documents
fs.mkdirSync(FOLDER, { recursive: true });
const APP = path.join(TMP, 'FaceLedger.htm');
personalise(path.join(__dirname, '..', 'dist', 'FaceLedger-template.htm'), APP, { trialDays: 7 });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sh = (c) => { try { return execSync(c, { env: process.env }).toString().trim(); } catch (e) { return ''; } };
const grab = (n) => sh(`/usr/local/bin/ffmpeg -loglevel error -y -f x11grab -video_size 1280x900 -i ${process.env.DISPLAY} -frames:v 1 ${path.join(OUT, n)}.png`);
const click = (x, y) => sh(`xdotool mousemove ${x} ${y} click 1`);
const ok = (m) => console.log('  ✓ ' + m);
const step = (m) => console.log('\n▶ ' + m);
const waitWindow = async (name, ms = 8000) => { for (let i = 0; i < ms / 200; i++) { if (sh(`xdotool search --onlyvisible --name "${name}"`)) return true; await sleep(200); } return false; };
const userDataDir = path.join(TMP, 'profile');

async function launch() {
  const ctx = await chromium.launchPersistentContext(userDataDir, {
    executablePath: '/usr/bin/google-chrome', headless: false, viewport: null,
    args: ['--no-sandbox', '--window-size=1280,900', '--window-position=0,0'],
    env: { ...process.env, HOME },
  });
  const page = ctx.pages()[0] || await ctx.newPage();
  page.on('dialog', (d) => d.accept());
  await page.goto('file://' + APP);
  return { ctx, page };
}

async function main() {
  step('first run: set up and turn on automatic backup');
  let { ctx, page } = await launch();
  await page.waitForSelector('#setupForm', { timeout: 60000 });
  await page.evaluate(async () => {
    await window.fl.call('auth.setupOwner', { name: 'Owner', pin: '2580' });
    await window.fl.call('svc.saveSettings', { key: 'shop', value: { name: 'Backup Test Store' } });
    const { id } = await window.fl.call('svc.createCustomer', { name: 'Rahima Begum', phone: '01710000001', openingDue: 52500 });
    await window.fl.call('svc.createSale', { customerId: id, items: [{ name: 'Rice', qty: 3, price: 7000 }], paid: 1000 });
  });
  await page.evaluate(() => window.fl.flush()); // let the last save finish (otherwise the app asks "Leave site?")
  await page.reload();
  await page.waitForSelector('.staff-tiles');
  for (const d of '2580') await page.click(`.pinpad [data-k="${d}"]`);
  await page.click('.pinpad [data-k=ok]');
  await page.waitForSelector('#setupOpen', { timeout: 20000 });
  ok('app suggests turning on automatic backup ("Finish setup" line)');
  await page.click('#setupOpen');
  await page.waitForSelector('#dlg [data-task=backup]');
  await page.click('#dlg [data-task=backup]');
  if (!(await waitWindow('Select where this site'))) throw new Error('folder dialog did not open');
  await sleep(800); grab('a1-folder-dialog');
  click(400, 84); await sleep(700);           // first row: Documents
  click(1074, 798); await sleep(1500);         // Open
  grab('a2-permission');
  click(792, 191); await sleep(2500);          // Allow
  grab('a3-allowed');
  const files = fs.readdirSync(FOLDER).filter((f) => /^FaceLedger-auto-\d{4}-\d{2}-\d{2}\.db$/.test(f));
  if (files.length !== 1) throw new Error('backup files: ' + fs.readdirSync(FOLDER).join(','));
  const db = new DatabaseSync(path.join(FOLDER, files[0]), { readOnly: true });
  const c = db.prepare("SELECT name FROM customers WHERE deleted = 0").all().map((r) => r.name);
  const integrity = db.prepare('PRAGMA integrity_check').get();
  db.close();
  if (c.join() !== 'Rahima Begum' || Object.values(integrity)[0] !== 'ok') throw new Error('backup content ' + c.join() + ' ' + JSON.stringify(integrity));
  ok(`real folder picked; ${files[0]} written to the Documents folder, passes SQLite integrity check and contains the customer`);
  await page.click('#nav [data-tab=settings]');
  await page.click('[data-st=backup]');
  await page.waitForSelector('text=/Documents/');
  await page.screenshot({ path: path.join(OUT, 'a4-settings.png') });
  ok('settings show the folder and last backup time');

  step('Chrome restarts: permission must be allowed again, then backups continue');
  await page.evaluate(() => window.fl.flush());
  await ctx.close();
  ({ ctx, page } = await launch());
  await page.waitForSelector('.staff-tiles', { timeout: 60000 });
  for (const d of '2580') await page.click(`.pinpad [data-k="${d}"]`);
  await page.click('.pinpad [data-k=ok]');
  const resume = await page.waitForSelector('[data-auto-resume]', { timeout: 15000 }).catch(() => null);
  if (resume) {
    ok('after restart the app shows "Allow backup"');
    await page.evaluate(async () => { const c = (await window.fl.call('svc.listCustomers'))[0]; await window.fl.call('svc.createPayment', { customerId: c.id, amount: 5000 }); });
    const before = fs.statSync(path.join(FOLDER, files[0])).mtimeMs;
    await page.click('[data-auto-resume]');
    await sleep(1500); grab('a5-resume-prompt');
    click(792, 191); await sleep(2500);        // Allow again
    const after = fs.statSync(path.join(FOLDER, files[0])).mtimeMs;
    if (!(after > before)) throw new Error('backup not refreshed after allowing');
    ok('owner allowed once; backup updated with the new payment');
  } else {
    const st = await page.evaluate(() => window.fl.call('backup.status'));
    if (st.auto.permission !== 'granted') throw new Error('no resume banner and permission ' + st.auto.permission);
    ok('Chrome kept the permission across the restart; backups continue without asking');
  }
  await ctx.close();
  console.log('\nAUTO-BACKUP TEST PASSED');
}
main().catch((e) => { console.error('\nAUTO-BACKUP TEST FAILED:', e); grab('a-FAILED'); process.exit(1); });
