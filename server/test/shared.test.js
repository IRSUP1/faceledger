'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const money = require('../src/shared/money');
const schema = require('../src/shared/schema');
const { FaceIndex, TemporalVoter, enrollmentQuality, pruneDescriptors } = require('../src/shared/matcher');
const phone = require('../src/shared/phone');
const licence = require('../src/shared/licence');

test('money parses and formats without float drift', () => {
  assert.equal(money.toPaisa('1,250.50'), 125050);
  assert.equal(money.toPaisa('১২৫০'), 125000);
  assert.equal(money.toPaisa(0.1 + 0.2), 30);
  assert.ok(Number.isNaN(money.toPaisa('12abc')));
  assert.equal(money.format(12345678), '৳ 1,23,456.78');
  assert.equal(money.format(150000, { lang: 'bn' }), '৳ ১,৫০০');
  assert.equal(money.format(-500), '−৳ 5');
  assert.equal(money.sumItems([{ qty: 3, price: 3333 }, { qty: 0.5, price: 101 }]), 9999 + 51);
  assert.equal(money.toQty('1.25'), 1.25);
  assert.ok(Number.isNaN(money.toQty('0')));
});

const base = (o) => ({ id: crypto.randomUUID(), created_at: 1000, updated_at: 1000, deleted: 0, ...o });

test('schema validates sale totals and rejects tampering', () => {
  const ok = schema.validateRow('entries', base({ customer_id: 'c1', type: 'sale', items: [{ name: 'Rice', qty: 2, price: 5000 }], total: 10000, paid: 4000 }));
  assert.ok(ok.ok, ok.error);
  const bad = schema.validateRow('entries', base({ customer_id: 'c1', type: 'sale', items: [{ name: 'Rice', qty: 2, price: 5000 }], total: 9000, paid: 0 }));
  assert.equal(bad.ok, false);
  assert.equal(schema.validateRow('entries', base({ customer_id: 'c1', type: 'sale', items: [{ name: 'Rice', qty: 1, price: 100 }], total: 100, paid: 200 })).ok, false);
  assert.equal(schema.validateRow('entries', base({ customer_id: 'c1', type: 'payment', amount: -5 })).ok, false);
  assert.equal(schema.validateRow('customers', base({ name: 'A', descriptors: [[1, 2]] })).ok, false);
  assert.equal(schema.validateRow('customers', base({ name: '' })).ok, false);
  assert.equal(schema.validateRow('nope', base({})).ok, false);
  assert.equal(schema.validateRow('customers', { ...base({ name: 'x' }), id: '../../etc' }).ok, false);
});

test('due honours voids, payments and adjustments', () => {
  const e = [
    { id: 's1', type: 'sale', total: 10000, paid: 2000 },
    { id: 's2', type: 'sale', total: 5000, paid: 0 },
    { id: 'p1', type: 'payment', amount: 3000 },
    { id: 'a1', type: 'adjust', amount: 500 },
    { id: 'v1', type: 'void', ref_id: 's2' },
  ];
  const s = schema.summarize(e);
  assert.equal(s.due, 8000 - 3000 + 500);
  assert.equal(s.collected, 5000);
});

test('LWW: newer wins, append-only never overwritten, ties deterministic', () => {
  const a = { id: 'x', updated_at: 5, name: 'A' }, b = { id: 'x', updated_at: 6, name: 'B' };
  assert.equal(schema.wins('customers', b, a), true);
  assert.equal(schema.wins('customers', a, b), false);
  assert.equal(schema.wins('entries', b, a), false);
  const t1 = { id: 'x', updated_at: 5, name: 'A' }, t2 = { id: 'x', updated_at: 5, name: 'B' };
  assert.notEqual(schema.wins('customers', t1, t2), schema.wins('customers', t2, t1));
});

function vec(seed) { const r = []; let x = seed; for (let i = 0; i < 128; i++) { x = (x * 9301 + 49297) % 233280; r.push(x / 233280 - 0.5); } const n = Math.hypot(...r); return r.map((v) => v / n); }
function near(v, eps) { return v.map((x, i) => x + (i % 2 ? eps : -eps)); }

test('matcher accepts clear matches, rejects strangers and look-alikes', () => {
  const A = vec(1), B = vec(2);
  const idx = FaceIndex.from([{ id: 'a', descriptors: [A] }, { id: 'b', descriptors: [B] }, { id: 'gone', deleted: 1, descriptors: [vec(3)] }]);
  assert.equal(idx.size, 2);
  assert.equal(idx.match(near(A, 0.01)).id, 'a');
  assert.equal(idx.match(vec(9)).id, null);
  // twin: C almost identical to A -> ambiguous
  const idx2 = FaceIndex.from([{ id: 'a', descriptors: [A] }, { id: 'twin', descriptors: [near(A, 0.004)] }]);
  const m = idx2.match(near(A, 0.002));
  assert.equal(m.id, null);
  assert.equal(m.ambiguous, true);
});

test('temporal voter needs agreement across frames', () => {
  const v = new TemporalVoter({ window: 5, need: 3 });
  assert.equal(v.push('a'), null);
  assert.equal(v.push('b'), null);
  assert.equal(v.push('a'), null);
  assert.equal(v.push('a'), 'a');
});

test('enrollment quality gate', () => {
  assert.equal(enrollmentQuality({ box: { x: 10, width: 50, height: 50 }, score: 0.9 }).ok, false);
  assert.equal(enrollmentQuality({ box: { x: 10, width: 150, height: 150 }, score: 0.95, frameWidth: 1280 }).ok, true);
  const list = [vec(1), vec(1), vec(2), vec(3)];
  assert.equal(pruneDescriptors(list, 3).length, 3);
});

test('BD phone normalisation and SMS parts', () => {
  assert.equal(phone.normalizeBD('01711-234567'), '8801711234567');
  assert.equal(phone.normalizeBD('+8801911234567'), '8801911234567');
  assert.equal(phone.normalizeBD('০১৭১১২৩৪৫৬৭'), '8801711234567');
  assert.equal(phone.normalizeBD('01211234567'), null);
  assert.equal(phone.smsParts('a'.repeat(160)).parts, 1);
  assert.equal(phone.smsParts('ব'.repeat(71)).parts, 2);
  assert.equal(phone.fillTemplate('Hi {name}, due {due} {x}', { name: 'Rahim', due: '৳ 5' }), 'Hi Rahim, due ৳ 5 {x}');
});

test('licence signature and status', () => {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
  const priv = privateKey.export({ type: 'pkcs8', format: 'pem' }), pub = publicKey.export({ type: 'spki', format: 'pem' });
  const now = Date.now(), DAY = 86400000;
  const lic = licence.sign({ shopId: 's', validUntil: now + 10 * DAY, issuedAt: now }, priv);
  assert.equal(licence.verify(lic, pub), true);
  assert.equal(licence.verify({ ...lic, payload: { ...lic.payload, validUntil: now + 999 * DAY } }, pub), false);
  assert.equal(licence.status(lic, now).state, 'active');
  assert.equal(licence.status(lic, now + 12 * DAY).state, 'grace');
  assert.equal(licence.status(lic, now + 20 * DAY).state, 'readonly');
  assert.equal(licence.status(licence.sign({ validUntil: now + 99 * DAY, issuedAt: now - 31 * DAY }, priv), now).reason, 'offline_too_long');
});
