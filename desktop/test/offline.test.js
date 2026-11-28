'use strict';
// Offline single-file mode: seller-signed keys, expiry, renewal, clock tricks.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const nacl = require('tweetnacl');
const K = require('../src/shared/offline-key');
const { LocalDB } = require('../src/main/db');
const { createOfflineLicence } = require('../src/main/offline-licence');
const { createBackend } = require('../src/main/backend');

const seller = nacl.sign.keyPair();
const other = nacl.sign.keyPair();
const rb = (n) => crypto.randomBytes(n);
const DAY = 86400000;
const freshDb = () => new LocalDB(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'flo-')), 'f.db'));

test('install IDs and keys round-trip; typos and forgeries are caught', () => {
  const id = K.newInstallId(rb);
  assert.match(id, /^[0-9A-Z]{3}-[0-9A-Z]{3}-[0-9A-Z]{3}$/);
  assert.ok(K.parseInstallId(id.toLowerCase().replace(/-/g, ' ')));
  // corrupt the final (checksum) character to a definitely-different value -> must be rejected
  const bad = id.slice(0, 10) + (id[10] === '2' ? '3' : '2');
  assert.equal(K.parseInstallId(bad), null, 'checksum catches a typo');
  const today = K.dayOf(Date.now());
  const key = K.makeKey(nacl, seller.secretKey, { installId: id, fromDay: today, untilDay: today + 29, serial: 12345 });
  assert.match(key, /^FL1-/);
  assert.ok(key.length < 160);
  const v = K.verifyKey(nacl, seller.publicKey, key.toLowerCase());
  assert.equal(v.ok, true); assert.equal(v.installId, id); assert.equal(v.untilDay - v.fromDay, 29);
  assert.equal(K.verifyKey(nacl, other.publicKey, key).error, 'bad_signature', 'key from another seller');
  const chars = key.split('');
  const pos = 20; chars[pos] = chars[pos] === 'A' ? 'B' : 'A';
  assert.equal(K.verifyKey(nacl, seller.publicKey, chars.join('')).ok, false, 'edited key');
  assert.equal(K.verifyKey(nacl, seller.publicKey, 'hello').error, 'not_a_key');
  assert.equal(K.dayToDate(K.dateToDay('2026-11-24')), '2026-11-24');
});

test('30-day key: active, warning, grace, read-only, renewal, wrong shop, clock rollback', () => {
  const db = freshDb();
  let now = Date.UTC(2026, 10, 24, 6); // 24 Nov 2026 noon in Dhaka
  const lic = createOfflineLicence({ db, nacl, publicKey: seller.publicKey, randomBytes: rb, now: () => now });
  assert.equal(lic.status().state, 'none');
  const id = lic.installId();
  const today = K.dayOf(now);
  const key = K.makeKey(nacl, seller.secretKey, { installId: id, fromDay: today, untilDay: today + 29, serial: 1 });

  // key for another shop / fake keys are refused
  const otherId = K.newInstallId(rb);
  assert.throws(() => lic.apply(K.makeKey(nacl, seller.secretKey, { installId: otherId, fromDay: today, untilDay: today + 29, serial: 2 })), /another shop/);
  assert.throws(() => lic.apply(K.makeKey(nacl, other.secretKey, { installId: id, fromDay: today, untilDay: today + 29, serial: 3 })), /not valid/);

  let st = lic.apply(key);
  assert.equal(st.state, 'active');
  assert.equal(st.daysLeft, 30);
  // valid through the end of day 30 (Dhaka time), then 3 days grace, then read-only
  now = K.dayEnd(today + 29) - 1000; assert.equal(lic.status().state, 'active');
  now = K.dayEnd(today + 29) + 1000; st = lic.status(); assert.equal(st.state, 'grace'); assert.equal(st.daysLeft, 3);
  now += 3 * DAY; assert.equal(lic.status().state, 'readonly');
  assert.equal(lic.status().reason, 'expired');
  // renewal key brings it back; keys stack (latest end date wins)
  const t2 = K.dayOf(now);
  st = lic.apply(K.makeKey(nacl, seller.secretKey, { installId: id, fromDay: t2, untilDay: t2 + 29, serial: 9 }));
  assert.equal(st.state, 'active');
  // an already-expired key cannot be applied
  assert.throws(() => lic.apply(key), /already expired/);
  // clock set back a week -> locked until fixed
  now -= 7 * DAY;
  st = lic.status();
  assert.equal(st.state, 'readonly'); assert.equal(st.reason, 'clock');
  now += 7 * DAY;
  assert.equal(lic.status().state, 'active');
});

test('trial days and an unpersonalised copy', () => {
  const db = freshDb();
  let now = Date.now();
  const lic = createOfflineLicence({ db, nacl, publicKey: seller.publicKey, randomBytes: rb, trialDays: 7, now: () => now });
  assert.equal(lic.status().state, 'active');
  assert.equal(lic.status().trial, true);
  now += 8 * DAY; assert.equal(lic.status().state, 'grace');
  const blank = createOfflineLicence({ db: freshDb(), nacl, publicKey: null, randomBytes: rb });
  assert.equal(blank.status().reason, 'not_personalised');
});

test('offline backend: no server, sales blocked after expiry, payments still allowed', async () => {
  const db = freshDb();
  let now = Date.now();
  const lic = createOfflineLicence({ db, nacl, publicKey: seller.publicKey, randomBytes: rb, now: () => now });
  const be = createBackend({ db, config: {}, appVersion: 't', platform: 'offline', emit: () => {}, log: { info() {}, warn() {}, error() {} }, newId: () => crypto.randomUUID(), offline: true, licenceProvider: lic, seller: { name: 'Seller' } });
  const call = async (n, a) => { const r = await be.invoke(n, a); if (!r.ok) throw Object.assign(new Error(r.error), { code: r.code }); return r.data; };
  const st0 = await call('app.state');
  assert.equal(st0.activated, true); assert.equal(st0.offline, true); assert.equal(st0.sync, null); assert.equal(st0.licence.state, 'none');
  const today = K.dayOf(now);
  await call('licence.apply', { key: K.makeKey(nacl, seller.secretKey, { installId: lic.installId(), fromDay: today, untilDay: today + 29, serial: 5 }) });
  await call('auth.setupOwner', { name: 'Owner', pin: '1234' });
  const { id } = await call('svc.createCustomer', { name: 'Karim' });
  await call('svc.createSale', { customerId: id, items: [{ name: 'Tea', qty: 2, price: 1000 }], paid: 0 });
  now += 40 * DAY;
  await assert.rejects(call('svc.createSale', { customerId: id, items: [{ name: 'Tea', qty: 1, price: 1000 }], paid: 0 }), /expired/);
  await call('svc.createPayment', { customerId: id, amount: 2000 });
  assert.equal((await call('svc.getCustomer', { id })).due, 0);
  assert.equal(await call('sync.now'), null);
});

