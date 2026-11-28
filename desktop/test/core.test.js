'use strict';
// Tests the desktop business logic + sync against a real in-process server.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { LocalDB } = require('../src/main/db');
const { Session } = require('../src/main/auth');
const { Service } = require('../src/main/service');
const { SyncClient } = require('../src/main/sync');
const { MjpegSplitter, CameraStream } = require('../src/main/rtsp');

const SERVER = path.join(__dirname, '..', '..', 'server', 'src');
const quiet = { info() {}, warn() {}, error() {} };
const ADMIN = 'desktop-test-admin-token-123456789';

async function startServer() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fls-'));
  const cfg = require(SERVER + '/config').load({ DATA_DIR: dir, ADMIN_TOKEN: ADMIN, SMS_PROVIDER: 'console' });
  const ctx = { cfg, keys: require(SERVER + '/crypto').loadKeys(cfg, quiet), db: require(SERVER + '/db').open(dir), log: quiet };
  const app = require(SERVER + '/app').createApp(ctx);
  const srv = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  const url = `http://127.0.0.1:${srv.address().port}`;
  const admin = async (method, p, body) => (await fetch(url + '/api/admin' + p, { method, headers: { authorization: 'Bearer ' + ADMIN, 'content-type': 'application/json' }, body: JSON.stringify(body) })).json();
  return { ctx, url, admin, close: () => new Promise((r) => srv.close(r)) };
}

function makePC(serverUrl, name) {
  const db = new LocalDB(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'flpc-')), 'f.db'));
  const session = new Session();
  let lic = 'active';
  const svc = new Service(db, { session, deviceId: () => db.kvGet('device.id') || 'local', licenceState: () => lic, log: quiet, onChange: () => {} });
  const sync = new SyncClient({ db, serverUrl, appVersion: '1.0.0-test', log: quiet });
  return { db, session, svc, sync, name, setLicence: (s) => { lic = s; } };
}

const face = (seed) => { const r = []; let x = seed; for (let i = 0; i < 128; i++) { x = (x * 9301 + 49297) % 233280; r.push(x / 233280 - 0.5); } return r; };

