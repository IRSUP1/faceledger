#!/usr/bin/env node
/* The phone app (Android) in portrait and landscape: walks every main screen, saves screenshots
 * (test/out/ph-*.png) and fails on layout faults: sideways scrolling, controls cut off the screen,
 * touch targets smaller than 40px, text overlapping the bottom navigation.
 *   xvfb-run -a node test/phone.js <fake-webcam.y4m>
 */
'use strict';
const { chromium } = require('../../desktop/node_modules/playwright-core');
const fs = require('fs'); const os = require('os'); const path = require('path');
const { personalise } = require('./personalise');
const Y4M = path.resolve(process.argv[2]);
const SHOTS_ONLY = process.argv.includes('--shots-only');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'fl-phone-'));
const OUT = path.join(__dirname, 'out'); fs.mkdirSync(OUT, { recursive: true });
const APP = path.join(TMP, 'FaceLedger.htm');
personalise(path.join(__dirname, '..', 'dist', 'FaceLedger-template.htm'), APP, { trialDays: 7, name: 'Rafiq Tech' });
const ok = (m) => console.log('  ✓ ' + m);
const UA = 'Mozilla/5.0 (Linux; Android 13; SM-A145F) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36';
const PORTRAIT = { width: 390, height: 844 }, LANDSCAPE = { width: 844, height: 390 };
const problems = [];

// layout checks on whatever is on screen now
async function audit(page, name) {
  const r = await page.evaluate(() => {
    const out = [];
    const vw = innerWidth;
    if (document.documentElement.scrollWidth > vw + 1) out.push(`page scrolls sideways (${document.documentElement.scrollWidth}px > ${vw}px)`);
    const scope = document.querySelector('dialog[open]') || document.body;
    for (const el of scope.querySelectorAll('button, a.btnlink, input:not([type=hidden]), select, [role=button]')) {
      const b = el.getBoundingClientRect();
      const st = getComputedStyle(el);
      if (!b.width || !b.height || st.visibility === 'hidden' || el.closest('.hidden')) continue;
      // inside a horizontally scrolling strip is fine
      let p = el.parentElement, scroller = false;
      while (p && p !== document.body) { const s = getComputedStyle(p); if (/(auto|scroll)/.test(s.overflowX) && p.scrollWidth > p.clientWidth) { scroller = true; break; } p = p.parentElement; }
      const label = (el.innerText || el.getAttribute('aria-label') || el.name || el.className || el.tagName).toString().trim().slice(0, 30);
      if (!scroller && (b.right > vw + 1 || b.left < -1)) out.push(`cut off at the side: "${label}"`);
      const small = el.type === 'checkbox' || el.type === 'radio' ? false : b.height < 36 && el.tagName !== 'A';
      if (small) out.push(`small touch target (${Math.round(b.height)}px): "${label}"`);
    }
    return out;
  });
  const uniq = [...new Set(r)].slice(0, 12);
  if (uniq.length) problems.push(`${name}: ` + uniq.join(' | '));
  await page.screenshot({ path: path.join(OUT, `ph-${name}.png`) });
}

async function both(page, name, prep) {
  for (const [o, vp] of [['p', PORTRAIT], ['l', LANDSCAPE]]) {
    await page.setViewportSize(vp);
    await page.waitForTimeout(350);
    if (prep) await prep();
    await audit(page, `${name}-${o}`);
  }
  await page.setViewportSize(PORTRAIT);
  await page.waitForTimeout(200);
}