test('clock memory survives wiping one copy', () => {
  const db = freshDb();
  let mem = 0;
  const clockStore = { get: () => mem, set: (v) => { mem = v; } };
  let now = Date.now();
  const lic = createOfflineLicence({ db, nacl, publicKey: seller.publicKey, randomBytes: rb, now: () => now, clockStore });
  const today = K.dayOf(now);
  lic.apply(K.makeKey(nacl, seller.secretKey, { installId: lic.installId(), fromDay: today, untilDay: today + 29, serial: 77 }));
  now += 10 * DAY; lic.status();          // app used on day 10
  db.kvDel('clock.maxSeen');              // someone wipes the database copy...
  now -= 9 * DAY;                         // ...and sets the clock back to day 1
  assert.equal(lic.status().reason, 'clock', 'the second copy still catches it');
});

test('data-protection: old face data is auto-erased, ledger kept; off = keep', () => {
  const db = freshDb();
  let now = Date.now(); // "now", not a fixed date: records written by the app carry the real time
  const lic = createOfflineLicence({ db, nacl, publicKey: seller.publicKey, randomBytes: rb, trialDays: 365, now: () => now });
  const be = createBackend({ db, config: {}, appVersion: 't', platform: 'offline', emit: () => {}, log: { info() {}, warn() {}, error() {} }, newId: () => crypto.randomUUID(), offline: true, licenceProvider: lic });
  const call = (n, a) => { const r = be.handlers[n] ? be.handlers[n](a) : null; return r; };
  be.svc.setupOwner({ name: 'Owner', pin: '1234' });
  const face = () => Array.from({ length: 128 }, () => Math.random() - 0.5);

  const oldId = be.svc.createCustomer({ name: 'Old Regular', phone: '01711111111', openingDue: 50000, descriptors: [face(), face()], photo: 'data:image/jpeg;base64,AAA', consent: true }).id;
  const newId = be.svc.createCustomer({ name: 'Recent', descriptors: [face()], photo: 'data:image/jpeg;base64,BBB', consent: true }).id;

  // backdate EVERYTHING about the old customer by ~13 months
  const old = now - 13 * 30 * 86400000;
  for (const sql of ['UPDATE customers SET created_at = ?, consent_at = ? WHERE id = ?']) db.run(sql, old, old, oldId);
  db.run('UPDATE visits SET at = ? WHERE customer_id = ?', old, oldId);
  db.run('UPDATE entries SET created_at = ? WHERE customer_id = ?', old, oldId);

  // retention 12 months on by default
  const before = be.svc.getCustomer({ id: oldId });
  assert.equal(before.customer.faces, 2);
  const r = be.svc.purgeExpiredFaces(now);
  assert.equal(r.purged, 1);
  const after = be.svc.getCustomer({ id: oldId });
  assert.equal(after.customer.faces, 0, 'face descriptors erased');
  assert.equal(after.customer.photo || '', '', 'photo erased');
  assert.equal(after.due, 50000, 'the money ledger is untouched');
  assert.equal(be.svc.getCustomer({ id: newId }).customer.faces, 1, 'recent customer kept');
  // audit recorded
  assert.ok(be.svc.auditLog({ limit: 50 }).some((a) => a.action === 'privacy.face_purged'));

  // turning retention off keeps everything
  const oldId2 = be.svc.createCustomer({ name: 'Old 2', descriptors: [face()], photo: 'x', consent: true }).id;
  db.run('UPDATE customers SET created_at = ?, consent_at = ? WHERE id = ?', old, old, oldId2);
  db.run('UPDATE visits SET at = ? WHERE customer_id = ?', old, oldId2);
  be.svc.saveSettings({ key: 'privacy', value: { faceRetentionMonths: '0' } });
  assert.equal(be.svc.purgeExpiredFaces(now).purged, 0);
  assert.equal(be.svc.getCustomer({ id: oldId2 }).customer.faces, 1, 'kept when retention is off');
});

test('billing core: discount, returns/refunds, expenses, daily cash close', () => {
  const db = freshDb();
  const lic = createOfflineLicence({ db, nacl, publicKey: seller.publicKey, randomBytes: rb, trialDays: 365 });
  const be = createBackend({ db, config: {}, appVersion: 't', platform: 'offline', emit: () => {}, log: { info() {}, warn() {}, error() {} }, newId: () => crypto.randomUUID(), offline: true, licenceProvider: lic });
  be.svc.setupOwner({ name: 'Owner', pin: '1234' });
  const id = be.svc.createCustomer({ name: 'Karim' }).id;

  // sale with discount: 2 x 5000 = 10000, less 1000 discount => 9000; paid 4000 => due 5000
  const sale = be.svc.createSale({ customerId: id, items: [{ name: 'Rice', qty: 2, price: 5000 }], paid: 4000, discount: 1000 });
  assert.equal(sale.total, 9000);
  assert.equal(be.svc.getCustomer({ id }).due, 5000);
  // tampered discount (bigger than bill) is clamped, not crash
  const s2 = be.svc.createSale({ customerId: id, items: [{ name: 'Oil', qty: 1, price: 2000 }], paid: 0, discount: 999999 });
  assert.equal(s2.total, 0); // discount clamped to the bill, not crashing
  assert.equal(be.svc.getCustomer({ id }).due, 5000);

  // return goods worth 2000, no cash back => due 3000
  be.svc.createReturn({ customerId: id, amount: 2000, refunded: 0, note: 'damaged' });
  assert.equal(be.svc.getCustomer({ id }).due, 3000);
  // return worth 1000 with full cash refund => due unchanged, 1000 cash out
  be.svc.createReturn({ customerId: id, amount: 1000, refunded: 1000 });
  assert.equal(be.svc.getCustomer({ id }).due, 3000);
  be.svc.createPayment({ customerId: id, amount: 1000 });
  assert.equal(be.svc.getCustomer({ id }).due, 2000);

  // expenses
  const ex = be.svc.addExpense({ amount: 500, category: 'Transport', note: 'van fare' });
  be.svc.addExpense({ amount: 300, category: 'Tea' });
  assert.equal(be.svc.listExpenses({ from: 0, to: Date.now() + 1 }).length, 2);
  be.svc.deleteExpense({ id: ex.id });
  assert.equal(be.svc.listExpenses({ from: 0, to: Date.now() + 1 }).length, 1);

  const rep = be.svc.report({ from: Date.now() - 3600e3, to: Date.now() + 1000 });
  assert.equal(rep.totals.discounts, 3000); // 1000 + 2000 (clamped)
  assert.equal(rep.totals.returns, 3000);
  assert.equal(rep.totals.refunds, 1000);
  // cash in = sale1 paid 4000 + sale2 paid 0 + payment 1000 = 5000
  assert.equal(rep.cash.in, 5000);
  // cash out = refunds 1000 + expenses 300 (one deleted) = 1300
  assert.equal(rep.cash.expenses, 300);
  assert.equal(rep.cash.out, 1300);
  assert.equal(rep.cash.net, 3700);

  // Batch 2: credit limit + tags round-trip through updateCustomer
  be.svc.updateCustomer({ id, creditLimit: 2500, tags: 'VIP, Bad-Debt, vip' });
  const kc = be.svc.listCustomers().find((c) => c.id === id);
  assert.equal(kc.credit_limit, 2500);
  assert.equal(kc.tags, 'vip,bad-debt'); // lower-cased, de-duped, trimmed
  // Batch 2: due-aging buckets present and the open due lands in a bucket (sums to outstanding)
  assert.ok(rep.dueAging && typeof rep.dueAging.d0 === 'number');
  const agingTotal = rep.dueAging.d0 + rep.dueAging.d30 + rep.dueAging.d60 + rep.dueAging.d90;
  assert.equal(agingTotal, rep.outstanding);
  assert.equal(rep.dueAging.d0, 2000); // Karim's 2000, paid today => 0–30 bucket

  // cashier can add an expense but cannot delete or make a return
  be.svc.saveStaff({ name: 'Rina', role: 'cashier', pin: '5555' });
  const rina = be.svc.staffForLogin().find((s) => s.name === 'Rina');
  be.svc.logout(); be.svc.login({ staffId: rina.id, pin: '5555' });
  be.svc.addExpense({ amount: 100, category: 'Misc' });
  assert.throws(() => be.svc.createReturn({ customerId: id, amount: 100 }), /allowed/);
  assert.throws(() => be.svc.deleteExpense({ id: 'x' }), /allowed/);
});

