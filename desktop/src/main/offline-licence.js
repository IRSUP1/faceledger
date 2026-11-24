'use strict';
/*
 * Licence handling for the single-file offline app: no server, keys signed by
 * the seller's Key Generator. Protects against the usual tricks:
 *  - key made for another shop          -> install ID must match
 *  - edited key                         -> Ed25519 signature check
 *  - PC clock set back to stretch a key -> highest time ever seen (and newest
 *                                          sale) are remembered; going back more
 *                                          than 36 hours locks new sales until fixed
 */
const K = require('../shared/offline-key');

const GRACE_DAYS = 3;
const CLOCK_SLACK = 36 * 3600 * 1000;

function createOfflineLicence({ db, nacl, publicKey, trialDays = 0, trialTier = 2, randomBytes, now = () => Date.now(), clockStore = null }) {
  // clockStore: optional second place to remember the latest time seen ({get(): number, set(n)}), so wiping one is not enough
  const pk = publicKey ? (publicKey instanceof Uint8Array ? publicKey : Uint8Array.from(atobSafe(publicKey))) : null;

  function installId() {
    let id = db.kvGet('offline.installId');
    if (!id) { id = K.newInstallId(randomBytes); db.kvSet('offline.installId', id); }
    return id;
  }
  if (!db.kvGet('offline.firstRun')) db.kvSet('offline.firstRun', now());

  const keys = () => db.kvGet('offline.keys', []);

  function validKeys() {
    if (!pk) return [];
    const id = installId();
    return keys().map((k) => K.verifyKey(nacl, pk, k.key)).filter((v) => v.ok && v.installId === id);
  }

  function clockProblem(t) {
    let extra = 0;
    try { extra = clockStore ? +clockStore.get() || 0 : 0; } catch (e) {}
    const maxSeen = Math.max(db.kvGet('clock.maxSeen', 0), extra);
    const newest = (db.get('SELECT MAX(created_at) m FROM entries').m) || 0;
    const ref = Math.max(maxSeen, newest);
    if (ref && t < ref - CLOCK_SLACK) return { since: ref };
    if (t > maxSeen + 60000) {
      db.kvSet('clock.maxSeen', t);
      try { if (clockStore) clockStore.set(t); } catch (e) {}
    }
    return null;
  }

  function status() {
    if (!pk) return { state: 'none', reason: 'not_personalised' };
    const t = now();
    const valid = validKeys();
    let until = 0, from = null, tier = 0;
    for (const v of valid) { const end = K.dayEnd(v.untilDay); if (end > until) { until = end; from = v.fromDay; } if ((v.tier || 0) > tier) tier = v.tier || 0; }
    let trial = false;
    if (!valid.length && trialDays > 0) { until = db.kvGet('offline.firstRun') + trialDays * K.DAY; trial = true; tier = trialTier; }
    if (!until) return { state: 'none', reason: 'no_key', installId: installId() };
    const clock = clockProblem(t);
    const base = { installId: installId(), validUntil: until, trial, tier, tierName: K.tierName(tier), features: K.featuresFor(tier), validFrom: from != null ? K.dayStart(from) : null };
    if (clock) return { ...base, state: 'readonly', reason: 'clock', clockSince: clock.since };
    if (t <= until) return { ...base, state: 'active', daysLeft: Math.ceil((until - t) / K.DAY) };
    if (t <= until + GRACE_DAYS * K.DAY) return { ...base, state: 'grace', reason: 'expired', daysLeft: Math.ceil((until + GRACE_DAYS * K.DAY - t) / K.DAY) };
    return { ...base, state: 'readonly', reason: 'expired' };
  }

  function apply(key) {
    if (!pk) throw Object.assign(new Error('This copy of FaceLedger has not been set up by the seller.'), { code: 'invalid' });
    const v = K.verifyKey(nacl, pk, key);
    const msg = { not_a_key: 'That is not a FaceLedger key.', mistyped: 'The key looks mistyped. Copy and paste the whole key.', bad_signature: 'This key is not valid.', unknown_version: 'This key needs a newer version of FaceLedger.' };
    if (!v.ok) throw Object.assign(new Error(msg[v.error] || 'This key is not valid.'), { code: 'invalid' });
    if (v.installId !== installId()) throw Object.assign(new Error(`This key was made for another shop (Install ID ${v.installId}). Your Install ID is ${installId()}.`), { code: 'invalid' });
    if (K.dayEnd(v.untilDay) < now()) throw Object.assign(new Error('This key has already expired (' + K.dayToDate(v.untilDay) + ').'), { code: 'invalid' });
    const list = keys().filter((k) => k.serial !== v.serial);
    list.push({ key: String(key).trim().toUpperCase(), serial: v.serial, fromDay: v.fromDay, untilDay: v.untilDay, appliedAt: now() });
    db.kvSet('offline.keys', list.slice(-50));
    return status();
  }

  function info() {
    return { installId: installId(), status: status(), keys: keys().map((k) => ({ from: K.dayToDate(k.fromDay), until: K.dayToDate(k.untilDay), appliedAt: k.appliedAt })) };
  }

  return { status, apply, info, installId };
}

function atobSafe(b64) {
  if (typeof atob === 'function') return [...atob(b64)].map((c) => c.charCodeAt(0));
  return [...Buffer.from(b64, 'base64')];
}

module.exports = { createOfflineLicence, GRACE_DAYS };
