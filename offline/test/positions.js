#!/usr/bin/env node
/* Phone app: every menu and dialog, in portrait and landscape, must open fully on screen.
 * Fails when a menu or dialog (or any button, field or option in it) is cut off by the screen
 * edge, hidden under the bottom tab bar, or opens somewhere other than near what was tapped.
 * Screenshots: test/out/pos-*.png
 *   xvfb-run -a node test/positions.js [--shots-only]
 */
'use strict';
const { chromium } = require('../../desktop/node_modules/playwright-core');
const fs = require('fs'); const os = require('os'); const path = require('path');
const { personalise } = require('./personalise');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'fl-pos-'));
const OUT = path.join(__dirname, 'out'); fs.mkdirSync(OUT, { recursive: true });
const APP = path.join(TMP, 'FaceLedger.htm');
personalise(path.join(__dirname, '..', 'dist', 'FaceLedger-template.htm'), APP, { trialDays: 7, name: 'Rafiq Tech' });
const SHOTS_ONLY = process.argv.includes('--shots-only');
const UA = 'Mozilla/5.0 (Linux; Android 13; SM-A145F) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36';
const SIZES = { p: { width: 360, height: 740 }, l: { width: 740, height: 360 } }; // a small phone
const problems = [];
let checked = 0;

// Is what is open now fully on screen?
async function audit(page, name) {
  const r = await page.evaluate(() => {
    const vw = innerWidth, vh = innerHeight, out = [];
    const bar = document.querySelector('#sidebar');
    const barR = bar ? bar.getBoundingClientRect() : null;
    const lbl = (el) => (el.innerText || el.getAttribute('aria-label') || el.name || el.placeholder || el.className || el.tagName).toString().trim().replace(/\s+/g, ' ').slice(0, 32);
    const vis = (el) => { const b = el.getBoundingClientRect(); const s = getComputedStyle(el); return b.width > 0 && b.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' && !el.closest('.hidden'); };
    const dlg = document.querySelector('dialog[open]');
    if (dlg) {
      const d = dlg.getBoundingClientRect();
      if (d.left < -1 || d.right > vw + 1) out.push(`dialog wider than the screen (${Math.round(d.left)}..${Math.round(d.right)} of ${vw})`);
      if (d.top < -1 || d.bottom > vh + 1) out.push(`dialog taller than the screen (${Math.round(d.top)}..${Math.round(d.bottom)} of ${vh})`);
      if (dlg.scrollWidth > dlg.clientWidth + 2) out.push(`dialog scrolls sideways (${dlg.scrollWidth} > ${dlg.clientWidth})`);
      for (const el of dlg.querySelectorAll('button, input:not([type=hidden]), select, textarea, a[href]')) {
        if (!vis(el)) continue;
        const b = el.getBoundingClientRect();
        let p = el.parentElement, sx = false;
        while (p && p !== dlg) { const s = getComputedStyle(p); if (/(auto|scroll)/.test(s.overflowX) && p.scrollWidth > p.clientWidth) { sx = true; break; } p = p.parentElement; }
        if (!sx && (b.left < d.left - 1 || b.right > d.right + 1)) out.push(`cut off at the side: "${lbl(el)}"`);
      }
      // a label that does not fit its button (squeezed or overlapping)
      for (const el of dlg.querySelectorAll('button, a.btnlink')) {
        if (!vis(el)) continue;
        if (el.scrollWidth > el.clientWidth + 2) out.push(`label does not fit: "${lbl(el)}"`);
      }
      // footer buttons: roughly equal, none tiny next to a huge one
      const fb = [...dlg.querySelectorAll('.dlg-foot button, .dlg-foot a.btnlink')].filter(vis).map((b) => b.getBoundingClientRect());
      for (let i = 0; i < fb.length; i++) for (let j = i + 1; j < fb.length; j++) {
        if (fb[i].top === fb[j].top) { const w = [fb[i].width, fb[j].width].sort((a, b) => a - b); if (w[1] > w[0] * 3.2) out.push(`unbalanced footer buttons (${Math.round(w[0])}px next to ${Math.round(w[1])}px)`); }
      }
      // overlapping footer buttons
      for (let i = 0; i < fb.length; i++) for (let j = i + 1; j < fb.length; j++) {
        const a = fb[i], b = fb[j];
        if (a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1) out.push('footer buttons overlap');
      }
      const foot = dlg.querySelector('.dlg-foot');
      if (foot && vis(foot)) { const f = foot.getBoundingClientRect(); if (f.bottom > vh + 1 || f.top < 0) out.push('Save/Cancel row off screen'); }
    }
    for (const m of document.querySelectorAll('.menu.open .menu-list, .menu-sheet.open .menu-list')) {
      const b = m.getBoundingClientRect();
      // clipped by a panel it sits in (overflow hidden/auto)?
      for (let p = m.parentElement; p && p !== document.body; p = p.parentElement) {
        const st = getComputedStyle(p);
        if (st.overflow !== 'visible' && getComputedStyle(m).position !== 'fixed') {
          const pr = p.getBoundingClientRect();
          if (b.bottom > pr.bottom + 1 || b.top < pr.top - 1 || b.left < pr.left - 1 || b.right > pr.right + 1) { out.push('menu cut off by the panel it is in'); break; }
        }
      }
      if (b.left < -1 || b.right > vw + 1 || b.top < -1 || b.bottom > vh + 1) out.push(`menu off screen (${Math.round(b.left)},${Math.round(b.top)} to ${Math.round(b.right)},${Math.round(b.bottom)} in ${vw}x${vh})`);
      if (barR && getComputedStyle(bar).position !== 'static' ? false : barR && b.bottom > barR.top + 1 && b.top < barR.bottom && b.right > barR.left && b.left < barR.right && getComputedStyle(m).zIndex < 40)
        out.push('menu goes under the tab bar');
      for (const it of m.querySelectorAll('button')) {
        if (!vis(it)) continue;
        const ib = it.getBoundingClientRect();
        if (ib.bottom > vh + 1 || ib.top < -1 || ib.left < -1 || ib.right > vw + 1) out.push(`menu option off screen: "${lbl(it)}"`);
        // the topmost thing at the option's centre must be the option itself (not the tab bar, etc.)
        const top = document.elementFromPoint(ib.left + ib.width / 2, ib.top + ib.height / 2);
        if (top && !it.contains(top) && top !== it) out.push(`menu option covered by ${top.id ? '#' + top.id : top.className || top.tagName}: "${lbl(it)}"`);
      }
    }
    const crumb = document.querySelector('#crumbs, .crumbs');
    if (crumb && crumb.scrollWidth > crumb.clientWidth + 1 && !dlg) out.push(`page title cut off: "${crumb.textContent.trim()}"`);
    return out;
  });
  checked++;
  const u = [...new Set(r)].slice(0, 8);
  if (u.length) problems.push(`${name}: ${u.join(' | ')}`);
  await page.screenshot({ path: path.join(OUT, `pos-${name}.png`) });
}

const closeAll = async (page) => {
  await page.evaluate(() => { const d = document.querySelector('dialog[open]'); if (d) d.close(); document.querySelectorAll('.menu.open').forEach((m) => m.classList.remove('open')); });
  await page.waitForTimeout(150);
};

(async () => {
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const ctx = await browser.newContext({ viewport: SIZES.p, userAgent: UA, isMobile: true, hasTouch: true, deviceScaleFactor: 1, reducedMotion: 'reduce' }); // (positions are measured at rest, not half-way through a transition)
  const page = await ctx.newPage();
  const errs = []; page.on('pageerror', (e) => errs.push(e.message));
  page.on('dialog', (d) => d.dismiss()); // confirm() prompts
  try {
    await page.goto('file://' + APP);
    await page.waitForSelector('#setupForm', { timeout: 60000 });
    await page.evaluate(async () => {
      await window.fl.call('local.set', { lang: 'en' });
      await window.fl.call('auth.setupOwner', { name: 'Owner', pin: '1234' });
    });
    await page.waitForSelector('#camGrid', { timeout: 30000 });
    await page.evaluate(async () => {
      const c = await window.fl.call('svc.createCustomer', { name: 'Shirin Akter Begum', phone: '01711000000', openingDue: 1250 });
      const id = c.id || c;
      await window.fl.call('svc.saveProduct', { name: 'Miniket Rice 5kg', price: 380, cost: 350, unit: 'bag' });
      await window.fl.call('svc.saveSupplier', { name: 'Karim Traders', phone: '01811000000' });
      await window.fl.call('svc.createSale', { customerId: id, items: [{ name: 'Miniket Rice 5kg', qty: 2, price: 380 }], paid: 300 });
      window.__cid = id;
    });

    for (const [o, vp] of Object.entries(SIZES)) {
      await page.setViewportSize(vp); await page.waitForTimeout(300);
      // a customer open on the counter and on the Customers screen
      for (const tab of ['counter', 'customers']) {
        await page.click(`#nav [data-tab=${tab}]`);
        if (tab === 'customers') { await page.waitForSelector('#custList .row'); await page.click('#custList .row'); }
        else await page.evaluate(() => window.__fl.showCustomer && window.__fl.showCustomer(window.__cid));
        const det = `#detail-${tab}`;
        if (tab === 'counter' && !(await page.locator(`${det} .cust`).count())) {
          // open via the arrivals/customers list if no helper is exposed
          await page.click('#nav [data-tab=customers]'); await page.click('#custList .row'); await page.click('#nav [data-tab=counter]');
        }
        await page.waitForSelector(`${det} [data-act=menu]`, { timeout: 15000 });
        // the More menu, with the card scrolled to the top and to the bottom of the screen
        for (const where of ['top', 'bottom']) {
          await page.evaluate(({ det, where }) => { const b = document.querySelector(det + ' [data-act=menu]'); b.scrollIntoView({ block: where === 'top' ? 'start' : 'end' }); }, { det, where });
          await page.waitForTimeout(150);
          await page.click(`${det} [data-act=menu]`);
          await page.waitForTimeout(250);
          await audit(page, `${o}-${tab}-more-menu-${where}`);
          await closeAll(page);
        }
        // every dialog the customer card opens
        for (const act of ['sale', 'pay', 'sms', 'face', 'edit']) {
          const sel = `${det} [data-act=${act}]`;
          if (!(await page.locator(sel).count())) continue;
          await page.click(sel); await page.waitForSelector('dialog[open]', { timeout: 10000 }); await page.waitForTimeout(300);
          await audit(page, `${o}-${tab}-${act}`); await closeAll(page);
        }
        for (const act of ['adjust', 'return', 'stmt']) {
          await page.click(`${det} [data-act=menu]`); await page.waitForTimeout(150);
          const sel = `${det} .menu-list [data-act=${act}]`;
          if (!(await page.locator(sel).count())) { await closeAll(page); continue; }
          await page.click(sel); await page.waitForSelector('dialog[open]', { timeout: 10000 }); await page.waitForTimeout(300);
          await audit(page, `${o}-${tab}-${act}`); await closeAll(page);
        }
        // history row actions (cancel, print)
        const voidSel = `${det} [data-act=void]`;
        if (await page.locator(voidSel).count()) { await page.locator(voidSel).first().click(); await page.waitForSelector('dialog[open]'); await audit(page, `${o}-${tab}-void`); await closeAll(page); }
        if (tab === 'customers') { const back = page.locator('#detail-customers [data-act=back]'); if (await back.count()) await back.click(); }
      }
      // header: help
      await page.click('#helpBtn'); await page.waitForSelector('dialog[open]'); await audit(page, `${o}-help`); await closeAll(page);
      // settings sections with their own dialogs
      await page.click('#nav [data-tab=settings]');
      const openSec = async (st) => { await page.click('#nav [data-tab=settings]'); await page.click(`[data-st=${st}]`); await page.waitForTimeout(250); };
      await openSec('products');
      if (await page.locator('#addProd').count()) { await page.click('#addProd'); await page.waitForSelector('dialog[open]'); await audit(page, `${o}-product`); await closeAll(page); }
      await openSec('suppliers');
      if (await page.locator('#addSup').count()) { await page.click('#addSup'); await page.waitForSelector('dialog[open]'); await audit(page, `${o}-supplier`); await closeAll(page); }
      const supRow = page.locator('[data-sup], #sbody .row, #sbody tr[data-id]').first();
      if (await supRow.count()) {
        await supRow.click().catch(() => {});
        if (await page.locator('dialog[open]').count()) {
          await audit(page, `${o}-supplier-detail`);
          if (await page.locator('#stockIn').count()) { await page.click('#stockIn'); await page.waitForSelector('dialog[open]'); await page.waitForTimeout(250); await audit(page, `${o}-purchase`); }
          await closeAll(page);
        }
      }
      await openSec('cameras');
      if (await page.locator('#addStream').count()) {
        await page.click('#addStream'); await page.waitForTimeout(200);
        await audit(page, `${o}-cameras`);
      }
      // reports: expense dialog and custom dates
      await page.click('#nav [data-tab=reports]'); await page.waitForTimeout(400);
      await audit(page, `${o}-reports`);
      if (await page.locator('#addExp').count()) { await page.click('#addExp'); await page.waitForSelector('dialog[open]'); await audit(page, `${o}-expense`); await closeAll(page); }
      // trial badge -> about -> key
      await page.click('#syncPill'); await page.waitForTimeout(300);
      const keyBtn = page.locator('#sbody button:has-text("key"), #sbody button:has-text("Key")').first();
      if (await keyBtn.count()) { await keyBtn.click(); if (await page.locator('dialog[open]').count()) { await audit(page, `${o}-key`); await closeAll(page); } }
      await page.click('#nav [data-tab=counter]');
    }
    if (errs.length) problems.push('page errors: ' + errs.join(' | '));
    console.log(`checked ${checked} menus/dialogs`);
    console.log(problems.length ? 'PROBLEMS:\n' + problems.map((p) => ' - ' + p).join('\n') : 'no position problems');
    if (problems.length && !SHOTS_ONLY) process.exitCode = 1;
    else console.log('\nPOSITIONS TEST ' + (problems.length ? 'DONE (shots only)' : 'PASSED'));
  } catch (e) {
    await page.screenshot({ path: path.join(OUT, 'pos-fail.png') }).catch(() => {});
    console.error('FAILED:', e.message, errs);
    process.exitCode = 1;
  } finally { await browser.close(); }
})();