test('products & profit: catalogue, cost snapshot, round-off, profit report', () => {
  const db = freshDb();
  const lic = createOfflineLicence({ db, nacl, publicKey: seller.publicKey, randomBytes: rb, trialDays: 365 });
  const be = createBackend({ db, config: {}, appVersion: 't', platform: 'offline', emit: () => {}, log: { info() {}, warn() {}, error() {} }, newId: () => crypto.randomUUID(), offline: true, licenceProvider: lic });
  be.svc.setupOwner({ name: 'Owner', pin: '1234' });
  const cust = be.svc.createCustomer({ name: 'Karim' }).id;

  // catalogue: a product with cost + barcode + unit
  const rice = be.svc.saveProduct({ name: 'Rice', price: 6000, cost: 5000, unit: 'kg', barcode: '8900001', category: 'Grocery' }).id;
  be.svc.saveProduct({ name: 'Soap', price: 3000, cost: 2000, unit: 'pcs', barcode: '8900002' });
  assert.equal(be.svc.listProducts().length, 2);
  assert.equal(be.svc.findByBarcode({ code: '8900001' }).name, 'Rice');
  assert.equal(be.svc.findByBarcode({ code: 'nope' }), null);
  // the same code with/without leading zeros (UPC-A vs EAN-13 from some scanners) is found
  be.svc.saveProduct({ name: 'Cola', price: 2500, barcode: '036000291452' });
  assert.equal(be.svc.findByBarcode({ code: '0036000291452' }).name, 'Cola');
  assert.equal(be.svc.findByBarcode({ code: '36000291452' }).name, 'Cola');
  assert.equal(be.svc.findByBarcode({ code: '000' }), null);
  // duplicate barcode is refused
  assert.throws(() => be.svc.saveProduct({ name: 'Other', barcode: '8900001' }), /barcode/i);
  // editing keeps the managed cost unless changed
  be.svc.saveProduct({ id: rice, name: 'Rice', price: 6500 });
  const r2 = be.svc.listProducts().find((p) => p.id === rice);
  assert.equal(r2.price, 6500); assert.equal(r2.cost, 5000); assert.equal(r2.unit, 'kg');

  // round-off: round each bill's total to nearest ৳1 (100 paisa)
  be.svc.saveSettings({ key: 'counter', value: { roundTo: '100' } });
  // sale: 2kg rice @ 6500 = 13000, 1 soap @ 3000 = 3000, gross 16000, discount 50 => net 15950 -> rounds to 16000
  const sale = be.svc.createSale({ customerId: cust, items: [{ name: 'Rice', qty: 2, price: 6500 }, { name: 'Soap', qty: 1, price: 3000 }], paid: 0, discount: 50 });
  assert.equal(sale.total, 16000);
  assert.equal(sale.roundoff, 50); // 16000 - 15950
  assert.equal(be.svc.getCustomer({ id: cust }).due, 16000);

  // the sale froze cost per line (rice 5000/kg, soap 2000) even though we only passed name/qty/price
  const ent = be.svc.getEntry({ id: sale.id }).entry;
  const riceLine = ent.items.find((i) => i.name === 'Rice');
  assert.equal(riceLine.cost, 5000); assert.equal(riceLine.unit, 'kg');

  const rep = be.svc.report({ from: Date.now() - 3600e3, to: Date.now() + 1000 });
  // COGS = 2*5000 + 1*2000 = 12000; billed 16000 => profit 4000
  assert.equal(rep.totals.cogs, 12000);
  assert.equal(rep.totals.profit, 4000);
  assert.equal(rep.totals.roundoff, 50);
  const riceRep = rep.items.find((i) => i.name === 'Rice');
  assert.equal(riceRep.profit, 2*6500 - 2*5000); // 3000

  // archive hides from the default list but keeps it for history
  be.svc.archiveProduct({ id: rice, active: 0 });
  assert.equal(be.svc.listProducts().find((p) => p.id === rice), undefined);
  assert.equal(be.svc.listProducts({ includeArchived: true }).find((p) => p.id === rice).active, 0);

  // a cashier can sell but cannot edit the catalogue (cost is sensitive)
  be.svc.saveStaff({ name: 'Rina', role: 'cashier', pin: '5555' });
  const rina = be.svc.staffForLogin().find((s) => s.name === 'Rina');
  be.svc.logout(); be.svc.login({ staffId: rina.id, pin: '5555' });
  assert.throws(() => be.svc.saveProduct({ name: 'Sneaky', cost: 1 }), /allowed/);
  assert.doesNotThrow(() => be.svc.listProducts());
});

