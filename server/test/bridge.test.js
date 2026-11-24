'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const WebSocket = require('ws');
const config = require('../src/config');
const dbm = require('../src/db');
const { loadKeys } = require('../src/crypto');
const { createApp } = require('../src/app');
const { attachSignaling } = require('../src/signaling');

const quiet = { info() {}, warn() {}, error() {} };
const ADMIN = 'bridge-test-admin-token-0123456789';

async function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flb-'));
  const webDir = path.join(dir, 'web');
  fs.mkdirSync(webDir);
  fs.writeFileSync(path.join(webDir, 'index.html'), '<!doctype html><title>app</title>');
  const cfg = config.load({ DATA_DIR: dir, ADMIN_TOKEN: ADMIN, WEB_DIR: webDir });
  const ctx = { cfg, keys: loadKeys(cfg, quiet), db: dbm.open(dir), log: quiet };
  const app = createApp(ctx);
  const server = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  ctx.signaling = attachSignaling(server, ctx);
  const port = server.address().port;
  const base = `http://127.0.0.1:${port}`;
  const call = async (method, url, body, token) => {
    const res = await fetch(base + url, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, headers: res.headers, body: await res.json().catch(() => null) };
  };
  return { ctx, call, port, base, close: () => { ctx.signaling.close(); return new Promise((r) => server.close(r)); } };
}

function connect(port, token) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/api/v1/signal`);
  const inbox = [];
  const waiters = [];
  ws.on('message', (d) => {
    const m = JSON.parse(d.toString());
    const i = waiters.findIndex((w) => w.pred(m));
    if (i >= 0) { const [w] = waiters.splice(i, 1); w.resolve(m); } else inbox.push(m);
  });
  const next = (pred = () => true, ms = 3000) => {
    const i = inbox.findIndex(pred);
    if (i >= 0) return Promise.resolve(inbox.splice(i, 1)[0]);
    return new Promise((resolve, reject) => { waiters.push({ pred, resolve }); setTimeout(() => reject(new Error('timeout waiting for message')), ms); });
  };
  const ready = new Promise((r) => ws.on('open', r)).then(() => { ws.send(JSON.stringify({ type: 'auth', token })); });
  return { ws, next, ready, send: (o) => ws.send(JSON.stringify(o)), closed: new Promise((r) => ws.on('close', (code) => r(code))) };
}

test('bridge pairing and signaling stay inside the shop', async (t) => {
  const s = await setup();
  t.after(s.close);
  const mk = async (name) => (await s.call('POST', '/api/admin/shops', { name, months: 1, maxDevices: 1 }, ADMIN)).body;
  const A = await mk('Shop A'), B = await mk('Shop B');
  const appA = (await s.call('POST', '/api/v1/activate', { shopCode: A.shop.code, activationKey: A.activationKey })).body;
  const appB = (await s.call('POST', '/api/v1/activate', { shopCode: B.shop.code, activationKey: B.activationKey })).body;

  // pairing code -> bridge device (does not use up the shop's PC limit)
  const pc = await s.call('POST', '/api/v1/bridge/pair-code', {}, appA.token);
  assert.equal(pc.status, 200);
  assert.match(pc.body.code, /^\d{8}$/);
  assert.equal((await s.call('POST', '/api/v1/bridge/pair', { code: '00000000' })).status, 401);
  const br = await s.call('POST', '/api/v1/bridge/pair', { code: pc.body.code.slice(0, 4) + ' ' + pc.body.code.slice(4), name: 'Back office PC' });
  assert.equal(br.status, 200, JSON.stringify(br.body));
  assert.equal((await s.call('POST', '/api/v1/bridge/pair', { code: pc.body.code })).status, 401, 'code is single use');
  // bridges cannot sync shop data or create codes
  assert.equal((await s.call('POST', '/api/v1/sync', {}, br.body.token)).status, 403);
  assert.equal((await s.call('POST', '/api/v1/bridge/pair-code', {}, br.body.token)).status, 403);

  // signaling
  const cA = connect(s.port, appA.token), cB = connect(s.port, appB.token);
  await cA.ready; await cB.ready;
  assert.equal((await cA.next((m) => m.type === 'ready')).kind, 'app');
  const first = await cA.next((m) => m.type === 'bridges');
  assert.equal(first.list.length, 1);
  assert.equal(first.list[0].online, false);
  const cBr = connect(s.port, br.body.token);
  await cBr.ready;
  assert.equal((await cBr.next((m) => m.type === 'ready')).kind, 'bridge');
  const online = await cA.next((m) => m.type === 'bridges' && m.list[0].online);
  assert.equal(online.list[0].name, 'Back office PC');

  cA.send({ type: 'signal', to: br.body.deviceId, payload: { sdp: 'offer' } });
  const got = await cBr.next((m) => m.type === 'signal');
  assert.equal(got.from, appA.deviceId);
  assert.deepEqual(got.payload, { sdp: 'offer' });
  cBr.send({ type: 'signal', to: appA.deviceId, payload: { sdp: 'answer' } });
  assert.deepEqual((await cA.next((m) => m.type === 'signal')).payload, { sdp: 'answer' });

  // another shop cannot reach this bridge
  await cB.next((m) => m.type === 'bridges');
  cB.send({ type: 'signal', to: br.body.deviceId, payload: { sdp: 'evil' } });
  assert.equal((await cB.next((m) => m.type === 'error')).code, 'offline');
  await assert.rejects(cBr.next((m) => m.type === 'signal' && m.payload.sdp === 'evil', 500));

  // bad token is rejected
  const bad = connect(s.port, 'nope');
  await bad.ready;
  assert.equal((await bad.next((m) => m.type === 'error')).code, 'bad_token');

  // removing the bridge disconnects it at once
  const rm = await s.call('POST', `/api/v1/bridges/${br.body.deviceId}/remove`, {}, appA.token);
  assert.equal(rm.status, 200);
  assert.equal(await cBr.closed, 4003);
  const after = await cA.next((m) => m.type === 'bridges');
  assert.equal(after.list.length, 0);
  cA.ws.close(); cB.ws.close(); bad.ws.close();
});

test('web app is served with a strict content security policy', async (t) => {
  const s = await setup();
  t.after(s.close);
  const res = await fetch(s.base + '/app/');
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-security-policy'), /wasm-unsafe-eval/);
  assert.match(res.headers.get('cache-control'), /no-cache/);
  assert.equal((await fetch(s.base + '/', { redirect: 'manual' })).headers.get('location'), '/app/');
});
