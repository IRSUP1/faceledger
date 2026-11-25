'use strict';
/*
 * FaceLedger Camera Helper — the bridge's "local" mode, for the OFFLINE edition on a PC.
 *
 * A web page cannot open RTSP connections, so the offline FaceLedger.htm asks this small
 * program, running on the same computer, to read the Wi-Fi/IP cameras with ffmpeg and hand
 * the pictures back over http://127.0.0.1:47321 — no server and no internet involved.
 *
 *   GET /status                       -> { app, version }
 *   GET /stream?url=&fps=&width=      -> multipart MJPEG (one shared ffmpeg per camera)
 *   GET /stream-status?url=           -> { status, detail }
 *   GET /snapshot?url=                -> one JPEG (for the "Test" button)
 *   GET /scan                         -> cameras found on the local network
 *
 * Only this computer can connect (it listens on 127.0.0.1), and requests from ordinary web
 * sites are refused, so a web page on the internet cannot use it to reach your cameras.
 */
const http = require('http');
const { URL } = require('url');
const { CameraStream, testStream, maskUrl } = require('./rtsp');
const { scanLan } = require('./lanscan');

const PORT = 47321;
const BOUNDARY = 'flframe';

// file:// pages send "Origin: null"; the app's own origins (Android app, desktop, local web edition) are fine.
const ORIGIN_OK = /^(null|file:\/\/.*|capacitor:\/\/localhost|https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?)$/;

function startLocalHelper({ ffmpegPath, log = console, port = PORT, host = '127.0.0.1', version = '', allowFiles = false } = {}) {
  const streams = new Map(); // key -> { s, clients:Set<res>, idleTimer }

  const okUrl = (u) => {
    if (/^(rtsps?|https?):\/\//i.test(u)) return true;
    return allowFiles && !/^[a-z][a-z0-9+.-]*:/i.test(u); // plain file paths only when testing
  };

  function getStream(url, fps, width) {
    const key = `${url}|${fps}|${width}`;
    let e = streams.get(key);
    if (!e) {
      const s = new CameraStream({ id: 'h' + streams.size, url, fps, width, ffmpegPath, log });
      e = { s, clients: new Set(), idleTimer: null, url, detail: '' };
      s.on('status', (st, d) => { e.detail = st === 'error' ? d : ''; });
      s.on('frame', (jpeg) => {
        const head = Buffer.from(`--${BOUNDARY}\r\nContent-Type: image/jpeg\r\nContent-Length: ${jpeg.length}\r\n\r\n`);
        for (const res of e.clients) {
          if (res.writableLength > 2 * 1024 * 1024) continue; // this viewer is behind: drop the frame for it
          res.write(Buffer.concat([head, jpeg, Buffer.from('\r\n')]));
        }
      });
      streams.set(key, e);
      s.start();
      log.info(`[helper] reading ${maskUrl(url)}`);
    }
    clearTimeout(e.idleTimer);
    return e;
  }

  function release(key, e) {
    if (e.clients.size) return;
    clearTimeout(e.idleTimer);
    e.idleTimer = setTimeout(() => { if (!e.clients.size) { e.s.stop(); streams.delete(key); log.info(`[helper] stopped ${maskUrl(e.url)}`); } }, 10000);
  }

  const json = (res, code, obj) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); };

  const server = http.createServer(async (req, res) => {
    const origin = req.headers.origin;
    if (origin !== undefined && !ORIGIN_OK.test(origin)) { res.writeHead(403); res.end('forbidden'); return; }
    res.setHeader('Access-Control-Allow-Origin', origin || '*');
    res.setHeader('Access-Control-Allow-Private-Network', 'true');
    res.setHeader('Cache-Control', 'no-store');
    if (req.method === 'OPTIONS') { res.setHeader('Access-Control-Allow-Methods', 'GET'); res.writeHead(204); res.end(); return; }
    if (req.method !== 'GET') { res.writeHead(405); res.end(); return; }
    const u = new URL(req.url, 'http://localhost');
    const camUrl = u.searchParams.get('url') || '';
    try {
      if (u.pathname === '/status') return json(res, 200, { app: 'FaceLedger Camera Helper', version, streams: streams.size });
      if (u.pathname === '/scan') return json(res, 200, { found: await scanLan() });
      if (!okUrl(camUrl)) return json(res, 400, { error: 'Camera address must start with rtsp:// or http://' });
      if (u.pathname === '/snapshot') {
        const jpeg = await testStream(ffmpegPath, camUrl);
        res.writeHead(200, { 'content-type': 'image/jpeg', 'content-length': jpeg.length });
        return res.end(jpeg);
      }
      if (u.pathname === '/stream-status') {
        const e = [...streams.values()].find((x) => x.url === camUrl);
        return json(res, 200, e ? { status: e.s.status, detail: e.detail } : { status: 'stopped' });
      }
      if (u.pathname === '/stream') {
        const fps = Math.max(1, Math.min(15, +u.searchParams.get('fps') || 4));
        const width = Math.max(320, Math.min(1920, +u.searchParams.get('width') || 1280));
        const key = `${camUrl}|${fps}|${width}`;
        const e = getStream(camUrl, fps, width);
        res.writeHead(200, { 'content-type': `multipart/x-mixed-replace; boundary=${BOUNDARY}`, connection: 'keep-alive' });
        e.clients.add(res);
        req.on('close', () => { e.clients.delete(res); release(key, e); });
        return;
      }
      json(res, 404, { error: 'not found' });
    } catch (err) {
      if (!res.headersSent) json(res, 502, { error: maskUrl(err.message || String(err)) });
      else res.end();
    }
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      log.info(`[helper] FaceLedger Camera Helper listening on http://${host}:${server.address().port}`);
      resolve({
        port: server.address().port,
        close: () => new Promise((r) => { for (const e of streams.values()) { e.s.stop(); for (const c of e.clients) c.destroy(); } streams.clear(); server.close(() => r()); }),
      });
    });
  });
}

module.exports = { startLocalHelper, PORT };