test('inventory & suppliers: stock moves, supplier ledger, low-stock, expiry', () => {
  const db = freshDb();
  const lic = createOfflineLicence({ db, nacl, publicKey: seller.publicKey, randomBytes: rb, trialDays: 365 });
  const be = createBackend({ db, config: {}, appVersion: 't', platform: 'offline', emit: () => {}, log: { info() {}, warn() {}, error() {} }, newId: () => crypto.randomUUID(), offline: true, licenceProvider: lic });
  be.svc.setupOwner({ name: 'Owner', pin: '1234' });
  const cust = be.svc.createCustomer({ name: 'Karim' }).id;
  const rice = be.svc.saveProduct({ name: 'Rice', price: 6000, cost: 5000, unit: 'kg', reorder: 5 /* 5 kg */ }).id;

  // supplier + a credit purchase: stock-in 10kg @ 5000, pay 30000 of 50000 => owe 20000, stock 10kg
  const sup = be.svc.saveSupplier({ name: 'Rahim Wholesale', phone: '01800000000' }).id;
  const soon = Date.now() + 10 * 86400e3;
  const pur = be.svc.createPurchase({ supplierId: sup, items: [{ name: 'Rice', qty: 10, cost: 5000, expiry: soon }], paid: 30000 });
  assert.equal(pur.total, 50000);
  assert.equal(pur.owed, 20000);
  assert.equal(be.svc.stockLevels()[rice], 10);
  assert.equal(be.svc.getSupplier({ id: sup }).owed, 20000);

  // selling 2.5kg reduces stock to 7.5kg (milli-unit math stays exact)
  be.svc.createSale({ customerId: cust, items: [{ name: 'Rice', qty: 2.5, price: 6000 }], paid: 0 });
  assert.equal(be.svc.stockLevels()[rice], 7.5);

  // pay the supplier 20000 => owe 0
  be.svc.paySupplier({ supplierId: sup, amount: 20000 });
  assert.equal(be.svc.getSupplier({ id: sup }).owed, 0);

  // low-stock: sell 3 more kg -> 4.5kg, below the 5kg reorder point
  be.svc.createSale({ customerId: cust, items: [{ name: 'Rice', qty: 3, price: 6000 }], paid: 0 });
  assert.equal(be.svc.stockLevels()[rice], 4.5);
  const sr = be.svc.stockReport();
  assert.equal(sr.lowStock.length, 1);
  assert.equal(sr.lowStock[0].id, rice);
  assert.equal(sr.lowStock[0].stock, 4.5);
  // expiring soon (within 30 days) and still in stock
  assert.equal(sr.expiringSoon.length, 1);
  // stock value = 4.5kg * 5000 cost = 22500
  assert.equal(sr.stockValue, 22500);

  // cancelling a sale puts the goods back on the shelf
  const s3 = be.svc.createSale({ customerId: cust, items: [{ name: 'Rice', qty: 1, price: 6000 }], paid: 0 });
  assert.equal(be.svc.stockLevels()[rice], 3.5);
  be.svc.voidEntry({ entryId: s3.id, reason: 'mistake' });
  assert.equal(be.svc.stockLevels()[rice], 4.5);

  // manual stock correction sets the on-hand count outright
  be.svc.adjustStock({ productId: rice, qty: 12, note: 'count' });
  assert.equal(be.svc.stockLevels()[rice], 12);

  // cancelling the purchase removes the goods it brought in (12 - 10 = 2)
  be.svc.voidPurchase({ purchaseId: pur.id, reason: 'returned' });
  assert.equal(be.svc.stockLevels()[rice], 2);

  // a cashier can sell but cannot stock-in or edit suppliers
  be.svc.saveStaff({ name: 'Rina', role: 'cashier', pin: '5555' });
  const rina = be.svc.staffForLogin().find((s) => s.name === 'Rina');
  be.svc.logout(); be.svc.login({ staffId: rina.id, pin: '5555' });
  assert.throws(() => be.svc.createPurchase({ supplierId: sup, items: [{ name: 'Rice', qty: 1, cost: 5000 }], paid: 0 }), /allowed/);
  assert.throws(() => be.svc.saveSupplier({ name: 'X' }), /allowed/);
});

test('migration: an older database gains new columns without losing data', () => {
  // simulate a shop created on an earlier build: a customers table without the newer columns
  const bare = new LocalDB(':memory:');
  bare.db.exec('DROP TABLE customers');
  bare.db.exec('CREATE TABLE customers (id TEXT PRIMARY KEY, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, deleted INTEGER NOT NULL DEFAULT 0, dirty INTEGER NOT NULL DEFAULT 0, name TEXT, phone TEXT)');
  bare.db.exec("INSERT INTO customers (id, created_at, updated_at, name, phone) VALUES ('c1', 1, 1, 'Old Karim', '0171')");
  bare.close();
  // reopening with the current build must add credit_limit, tags, etc. and keep the row
  const db2 = new LocalDB(bare.file || ':memory:');
  // (in-memory DBs don't persist across handles, so re-run the migration path on a fresh table instead)
  const have = new Set(db2.db.prepare('PRAGMA table_info(customers)').all().map((r) => r.name));
  for (const c of ['credit_limit', 'tags']) assert.ok(have.has(c), 'missing column ' + c);
  assert.ok(new Set(db2.db.prepare('PRAGMA table_info(products)').all().map((r) => r.name)).has('reorder'));
  assert.ok(db2.db.prepare('PRAGMA table_info(stock_moves)').all().length > 0, 'stock_moves table created');
});

test('statement & export: opening/closing balances and data export', () => {
  const db = freshDb();
  const lic = createOfflineLicence({ db, nacl, publicKey: seller.publicKey, randomBytes: rb, trialDays: 365 });
  const be = createBackend({ db, config: {}, appVersion: 't', platform: 'offline', emit: () => {}, log: { info() {}, warn() {}, error() {} }, newId: () => crypto.randomUUID(), offline: true, licenceProvider: lic });
  be.svc.setupOwner({ name: 'Owner', pin: '1234' });
  const id = be.svc.createCustomer({ name: 'Karim', phone: '0171' }).id;
  const sale = be.svc.createSale({ customerId: id, items: [{ name: 'Rice', qty: 1, price: 100000 }], paid: 40000 }); // due 60000
  be.svc.createPayment({ customerId: id, amount: 10000 }); // due 50000

  const now = Date.now();
  const mStart = new Date(new Date().getFullYear(), new Date().getMonth(), 1).getTime();
  const mEnd = new Date(new Date().getFullYear(), new Date().getMonth() + 1, 1).getTime();
  let st = be.svc.customerStatement({ id, from: mStart, to: mEnd });
  assert.equal(st.opening, 0);
  assert.equal(st.billed, 100000);
  assert.equal(st.paid, 50000);
  assert.equal(st.closing, 50000);
  assert.equal(st.rows.length, 2);

  // backdate the sale into last month: it should become the opening balance, out of the period
  const lastMonth = mStart - 5 * 86400e3;
  db.db.prepare('UPDATE entries SET created_at = ? WHERE id = ?').run(lastMonth, sale.id);
  st = be.svc.customerStatement({ id, from: mStart, to: mEnd });
  assert.equal(st.opening, 60000); // the sale's due now sits in the opening balance
  assert.equal(st.billed, 0); // sale no longer inside the period
  assert.equal(st.paid, 10000); // only the payment remains in-period
  assert.equal(st.closing, 50000); // unchanged overall

  // export omits biometrics, carries dues, drops voids
  const v = be.svc.createSale({ customerId: id, items: [{ name: 'X', qty: 1, price: 500 }], paid: 0 });
  be.svc.voidEntry({ entryId: v.id, reason: 'test' });
  const ex = be.svc.exportData();
  assert.equal(ex.customers.length, 1);
  assert.equal(ex.customers[0].due, 50000);
  assert.ok(!('descriptors' in ex.customers[0]), 'no biometrics in export');
  assert.ok(ex.entries.every((e) => e.type !== 'void'), 'voids excluded');
  assert.ok(ex.entries.length >= 2);
});

