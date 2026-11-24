// GENERATED from /shared/licence.js by scripts/sync-shared.js - edit the original.
/*
 * Licences are small JSON documents signed by the server with Ed25519.
 * The desktop app verifies them with the server's public key (baked into
 * desktop/config.json at build time), so a shop cannot extend its own licence
 * by editing files, and the app keeps working offline until the licence expires.
 * Node-only (uses node:crypto).
 */
'use strict';
const crypto = require('node:crypto');

function canonical(obj) {
  if (Array.isArray(obj)) return '[' + obj.map(canonical).join(',') + ']';
  if (obj && typeof obj === 'object') {
    return '{' + Object.keys(obj).sort().map((k) => JSON.stringify(k) + ':' + canonical(obj[k])).join(',') + '}';
  }
  return JSON.stringify(obj);
}

function sign(payload, privateKeyPem) {
  const data = Buffer.from(canonical(payload));
  const sig = crypto.sign(null, data, crypto.createPrivateKey(privateKeyPem)).toString('base64');
  return { payload, sig };
}

function verify(licence, publicKeyPem) {
  try {
    if (!licence || !licence.payload || !licence.sig) return false;
    return crypto.verify(null, Buffer.from(canonical(licence.payload)), crypto.createPublicKey(publicKeyPem), Buffer.from(licence.sig, 'base64'));
  } catch (e) {
    return false;
  }
}

/**
 * Work out what the app may do right now.
 *  active   - everything allowed
 *  grace    - expired recently (or offline too long): everything allowed, warning shown
 *  readonly - view accounts and take payments, but no new sales / registrations
 */
function status(licence, now = Date.now(), { graceDays = 7, maxOfflineDays = 30 } = {}) {
  if (!licence || !licence.payload) return { state: 'none' };
  const p = licence.payload;
  const DAY = 86400000;
  if (p.suspended) return { state: 'readonly', reason: 'suspended', validUntil: p.validUntil };
  const offlineFor = now - (p.issuedAt || 0);
  if (offlineFor > maxOfflineDays * DAY) return { state: 'readonly', reason: 'offline_too_long', validUntil: p.validUntil };
  if (now <= p.validUntil) {
    const daysLeft = Math.ceil((p.validUntil - now) / DAY);
    if (offlineFor > (maxOfflineDays - 5) * DAY) return { state: 'grace', reason: 'offline_soon', daysLeft, validUntil: p.validUntil };
    return { state: 'active', daysLeft, validUntil: p.validUntil };
  }
  if (now <= p.validUntil + graceDays * DAY) return { state: 'grace', reason: 'expired', daysLeft: Math.ceil((p.validUntil + graceDays * DAY - now) / DAY), validUntil: p.validUntil };
  return { state: 'readonly', reason: 'expired', validUntil: p.validUntil };
}

module.exports = { canonical, sign, verify, status };
