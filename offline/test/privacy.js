#!/usr/bin/env node
/* Privacy features in the real offline .htm from disk: hide-amounts (mask + tap to reveal),
 * the consent date on the customer card, and the Privacy settings tab.
 *   xvfb-run -a node test/privacy.js <fake-webcam.y4m>
 */
'use strict';
const { chromium } = require('../../desktop/node_modules/playwright-core');
const fs = require('fs'); const os = require('os'); const path = require('path');
const { personalise } = require('./personalise');
const Y4M = path.resolve(process.argv[2]);
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'fl-priv-'));
const OUT = path.join(__dirname, 'out'); fs.mkdirSync(OUT, { recursive: true });
const APP = path.join(TMP, 'FaceLedger.htm');
personalise(path.join(__dirname, '..', 'dist', 'FaceLedger-template.htm'), APP, { trialDays: 7, name: 'Rafiq Tech' });
const ok = (m) => console.log('  ✓ ' + m);

(async () => {
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome',
    args: ['--no-sandbox', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${Y4M}`, '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 860 }, permissions: ['camera'] });
  const page = await ctx.newPage();
  const errs = []; page.on('pageerror', (e) => errs.push(e.message));
  await page.goto('file://' + APP);
  await page.waitForSelector('#setupForm', { timeout: 60000 }); // trial -> straight to owner setup
  await page.click('[data-lang=en]'); await page.waitForSelector('text=Create the owner account');
  await page.fill('input[name=shop]', 'Test Shop');
  await page.fill('input[name=name]', 'Owner'); await page.fill('input[name=pin]', '1234'); await page.fill('input[name=pin2]', '1234');
  await page.click('#setupForm button.primary');
  await page.waitForSelector('#camGrid', { timeout: 30000 });

  // register a customer from the webcam, with consent + an opening due
  await page.evaluate(() => window.fl.call('local.set', { cameras: [{ id: 'c', name: 'Cam', kind: 'webcam', enabled: true }], recognition: { threshold: 0.5, margin: 0.04, mode: 'fast', intervalMs: 300, visitGapMin: 10, sound: false, minFace: 50 } }));
  await page.waitForFunction(() => window.__fl.vision && window.__fl.vision.ready, null, { timeout: 120000 });
  await page.waitForSelector('#unkBar:not(.hidden)', { timeout: 120000 });
  await page.click('#unkReg');
  await page.waitForFunction(() => +document.querySelector('#enCount').textContent >= 3, null, { timeout: 90000 });
  await page.fill('dialog input[name=name]', 'Shirin');
  await page.fill('dialog input[name=opening]', '500');
  await page.check('dialog input[name=consent]');
  await page.click('dialog button.primary');
  await page.waitForSelector('#detail-counter h2:has-text("Shirin")');
  ok('registered with consent and a ৳500 opening due');

  // consent date is shown on the card
  const consent = await page.textContent('#detail-counter');
  if (!/consent on/i.test(consent)) throw new Error('consent date not shown: ' + consent.slice(0, 200));
  ok('customer card shows the consent date');

  // amounts visible now
  if (!(await page.textContent('#detail-counter .due-box strong')).includes('500')) throw new Error('due not shown');

  // turn on hide-amounts from the counter button
  await page.click('#hideAmtBtn');
  await page.waitForFunction(() => document.querySelector('#detail-counter .due-box strong')?.textContent.trim() === '•••', null, { timeout: 5000 });
  const chip = await page.textContent('#arrivals .chip');
  if (!chip.includes('•••')) throw new Error('arrivals chip not masked: ' + chip);
  // camera overlay label must not contain the number
  const label = await page.evaluate(() => { const v = window.__fl.vision; const f = window.__fl.S.byId.get(window.__fl.S.current); return v.o.labelFor(f.id).label; });
  if (/500/.test(label)) throw new Error('camera label leaked amount: ' + label);
  await page.screenshot({ path: path.join(OUT, 'p01-hidden.png') });
  ok('amounts masked everywhere (card, list, camera overlay)');

  // tap the due-box to reveal for a moment
  await page.click('#detail-counter .due-box');
  await page.waitForFunction(() => /500/.test(document.querySelector('#detail-counter .due-box strong')?.textContent || ''), null, { timeout: 4000 });
  ok('tap-to-reveal shows the real amount briefly');

  // Privacy settings tab: retention select + hide toggle reflect state
  await page.click('#nav [data-tab=settings]');
  await page.click('[data-st=privacy]');
  await page.waitForSelector('#ret');
  if (await page.inputValue('#ret') !== '12') throw new Error('default retention not 12');
  if (!(await page.isChecked('#hideAmt'))) throw new Error('hide toggle not reflecting on');
  await page.selectOption('#ret', '6');
  await page.waitForTimeout(300);
  const saved = await page.evaluate(() => window.fl.call('svc.getSettings').then((s) => s.privacy.faceRetentionMonths));
  if (saved !== '6') throw new Error('retention not saved: ' + saved);
  await page.screenshot({ path: path.join(OUT, 'p02-privacy-settings.png') });
  ok('Privacy tab: retention saved (6 months), hide toggle in sync');

  const bad = errs.filter((e) => !/WebGL|swiftshader|GPU/i.test(e));
  if (bad.length) { console.log('  ! errors:', bad.slice(0, 5)); process.exit(1); }
  await browser.close();
  console.log('\nPRIVACY TEST PASSED');
})().catch((e) => { console.error('\nPRIVACY TEST FAILED:', e.message); process.exit(1); });