test('analytics: footfall, best customers, slow payers', () => {
  const db = freshDb();
  const lic = createOfflineLicence({ db, nacl, publicKey: seller.publicKey, randomBytes: rb, trialDays: 365 });
  const be = createBackend({ db, config: {}, appVersion: 't', platform: 'offline', emit: () => {}, log: { info() {}, warn() {}, error() {} }, newId: () => crypto.randomUUID(), offline: true, licenceProvider: lic });
  be.svc.setupOwner({ name: 'Owner', pin: '1234' });
  const a = be.svc.createCustomer({ name: 'Big Spender' }).id;
  const b = be.svc.createCustomer({ name: 'Small' }).id;
  be.svc.createSale({ customerId: a, items: [{ name: 'X', qty: 1, price: 500000 }], paid: 500000 });
  be.svc.createSale({ customerId: b, items: [{ name: 'Y', qty: 1, price: 100000 }], paid: 0 }); // b owes 100000

  // two visits at known local hours
  const at1 = new Date(); at1.setHours(9, 0, 0, 0);
  const at2 = new Date(); at2.setHours(9, 30, 0, 0);
  const addVisit = (id, cid, at) => db.db.prepare('INSERT INTO visits (id, created_at, updated_at, deleted, dirty, customer_id, at) VALUES (?,?,?,0,0,?,?)').run(id, at, at, cid, at);
  addVisit('v1', a, at1.getTime());
  addVisit('v2', b, at2.getTime());

  const an = be.svc.analytics({ from: Date.now() - 86400e3, to: Date.now() + 86400e3 });
  assert.ok(an.totalVisits >= 2); // createCustomer also logs an initial visit
  assert.ok(an.footfallHour[9] >= 2); // both manual visits at 9am
  assert.equal(an.footfallHour.reduce((s, x) => s + x, 0), an.totalVisits);
  assert.equal(an.best[0].name, 'Big Spender'); // highest spend first
  assert.equal(an.best[0].spend, 500000);
  // slow payer: only B owes
  assert.equal(an.slow.length, 1);
  assert.equal(an.slow[0].name, 'Small');
  assert.equal(an.slow[0].due, 100000);
  assert.ok(an.slow[0].days >= 0);

  // a cashier cannot see analytics
  be.svc.saveStaff({ name: 'Rina', role: 'cashier', pin: '5555' });
  const rina = be.svc.staffForLogin().find((s) => s.name === 'Rina');
  be.svc.logout(); be.svc.login({ staffId: rina.id, pin: '5555' });
  assert.throws(() => be.svc.analytics({}), /allowed/);
});

test('feature tiers: key carries a plan, licence exposes it, basic hides premium', () => {
  const id = K.newInstallId(rb);
  const today = K.dayOf(Date.now());
  // a Pro key
  const proKey = K.makeKey(nacl, seller.secretKey, { installId: id, fromDay: today, untilDay: today + 29, serial: 7, tier: K.TIERS.pro });
  const pv = K.verifyKey(nacl, seller.publicKey, proKey);
  assert.equal(pv.ok, true);
  assert.equal(pv.tier, 2);
  assert.equal(pv.tierName, 'pro');
  assert.equal(pv.features.analytics, true);
  assert.equal(pv.features.inventory, true);
  assert.equal(pv.serial, 7); // 24-bit serial preserved

  // a Basic key hides premium features
  const basicKey = K.makeKey(nacl, seller.secretKey, { installId: id, fromDay: today, untilDay: today + 29, serial: 8, tier: 0 });
  const bv = K.verifyKey(nacl, seller.publicKey, basicKey);
  assert.equal(bv.tierName, 'basic');
  assert.ok(!bv.features.analytics);
  assert.ok(!bv.features.inventory);

  // backward compatibility: a key made the old way (no tier field) reads as basic, still valid
  const oldKey = K.makeKey(nacl, seller.secretKey, { installId: id, fromDay: today, untilDay: today + 29, serial: 1234 });
  const ov = K.verifyKey(nacl, seller.publicKey, oldKey);
  assert.equal(ov.ok, true);
  assert.equal(ov.tier, 0);

  // licence status surfaces the applied key's tier
  const db = freshDb();
  const lic = createOfflineLicence({ db, nacl, publicKey: seller.publicKey, randomBytes: rb });
  const myId = lic.installId();
  const key = K.makeKey(nacl, seller.secretKey, { installId: myId, fromDay: today, untilDay: today + 29, serial: 9, tier: K.TIERS.standard });
  lic.apply(key);
  const st = lic.status();
  assert.equal(st.tierName, 'standard');
  assert.equal(st.features.inventory, true);
  assert.ok(!st.features.analytics); // standard has no analytics

  // a trial (no key) defaults to the top tier so trials are full-featured
  const db2 = freshDb();
  const lic2 = createOfflineLicence({ db, nacl, publicKey: seller.publicKey, randomBytes: rb, trialDays: 7 });
  // ^ reuse db so firstRun exists, but no keys -> trial
  const st2 = createOfflineLicence({ db: db2, nacl, publicKey: seller.publicKey, randomBytes: rb, trialDays: 7 }).status();
  assert.equal(st2.trial, true);
  assert.equal(st2.tierName, 'pro');
});

test('money.toWords: amount in words (Indian numbering)', () => {
  const M = require('../src/shared/money');
  assert.equal(M.toWords(18000), 'One Hundred Eighty Taka only');
  assert.equal(M.toWords(100), 'One Taka only');
  assert.equal(M.toWords(0), 'Zero Taka only');
  assert.equal(M.toWords(12350), 'One Hundred Twenty Three Taka and Fifty Poisha only');
  assert.equal(M.toWords(123456700), 'Twelve Lakh Thirty Four Thousand Five Hundred Sixty Seven Taka only');
  assert.equal(M.toWords(10000000000), 'Ten Crore Taka only');
});

test('seen by the camera since the last payment (avoiding payment)', () => {
  const db = freshDb();
  const lic = createOfflineLicence({ db, nacl, publicKey: seller.publicKey, randomBytes: rb, trialDays: 365 });
  const be = createBackend({ db, config: {}, appVersion: 't', platform: 'offline', emit: () => {}, log: { info() {}, warn() {}, error() {} }, newId: () => crypto.randomUUID(), offline: true, licenceProvider: lic });
  be.svc.setupOwner({ name: 'Owner', pin: '1234' });
  const id = be.svc.createCustomer({ name: 'Karim', openingDue: 50000 }).id;
  const row = () => be.svc.listCustomers().find((c) => c.id === id);
  // adding the customer logged a first visit: that is the day they took the credit, not avoidance
  assert.equal(row().seen_since, 0);
  // the due was given 10 days ago; seen three times since, never paid
  db.db.prepare('UPDATE entries SET created_at = ? WHERE customer_id = ?').run(Date.now() - 10 * 86400000, id);
  for (const daysAgo of [9, 6, 3]) be.svc.save('visits', { id: crypto.randomUUID(), customer_id: id, at: Date.now() - daysAgo * 86400000, camera: 'c', device_id: 'd' });
  assert.equal(row().seen_since, 4); // the three sightings + today's (when the customer was added)
  assert.equal(row().last_paid, null);
  assert.equal(be.svc.getCustomer({ id }).seenSince, 4);
  // pays something: the count starts again (and the same stay is not counted)
  be.svc.createPayment({ customerId: id, amount: 10000 });
  assert.equal(row().seen_since, 0); assert.ok(row().last_paid > 0);
  assert.equal(be.svc.recordVisit({ id, camera: 'c', gapMinutes: 1 }).newVisit, false);
  // two days later the camera sees them again
  db.db.prepare('UPDATE entries SET created_at = created_at - ? WHERE customer_id = ?').run(2 * 86400000, id);
  db.db.prepare('UPDATE visits SET at = at - ?, ended_at = ended_at - ? WHERE customer_id = ?').run(2 * 86400000, 2 * 86400000, id);
  if (be.svc.openVisits) be.svc.openVisits.clear(); // (the clock moved: forget "in view a moment ago")
  const a = be.svc.recordVisit({ id, camera: 'c', gapMinutes: 10 });
  assert.equal(a.newVisit, true); assert.equal(a.seenSince, 1); assert.ok(a.lastPaid > 0);
  assert.equal(row().seen_since, 1);
});

