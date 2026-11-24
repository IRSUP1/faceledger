'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('node:crypto');
const config = require('../src/config');
const dbm = require('../src/db');
const { loadKeys } = require('../src/crypto');
const { createApp } = require('../src/app');
const { processOnce } = require('../src/sms');
const licence = require('../src/shared/licence');

const quiet = { info() {}, warn() {}, error() {} };
const ADMIN = 'test-admin-token-0123456789abcdef';

async function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fl-'));
  const cfg = config.load({ DATA_DIR: dir, ADMIN_TOKEN: ADMIN, SMS_PROVIDER: 'console' });
  const keys = loadKeys(cfg, quiet);
  const ctx = { cfg, keys, db: dbm.open(dir), log: quiet };
  const app = createApp(ctx);
  const server = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, url, body, token) => {
    const res = await fetch(base + url, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, body: await res.json().catch(() => null) };
  };
  return { ctx, call, close: () => new Promise((r) => server.close(r)) };
}

const row = (o) => ({ id: crypto.randomUUID(), created_at: Date.now(), updated_at: Date.now(), deleted: 0, ...o });

test('full provider + shop flow', async (t) => {
  const s = await setup();
  t.after(s.close);

  // admin auth
  assert.equal((await s.call('GET', '/api/admin/shops')).status, 401);
  assert.equal((await s.call('GET', '/api/admin/shops', null, 'wrong')).status, 401);

  const created = await s.call('POST', '/api/admin/shops', { name: 'Karim Store', ownerName: 'Karim', months: 1, maxDevices: 2, smsQuota: 3 }, ADMIN);
  assert.equal(created.status, 201);
  const { shop, activationKey } = created.body;
  assert.match(shop.code, /^FL-/);
  assert.equal(shop.activation_key_hash, undefined);

  // activation
  assert.equal((await s.call('POST', '/api/v1/activate', { shopCode: shop.code, activationKey: 'WRONG-KEY' })).status, 401);
  const a1 = await s.call('POST', '/api/v1/activate', { shopCode: shop.code.toLowerCase(), activationKey: activationKey.toLowerCase().replace(/-/g, ' '), deviceName: 'Counter' });
  assert.equal(a1.status, 200, JSON.stringify(a1.body));
  assert.ok(licence.verify(a1.body.licence, a1.body.publicKey));
  const a2 = await s.call('POST', '/api/v1/activate', { shopCode: shop.code, activationKey, deviceName: 'Door' });
  assert.equal(a2.status, 200);
  const a3 = await s.call('POST', '/api/v1/activate', { shopCode: shop.code, activationKey, deviceName: 'Third' });
  assert.equal(a3.status, 403);
  assert.equal(a3.body.code, 'device_limit');

  // device 1 pushes a customer + sale; device 2 pulls them
  const cust = row({ name: 'Rahim', phone: '01711234567', descriptors: [Array(128).fill(0.01)] });
  const sale = row({ customer_id: cust.id, type: 'sale', items: [{ name: 'Rice', qty: 2, price: 5000 }], total: 10000, paid: 4000 });
  const badSale = row({ customer_id: cust.id, type: 'sale', items: [{ name: 'Rice', qty: 2, price: 5000 }], total: 1, paid: 0 });
  const p1 = await s.call('POST', '/api/v1/sync', { cursor: 0, changes: [{ t: 'customers', r: cust }, { t: 'entries', r: sale }, { t: 'entries', r: badSale }, { t: 'evil', r: {} }] }, a1.body.token);
  assert.equal(p1.status, 200);
  assert.equal(p1.body.pushed.accepted, 2);
  assert.equal(p1.body.pushed.rejected.length, 2);

  const p2 = await s.call('POST', '/api/v1/sync', { cursor: 0, changes: [] }, a2.body.token);
  assert.equal(p2.body.changes.length, 2);
  assert.deepEqual(p2.body.changes.find((c) => c.t === 'customers').r.descriptors[0].length, 128);
  const cursor2 = p2.body.cursor;

  // data is encrypted at rest
  const raw = s.ctx.db.prepare('SELECT data FROM records LIMIT 1').get().data;
  assert.ok(!Buffer.from(raw).toString('utf8').includes('Rahim'));

  // LWW: older edit loses, newer wins; ledger entries cannot be rewritten
  await s.call('POST', '/api/v1/sync', { cursor: cursor2, changes: [{ t: 'customers', r: { ...cust, name: 'Old', updated_at: cust.updated_at - 10 } }] }, a2.body.token);
  const newer = { ...cust, name: 'Rahim Uddin', updated_at: cust.updated_at + 10 };
  await s.call('POST', '/api/v1/sync', { cursor: cursor2, changes: [{ t: 'customers', r: newer }, { t: 'entries', r: { ...sale, paid: 10000, updated_at: sale.updated_at + 99 } }] }, a2.body.token);
  const p3 = await s.call('POST', '/api/v1/sync', { cursor: 0 }, a1.body.token);
  assert.equal(p3.body.changes.find((c) => c.t === 'customers').r.name, 'Rahim Uddin');
  assert.equal(p3.body.changes.find((c) => c.t === 'entries').r.paid, 4000);

  // future-dated rows are clamped
  const future = row({ name: 'Clock', updated_at: Date.now() + 10 * 86400000 });
  await s.call('POST', '/api/v1/sync', { changes: [{ t: 'customers', r: future }] }, a1.body.token);
  const stored = require('../src/sync').getRecord(s.ctx, shop.id, 'customers', future.id);
  assert.ok(stored.updated_at <= Date.now());

  // SMS: queued -> sent via provider; device cannot fake status; quota enforced
  const sms1 = row({ customer_id: cust.id, phone: '01711234567', message: 'Your due is 60', status: 'queued' });
  const smsFake = row({ phone: '01711234567', message: 'x', status: 'sent' });
  const smsBadPhone = row({ phone: '12345', message: 'x', status: 'queued' });
  const longMsg = row({ phone: '01711234567', message: 'ব'.repeat(140), status: 'queued' }); // 3 parts -> exceeds quota of 3 after first
  const ps = await s.call('POST', '/api/v1/sync', { changes: [{ t: 'sms', r: sms1 }, { t: 'sms', r: smsFake }, { t: 'sms', r: smsBadPhone }, { t: 'sms', r: longMsg }] }, a1.body.token);
  assert.equal(ps.body.pushed.accepted, 3);
  const sent = [];
  await processOnce(s.ctx, { send: async (to, text) => { sent.push([to, text]); return { ok: true, response: 'ok' }; } });
  assert.deepEqual(sent, [['8801711234567', 'Your due is 60']]);
  const final = await s.call('POST', '/api/v1/sync', { cursor: 0 }, a2.body.token);
  const st = Object.fromEntries(final.body.changes.filter((c) => c.t === 'sms').map((c) => [c.r.id, c.r]));
  assert.equal(st[sms1.id].status, 'sent');
  assert.equal(st[smsBadPhone.id].status, 'rejected');
  assert.equal(st[longMsg.id].status, 'rejected');
  assert.match(st[longMsg.id].error, /limit/);
  assert.equal(final.body.sms.used, 1);

  // retry on gateway failure
  const sms2 = row({ phone: '01811234567', message: 'retry me', status: 'queued' });
  await s.call('POST', '/api/v1/sync', { changes: [{ t: 'sms', r: sms2 }] }, a1.body.token);
  await processOnce(s.ctx, { send: async () => ({ ok: false, retry: true, response: 'timeout' }) });
  const q = s.ctx.db.prepare('SELECT * FROM sms_queue WHERE record_id = ?').get(sms2.id);
  assert.equal(q.attempts, 1);
  assert.equal(q.status, 'queued');
  assert.ok(q.next_at > Date.now());

  // suspend -> licence says suspended; extend works; revoke blocks device
  await s.call('PATCH', `/api/admin/shops/${shop.id}`, { suspended: true }, ADMIN);
  const ls = await s.call('GET', '/api/v1/licence', null, a1.body.token);
  assert.equal(licence.status(ls.body.licence).state, 'readonly');
  await s.call('PATCH', `/api/admin/shops/${shop.id}`, { suspended: false, extendMonths: 12 }, ADMIN);
  const ls2 = await s.call('GET', '/api/v1/licence', null, a1.body.token);
  assert.ok(ls2.body.licence.payload.validUntil > Date.now() + 360 * 86400000);
  const devs = await s.call('GET', `/api/admin/shops/${shop.id}/devices`, null, ADMIN);
  await s.call('POST', `/api/admin/devices/${devs.body[1].id}/revoke`, {}, ADMIN);
  const blocked = await s.call('POST', '/api/v1/sync', {}, a2.body.token);
  assert.equal(blocked.status, 401);
  assert.equal(blocked.body.code, 'device_revoked');

  // new key invalidates old for new activations
  const rk = await s.call('POST', `/api/admin/shops/${shop.id}/reset-key`, {}, ADMIN);
  assert.equal((await s.call('POST', '/api/v1/activate', { shopCode: shop.code, activationKey })).status, 401);
  assert.equal((await s.call('POST', '/api/v1/activate', { shopCode: shop.code, activationKey: rk.body.activationKey })).status, 200);
});

