'use strict';
const crypto = require('node:crypto');

const ROLE_LEVEL = { cashier: 1, manager: 2, owner: 3 };

// What each role may do. Checked in the main process, so the UI cannot bypass it.
const PERMS = {
  'customer.view': 'cashier',
  'customer.create': 'cashier',
  'customer.face': 'cashier',
  'sale.create': 'cashier',
  'payment.create': 'cashier',
  'sms.send': 'cashier',
  'receipt.print': 'cashier',
  'customer.edit': 'manager',
  'product.manage': 'manager',
  'entry.void': 'manager',
  'due.adjust': 'manager',
  'reports.view': 'manager',
  'face.remove': 'manager',
  'customer.delete': 'owner',
  'staff.manage': 'owner',
  'settings.manage': 'owner',
  'backup.manage': 'owner',
  'cameras.manage': 'manager',
};

const MAX_ATTEMPTS = 5;
const LOCK_MS = 60 * 1000;

function hashPin(pin) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(String(pin), salt, 32, { N: 16384, r: 8, p: 1 });
  return `scrypt$${salt.toString('base64')}$${hash.toString('base64')}`;
}
function verifyPin(pin, stored) {
  const [alg, s, h] = String(stored || '').split('$');
  if (alg !== 'scrypt' || !s || !h) return false;
  const hash = crypto.scryptSync(String(pin), Buffer.from(s, 'base64'), 32, { N: 16384, r: 8, p: 1 });
  const expected = Buffer.from(h, 'base64');
  return expected.length === hash.length && crypto.timingSafeEqual(expected, hash);
}
function validPin(pin) { return /^\d{4,8}$/.test(String(pin || '')); }

class Session {
  constructor() { this.staff = null; this.failures = new Map(); }
  can(perm, staff = this.staff) {
    if (!staff) return false;
    const need = PERMS[perm];
    if (!need) return false;
    return ROLE_LEVEL[staff.role] >= ROLE_LEVEL[need];
  }
  require(perm) {
    if (!this.staff) throw err('Please log in again', 'not_logged_in');
    if (this.locked) throw err('Screen is locked', 'locked');
    if (!this.can(perm)) throw err('Your role is not allowed to do this', 'forbidden');
    return this.staff;
  }
  /** For the counter camera only (face list, customer names/dues, visits): keeps working behind the
   *  lock screen, so a locked phone still watches the counter. Everything else stays locked. */
  requireWatch(perm) {
    if (!this.staff) throw err('Please log in again', 'not_logged_in');
    if (!this.can(perm)) throw err('Your role is not allowed to do this', 'forbidden');
    return this.staff;
  }
  /** After the app was restarted by the phone (reboot, swipe-away): continue as this staff member,
   *  but locked, so the PIN is needed before anyone can use the app. */
  resumeLocked(staff) {
    if (!staff || !staff.active || staff.deleted) return false;
    this.staff = { id: staff.id, name: staff.name, role: staff.role };
    this.locked = true;
    return true;
  }
  tryLogin(staff, pin, now = Date.now()) {
    const f = this.failures.get(staff.id) || { n: 0, until: 0 };
    if (f.until > now) throw err(`Too many wrong PINs. Try again in ${Math.ceil((f.until - now) / 1000)} seconds`, 'locked');
    if (!staff.active || staff.deleted || !verifyPin(pin, staff.pin_hash)) {
      f.n++;
      if (f.n >= MAX_ATTEMPTS) { f.until = now + LOCK_MS; f.n = 0; }
      this.failures.set(staff.id, f);
      throw err('Wrong PIN', 'bad_pin');
    }
    this.failures.delete(staff.id);
    this.staff = { id: staff.id, name: staff.name, role: staff.role };
    this.locked = false;
    return this.staff;
  }
  /** Check a PIN without signing anyone in or unlocking (same wrong-PIN limit as logging in). */
  checkPin(staff, pin, now = Date.now()) {
    const f = this.failures.get(staff.id) || { n: 0, until: 0 };
    if (f.until > now) throw err(`Too many wrong PINs. Try again in ${Math.ceil((f.until - now) / 1000)} seconds`, 'locked');
    if (!staff.active || staff.deleted || !verifyPin(pin, staff.pin_hash)) {
      f.n++;
      if (f.n >= MAX_ATTEMPTS) { f.until = now + LOCK_MS; f.n = 0; }
      this.failures.set(staff.id, f);
      throw err('Wrong PIN', 'bad_pin');
    }
    this.failures.delete(staff.id);
    return true;
  }
  /** Unlock for the user who is already signed in (after a fingerprint check by the phone). */
  unlockTrusted() { if (this.staff) this.locked = false; }
  lock() { if (this.staff) this.locked = true; }
  logout() { this.staff = null; this.locked = false; }
  permissions() { return Object.fromEntries(Object.keys(PERMS).map((p) => [p, this.can(p)])); }
}

function err(message, code) { const e = new Error(message); e.code = code; return e; }

module.exports = { Session, hashPin, verifyPin, validPin, PERMS, ROLE_LEVEL, err };
