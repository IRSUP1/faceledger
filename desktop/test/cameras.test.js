'use strict';
// Wi-Fi camera support: brand presets, LAN scan and the local Camera Helper.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const net = require('net');
const path = require('path');
const http = require('http');
const vm = require('vm');
const { probe, guessKind, scanLan } = require('../src/main/lanscan');

// Pull the preset table out of the renderer without a browser.
function loadPresets() {
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'app.js'), 'utf8');
  const a = src.indexOf('const camCred'), b = src.indexOf('window.FLCamPresets');
  assert.ok(a > 0 && b > a, 'preset block present');
  const ctx = { out: null };
  vm.runInNewContext(src.slice(a, b) + 'out = { CAM_PRESETS, camUrlFor };', ctx);
  return ctx.out;
}

test('camera presets build the right addresses', () => {
  const { camUrlFor } = loadPresets();
  assert.equal(camUrlFor({ preset: 'imou', ip: ' 192.168.1.20 ', user: 'admin', pass: 'L2A3B4', sub: true }),
    'rtsp://admin:L2A3B4@192.168.1.20:554/cam/realmonitor?channel=1&subtype=1');
  assert.equal(camUrlFor({ preset: 'imou', ip: '10.0.0.5', user: 'admin', pass: 'p@ss:w/rd', sub: false }),
    'rtsp://admin:p%40ss%3Aw%2Frd@10.0.0.5:554/cam/realmonitor?channel=1&subtype=0');
  assert.equal(camUrlFor({ preset: 'hikvision', ip: '1.2.3.4', user: 'admin', pass: 'x', sub: true }), 'rtsp://admin:x@1.2.3.4:554/Streaming/Channels/102');
  assert.equal(camUrlFor({ preset: 'tapo', ip: '1.2.3.4', user: 'u', pass: 'p', sub: false }), 'rtsp://u:p@1.2.3.4:554/stream1');
  assert.equal(camUrlFor({ preset: 'reolink', ip: '1.2.3.4', user: 'admin', pass: 'p', sub: true }), 'rtsp://admin:p@1.2.3.4:554/h264Preview_01_sub');
  assert.equal(camUrlFor({ preset: 'ipwebcam', ip: '1.2.3.4' }), 'http://1.2.3.4:8080/video');
  assert.equal(camUrlFor({ preset: 'droidcam', ip: '1.2.3.4', user: 'x', pass: 'y' }), 'http://1.2.3.4:4747/video');
  assert.equal(camUrlFor({ preset: 'custom', url: ' rtsp://cam/x ' }), 'rtsp://cam/x');
  // DVR / NVR channels
  assert.equal(camUrlFor({ preset: 'imou', ip: '10.0.0.9', user: 'admin', pass: 'p', sub: true, channel: 3 }), 'rtsp://admin:p@10.0.0.9:554/cam/realmonitor?channel=3&subtype=1');
  assert.equal(camUrlFor({ preset: 'cpplus', ip: '10.0.0.9', user: 'admin', pass: 'p', sub: false, channel: 2 }), 'rtsp://admin:p@10.0.0.9:554/cam/realmonitor?channel=2&subtype=0');
  assert.equal(camUrlFor({ preset: 'hikvision', ip: '10.0.0.9', user: 'admin', pass: 'p', sub: true, channel: 4 }), 'rtsp://admin:p@10.0.0.9:554/Streaming/Channels/402');
  assert.equal(camUrlFor({ preset: 'hikvision', ip: '10.0.0.9', user: 'admin', pass: 'p', sub: false, channel: 12 }), 'rtsp://admin:p@10.0.0.9:554/Streaming/Channels/1201');
  assert.equal(camUrlFor({ preset: 'imou', ip: '' }), '');
});

test('LAN scan finds open camera ports', async () => {
  const srv = net.createServer((s) => s.end()).listen(0, '127.0.0.1');
  await new Promise((r) => srv.once('listening', r));
  const port = srv.address().port;
  try {
    assert.equal(await probe('127.0.0.1', port, 500), true);
    assert.equal(await probe('127.0.0.1', 1, 300), false);
    const found = await scanLan({ subnets: [{ base: '127.0.0', self: '' }], ports: [port], timeout: 300 });
    const me = found.find((h) => h.ip === '127.0.0.1');
    assert.ok(me && me.ports.includes(port), 'local server found');
  } finally { srv.close(); }
  assert.equal(guessKind([4747]), 'droidcam');
  assert.equal(guessKind([8080]), 'ipwebcam');
  assert.equal(guessKind([554]), 'rtsp');
  assert.equal(guessKind([80, 554, 37777]), 'imou');
});

test('Camera Helper refuses foreign pages and odd URLs', async (t) => {
  const { startLocalHelper } = require('../../bridge/src/local');
  const quiet = { info() {}, warn() {}, error() {}, log() {} };
  const h = await startLocalHelper({ ffmpegPath: require('ffmpeg-static'), log: quiet, port: 0, version: 'test' });
  t.after(() => h.close());
  const port = h.port;
  const get = (p, origin) => new Promise((res, rej) => {
    http.get({ host: '127.0.0.1', port, path: p, headers: origin ? { Origin: origin } : {} }, (r) => { r.resume(); res(r.statusCode); }).on('error', rej);
  });
  assert.equal(await get('/status', 'null'), 200);
  assert.equal(await get('/status', 'https://evil.example'), 403);
  assert.equal(await get('/snapshot?url=' + encodeURIComponent('concat:/etc/passwd'), 'null'), 400);
  assert.equal(await get('/snapshot?url=' + encodeURIComponent('/etc/passwd'), 'null'), 400);
});