test('pull pages large histories', async (t) => {
  const s = await setup();
  t.after(s.close);
  const { body } = await s.call('POST', '/api/admin/shops', { name: 'Big Shop', months: 1 }, ADMIN);
  const dev = (await s.call('POST', '/api/v1/activate', { shopCode: body.shop.code, activationKey: body.activationKey })).body;
  const changes = [];
  for (let i = 0; i < 1200; i++) changes.push({ t: 'visits', r: row({ customer_id: 'c', at: Date.now() }) });
  for (let i = 0; i < changes.length; i += 1000) await s.call('POST', '/api/v1/sync', { changes: changes.slice(i, i + 1000) }, dev.token);
  let cursor = 0, total = 0, pages = 0, more = true;
  while (more) {
    const r = await s.call('POST', '/api/v1/sync', { cursor }, dev.token);
    total += r.body.changes.length; cursor = r.body.cursor; more = r.body.hasMore; pages++;
  }
  assert.equal(total, 1200);
  assert.equal(pages, 3);
  // isolation: another shop sees nothing
  const other = (await s.call('POST', '/api/admin/shops', { name: 'Other', months: 1 }, ADMIN)).body;
  const od = (await s.call('POST', '/api/v1/activate', { shopCode: other.shop.code, activationKey: other.activationKey })).body;
  assert.equal((await s.call('POST', '/api/v1/sync', { cursor: 0 }, od.token)).body.changes.length, 0);
});

test('health and bad input', async (t) => {
  const s = await setup();
  t.after(s.close);
  assert.equal((await s.call('GET', '/healthz')).body.ok, true);
  assert.equal((await s.call('POST', '/api/v1/sync', {}, 'nope')).status, 401);
  assert.equal((await s.call('POST', '/api/admin/shops', { name: '' }, ADMIN)).status, 400);
});
