// GENERATED from desktop/src/main/lanscan.js by scripts/sync-shared.js - edit the original.
'use strict';
/*
 * Finds cameras on the shop's network: a quick TCP connect-scan of this computer's local
 * subnets on the ports IP cameras and "phone as webcam" apps use. Nothing is sent to the
 * cameras beyond opening and closing a connection, so it is safe and needs no passwords.
 *
 *   554 / 8554  RTSP (Imou/Dahua, Hikvision/Ezviz, TP-Link Tapo, Reolink, most IP cameras)
 *   80          camera web page / HTTP snapshots
 *   8000        Hikvision SDK port (helps recognise Hikvision/Ezviz)
 *   8080        "IP Webcam" Android app
 *   4747        "DroidCam" app
 *   37777       Imou / Dahua private port (helps recognise an Imou Ranger)
 */
const net = require('net');
const os = require('os');

const PORTS = [554, 8554, 80, 8000, 8080, 4747, 37777];

/** IPv4 /24 networks this computer is on, e.g. ['192.168.1'] (ignores loopback and link-local). */
function localSubnets() {
  const out = new Map();
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list || []) {
      if (a.family !== 'IPv4' && a.family !== 4) continue;
      if (a.internal || a.address.startsWith('169.254.')) continue;
      const base = a.address.split('.').slice(0, 3).join('.');
      if (!out.has(base)) out.set(base, a.address);
    }
  }
  return [...out].map(([base, self]) => ({ base, self }));
}

function probe(host, port, timeout) {
  return new Promise((resolve) => {
    const s = net.connect({ host, port });
    let done = false;
    const finish = (ok) => { if (done) return; done = true; s.destroy(); resolve(ok); };
    s.setTimeout(timeout, () => finish(false));
    s.once('connect', () => finish(true));
    s.once('error', () => finish(false));
  });
}

/** What a set of open ports most likely is, so the app can pre-select a preset. */
function guessKind(ports) {
  if (ports.includes(4747)) return 'droidcam';
  if (ports.includes(8080) && !ports.includes(554)) return 'ipwebcam';
  if (ports.includes(37777)) return 'imou';
  if (ports.includes(8000) && ports.includes(554)) return 'hikvision';
  if (ports.includes(554) || ports.includes(8554)) return 'rtsp';
  return 'http';
}

/**
 * Scan the local network. Resolves with [{ ip, ports:[...], guess }], camera-like hosts first.
 * Options: { subnets: [{base, self}], ports, timeout (ms per probe), concurrency }
 */
async function scanLan({ subnets = localSubnets(), ports = PORTS, timeout = 450, concurrency = 160 } = {}) {
  const jobs = [];
  for (const { base, self } of subnets) {
    for (let i = 1; i <= 254; i++) {
      const ip = `${base}.${i}`;
      if (ip === self) continue;
      for (const port of ports) jobs.push({ ip, port });
    }
  }
  const open = new Map();
  let next = 0;
  async function worker() {
    while (next < jobs.length) {
      const { ip, port } = jobs[next++];
      if (await probe(ip, port, timeout)) { if (!open.has(ip)) open.set(ip, []); open.get(ip).push(port); }
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, jobs.length || 1) }, worker));
  const found = [...open].map(([ip, p]) => ({ ip, ports: p.sort((a, b) => a - b), guess: guessKind(p) }));
  const camLike = (h) => (h.ports.some((p) => p === 554 || p === 8554 || p === 8080 || p === 4747) ? 0 : 1);
  return found.sort((a, b) => camLike(a) - camLike(b) || a.ip.split('.')[3] - b.ip.split('.')[3]);
}

module.exports = { scanLan, localSubnets, guessKind, probe, PORTS };
