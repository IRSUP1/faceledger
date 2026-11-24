// GENERATED from /shared/offline-key.js by scripts/sync-shared.js - edit the original.
/*
 * Offline licence keys (no server needed).
 *
 *  Install ID  - random ID made by each shop's copy of the app, e.g. "K7Q-2MX-9PD" (last char is a checksum)
 *  Key         - "FL1-XXXXX-XXXXX-..." = payload signed with the seller's Ed25519 private key:
 *                version(1) | installId(5) | validFrom day(2) | validUntil day(2) | serial(4)  + signature(64)
 *  Days are counted from 2025-01-01; a key is valid until the END of its last day in Bangladesh time.
 *
 * Signing/verifying uses tweetnacl, passed in by the caller (works in browsers and Node).
 * UMD: window.FLOfflineKey in the browser, require() in Node.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.FLOfflineKey = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const ALPHA = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'; // Crockford base32 (no I, L, O, U)
  const EPOCH = Date.UTC(2025, 0, 1);
  const DAY = 86400000;
  const TZ = 6 * 3600000; // Asia/Dhaka, no DST
  const VERSION = 1;

  function b32encode(bytes) {
    let bits = 0, val = 0, out = '';
    for (const b of bytes) {
      val = (val << 8) | b; bits += 8;
      while (bits >= 5) { out += ALPHA[(val >>> (bits - 5)) & 31]; bits -= 5; }
    }
    if (bits > 0) out += ALPHA[(val << (5 - bits)) & 31];
    return out;
  }
  function b32decode(str) {
    const s = String(str).toUpperCase().replace(/[^0-9A-Z]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
    let bits = 0, val = 0;
    const out = [];
    for (const ch of s) {
      const v = ALPHA.indexOf(ch);
      if (v < 0) throw new Error('bad character');
      val = (val << 5) | v; bits += 5;
      if (bits >= 8) { out.push((val >>> (bits - 8)) & 255); bits -= 8; }
    }
    return new Uint8Array(out);
  }
  const checksum = (bytes) => { let c = 7; for (const b of bytes) c = (c * 31 + b) % 32; return ALPHA[c]; };

  // ---- install IDs ----
  function newInstallId(randomBytes) {
    const raw = randomBytes(5);
    const s = b32encode(raw) + checksum(raw); // 8 + 1 chars
    return s.slice(0, 3) + '-' + s.slice(3, 6) + '-' + s.slice(6, 9);
  }
  /** Returns the 5 raw bytes, or null if the ID is mistyped. */
  function parseInstallId(id) {
    const s = String(id || '').toUpperCase().replace(/[^0-9A-Z]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
    if (s.length !== 9) return null;
    let raw;
    try { raw = b32decode(s.slice(0, 8)); } catch (e) { return null; }
    if (raw.length !== 5 || checksum(raw) !== s[8]) return null;
    return raw;
  }
  const formatInstallId = (raw) => { const s = b32encode(raw) + checksum(raw); return s.slice(0, 3) + '-' + s.slice(3, 6) + '-' + s.slice(6, 9); };

  // ---- days ----
  const dayOf = (ts) => Math.floor((ts + TZ - EPOCH) / DAY); // Bangladesh calendar day number
  const dayStart = (day) => EPOCH + day * DAY - TZ;
  const dayEnd = (day) => dayStart(day + 1) - 1;
  const dayToDate = (day) => new Date(EPOCH + day * DAY).toISOString().slice(0, 10); // YYYY-MM-DD
  const dateToDay = (iso) => Math.round((Date.parse(iso + 'T00:00:00Z') - EPOCH) / DAY);

  // ---- feature tiers ----
  // The key carries a plan tier. byte[10] of the payload, which used to be the top byte of a
  // 32-bit serial, now holds the tier; the serial is the low 24 bits. Keys issued before tiers
  // existed had small serials, so byte[10] was 0 — which reads back as tier 0 (basic). Compatible.
  const TIERS = { basic: 0, standard: 1, pro: 2 };
  const TIER_NAME = ['basic', 'standard', 'pro'];
  // What each tier unlocks. Higher tiers include everything below them.
  const FEATURES = {
    basic: { billing: true, customers: true, faces: true },
    standard: { billing: true, customers: true, faces: true, inventory: true, profit: true },
    pro: { billing: true, customers: true, faces: true, inventory: true, profit: true, analytics: true, multiCam: true },
  };
  function tierName(tier) { return TIER_NAME[tier] || 'basic'; }
  function featuresFor(tier) { return FEATURES[tierName(tier)] || FEATURES.basic; }

  // ---- keys ----
  function pack({ installId, fromDay, untilDay, serial, tier = 0 }) {
    const raw = parseInstallId(installId);
    if (!raw) throw new Error('Install ID is not valid');
    if (!(untilDay >= fromDay) || fromDay < 0 || untilDay > 65535) throw new Error('Dates are not valid');
    if (serial < 0 || serial > 0xffffff) throw new Error('Serial out of range');
    const p = new Uint8Array(14);
    p[0] = VERSION; p.set(raw, 1);
    p[6] = fromDay >> 8; p[7] = fromDay & 255; p[8] = untilDay >> 8; p[9] = untilDay & 255;
    p[10] = (tier || 0) & 255; p[11] = (serial >>> 16) & 255; p[12] = (serial >>> 8) & 255; p[13] = serial & 255;
    return p;
  }
  function unpack(p) {
    const tier = p[10];
    return {
      version: p[0], installId: formatInstallId(p.subarray(1, 6)),
      fromDay: (p[6] << 8) | p[7], untilDay: (p[8] << 8) | p[9],
      tier, tierName: tierName(tier), features: featuresFor(tier),
      serial: ((p[11] << 16) | (p[12] << 8) | p[13]) >>> 0,
    };
  }
  /** Make a key. secretKey = 64-byte tweetnacl secret key. */
  function makeKey(nacl, secretKey, info) {
    const payload = pack(info);
    const sig = nacl.sign.detached(payload, secretKey);
    const all = new Uint8Array(payload.length + sig.length);
    all.set(payload); all.set(sig, payload.length);
    return 'FL1-' + b32encode(all).match(/.{1,5}/g).join('-');
  }
  /** Check a key. Returns {ok:true, ...payload} or {ok:false, error}. */
  function verifyKey(nacl, publicKey, key) {
    const s = String(key || '').trim().toUpperCase();
    if (!/^FL1/.test(s.replace(/[^0-9A-Z]/g, ''))) return { ok: false, error: 'not_a_key' };
    let all;
    try { all = b32decode(s.replace(/[^0-9A-Z]/g, '').slice(3)); } catch (e) { return { ok: false, error: 'mistyped' }; }
    if (all.length < 78) return { ok: false, error: 'mistyped' };
    const payload = all.subarray(0, 14), sig = all.subarray(14, 78);
    if (payload[0] !== VERSION) return { ok: false, error: 'unknown_version' };
    if (!nacl.sign.detached.verify(payload, sig, publicKey)) return { ok: false, error: 'bad_signature' };
    return { ok: true, ...unpack(payload) };
  }

  return { b32encode, b32decode, newInstallId, parseInstallId, formatInstallId, dayOf, dayStart, dayEnd, dayToDate, dateToDay, makeKey, verifyKey, TIERS, TIER_NAME, FEATURES, tierName, featuresFor, EPOCH, DAY };
});
