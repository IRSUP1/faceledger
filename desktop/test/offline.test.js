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
  const bad = id.slice(0, 4) + (id[4] === 'A' ? 'B' : 'A') + id.slice(5);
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