test('two shop PCs work offline and converge through the server', async (t) => {
  const srv = await startServer();
  t.after(srv.close);
  const { shop, activationKey } = await srv.admin('POST', '/shops', { name: 'Test Store', months: 1, maxDevices: 3 });

  const A = makePC(srv.url, 'A');
  await A.sync.activate({ shopCode: shop.code, activationKey, deviceName: 'Counter' });
  assert.equal(A.svc.needsOwnerSetup(), true);
  A.svc.setupOwner({ name: 'Owner', pin: '1234' });

  // permissions: cashier cannot void or see reports
  A.svc.saveStaff({ name: 'Cashier Rina', role: 'cashier', pin: '5555' });
  const rina = A.svc.staffForLogin().find((s) => s.name === 'Cashier Rina');

  // business flow on A
  const { id: cid } = A.svc.createCustomer({ name: 'Rahim', phone: '01711234567', openingDue: 50000, descriptors: [face(1), face(2)], photo: 'data:image/jpeg;base64,AAA', consent: true });
  assert.throws(() => A.svc.createCustomer({ name: 'NoConsent', descriptors: [face(3)] }), /consent/);
  const sale = A.svc.createSale({ customerId: cid, items: [{ name: 'Rice 5kg', qty: 2, price: 45000 }, { name: 'Oil 1L', qty: 1, price: 18050 }], paid: 50000 });
  assert.equal(sale.total, 108050);
  A.svc.createPayment({ customerId: cid, amount: 20000 });
  let c = A.svc.getCustomer({ id: cid });
  assert.equal(c.due, 50000 + 58050 - 20000);
  assert.equal(c.topItems[0].name, 'Rice 5kg');

  // tampered sale totals are refused
  assert.throws(() => A.svc.createSale({ customerId: cid, items: [{ name: 'X', qty: 1, price: 100 }], paid: -5 }), /paid/); // (more than the bill is allowed now: the rest is kept as change owed)

  // void a payment (manager+), with reason
  const pay = c.entries.find((e) => e.type === 'payment');
  assert.throws(() => A.svc.voidEntry({ entryId: pay.id }), /reason/);
  A.svc.voidEntry({ entryId: pay.id, reason: 'entered twice' });
  assert.throws(() => A.svc.voidEntry({ entryId: pay.id, reason: 'again' }), /Already/);
  assert.equal(A.svc.getCustomer({ id: cid }).due, 108050);

  // visits are de-duplicated by the gap
  assert.equal(A.svc.recordVisit({ id: cid, gapMinutes: 10 }).newVisit, false); // created just now counts as a visit
  // cashier role
  A.svc.logout();
  A.svc.login({ staffId: rina.id, pin: '5555' });
  assert.throws(() => A.svc.voidEntry({ entryId: sale.id, reason: 'x' }), /not allowed/);
  assert.throws(() => A.svc.report({ from: 0, to: Date.now() }), /not allowed/);
  assert.throws(() => A.svc.login({ staffId: rina.id, pin: '0000' }), /Wrong PIN/);
  A.svc.createPayment({ customerId: cid, amount: 8050 });
  // readonly licence: payments allowed, sales blocked
  A.setLicence('readonly');
  assert.throws(() => A.svc.createSale({ customerId: cid, items: [{ name: 'Y', qty: 1, price: 100 }], paid: 0 }), /expired/);
  A.svc.createPayment({ customerId: cid, amount: 100 });
  A.setLicence('active');

  await A.sync.syncNow();
  assert.equal(A.sync.state.state, 'ok', A.sync.state.error);
  assert.equal(A.db.dirtyCount(), 0);

  // second PC activates and gets everything, including staff PINs and faces
  const B = makePC(srv.url, 'B');
  await B.sync.activate({ shopCode: shop.code, activationKey, deviceName: 'Door' });
  await B.sync.syncNow();
  assert.equal(B.svc.needsOwnerSetup(), false);
  B.svc.login({ staffId: rina.id, pin: '5555' });
  const cb = B.svc.getCustomer({ id: cid });
  assert.equal(cb.due, 108050 - 8050 - 100);
  assert.equal(B.svc.faces()[0].descriptors.length, 2);

  // both edit offline: ledger entries all survive; profile edit is last-write-wins
  A.svc.logout(); A.svc.login({ staffId: A.svc.staffForLogin().find((s) => s.role === 'owner').id, pin: '1234' });
  A.svc.createSale({ customerId: cid, items: [{ name: 'Sugar', qty: 1, price: 12000 }], paid: 0 });
  A.svc.updateCustomer({ id: cid, phone: '01811111111' });
  B.svc.createPayment({ customerId: cid, amount: 5000 });
  await new Promise((r) => setTimeout(r, 5));
  B.svc.logout(); B.svc.login({ staffId: A.session.staff.id, pin: '1234' });
  B.svc.updateCustomer({ id: cid, notes: 'prefers bKash' }); // later edit wins whole row
  await A.sync.syncNow(); await B.sync.syncNow(); await A.sync.syncNow();
  const da = A.svc.getCustomer({ id: cid }), dbb = B.svc.getCustomer({ id: cid });
  assert.equal(da.due, dbb.due);
  assert.equal(da.due, 99900 + 12000 - 5000);
  assert.equal(da.customer.notes, 'prefers bKash');
  assert.equal(da.customer.notes, dbb.customer.notes);

  // SMS reminder goes through the server queue and status comes back
  const prev = A.svc.smsPreview({ customerId: cid, lang: 'bn' });
  assert.match(prev.text, /Rahim/);
  assert.ok(prev.valid === false || prev.valid === true);
  A.svc.updateCustomer({ id: cid, phone: '01711234567' });
  A.svc.sendSms({ customerId: cid, message: prev.text });
  await A.sync.syncNow();
  const { processOnce } = require(SERVER + '/sms');
  await processOnce(srv.ctx, { send: async () => ({ ok: true }) });
  await A.sync.syncNow();
  assert.equal(A.svc.getCustomer({ id: cid }).sms[0].status, 'sent');

  // reports
  const rep = A.svc.report({ from: Date.now() - 3600e3, to: Date.now() + 1000 });
  assert.equal(rep.outstanding, da.due);
  assert.ok(rep.totals.sales >= 2);
  assert.equal(rep.totals.voidedCount, 1);

  // delete erases face data but keeps the ledger
  A.svc.deleteCustomer({ id: cid });
  assert.equal(A.svc.faces().length, 0);
  assert.ok(A.db.get('SELECT COUNT(*) n FROM entries WHERE customer_id = ?', cid).n > 0);

  // a revoked PC stops syncing and goes read-only
  const devs = await srv.admin('GET', `/shops/${shop.id}/devices`);
  await srv.admin('POST', `/devices/${devs.find((d) => d.name === 'Door').id}/revoke`, {});
  await B.sync.syncNow();
  assert.equal(B.sync.state.state, 'revoked');
});

