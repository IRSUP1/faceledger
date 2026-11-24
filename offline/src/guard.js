/*
 * Second, independent licence check for the offline edition.
 *
 * The main check (offline-licence.js) reads the seller's public key from the
 * visible FL_SELLER line. This guard uses a SECOND copy of the key that the Key
 * Generator hides inside the scrambled code. If someone swaps the visible key
 * for their own (to make their own keys), or patches the main check out, this
 * guard notices and quietly stops face recognition and new sales/registrations
 * with a vague error code instead of an obvious "licence" message.
 */
import nacl from 'tweetnacl';
import K from '../../desktop/src/shared/offline-key.js';

// Replaced by the Key Generator with 66 hex chars: masked public key (64) + trial days (2).
const SLOT = 'Hq3vN8pLx2TzW6rK000000000000000000000000000000000000000000000000000000000000000000';
const MASK = [0x5a, 0x13, 0xc7, 0x2e, 0x91, 0x08, 0x6b, 0xf4, 0x33, 0xd9, 0x47, 0xa2, 0x1c, 0x86, 0xe5, 0x70, 0x2b, 0x9f, 0x64, 0x0d, 0xb8, 0x51, 0xce, 0x37, 0x82, 0x1a, 0xf6, 0x4c, 0x95, 0x2d, 0x6e, 0xc3];
const GRACE_MS = 7 * 86400000; // looser than the main check, so honest edge cases never trip it

function hidden() {
  if (SLOT.length !== 66 || !/^[0-9a-f]+$/.test(SLOT)) return null;
  const pk = new Uint8Array(32);
  for (let i = 0; i < 32; i++) pk[i] = parseInt(SLOT.substr(i * 2, 2), 16) ^ MASK[i];
  return { pk, trialDays: parseInt(SLOT.substr(64, 2), 16) };
}

function b64(u8) { let s = ''; for (const b of u8) s += String.fromCharCode(b); return btoa(s); }

export function createGuard({ db, seller }) {
  let cache = { at: 0, ok: true };
  function evaluate() {
    const h = hidden();
    if (!h) return false;
    if (!seller || seller.publicKey !== b64(h.pk)) return false; // visible key was swapped
    let id, keys, first;
    try { id = db.kvGet('offline.installId'); keys = db.kvGet('offline.keys', []) || []; first = db.kvGet('offline.firstRun', 0); } catch (e) { return true; }
    const now = Date.now();
    let until = 0;
    for (const k of keys) {
      const v = K.verifyKey(nacl, h.pk, k && k.key);
      if (v.ok && v.installId === id) until = Math.max(until, K.dayEnd(v.untilDay));
    }
    if (!until && h.trialDays && first) until = first + h.trialDays * 86400000;
    return until > 0 && now <= until + GRACE_MS;
  }
  return {
    ok() {
      const now = Date.now();
      if (now - cache.at > 60000) cache = { at: now, ok: evaluate() };
      return cache.ok;
    },
  };
}

/** Wrap the backend so blocked actions fail quietly when the guard says no. */
export function protect(backend, guard) {
  const original = backend.invoke;
  const blockedWrites = new Set(['svc.createSale', 'svc.createCustomer', 'svc.addFace', 'svc.saveProduct', 'svc.createPurchase']);
  backend.invoke = async function (name, args) {
    if (name === 'svc.faces' && !guard.ok()) return { ok: true, data: [] }; // recognition finds nobody
    if (blockedWrites.has(name) && !guard.ok()) {
      await new Promise((r) => setTimeout(r, 300 + Math.random() * 900));
      return { ok: false, error: 'Something went wrong (E17). Please contact your FaceLedger seller.', code: 'error' };
    }
    return original.call(this, name, args);
  };
}