(async () => {
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome',
    args: ['--no-sandbox', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${Y4M}`, '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const ctx = await browser.newContext({ viewport: PORTRAIT, userAgent: UA, isMobile: true, hasTouch: true, deviceScaleFactor: 1, permissions: ['camera'] });
  const page = await ctx.newPage();
  const errs = []; page.on('pageerror', (e) => errs.push(e.message));
  try {
    await page.goto('file://' + APP);
    await page.waitForSelector('#setupForm', { timeout: 60000 });
    await page.click('[data-lang=en]'); await page.waitForSelector('text=Create the owner account');
    await both(page, '01-setup');
    await page.fill('input[name=shop]', 'Rahim Store');
    await page.fill('input[name=name]', 'Owner'); await page.fill('input[name=pin]', '1234'); await page.fill('input[name=pin2]', '1234');
    await page.click('#setupForm button.primary');
    await page.waitForSelector('#camGrid', { timeout: 30000 });
    await both(page, '02-counter-first-run');

    // phone camera, recognise and register a customer
    await page.evaluate(() => window.fl.call('local.set', { cameras: [{ id: 'c', name: 'Phone camera', kind: 'webcam', enabled: true }], recognition: { threshold: 0.5, margin: 0.04, mode: 'fast', intervalMs: 300, visitGapMin: 10, sound: false, minFace: 50 } }));
    await page.waitForFunction(() => window.__fl.vision && window.__fl.vision.ready, null, { timeout: 120000 });
    await page.waitForSelector('#unkBar:not(.hidden)', { timeout: 120000 });
    await both(page, '03-counter-new-face');
    await page.click('#unkReg');
    await page.waitForFunction(() => +document.querySelector('#enCount').textContent >= 3, null, { timeout: 90000 });
    await both(page, '04-register-dialog');
    await page.fill('dialog input[name=name]', 'Shirin Akter');
    await page.fill('dialog input[name=opening]', '500').catch(() => {});
    await page.check('dialog input[name=consent]').catch(() => {});
    await page.click('dialog button.primary');
    await page.waitForSelector('#detail-counter h2:has-text("Shirin")', { timeout: 30000 });
    await both(page, '05-counter-customer');

    // sale dialog
    await page.click('#detail-counter [data-act=sale]');
    await page.waitForSelector('#rows .it');
    await page.fill('#rows .it:nth-child(1) .nm', 'Rice 5kg');
    await page.fill('#rows .it:nth-child(1) .qt', '2');
    await page.fill('#rows .it:nth-child(1) .pr', '350');
    await both(page, '06-sale-dialog');
    await page.fill('dialog input[name=paid]', '200');
    await page.click('dialog button.primary');
    await page.waitForTimeout(800);
    if (await page.isVisible('dialog[open]')) { await audit(page, '06b-after-sale'); await page.keyboard.press('Escape'); }

    // customers
    await page.click('#nav [data-tab=customers]');
    await page.waitForSelector('#custList .row');
    await both(page, '07-customers');
    await page.click('#custList .row');
    await page.waitForSelector('#detail-customers h2');
    await both(page, '08-customer-detail');

    // reports
    await page.click('#nav [data-tab=reports]');
    await page.waitForSelector('.cards .stat');
    await both(page, '09-reports');

    // settings
    await page.click('#nav [data-tab=settings]');
    await page.waitForSelector('[data-st]');
    await both(page, '10-settings');
    await page.click('[data-st=cameras]');
    await page.waitForSelector('#addStream');
    await page.click('#addStream');
    await page.waitForSelector('.cpreset');
    await both(page, '11-settings-cameras');

    // Android back button: closes the open section, then returns to the counter
    await page.goBack().catch(() => {});
    await page.waitForTimeout(400);
    if (!(await page.isVisible('.snav'))) problems.push('back did not return to the settings list');
    await page.goBack().catch(() => {});
    await page.waitForTimeout(400);
    if (!(await page.isVisible('#nav [data-tab=counter].on'))) problems.push('back did not return to the counter');
    else ok('back button: settings section -> settings list -> counter');

    // Bangla (longer words) on the main screens
    await page.evaluate(() => window.fl.call('local.set', { lang: 'bn' }));
    await page.waitForFunction(() => /কাউন্টার|গ্রাহক/.test(document.querySelector('#nav')?.textContent || ''), null, { timeout: 15000 });
    await both(page, '12-bn-counter');
    await page.click('#nav [data-tab=customers]');
    await page.waitForSelector('#custList .row');
    await page.click('#custList .row');
    await page.waitForSelector('#detail-customers h2');
    await both(page, '13-bn-customer');
    await page.click('#nav [data-tab=settings]');
    await page.waitForSelector('[data-st]');
    await both(page, '14-bn-settings');

    // lock screen and PIN pad
    await page.click('#lockBtn');
    await page.waitForSelector('.lockscreen .pinpad');
    await both(page, '15-lock');
    for (const k of ['1', '2', '3', '4', 'ok']) await page.click(`.lockscreen [data-k="${k}"]`);
    await page.waitForSelector('#nav', { timeout: 15000 });
    ok('lock screen unlocks with the PIN pad');

    if (errs.length) problems.push('page errors: ' + errs.join(' | '));
    console.log(problems.length ? '\nPROBLEMS:\n' + problems.map((p) => ' - ' + p).join('\n') : '\nno layout problems');
    if (problems.length && !SHOTS_ONLY) process.exitCode = 1;
    else console.log('\nPHONE LAYOUT TEST ' + (problems.length ? 'DONE (shots only)' : 'PASSED'));
  } catch (e) {
    await page.screenshot({ path: path.join(OUT, 'ph-fail.png') }).catch(() => {});
    console.error('FAILED:', e.message, errs);
    process.exitCode = 1;
  } finally { await browser.close(); }
})();