test('offline: changes queue up and sync later', async (t) => {
  const srv = await startServer();
  t.after(srv.close);
  const { shop, activationKey } = await srv.admin('POST', '/shops', { name: 'Offline Store', months: 1 });
  const A = makePC(srv.url, 'A');
  await A.sync.activate({ shopCode: shop.code, activationKey });
  A.svc.setupOwner({ name: 'O', pin: '9999' });
  A.sync.serverUrl = 'http://127.0.0.1:9'; // unreachable
  const { id } = A.svc.createCustomer({ name: 'Karim' });
  A.svc.createSale({ customerId: id, items: [{ name: 'Tea', qty: 3, price: 1000 }], paid: 0 });
  await A.sync.syncNow();
  assert.equal(A.sync.state.state, 'offline');
  assert.ok(A.db.dirtyCount() > 0);
  A.sync.serverUrl = srv.url;
  await A.sync.syncNow();
  assert.equal(A.db.dirtyCount(), 0);
});

test('mjpeg splitter handles split chunks and garbage', () => {
  const sp = new MjpegSplitter();
  const f1 = Buffer.from([0xff, 0xd8, 1, 2, 3, 0xff, 0xd9]);
  const f2 = Buffer.from([0xff, 0xd8, 9, 0xff, 0xd9]);
  const all = Buffer.concat([Buffer.from([7, 7]), f1, f2]);
  const out = [...sp.feed(all.subarray(0, 4)), ...sp.feed(all.subarray(4, 10)), ...sp.feed(all.subarray(10))];
  assert.equal(out.length, 2);
  assert.deepEqual(out[0], f1);
  assert.deepEqual(out[1], f2);
});

test('camera stream reads a video source through ffmpeg', { timeout: 60000 }, async () => {
  const ffmpeg = require('ffmpeg-static');
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'flv-')), 'cam.mp4');
  execFileSync(ffmpeg, ['-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=size=640x360:rate=10', '-t', '2', '-pix_fmt', 'yuv420p', file]);
  const cam = new CameraStream({ id: 'c1', url: file, fps: 5, ffmpegPath: ffmpeg, log: quiet });
  const frames = [];
  await new Promise((resolve, reject) => {
    const to = setTimeout(() => reject(new Error('no frames')), 20000);
    cam.on('frame', (f) => { frames.push(f); if (frames.length >= 3) { clearTimeout(to); resolve(); } });
    cam.start();
  });
  cam.stop();
  assert.equal(frames[0][0], 0xff);
  assert.equal(frames[0][1], 0xd8);
  // bad URL reports error and keeps retrying (does not crash)
  const bad = new CameraStream({ id: 'c2', url: 'rtsp://127.0.0.1:1/none', ffmpegPath: ffmpeg, log: quiet });
  const st = await new Promise((resolve) => { bad.on('status', (s) => { if (s === 'error') resolve(s); }); bad.start(); });
  bad.stop();
  assert.equal(st, 'error');
});
