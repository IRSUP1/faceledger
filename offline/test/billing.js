#!/usr/bin/env node
/* Batch 1 UI, camera-free, from the real offline .htm: discount on a sale, return/refund,
 * edit-sale, expenses + cash book. */
'use strict';
const { chromium } = require('../../desktop/node_modules/playwright-core');
const fs = require('fs'); const os = require('os'); const path = require('path');
const { personalise } = require('./personalise');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'fl-bill-'));
const OUT = path.join(__dirname, 'out'); fs.mkdirSync(OUT, { recursive: true });
const APP = path.join(TMP, 'FaceLedger.htm');
personalise(path.join(__dirname, '..', 'dist', 'FaceLedger-template.htm'), APP, { trialDays: 7, name: 'Rafiq Tech' });
const ok = (m) => console.log('  ✓ ' + m);
const dueText = async (p, scope) => (await p.textContent(`${scope} .due-box strong`)).replace(/[^\d.]/g, '');

(async () => {
  const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const p = await b.newPage({ viewport: { width: 1280, height: 880 } });
  const errs = []; p.on('pageerror', (e) => errs.push(e.message)); p.on('console', (m) => m.type() === 'error' && errs.push(m.text()));
  p.on('dialog', (d) => d.accept()); // accept confirm() prompts
  await p.goto('file://' + APP);
  await p.waitForSelector('#setupForm', { timeout: 60000 });
  await p.click('[data-lang=en]'); await p.waitForSelector('text=Create the owner account');
  await p.fill('input[name=shop]', 'Test Shop'); await p.fill('input[name=name]', 'Owner'); await p.fill('input[name=pin]', '1234'); await p.fill('input[name=pin2]', '1234');
  await p.click('#setupForm button.primary');
  await p.waitForSelector('#camGrid', { timeout: 30000 });

  // add a customer without a camera
  await p.click('#nav [data-tab=customers]');
  await p.click('#addCust');
  await p.fill('dialog input[name=name]', 'Karim Mia');
  await p.fill('dialog input[name=phone]', '01712-000000');
  await p.click('dialog button.primary');
  await p.waitForSelector('#custList .row:has-text("Karim")');
  await p.click('#custList .row');
  await p.waitForSelector('#detail-customers h2:has-text("Karim")');
  ok('customer added (no camera)');

  // sale with discount: 2 x 100 = 200, discount 20 => 180, paid 80 => due 100
  await p.click('#detail-customers [data-act=sale]');
  await p.fill('#rows .it:nth-child(1) .nm', 'Rice');
  await p.fill('#rows .it:nth-child(1) .qt', '2');
  await p.fill('#rows .it:nth-child(1) .pr', '100');
  await p.fill('dialog input[name=discount]', '20');
  await p.fill('dialog input[name=paid]', '80');
  // net total must read 180
  await p.waitForFunction(() => document.querySelector('#sTotal')?.textContent.includes('180'), null, { timeout: 4000 });
  await p.click('dialog button.primary');
  await p.waitForFunction(() => document.querySelector('#detail-customers .due-box strong')?.textContent.includes('100'), null, { timeout: 8000 });
  ok('sale with discount: due = 180 − 80 = 100');
  if (!/Discount/.test(await p.textContent('#detail-customers'))) throw new Error('discount not shown in history');
  ok('discount shown in history');

  // return goods worth 30 => due 70
  await p.click('#detail-customers [data-act=menu]');
  await p.click('#detail-customers [data-act=return]');
  await p.fill('dialog input[name=amount]', '30');
  await p.click('dialog button.primary');
  await p.waitForFunction(() => document.querySelector('#detail-customers .due-box strong')?.textContent.includes('70'), null, { timeout: 8000 });
  ok('return reduces due to 70');
  await p.screenshot({ path: path.join(OUT, 'b01-customer.png') });

  // edit the sale: change paid to 180 (void + reopen prefilled) => sale due 0, minus return 30 => due −30 (advance)
  await p.click('#detail-customers [data-act=editsale]');
  await p.waitForSelector('dialog input[name=paid]');
  const prefDisc = await p.inputValue('dialog input[name=discount]');
  if (prefDisc !== '20') throw new Error('edit did not prefill discount: ' + prefDisc);
  await p.fill('dialog input[name=paid]', '180');
  await p.click('dialog button.primary');
  await p.waitForFunction(() => /30/.test(document.querySelector('#detail-customers .due-box strong')?.textContent || ''), null, { timeout: 8000 });
  ok('edit-sale (void + re-enter) prefilled and recomputed the due');

  // expenses + cash book
  await p.click('#nav [data-tab=reports]');
  await p.waitForSelector('.cards .stat');
  await p.click('#addExp');
  await p.fill('dialog input[name=amount]', '45');
  await p.fill('dialog input[name=category]', 'Transport');
  await p.click('dialog button.primary');
  await p.waitForSelector('[data-delexp]', { timeout: 8000 });
  const cash = await p.textContent('.panel:has-text("Cash book")');
  if (!/Expenses/.test(cash)) throw new Error('cash book missing expenses');
  ok('expense recorded and shown in the cash book');
  await p.screenshot({ path: path.join(OUT, 'b02-reports-cashbook.png') });
  // delete the expense
  await p.click('[data-delexp]');
  await p.waitForFunction(() => !document.querySelector('[data-delexp]'), null, { timeout: 8000 });
  ok('expense deleted');

  // --- Batch 2: credit limit + tag + high-due + aging ---
  await p.click('#nav [data-tab=customers]');
  await p.click('#custList .row:has-text("Karim")');
  await p.waitForSelector('#detail-customers [data-act=edit]');
  await p.click('#detail-customers [data-act=edit]');
  await p.fill('dialog input[name=credit]', '10');
  await p.fill('dialog input[name=tags]', 'vip');
  await p.click('dialog button.primary');
  await p.waitForFunction(() => /VIP/i.test(document.querySelector('#detail-customers')?.textContent || ''), null, { timeout: 8000 });
  ok('credit limit + VIP tag saved and chip shown');

  // sale that pushes the due above the 10 limit => warning appears
  await p.click('#detail-customers [data-act=sale]');
  await p.fill('#rows .it:nth-child(1) .nm', 'Oil');
  await p.fill('#rows .it:nth-child(1) .qt', '1');
  await p.fill('#rows .it:nth-child(1) .pr', '100');
  await p.fill('dialog input[name=paid]', '0');
  await p.waitForFunction(() => (document.querySelector('#creditWarn')?.textContent || '').length > 0, null, { timeout: 4000 });
  ok('over-credit-limit warning shown in the sale dialog');
  await p.click('dialog button.primary');
  await p.waitForSelector('#detail-customers .due-box');

  // high-due threshold => red alert banner on the open customer
  await p.click('#nav [data-tab=settings]');
  await p.click('[data-st=recognition]');
  await p.waitForSelector('#recForm input[name=highdue]');
  await p.fill('#recForm input[name=highdue]', '20');
  await p.click('#recForm button.primary');
  await p.waitForTimeout(400);
  await p.click('#nav [data-tab=customers]');
  await p.click('#custList .row:has-text("Karim")');
  await p.waitForFunction(() => !!document.querySelector('#detail-customers .high-due-alert'), null, { timeout: 8000 });
  ok('high-due alert banner shown when due ≥ threshold');

  // due-aging panel present in reports
  await p.click('#nav [data-tab=reports]');
  await p.waitForFunction(() => /0.?30 days/i.test(document.querySelector('#v-reports')?.textContent || ''), null, { timeout: 8000 });
  ok('due-aging panel shown in reports');
  await p.screenshot({ path: path.join(OUT, 'b02-aging.png') });

  // --- Batch 3: product catalogue, quick-sell, barcode, round-off, profit ---
  await p.click('#nav [data-tab=settings]');
  await p.click('[data-st=products]');
  await p.waitForSelector('#addProd');
  await p.click('#addProd');
  await p.fill('dialog input[name=name]', 'Cola');
  await p.fill('dialog input[name=cost]', '20');
  await p.fill('dialog input[name=price]', '29.95');
  await p.fill('dialog input[name=unit]', 'pcs');
  await p.fill('dialog input[name=category]', 'Drinks');
  await p.fill('dialog input[name=barcode]', '111222');
  await p.click('dialog button.primary');
  await p.waitForFunction(() => /Cola/.test(document.querySelector('#sbody')?.textContent || ''), null, { timeout: 8000 });
  ok('product added to the catalogue with cost + barcode');

  // turn on round-off to the nearest ৳1
  await p.click('[data-st=recognition]');
  await p.waitForSelector('#recForm select[name=roundto]');
  await p.selectOption('#recForm select[name=roundto]', '100');
  await p.click('#recForm button.primary');
  await p.waitForTimeout(400);

  // sell Cola via the quick-sell grid, then add a second via barcode scan
  await p.click('#nav [data-tab=customers]');
  await p.click('#custList .row:has-text("Karim")');
  await p.click('#detail-customers [data-act=sale]');
  await p.click('dialog #qsToggle');
  await p.click('dialog .qsp:has-text("Cola")');
  await p.waitForFunction(() => { const r = document.querySelector('#rows .it'); return r && r.querySelector('.nm').value === 'Cola'; }, null, { timeout: 4000 });
  ok('quick-sell grid added Cola with its price and unit');
  // round-off row shows (29.95 -> 30.00)
  await p.waitForFunction(() => getComputedStyle(document.querySelector('#roundRow')).display !== 'none', null, { timeout: 4000 });
  await p.waitForFunction(() => document.querySelector('#sTotal')?.textContent.includes('30'), null, { timeout: 4000 });
  ok('round-off applied: 29.95 rounded to 30.00');
  // barcode scan adds a second unit
  await p.fill('dialog #scan', '111222');
  await p.press('dialog #scan', 'Enter');
  await p.waitForFunction(() => document.querySelector('#rows .it .qt')?.value === '2', null, { timeout: 4000 });
  ok('barcode scan incremented Cola to qty 2');
  await p.screenshot({ path: path.join(OUT, 'b03-quicksell.png') });
  await p.fill('dialog input[name=paid]', '60');
  await p.click('dialog button.primary');
  await p.waitForSelector('#detail-customers .due-box');

  // profit shows in reports (Cola: price 29.95 cost 20 => margin tracked)
  await p.click('#nav [data-tab=reports]');
  await p.waitForFunction(() => /Profit/.test(document.querySelector('#v-reports')?.textContent || ''), null, { timeout: 8000 });
  if (!/Profit by product/.test(await p.textContent('#v-reports'))) throw new Error('profit-by-product panel missing');
  ok('profit stat and profit-by-product panel shown');
  await p.screenshot({ path: path.join(OUT, 'b03-profit.png') });

  // --- Batch 4: supplier, stock-in, stock levels, low-stock, stock alerts ---
  await p.click('#nav [data-tab=settings]');
  await p.click('[data-st=suppliers]');
  await p.waitForSelector('#addSup');
  await p.click('#addSup');
  await p.fill('dialog input[name=name]', 'Rahim Wholesale');
  await p.fill('dialog input[name=phone]', '01800-111111');
  await p.click('dialog button.primary');
  await p.waitForFunction(() => /Rahim/.test(document.querySelector('#sbody')?.textContent || ''), null, { timeout: 8000 });
  ok('supplier added');

  // stock-in 10 Cola @ cost 20, unpaid => owe ৳200
  await p.click('#sbody tr[data-sup]:has-text("Rahim")');
  await p.waitForSelector('dialog #stockIn');
  await p.click('dialog #stockIn');
  await p.waitForSelector('dialog #rows .it');
  await p.fill('dialog #rows .it:nth-child(1) .nm', 'Cola');
  await p.fill('dialog #rows .it:nth-child(1) .qt', '10');
  await p.fill('dialog #rows .it:nth-child(1) .pr', '20');
  await p.click('dialog #pNone');
  await p.waitForFunction(() => document.querySelector('#sTotal')?.textContent.includes('200'), null, { timeout: 4000 });
  await p.click('dialog button.primary');
  await p.waitForSelector('#sbody', { timeout: 8000 });
  ok('stock-in recorded against the supplier');

  // supplier now shows ৳200 owed
  await p.waitForFunction(() => /200/.test([...document.querySelectorAll('#sbody .num')].map((x) => x.textContent).join(' ')), null, { timeout: 8000 });
  ok('supplier ledger shows ৳200 owed');

  // products tab: Cola stock = 10 bought − 2 sold (Batch 3) = 8
  await p.click('[data-st=products]');
  await p.waitForFunction(() => { const tr = [...document.querySelectorAll('#sbody .prodtbl tbody tr')].find((r) => /Cola/.test(r.textContent)); return tr && /\b8\b/.test(tr.children[1].textContent); }, null, { timeout: 8000 });
  ok('Cola stock shows 8 (10 in − 2 sold)');

  // set a reorder point above stock -> low badge + stock alert
  await p.click('#sbody .prodtbl tr:has-text("Cola") [data-edit]');
  await p.fill('dialog input[name=reorder]', '20');
  await p.click('dialog button.primary');
  await p.waitForFunction(() => { const tr = [...document.querySelectorAll('#sbody .prodtbl tbody tr')].find((r) => /Cola/.test(r.textContent)); return tr && /low/i.test(tr.textContent); }, null, { timeout: 8000 });
  ok('low-stock badge shown once reorder point set');

  await p.click('#nav [data-tab=reports]');
  await p.waitForFunction(() => /Stock alerts/i.test(document.querySelector('#v-reports')?.textContent || ''), null, { timeout: 8000 });
  ok('stock-alerts panel shown in reports');
  await p.screenshot({ path: path.join(OUT, 'b04-stock.png') });

  // --- Batch 5: tag filter, monthly statement, enroll-from-photo button, greeting, export ---
  await p.click('#nav [data-tab=customers]');
  await p.waitForSelector('#custChips [data-f="tag:vip"]');
  await p.click('#custChips [data-f="tag:vip"]');
  await p.waitForFunction(() => { const rows = [...document.querySelectorAll('#custList .row')]; return rows.length === 1 && /Karim/.test(rows[0].textContent); }, null, { timeout: 6000 });
  await p.waitForFunction(() => /VIP/.test(document.querySelector('#custList .row')?.textContent || ''), null, { timeout: 4000 });
  ok('tag filter + VIP chip in the customer list');
  await p.click('#custChips [data-f="tag:bad-debt"]');
  await p.waitForFunction(() => document.querySelectorAll('#custList .row').length === 0, null, { timeout: 6000 });
  await p.click('#custChips [data-f="all"]');

  // monthly statement dialog
  await p.click('#custList .row:has-text("Karim")');
  await p.click('#detail-customers [data-act=menu]');
  await p.click('#detail-customers [data-act=stmt]');
  await p.waitForSelector('dialog input[name=month]');
  await p.waitForFunction(() => /Opening due/.test(document.querySelector('#stPreview')?.textContent || ''), null, { timeout: 6000 });
  ok('monthly statement dialog loads with opening/closing summary');
  await p.waitForSelector('dialog #stWa');
  await p.click('dialog [data-close]');

  // enroll-from-photo entry point exists in the register dialog
  await p.click('#addCust');
  await p.waitForSelector('dialog #fromPhoto');
  ok('enroll-from-photo button present');
  await p.click('dialog [data-close]');

  // spoken greeting toggle saves
  await p.click('#nav [data-tab=settings]');
  await p.click('[data-st=recognition]');
  await p.check('#recForm input[name=greet]');
  await p.click('#recForm button.primary');
  await p.waitForTimeout(400);
  await p.click('[data-st=about]');
  await p.click('[data-st=recognition]');
  await p.waitForSelector('#recForm input[name=greet]');
  if (!(await p.isChecked('#recForm input[name=greet]'))) throw new Error('greeting toggle did not persist');
  ok('greeting toggle saved and persisted');

  // data export writes a CSV without error
  await p.click('[data-st=backup]');
  await p.waitForSelector('#xCustCsv');
  await p.click('#xCustCsv');
  await p.waitForFunction(() => /Saved/.test(document.querySelector('#toasts')?.textContent || ''), null, { timeout: 6000 });
  ok('customer CSV export runs');
  await p.screenshot({ path: path.join(OUT, 'b05-statement.png') });

  // --- Batch 6: analytics panels in reports ---
  await p.click('#nav [data-tab=reports]');
  await p.waitForFunction(() => { const r = document.querySelector('#v-reports'); return r && /Best customers/.test(r.textContent) && /Slow payers/.test(r.textContent); }, null, { timeout: 8000 });
  ok('best-customers and slow-payers panels shown');
  if (!/Customer visits/.test(await p.textContent('#v-reports'))) throw new Error('footfall panel missing');
  ok('footfall panel shown');
  await p.screenshot({ path: path.join(OUT, 'b06-analytics.png') });

  // --- Batch 8: dark mode + park/hold a bill ---
  await p.click('#nav [data-tab=settings]');
  await p.click('[data-st=about]');
  await p.waitForSelector('#themeSel');
  await p.selectOption('#themeSel', 'dark');
  await p.waitForFunction(() => document.documentElement.dataset.theme === 'dark', null, { timeout: 4000 });
  ok('dark mode applied');
  await p.selectOption('#themeSel', 'light');
  await p.waitForFunction(() => document.documentElement.dataset.theme === 'light', null, { timeout: 4000 });

  // hold a bill, then resume it
  await p.click('#nav [data-tab=customers]');
  await p.click('#custList .row:has-text("Karim")');
  await p.click('#detail-customers [data-act=sale]');
  await p.fill('#rows .it:nth-child(1) .nm', 'Parked Item');
  await p.fill('#rows .it:nth-child(1) .qt', '2');
  await p.fill('#rows .it:nth-child(1) .pr', '45');
  await p.click('dialog #holdBill');
  await p.waitForFunction(() => !document.querySelector('#dlg[open]'), null, { timeout: 4000 });
  await p.waitForFunction(() => { const b = document.querySelector('#heldBtn'); return b && !b.classList.contains('hidden') && /1/.test(b.textContent); }, null, { timeout: 4000 });
  ok('bill parked; held badge shows 1');
  await p.click('#heldBtn');
  await p.waitForSelector('dialog [data-resume]');
  await p.click('dialog [data-resume]');
  await p.waitForFunction(() => { const r = document.querySelector('#rows .it .nm'); return r && r.value === 'Parked Item'; }, null, { timeout: 4000 });
  ok('held bill resumed into the sale dialog');
  await p.click('dialog [data-close]');

  const bad = errs.filter((e) => !/WebGL|swiftshader|GPU|favicon/i.test(e));
  if (bad.length) { console.log('  ! errors:', bad.slice(0, 6)); process.exit(1); }
  await b.close();
  console.log('\nBILLING TEST PASSED');
})().catch((e) => { console.error('\nBILLING TEST FAILED:', e.message); process.exit(1); });
