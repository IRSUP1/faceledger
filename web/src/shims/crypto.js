// Browser stand-in for the parts of node:crypto the shared app code uses.
// Results are byte-for-byte compatible with Node, so PINs, product ids and
// licences work the same on the desktop app and the web app.
import nacl from 'tweetnacl';
import { syncScrypt } from 'scrypt-js';
import { Buffer } from 'buffer';

const wc = globalThis.crypto;

export function randomUUID() { return wc.randomUUID(); }
export function randomBytes(n) { return Buffer.from(wc.getRandomValues(new Uint8Array(n))); }
export function randomInt(min, max) { const r = wc.getRandomValues(new Uint32Array(1))[0] / 2 ** 32; return Math.floor(min + r * (max - min)); }

export function scryptSync(password, salt, keylen, opts = {}) {
  const pw = Buffer.isBuffer(password) ? password : Buffer.from(String(password), 'utf8');
  return Buffer.from(syncScrypt(pw, Buffer.from(salt), opts.N || 16384, opts.r || 8, opts.p || 1, keylen));
}

export function timingSafeEqual(a, b) {
  if (a.length !== b.length) throw new RangeError('Input buffers must have the same byte length');
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i];
  return d === 0;
}

// ---- SHA-1 (used only for deterministic product ids) ----
function sha1(bytes) {
  const ml = bytes.length * 8;
  const withOne = bytes.length + 1;
  const total = Math.ceil((withOne + 8) / 64) * 64;
  const m = new Uint8Array(total);
  m.set(bytes); m[bytes.length] = 0x80;
  const dv = new DataView(m.buffer);
  dv.setUint32(total - 4, ml >>> 0); dv.setUint32(total - 8, Math.floor(ml / 2 ** 32));
  let h0 = 0x67452301, h1 = 0xefcdab89, h2 = 0x98badcfe, h3 = 0x10325476, h4 = 0xc3d2e1f0;
  const w = new Uint32Array(80);
  for (let off = 0; off < total; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = dv.getUint32(off + i * 4);
    for (let i = 16; i < 80; i++) { const x = w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16]; w[i] = (x << 1) | (x >>> 31); }
    let a = h0, b = h1, c = h2, d = h3, e = h4;
    for (let i = 0; i < 80; i++) {
      let f, k;
      if (i < 20) { f = (b & c) | (~b & d); k = 0x5a827999; } else if (i < 40) { f = b ^ c ^ d; k = 0x6ed9eba1; } else if (i < 60) { f = (b & c) | (b & d) | (c & d); k = 0x8f1bbcdc; } else { f = b ^ c ^ d; k = 0xca62c1d6; }
      const t = (((a << 5) | (a >>> 27)) + f + e + k + w[i]) >>> 0;
      e = d; d = c; c = (b << 30) | (b >>> 2); b = a; a = t;
    }
    h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0; h4 = (h4 + e) >>> 0;
  }
  return [h0, h1, h2, h3, h4].map((x) => x.toString(16).padStart(8, '0')).join('');
}
export function createHash(alg) {
  if (alg !== 'sha1') throw new Error('hash not available in browser: ' + alg);
  const parts = [];
  return {
    update(s) { parts.push(typeof s === 'string' ? Buffer.from(s, 'utf8') : Buffer.from(s)); return this; },
    digest(enc) { const hex = sha1(Buffer.concat(parts)); return enc === 'hex' ? hex : Buffer.from(hex, 'hex'); },
  };
}

// ---- Ed25519 licence verification ----
function rawKeyFromPem(pem) {
  const der = Buffer.from(String(pem).replace(/-----[^-]+-----/g, '').replace(/\s+/g, ''), 'base64');
  return new Uint8Array(der.subarray(der.length - 32)); // SPKI for Ed25519 ends with the 32-byte key
}
export function createPublicKey(pem) { return { __raw: rawKeyFromPem(pem) }; }
export function createPrivateKey() { throw new Error('signing is not available in the browser'); }
export function verify(alg, data, key, sig) {
  const raw = key && key.__raw ? key.__raw : rawKeyFromPem(key);
  return nacl.sign.detached.verify(new Uint8Array(data), new Uint8Array(sig), raw);
}
export function sign() { throw new Error('signing is not available in the browser'); }

export default { randomUUID, randomBytes, randomInt, scryptSync, timingSafeEqual, createHash, createPublicKey, createPrivateKey, verify, sign };