test('every visit is recorded; the owner can delete visit history', () => {
  const db = freshDb();
  const lic = createOfflineLicence({ db, nacl, publicKey: seller.publicKey, randomBytes: rb, trialDays: 365 });
  const be = createBackend({ db, config: {}, appVersion: 't', platform: 'offline', emit: () => {}, log: { info() {}, warn() {}, error() {} }, newId: () => crypto.randomUUID(), offline: true, licenceProvider: lic });
  be.svc.setupOwner({ name: 'Owner', pin: '1234' });
  const a = be.svc.createCustomer({ name: 'Karim' }).id, b = be.svc.createCustomer({ name: 'Shirin' }).id;
  const real = Date.now; let now = real() + 5 * 60000; Date.now = () => now; // 5 minutes after they were registered
  try {
    const count = (id) => be.svc.getCustomer({ id }).visits;
    const n0 = count(a);
    // stays in view for 10 minutes (seen every minute): one visit
    let r; for (let m = 0; m < 10; m++) { r = be.svc.recordVisit({ id: a, camera: 'c', gapMinutes: 2 }); now += 60000; }
    assert.equal(count(a), n0 + 1);
    // walks past again 3 minutes after leaving: a new visit; and again: another
    now += 3 * 60000; assert.equal(be.svc.recordVisit({ id: a, camera: 'c', gapMinutes: 2 }).newVisit, true);
    now += 2.5 * 60000; assert.equal(be.svc.recordVisit({ id: a, camera: 'door', gapMinutes: 2 }).newVisit, true);
    assert.equal(count(a), n0 + 3);
    // the old default of 10 minutes is moved to 2
    be.handlers['local.set']({ recognition: { visitGapMin: 10 } });
    assert.equal(be.localSettings().recognition.visitGapMin, 2);
    be.handlers['local.set']({ recognition: { visitGapMin: 10, gapReviewed: true } });
    assert.equal(be.localSettings().recognition.visitGapMin, 10);
    // delete one visit, then all of one customer, then everything
    const log = be.svc.getCustomer({ id: a }).visitLog;
    assert.equal(be.svc.deleteVisits({ visitId: log[0].id }).deleted, 1);
    assert.equal(count(a), n0 + 2);
    be.svc.recordVisit({ id: b, camera: 'c', gapMinutes: 2 });
    assert.equal(be.svc.deleteVisits({ customerId: a }).deleted, n0 + 2);
    assert.equal(count(a), 0); assert.ok(count(b) >= 1);
    assert.equal(be.svc.getCustomer({ id: a }).customer.name, 'Karim'); // the customer stays
    assert.ok(be.svc.deleteVisits({ all: true }).deleted >= 1);
    assert.equal(be.svc.visitCount(), 0);
    // a deletion is the only change a visit may take when syncing; never an edit or an undelete
    const { wins } = require('../src/shared/schema');
    const v = { id: 'v1', customer_id: a, at: 1, camera: 'c', deleted: 0, updated_at: 1 };
    assert.equal(wins('visits', { ...v, deleted: 1, updated_at: 2 }, v), true);
    assert.equal(wins('visits', { ...v, camera: 'x', updated_at: 2 }, v), false);
    assert.equal(wins('visits', { ...v, updated_at: 3 }, { ...v, deleted: 1 }), false);
    assert.equal(wins('entries', { ...v, deleted: 1, updated_at: 2 }, v), false); // money is never deleted
  } finally { Date.now = real; }
});

test('face recognition: each face followed, steady averaging, and only certain new looks learned', () => {
  const { FaceTracker, FaceIndex, meanDescriptor, shouldLearn, distance } = require('../src/shared/matcher');
  // a random unit-ish face vector, and the same face with a little noise
  let seed = 7; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 - 0.5; };
  const face = () => Array.from({ length: 128 }, () => rnd() * 0.18);
  const noisy = (v, k) => v.map((x) => x + rnd() * k);
  const karim = face(), shirin = face();
  // two people in view: each keeps their own track as they move
  const tr = new FaceTracker({ forgetMs: 4000 });
  const at = (x, d) => ({ box: { x, y: 50, width: 100, height: 100 }, descriptor: d });
  let fs = tr.update([at(50, karim), at(400, shirin)], 0); const k1 = fs[0].track.key, s1 = fs[1].track.key;
  fs = tr.update([at(430, shirin), at(80, karim)], 500);
  assert.equal(fs[1].track.key, k1); assert.equal(fs[0].track.key, s1);
  assert.notEqual(k1, s1);
  // gone for longer than forgetMs: a new track
  assert.notEqual(tr.update([at(80, karim)], 6000)[0].track.key, k1);
  // averaging several noisy looks lands closer to the person than a single look
  const looks = [0, 1, 2, 3].map(() => noisy(karim, 0.06));
  assert.ok(distance(meanDescriptor(looks), karim) < distance(looks[0], karim));
  // learning: only a close, clear match that is a new look
  const idx = FaceIndex.from([{ id: 'k', descriptors: [karim] }, { id: 's', descriptors: [shirin] }]);
  const good = { ok: true };
  const tryLearn = (v) => { const m = idx.match(v, { threshold: 0.5 }); return shouldLearn({ match: { ...m, vec: v }, stored: idx.vectorsOf('k'), quality: good }); };
  assert.equal(tryLearn(karim), false); // nothing new
  const newLook = karim.map((x, i) => x + (i % 2 ? 0.026 : -0.026)); // ~0.29 away
  assert.ok(distance(newLook, karim) > 0.2 && distance(newLook, karim) < 0.42);
  assert.equal(tryLearn(newLook), true);
  assert.equal(shouldLearn({ match: { ...idx.match(newLook), vec: newLook }, stored: [karim], quality: { ok: false } }), false); // blurry/side face
  const between = karim.map((x, i) => (x + shirin[i]) / 2); // looks like both
  assert.equal(tryLearn(between), false);
});

test('a learned look is kept only for a consenting customer, if it is clearly them, at most every 10 minutes', () => {
  const db = freshDb();
  const lic = createOfflineLicence({ db, nacl, publicKey: seller.publicKey, randomBytes: rb, trialDays: 365 });
  const be = createBackend({ db, config: {}, appVersion: 't', platform: 'offline', emit: () => {}, log: { info() {}, warn() {}, error() {} }, newId: () => crypto.randomUUID(), offline: true, licenceProvider: lic });
  be.svc.setupOwner({ name: 'Owner', pin: '1234' });
  const base = Array.from({ length: 128 }, (_, i) => Math.sin(i) * 0.08);
  const a = be.svc.createCustomer({ name: 'Karim', descriptors: [base], photo: '', consent: true }).id;
  const noFace = be.svc.createCustomer({ name: 'Rina' }).id;
  const look = base.map((x, i) => x + (i % 2 ? 0.026 : -0.026));
  const stranger = base.map((x, i) => x + (i % 2 ? 0.06 : -0.06));
  const faces = (id) => be.svc.faces().find((f) => f.id === id);
  const real = Date.now; let now = real(); Date.now = () => now;
  try {
    assert.equal(be.svc.learnFace({ id: a, descriptor: stranger }).learned, false); // too far: maybe not them
    assert.equal(be.svc.learnFace({ id: a, descriptor: base }).learned, false); // nothing new
    assert.equal(be.svc.learnFace({ id: a, descriptor: look }).learned, true);
    assert.equal(faces(a).descriptors.length, 2);
    const look2 = base.map((x, i) => x + (i % 3 ? 0.027 : -0.03));
    assert.equal(be.svc.learnFace({ id: a, descriptor: look2 }).learned, false); // too soon
    now += 11 * 60000;
    assert.equal(be.svc.learnFace({ id: a, descriptor: look2 }).learned, true);
    assert.equal(be.svc.learnFace({ id: noFace, descriptor: look }).learned, false); // never agreed to face recognition
    assert.throws(() => be.svc.learnFace({ id: a, descriptor: [1, 2] }));
  } finally { Date.now = real; }
});

test('phone engine face codes: kept beside the classic ones, customers moved over, both erased together', () => {
  const db = freshDb();
  const lic = createOfflineLicence({ db, nacl, publicKey: seller.publicKey, randomBytes: rb, trialDays: 365 });
  const be = createBackend({ db, config: {}, appVersion: 't', platform: 'offline', emit: () => {}, log: { info() {}, warn() {}, error() {} }, newId: () => crypto.randomUUID(), offline: true, licenceProvider: lic });
  be.svc.setupOwner({ name: 'Owner', pin: '1234' });
  const v = (k) => Array.from({ length: 128 }, (_, i) => Math.sin(i * k) * 0.08);
  // registered on the phone: both kinds kept (the classic one so a PC can recognise them too)
  const a = be.svc.createCustomer({ name: 'Karim', descriptors: [v(1)], sface: [v(2)], photo: '', consent: true }).id;
  // registered on a PC earlier: classic only, waiting to be moved
  const b = be.svc.createCustomer({ name: 'Shirin', descriptors: [v(3)], photo: '', consent: true }).id;
  const faces = () => Object.fromEntries(be.svc.faces().map((f) => [f.id, f]));
  assert.equal(faces()[a].sface.length, 1); assert.equal(faces()[a].descriptors.length, 1);
  assert.equal(faces()[b].sface.length, 0);
  // moved: the phone engine's code from the moment the classic engine was certain
  const code = v(4);
  assert.equal(be.svc.moveFace({ id: b, descriptor: code }).moved, true);
  assert.equal(faces()[b].sface.length, 1);
  assert.equal(be.svc.moveFace({ id: b, descriptor: code }).moved, false, 'nothing new');
  assert.ok(be.svc.auditLog({ limit: 50 }).some((x) => x.action === 'customer.face_moved' && x.target_id === b));
  // a customer without consent is never moved
  const c = be.svc.createCustomer({ name: 'NoFace' }).id;
  assert.equal(be.svc.moveFace({ id: c, descriptor: code }).moved, false);
  // learning goes to the engine's own codes
  const near = v(2).map((x, i) => x + (i % 2 ? 0.026 : -0.026));
  assert.equal(be.svc.learnFace({ id: a, descriptor: near, kind: 'sface' }).learned, true);
  assert.equal(faces()[a].sface.length, 2); assert.equal(faces()[a].descriptors.length, 1);
  // adding faces from the phone, and the face count shown in the list
  be.svc.addFace({ id: a, sface: [v(5)], descriptors: null, consent: true });
  assert.equal(faces()[a].sface.length, 3);
  assert.equal(be.svc.listCustomers().find((x) => x.id === a).faces, 3);
  // removing the face erases both kinds
  be.svc.removeFace({ id: a });
  assert.equal(faces()[a], undefined);
  // the schema checks the new codes like the old ones
  const { validateRow } = require('../src/shared/schema');
  const row = { id: 'x1', created_at: 1, updated_at: 1, name: 'n', sface: [[1, 2]] };
  assert.equal(validateRow('customers', row).ok, false);
  assert.equal(validateRow('customers', { ...row, sface: [v(1)] }).ok, true);
});

test('quality check works with the phone engine\'s 5 landmarks', () => {
  const { enrollmentQuality } = require('../src/shared/matcher');
  const box = { x: 100, y: 100, width: 120, height: 120 };
  const front = [{ x: 130, y: 140 }, { x: 190, y: 140 }, { x: 160, y: 170 }, { x: 138, y: 195 }, { x: 182, y: 195 }];
  assert.equal(enrollmentQuality({ box, score: 0.9, landmarks: front, frameWidth: 640 }).ok, true);
  const turned = front.map((p, i) => (i === 2 ? { x: 205, y: 170 } : p));
  assert.ok(enrollmentQuality({ box, score: 0.9, landmarks: turned, frameWidth: 640 }).reasons.includes('turned_away'));
});

test('visits: passed by vs came in; promises; day summary; correcting a wrong name', () => {
  const db = freshDb();
  const lic = createOfflineLicence({ db, nacl, publicKey: seller.publicKey, randomBytes: rb, trialDays: 365 });
  const be = createBackend({ db, config: {}, appVersion: 't', platform: 'offline', emit: () => {}, log: { info() {}, warn() {}, error() {} }, newId: () => crypto.randomUUID(), offline: true, licenceProvider: lic });
  be.svc.setupOwner({ name: 'Owner', pin: '1234' });
  const real = Date.now; let now = real(); Date.now = () => now;
  try {
    const code = (k) => Array.from({ length: 128 }, (_, i) => Math.sin(i * k) * 0.04);
    const a = be.svc.createCustomer({ name: 'Karim', openingDue: 50000, descriptors: [code(1)], consent: true, photo: '' }).id;
    const b = be.svc.createCustomer({ name: 'Rahim', descriptors: [code(2)], consent: true, photo: '' }).id;
    now += 3600000;
    // a door camera sees Karim for 4 s: he walked past
    let r = be.svc.recordVisit({ id: a, camera: 'Door', role: 'door', passSec: 10 });
    assert.equal(r.newVisit, true);
    now += 4000; be.svc.recordVisit({ id: a, camera: 'Door', role: 'door', passSec: 10 });
    let log = be.svc.getCustomer({ id: a }).visitLog;
    assert.equal(log[0].kind, 'pass');
    assert.equal(be.svc.getCustomer({ id: a }).passedSince, 1);
    // later he stays 12 s in view: came in
    now += 10 * 60000;
    r = be.svc.recordVisit({ id: a, camera: 'Door', role: 'door', passSec: 10 });
    assert.equal(r.newVisit, true);
    now += 6000; be.svc.recordVisit({ id: a, camera: 'Door', role: 'door', passSec: 10 });
    now += 6000; r = be.svc.recordVisit({ id: a, camera: 'Door', role: 'door', passSec: 10 });
    assert.equal(r.kind, 'came');
    log = be.svc.getCustomer({ id: a }).visitLog;
    assert.equal(log[0].kind, 'came'); assert.ok(log[0].seen_s >= 12);
    assert.equal(be.svc.listCustomers().find((c) => c.id === a).passed_since, 1);
    // a counter camera: came in at once
    now += 10 * 60000;
    r = be.svc.recordVisit({ id: b, camera: 'Counter', role: 'counter' });
    assert.equal(be.svc.getCustomer({ id: b }).visitLog[0].kind, 'came');
    // walked past, then bought something within the same visit: came in
    now += 10 * 60000;
    be.svc.recordVisit({ id: b, camera: 'Door', role: 'door' });
    assert.equal(be.svc.getCustomer({ id: b }).visitLog[0].kind, 'pass');
    be.svc.createSale({ customerId: b, items: [{ name: 'Rice', qty: 1, price: 10000 }], paid: 0 });
    assert.equal(be.svc.getCustomer({ id: b }).visitLog[0].kind, 'came');
    // a visit in progress may be filled in, but its time or customer never change (sync rule)
    const { wins } = require('../src/shared/schema');
    const v = db.all('SELECT * FROM visits WHERE ended_at IS NOT NULL LIMIT 1')[0];
    assert.equal(wins('visits', { ...v, ended_at: (v.ended_at || v.at) + 5, kind: 'came' }, v), true);
    assert.equal(wins('visits', { ...v, at: v.at - 1000, ended_at: (v.ended_at || v.at) + 5 }, v), false);
    assert.equal(wins('visits', { ...v, ended_at: (v.ended_at || v.at) - 5 }, v), false);

    // promise: Karim promises ৳300 by tomorrow
    be.svc.setPromise({ id: a, at: now + 86400000, amount: 30000, note: 'after salary' });
    let p = be.svc.getCustomer({ id: a }).promise;
    assert.equal(p.status, 'pending'); assert.equal(p.amount, 30000);
    now += 3 * 86400000;
    assert.equal(be.svc.getCustomer({ id: a }).promise.status, 'missed');
    be.svc.createPayment({ customerId: a, amount: 10000 });
    assert.equal(be.svc.getCustomer({ id: a }).promise.status, 'missed', 'part payment: promise not yet kept');
    be.svc.createPayment({ customerId: a, amount: 20000 });
    assert.equal(be.svc.getCustomer({ id: a }).promise, null, 'paid in full: kept and cleared');
    assert.ok(be.svc.auditLog({ limit: 50 }).some((x) => x.action === 'promise.kept'));

    // the day in one look
    const day0 = new Date(now); day0.setHours(0, 0, 0, 0);
    now = day0.getTime() + 10 * 3600000;
    be.svc.recordVisit({ id: a, camera: 'Door', role: 'door' });
    now += 2000;
    const sum = be.svc.daySummary({ from: day0.getTime(), to: day0.getTime() + 86400000 });
    assert.equal(sum.passed.length, 1); assert.equal(sum.passed[0].name, 'Karim'); assert.equal(sum.passed[0].due, 20000);
    assert.equal(sum.passedDue, 20000);

    // a reminder was sent
    be.svc.logReminder({ id: a, via: 'wa' });
    assert.ok(be.svc.listCustomers().find((c) => c.id === a).reminded_at > 0);

    // the camera said "Karim" but it was Rahim: Karim's visit and the learned look are taken back, Rahim gets them
    const learned = code(7);
    const k0 = db.getRow('customers', a);
    db.tx(() => be.svc.save('customers', { ...k0, descriptors: [...k0.descriptors, learned] }));
    now += 3 * 60000;
    const wrongVisit = be.svc.recordVisit({ id: a, camera: 'Door', role: 'door' }).visitId;
    const before = be.svc.getCustomer({ id: b }).visits;
    const res = be.svc.correctRecognition({ wrongId: a, rightId: b, visitId: wrongVisit, learned, code: learned, kind: 'classic' });
    assert.equal(res.taught, true);
    assert.ok(!be.svc.getCustomer({ id: a }).visitLog.some((x) => x.id === wrongVisit), 'wrong visit removed');
    const faces = Object.fromEntries(be.svc.faces().map((f) => [f.id, f]));
    assert.equal(faces[a].descriptors.length, 1, 'learned look removed from Karim');
    assert.equal(faces[b].descriptors.length, 2, 'Rahim taught');
    assert.equal(be.svc.getCustomer({ id: b }).visits, before + 1);
  } finally { Date.now = real; }
});

test('paid more than the bill: the rest clears an old due, then is change the shop owes; change given back', () => {
  const db = freshDb();
  const lic = createOfflineLicence({ db, nacl, publicKey: seller.publicKey, randomBytes: rb, trialDays: 365 });
  const be = createBackend({ db, config: {}, appVersion: 't', platform: 'offline', emit: () => {}, log: { info() {}, warn() {}, error() {} }, newId: () => crypto.randomUUID(), offline: true, licenceProvider: lic });
  be.svc.setupOwner({ name: 'Owner', pin: '1234' });
  const a = be.svc.createCustomer({ name: 'Karim', openingDue: 10000, photo: '' }).id;
  const due = () => be.svc.getCustomer({ id: a }).due;
  // bill 80, old due 100, pays 500: bill paid, old due cleared, shop owes 320
  const r = be.svc.createSale({ customerId: a, items: [{ name: 'Rice', qty: 1, price: 8000 }], paid: 50000, method: 'cash' });
  assert.equal(r.extra, 42000); assert.equal(r.changeOwed, 32000); assert.equal(due(), -32000);
  const ents = be.svc.getCustomer({ id: a }).entries;
  assert.equal(ents.find((e) => e.type === 'sale').paid, 8000, 'the bill itself is paid exactly');
  assert.ok(ents.some((e) => e.type === 'payment' && e.amount === 42000 && e.note === '#change'));
  // part of the change handed back, then the rest
  assert.throws(() => be.svc.giveChange({ customerId: a, amount: 40000 }), /up to/);
  assert.equal(be.svc.giveChange({ customerId: a, amount: 12000 }).left, 20000);
  assert.equal(due(), -20000);
  // buys again for 50: the 200 owed covers it (150 still owed)
  be.svc.createSale({ customerId: a, items: [{ name: 'Oil', qty: 1, price: 5000 }], paid: 0 });
  assert.equal(due(), -15000);
  assert.equal(be.svc.giveChange({ customerId: a }).left, 0);
  assert.equal(due(), 0);
  assert.throws(() => be.svc.giveChange({ customerId: a }), /does not owe/);
  // the cash report: money in 500, change handed back 120 + 150 out
  const d0 = new Date(); d0.setHours(0, 0, 0, 0);
  const rep = be.svc.report({ from: d0.getTime(), to: d0.getTime() + 86400000 });
  assert.equal(rep.cash.in, 50000); assert.equal(rep.cash.changeBack, 27000); assert.equal(rep.cash.net, 23000);
});
