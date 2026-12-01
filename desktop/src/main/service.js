'use strict';
/*
 * All business rules for the shop live here (main process), not in the UI.
 * Every write is validated with the shared schema, permission-checked against
 * the logged-in staff member, written to the audit log, and marked for sync.
 */
const crypto = require('node:crypto');
const { validateRow, validateEntry, validatePurchase, summarize, summarizePurchases, dueDelta, toQtyMilli, fromQtyMilli } = require('../shared/schema');
const { normalizeBD, fillTemplate, smsParts } = require('../shared/phone');
const money = require('../shared/money');
const { pruneDescriptors, distance } = require('../shared/matcher');
const { hashPin, validPin, err } = require('./auth');

const uid = () => crypto.randomUUID();
const productId = (name) => 'p_' + crypto.createHash('sha1').update(name.trim().toLowerCase()).digest('hex').slice(0, 24);
const str = (v, max) => String(v == null ? '' : v).trim().slice(0, max);

const OLD_TEMPLATE_BN = 'প্রিয় {name}, {shop} এ আপনার বকেয়া {due}। অনুগ্রহ করে পরিশোধ করুন। ধন্যবাদ।'.normalize('NFC');
const DEFAULT_SETTINGS = {
  shop: { name: '', address: '', phone: '', receiptFooter: 'ধন্যবাদ / Thank you!' },
  sms: {
    template_bn: 'প্রিয় {name}, {shop} এ আপনার বাকি {due}। অনুগ্রহ করে পরিশোধ করুন। ধন্যবাদ।',
    template_en: 'Dear {name}, your due at {shop} is {due}. Please pay at your convenience. Thank you.',
    lang: 'bn',
  },
  // Data-protection: face data (biometric) for customers not seen for this many months is
  // erased automatically. '0' turns it off. Default 12 months, as a data-minimisation measure.
  privacy: { faceRetentionMonths: '12' },
  // Counter behaviour. highDue: warn when a recognised customer owes at least this (paisa), '0' off.
  // roundTo: round each bill's payable total to the nearest this-many paisa ('0' off, '100' = nearest ৳1).
  counter: { highDue: '100000', roundTo: '0' },
};

const RETENTION_CHOICES = ['0', '6', '12', '24'];

class Service {
  /**
   * @param {LocalDB} db
   * @param {{session, deviceId:()=>string, licenceState:()=>string, onChange:(tables:string[])=>void, log}} ctx
   */
  constructor(db, ctx) {
    this.db = db;
    this.ctx = ctx;
  }

  // ---------- helpers ----------
  get session() { return this.ctx.session; }
  changed(...tables) { try { this.ctx.onChange && this.ctx.onChange(tables); } catch (e) {} }
  save(table, row) {
    const v = validateRow(table, { created_at: Date.now(), updated_at: Date.now(), deleted: 0, ...row });
    if (!v.ok) throw err('Invalid data: ' + v.error, 'invalid');
    return this.db.saveLocal(table, v.row);
  }
  audit(action, targetId, detail) {
    const staff = this.session.staff;
    this.save('audit', { id: uid(), staff_id: staff ? staff.id : '', action, target_id: targetId || '', detail: detail ? JSON.stringify(detail).slice(0, 1000) : '', device_id: this.ctx.deviceId() });
  }
  requireWritable(kind) {
    const st = this.ctx.licenceState();
    if (st === 'readonly' && ['sale', 'register', 'sms', 'face', 'purchase'].includes(kind))
      throw err('Your FaceLedger subscription has expired. You can still view accounts and take payments. Please renew to continue sales.', 'licence');
    if (st === 'none') throw err('This PC is not activated', 'licence');
  }
  customerOrThrow(id) {
    const c = this.db.getRow('customers', id);
    if (!c || c.deleted) throw err('Customer not found', 'not_found');
    return c;
  }

  // ---------- staff & login ----------
  staffForLogin() {
    return this.db.all('SELECT id, name, role FROM staff WHERE deleted = 0 AND active = 1 ORDER BY role = \'owner\' DESC, name');
  }
  needsOwnerSetup() { return !this.db.get("SELECT 1 FROM staff WHERE deleted = 0 AND active = 1 AND role = 'owner'"); }
  setupOwner({ name, pin }) {
    if (!this.needsOwnerSetup()) throw err('Owner already exists', 'exists');
    if (!str(name, 80)) throw err('Name is required', 'invalid');
    if (!validPin(pin)) throw err('PIN must be 4 to 8 digits', 'invalid');
    const row = this.save('staff', { id: uid(), name: str(name, 80), role: 'owner', pin_hash: hashPin(pin), active: 1 });
    this.session.tryLogin(row, pin);
    this.audit('staff.owner_setup', row.id);
    this.changed('staff');
    return this.session.staff;
  }
  login({ staffId, pin }) {
    const s = this.db.getRow('staff', staffId);
    if (!s) throw err('Unknown staff member', 'not_found');
    const me = this.session.tryLogin(s, pin);
    this.audit('login', me.id);
    return me;
  }
  logout() { if (this.session.staff) this.audit('logout', this.session.staff.id); this.session.logout(); }
  /** Re-check PIN of the current user (unlock after idle). */
  unlock({ pin }) {
    const cur = this.session.staff;
    if (!cur) throw err('Please log in', 'not_logged_in');
    return this.login({ staffId: cur.id, pin });
  }

  listStaff() {
    this.session.require('staff.manage');
    return this.db.all('SELECT id, name, role, active, created_at, photo FROM staff WHERE deleted = 0 ORDER BY name');
  }
  saveStaff({ id, name, role, pin, active, photo }) {
    this.session.require('staff.manage');
    const existing = id ? this.db.getRow('staff', id) : null;
    if (id && !existing) throw err('Staff not found', 'not_found');
    if (!existing && !validPin(pin)) throw err('PIN must be 4 to 8 digits', 'invalid');
    if (pin && !validPin(pin)) throw err('PIN must be 4 to 8 digits', 'invalid');
    const row = {
      ...(existing || { id: uid(), active: 1 }),
      name: str(name, 80) || (existing && existing.name),
      role: ['owner', 'manager', 'cashier'].includes(role) ? role : (existing ? existing.role : 'cashier'),
      active: active === undefined ? (existing ? existing.active : 1) : (active ? 1 : 0),
    };
    // picture: undefined = unchanged, '' = removed
    if (photo !== undefined) row.photo = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(String(photo || '')) && String(photo).length <= 200000 ? String(photo) : null;
    if (pin) row.pin_hash = hashPin(pin);
    if (existing && existing.role === 'owner' && (row.role !== 'owner' || !row.active)) {
      const owners = this.db.get("SELECT COUNT(*) n FROM staff WHERE deleted = 0 AND active = 1 AND role = 'owner' AND id != ?", existing.id).n;
      if (!owners) throw err('The shop must keep at least one active owner', 'invalid');
    }
    const saved = this.save('staff', row);
    this.audit(existing ? 'staff.update' : 'staff.create', saved.id, { name: saved.name, role: saved.role, active: saved.active, pinChanged: !!pin });
    this.changed('staff');
    return { id: saved.id };
  }

  // ---------- customers ----------
  listCustomers() {
    this.session.requireWatch('customer.view');
    return this.db.all(`
      WITH voided AS (SELECT ref_id FROM entries WHERE type = 'void' AND deleted = 0 AND ref_id IS NOT NULL),
      dues AS (
        SELECT customer_id,
          SUM(CASE type WHEN 'sale' THEN total - paid WHEN 'payment' THEN -amount WHEN 'adjust' THEN amount WHEN 'return' THEN -(amount - COALESCE(refunded, 0)) ELSE 0 END) AS due,
          MAX(created_at) AS last_tx
        FROM entries WHERE deleted = 0 AND type != 'void' AND id NOT IN (SELECT ref_id FROM voided)
        GROUP BY customer_id),
      vis AS (SELECT customer_id, COUNT(*) AS n, MAX(at) AS last FROM visits WHERE deleted = 0 GROUP BY customer_id),
      -- last time money was actually received (a payment, or a sale with something paid)
      paid AS (
        SELECT customer_id, MAX(created_at) AS last_paid FROM entries
        WHERE deleted = 0 AND id NOT IN (SELECT ref_id FROM voided) AND ((type = 'payment' AND amount > 0) OR (type = 'sale' AND paid > 0))
        GROUP BY customer_id),
      -- times the camera saw the customer after their last dealing with the shop (sale, payment, due entry;
      -- 30 minutes' grace for the same stay): seen, but did not come to pay
      seen AS (
        SELECT v.customer_id, COUNT(*) AS n, SUM(CASE WHEN COALESCE(v.kind, 'pass') = 'pass' THEN 1 ELSE 0 END) AS passed
        FROM visits v LEFT JOIN dues p ON p.customer_id = v.customer_id
        WHERE v.deleted = 0 AND v.at > COALESCE(p.last_tx, 0) + 1800000 GROUP BY v.customer_id)
      SELECT c.id, c.name, c.phone, c.notes, c.sms_opt_out, c.credit_limit, c.tags, c.updated_at, c.created_at,
        MAX(CASE WHEN c.descriptors IS NULL OR c.descriptors IN ('null', '[]') THEN 0 ELSE json_array_length(c.descriptors) END,
            CASE WHEN c.sface IS NULL OR c.sface IN ('null', '[]') THEN 0 ELSE json_array_length(c.sface) END) AS faces,
        CASE WHEN c.photo IS NULL OR c.photo = '' THEN 0 ELSE 1 END AS has_photo,
        COALESCE(d.due, 0) AS due, d.last_tx, COALESCE(v.n, 0) AS visits, v.last AS last_visit,
        pd.last_paid, COALESCE(sn.n, 0) AS seen_since, COALESCE(sn.passed, 0) AS passed_since,
        c.promise_at, c.promise_amount, c.promise_set_at, c.reminded_at, c.no_answer_at
      FROM customers c LEFT JOIN dues d ON d.customer_id = c.id LEFT JOIN vis v ON v.customer_id = c.id
        LEFT JOIN paid pd ON pd.customer_id = c.id LEFT JOIN seen sn ON sn.customer_id = c.id
      WHERE c.deleted = 0`);
  }
  photos({ ids }) {
    this.session.require('customer.view');
    const out = {};
    for (const id of (ids || []).slice(0, 500)) {
      const r = this.db.get('SELECT photo, updated_at FROM customers WHERE id = ?', id);
      if (r) out[id] = { photo: r.photo || '', v: r.updated_at };
    }
    return out;
  }
  getCustomer({ id }) {
    this.session.require('customer.view');
    const c = this.customerOrThrow(id);
    const entries = this.db.all('SELECT * FROM entries WHERE customer_id = ? AND deleted = 0 ORDER BY created_at DESC', id).map((e) => this.db.decode('entries', e));
    const sum = summarize(entries);
    const staffNames = Object.fromEntries(this.db.all('SELECT id, name FROM staff').map((s) => [s.id, s.name]));
    const items = new Map();
    for (const e of entries) if (e.type === 'sale' && !sum.voided.has(e.id)) for (const it of e.items || []) {
      const k = it.name.trim();
      const cur = items.get(k) || { name: k, qty: 0, amount: 0, times: 0, last: 0, price: it.price };
      cur.qty += it.qty; cur.amount += Math.round(it.qty * it.price); cur.times++;
      if (e.created_at > cur.last) { cur.last = e.created_at; cur.price = it.price; }
      items.set(k, cur);
    }
    const visits = this.db.get('SELECT COUNT(*) n, MAX(at) last FROM visits WHERE customer_id = ? AND deleted = 0', id);
    const sms = this.db.all('SELECT id, status, error, created_at, sent_at, message FROM sms WHERE customer_id = ? AND deleted = 0 ORDER BY created_at DESC LIMIT 20', id);
    return {
      customer: { ...c, descriptors: undefined, sface: undefined, faces: Math.max((c.descriptors || []).length, (c.sface || []).length) },
      due: sum.due, billed: sum.billed, collected: sum.collected,
      entries: entries.map((e) => ({ ...e, voided: sum.voided.has(e.id), staff: staffNames[e.staff_id] || '' })),
      topItems: [...items.values()].sort((a, b) => b.times - a.times || b.amount - a.amount).slice(0, 12),
      // for the customer's report: everything bought (by money spent) and when the camera saw them
      allItems: [...items.values()].sort((a, b) => b.amount - a.amount || b.times - a.times).slice(0, 100),
      visitLog: this.db.all('SELECT id, at, camera, kind, seen_s FROM visits WHERE customer_id = ? AND deleted = 0 ORDER BY at DESC LIMIT 5000', id),
      promise: this.promiseOf(c),
      visits: visits.n, lastVisit: visits.last, sms, ...this.seenSincePaid(id),
    };
  }
  faces() {
    // Descriptors for the recogniser. Needs a logged-in user (also works behind the lock screen).
    this.session.requireWatch('customer.view');
    // both engines' face codes: the classic one (PC, web) and the phone app's (sface)
    const list = (s) => { try { const v = JSON.parse(s); return Array.isArray(v) ? v : []; } catch (e) { return []; } };
    return this.db.all(`SELECT id, descriptors, sface FROM customers WHERE deleted = 0
        AND ((descriptors IS NOT NULL AND descriptors NOT IN ('null', '[]')) OR (sface IS NOT NULL AND sface NOT IN ('null', '[]')))`)
      .map((r) => ({ id: r.id, descriptors: list(r.descriptors), sface: list(r.sface) }));
  }
  createCustomer({ name, phone, notes, openingDue, descriptors, sface, photo, consent }) {
    const staff = this.session.require('customer.create');
    this.requireWritable('register');
    if (!str(name, 120)) throw err('Name is required', 'invalid');
    const hasClassic = Array.isArray(descriptors) && descriptors.length, hasSface = Array.isArray(sface) && sface.length;
    const hasFace = hasClassic || hasSface;
    if (hasFace && !consent) throw err('Customer consent is required to save a face', 'consent');
    const opening = openingDue ? Number(openingDue) : 0;
    if (opening && !money.isValidPaisa(opening)) throw err('Opening due is invalid', 'invalid');
    const id = uid();
    this.db.tx(() => {
      this.save('customers', {
        id, name: str(name, 120), phone: str(phone, 30), notes: str(notes, 500),
        descriptors: hasClassic ? pruneDescriptors(descriptors, 12) : null,
        sface: hasSface ? pruneDescriptors(sface, 12) : null,
        photo: hasFace && photo ? String(photo) : '', consent_at: hasFace ? Date.now() : null, sms_opt_out: 0,
      });
      if (opening > 0) this.save('entries', { id: uid(), customer_id: id, type: 'adjust', amount: opening, note: 'Opening due', staff_id: staff.id, device_id: this.ctx.deviceId() });
      this.save('visits', { id: uid(), customer_id: id, at: Date.now(), camera: '', device_id: this.ctx.deviceId() });
      this.audit('customer.create', id, { name, openingDue: opening, face: !!hasFace });
    });
    this.changed('customers', 'entries', 'visits');
    return { id };
  }
  updateCustomer({ id, name, phone, notes, smsOptOut, creditLimit, tags }) {
    this.session.require('customer.edit');
    const c = this.customerOrThrow(id);
    const cleanTags = tags !== undefined ? [...new Set(String(tags || '').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean))].slice(0, 6).join(',') : c.tags;
    const row = {
      ...c, name: name !== undefined ? str(name, 120) : c.name, phone: phone !== undefined ? str(phone, 30) : c.phone, notes: notes !== undefined ? str(notes, 500) : c.notes,
      sms_opt_out: smsOptOut !== undefined ? (smsOptOut ? 1 : 0) : c.sms_opt_out,
      credit_limit: creditLimit !== undefined ? Math.max(0, Number(creditLimit) || 0) : c.credit_limit,
      tags: str(cleanTags, 120),
    };
    if (!row.name) throw err('Name is required', 'invalid');
    this.save('customers', row);
    this.audit('customer.update', id, { name: row.name, phone: row.phone });
    this.changed('customers');
    return { id };
  }
  /**
   * The camera recognised this customer for certain from a new angle or light: keep that look.
   * Checked again here: it must be close to the customer's kept looks and clearly new, and the
   * customer must have agreed to face recognition. At most one new look per customer per 10 minutes.
   */
  learnFace({ id, descriptor, kind }) {
    this.session.requireWatch('customer.view');
    const c = this.customerOrThrow(id);
    const col = kind === 'sface' ? 'sface' : 'descriptors';
    const have = Array.isArray(c[col]) ? c[col] : [];
    if (!c.consent_at || !have.length) return { learned: false };
    if (!Array.isArray(descriptor) || descriptor.length !== 128 || descriptor.some((n) => typeof n !== 'number' || !isFinite(n))) throw err('Bad face sample', 'invalid');
    if (!this.learnedAt) this.learnedAt = new Map();
    const key = col + ':' + id;
    if (Date.now() - (this.learnedAt.get(key) || 0) < 10 * 60000) return { learned: false };
    const near = Math.min(...have.map((d) => distance(d, descriptor)));
    if (near > 0.45 || near < 0.2) return { learned: false }; // not clearly them, or nothing new
    this.learnedAt.set(key, Date.now());
    this.save('customers', { ...c, [col]: pruneDescriptors([...have, descriptor], 12) });
    return { learned: true };
  }

  /**
   * Moving to the phone app's face engine: the classic engine recognised this customer for certain,
   * so the new engine's face code from the same moment is kept for them (no re-registering). Only for
   * customers who agreed to face recognition and have no new-engine code yet; a few per customer.
   */
  moveFace({ id, descriptor }) {
    this.session.requireWatch('customer.view');
    const c = this.customerOrThrow(id);
    const have = Array.isArray(c.sface) ? c.sface : [];
    if (!c.consent_at || !Array.isArray(c.descriptors) || !c.descriptors.length || have.length >= 3) return { moved: false };
    if (!Array.isArray(descriptor) || descriptor.length !== 128 || descriptor.some((n) => typeof n !== 'number' || !isFinite(n))) throw err('Bad face sample', 'invalid');
    if (have.length && Math.min(...have.map((d) => distance(d, descriptor))) > 0.45) return { moved: false }; // does not fit the codes already moved
    if (have.some((d) => distance(d, descriptor) < 0.15)) return { moved: false }; // nothing new
    this.save('customers', { ...c, sface: [...have, descriptor] });
    if (!have.length) this.audit('customer.face_moved', id, { engine: 'sface' });
    this.changed('customers');
    return { moved: true, codes: have.length + 1 };
  }

  addFace({ id, descriptors, sface, photo, setPhoto, consent }) {
    this.session.require('customer.face');
    this.requireWritable('face');
    const c = this.customerOrThrow(id);
    const cl = Array.isArray(descriptors) ? descriptors : [], sf = Array.isArray(sface) ? sface : [];
    if (!cl.length && !sf.length) throw err('No face samples captured', 'invalid');
    if (!consent && !c.consent_at) throw err('Customer consent is required to save a face', 'consent');
    const all = cl.length ? pruneDescriptors([...(c.descriptors || []), ...cl], 12) : (c.descriptors || null);
    const allS = sf.length ? pruneDescriptors([...(c.sface || []), ...sf], 12) : (c.sface || null);
    this.save('customers', { ...c, descriptors: all, sface: allS, photo: (setPhoto || !c.photo) && photo ? photo : c.photo, consent_at: c.consent_at || Date.now() });
    this.audit('customer.face_add', id, { samples: Math.max(cl.length, sf.length) });
    this.changed('customers');
    return { faces: Math.max((all || []).length, (allS || []).length) };
  }
  removeFace({ id }) {
    this.session.require('face.remove');
    const c = this.customerOrThrow(id);
    this.save('customers', { ...c, descriptors: null, sface: null, photo: '', consent_at: null });
    this.audit('customer.face_remove', id);
    this.changed('customers');
    return { ok: true };
  }
  deleteCustomer({ id }) {
    this.session.require('customer.delete');
    const c = this.customerOrThrow(id);
    // keep the ledger for accounting, but erase biometric data immediately
    this.save('customers', { ...c, deleted: 1, descriptors: null, sface: null, photo: '', consent_at: null });
    this.audit('customer.delete', id, { name: c.name, due: summarize(this.entriesOf(id)).due });
    this.changed('customers');
    return { ok: true };
  }
  entriesOf(id) { return this.db.all('SELECT * FROM entries WHERE customer_id = ? AND deleted = 0', id).map((e) => this.db.decode('entries', e)); }

  // A statement for one customer over [from, to): opening balance, the period's rows, closing balance.
  customerStatement({ id, from, to }) {
    this.session.require('customer.view');
    const c = this.customerOrThrow(id);
    const rows = this.entriesOf(id);
    const voided = new Set(rows.filter((e) => e.type === 'void').map((e) => e.ref_id));
    const active = rows.filter((e) => e.type !== 'void' && !voided.has(e.id));
    const opening = active.filter((e) => e.created_at < from).reduce((s, e) => s + dueDelta(e), 0);
    const inRange = active.filter((e) => e.created_at >= from && e.created_at < to).sort((a, b) => a.created_at - b.created_at);
    let billed = 0, paid = 0;
    for (const e of inRange) { if (e.type === 'sale') { billed += e.total; paid += e.paid; } else if (e.type === 'payment') { paid += e.amount; } }
    const closing = inRange.reduce((s, e) => s + dueDelta(e), opening);
    return { customer: { id: c.id, name: c.name, phone: c.phone }, from, to, opening, closing, billed, paid, rows: inRange };
  }

  // Footfall (by hour of day and day of week), best customers and slowest payers over a window.
  analytics({ from, to } = {}) {
    this.session.require('reports.view');
    const now = Date.now();
    to = to || now;
    from = from || (to - 90 * 86400e3);
    const visits = this.db.all('SELECT at FROM visits WHERE deleted = 0 AND at >= ? AND at < ?', from, to);
    const footfallHour = Array(24).fill(0), footfallDay = Array(7).fill(0);
    for (const v of visits) { const d = new Date(v.at); footfallHour[d.getHours()]++; footfallDay[d.getDay()]++; }
    const customers = this.listCustomers();
    const nameOf = Object.fromEntries(customers.map((c) => [c.id, c.name]));
    const visitMap = Object.fromEntries(this.db.all('SELECT customer_id, COUNT(*) n FROM visits WHERE deleted = 0 AND at >= ? AND at < ? GROUP BY customer_id', from, to).map((r) => [r.customer_id, r.n]));
    const best = this.db.all("SELECT customer_id, SUM(total) spend, COUNT(*) sales FROM entries WHERE deleted = 0 AND type = 'sale' AND created_at >= ? AND created_at < ? GROUP BY customer_id", from, to)
      .filter((r) => nameOf[r.customer_id]).map((r) => ({ id: r.customer_id, name: nameOf[r.customer_id], spend: r.spend, sales: r.sales, visits: visitMap[r.customer_id] || 0 }))
      .sort((a, b) => b.spend - a.spend).slice(0, 15);
    const lastPay = Object.fromEntries(this.db.all("SELECT customer_id, MAX(created_at) p FROM entries WHERE deleted = 0 AND type = 'payment' GROUP BY customer_id").map((r) => [r.customer_id, r.p]));
    const slow = customers.filter((c) => c.due > 0).map((c) => { const ref = lastPay[c.id] || c.last_tx || c.last_visit || now; return { id: c.id, name: c.name, due: c.due, days: Math.max(0, Math.floor((now - ref) / 86400e3)), lastPayment: lastPay[c.id] || null }; })
      .sort((a, b) => b.days - a.days || b.due - a.due).slice(0, 15);
    return { from, to, footfallHour, footfallDay, totalVisits: visits.length, best, slow };
  }

  // A plain-data export of the shop's books (no biometrics), for the owner to keep or move elsewhere.
  exportData() {
    this.session.require('reports.view');
    const customers = this.listCustomers().map((c) => ({ id: c.id, name: c.name, phone: c.phone || '', due: c.due, credit_limit: c.credit_limit || 0, tags: c.tags || '', notes: c.notes || '', last_visit: c.last_visit || null }));
    const entries = this.db.all("SELECT * FROM entries WHERE deleted = 0 AND type != 'void' ORDER BY created_at").map((e) => this.db.decode('entries', e))
      .map((e) => ({ id: e.id, customer_id: e.customer_id, type: e.type, at: e.created_at, total: e.total || 0, paid: e.paid || 0, amount: e.amount || 0, discount: e.discount || 0, items: e.items || null, note: e.note || '' }));
    const products = this.listProducts({ includeArchived: true });
    const suppliers = this.listSuppliers().map((s) => ({ id: s.id, name: s.name, phone: s.phone || '', owed: s.owed }));
    return { exportedAt: Date.now(), shop: this.getSettings().shop || {}, customers, entries, products, suppliers };
  }

  retentionMonths() {
    const m = Number((this.getSettings().privacy || {}).faceRetentionMonths);
    return Number.isFinite(m) && m > 0 && m <= 120 ? m : 0;
  }
  /**
   * Data-protection: erase the face data (photo + descriptors) of customers whose last
   * activity is older than the retention window. The customer and the money ledger are kept;
   * only the biometric data is removed. Runs automatically; needs no logged-in user.
   */
  purgeExpiredFaces(now = Date.now()) {
    const months = this.retentionMonths();
    if (!months) { this.db.kvSet('privacy.lastPurge', now); return { purged: 0, months: 0 }; }
    const cut = new Date(now); cut.setMonth(cut.getMonth() - months);
    const cutoff = cut.getTime();
    const rows = this.db.all(`
      SELECT c.id, MAX(
        c.created_at,
        COALESCE(c.consent_at, 0),
        COALESCE((SELECT MAX(at) FROM visits v WHERE v.customer_id = c.id AND v.deleted = 0), 0),
        COALESCE((SELECT MAX(created_at) FROM entries e WHERE e.customer_id = c.id AND e.deleted = 0), 0)
      ) AS last_activity
      FROM customers c
      WHERE c.deleted = 0 AND ((c.descriptors IS NOT NULL AND c.descriptors NOT IN ('null', '[]')) OR (c.sface IS NOT NULL AND c.sface NOT IN ('null', '[]')) OR (c.photo IS NOT NULL AND c.photo != ''))`);
    let purged = 0;
    this.db.tx(() => {
      for (const r of rows) {
        if (r.last_activity >= cutoff) continue;
        const c = this.db.getRow('customers', r.id);
        if (!c) continue;
        this.save('customers', { ...c, descriptors: null, sface: null, photo: '', consent_at: null });
        this.audit('privacy.face_purged', r.id, { months, lastActivity: r.last_activity });
        purged++;
      }
    });
    this.db.kvSet('privacy.lastPurge', now);
    if (purged) this.changed('customers');
    return { purged, months };
  }
  purgeFacesNow() { this.session.require('settings.manage'); return this.purgeExpiredFaces(); }

  /** Called by the recogniser. Returns whether this counts as a new visit. */
  /** { lastPaid: when money was last received, seenSince: sightings after the last dealing with the shop }. */
  seenSincePaid(id) {
    const lastPaid = this.db.get(`SELECT MAX(created_at) t FROM entries WHERE customer_id = ? AND deleted = 0
      AND id NOT IN (SELECT ref_id FROM entries WHERE type = 'void' AND deleted = 0 AND ref_id IS NOT NULL)
      AND ((type = 'payment' AND amount > 0) OR (type = 'sale' AND paid > 0))`, id).t || 0;
    const lastTx = this.db.get(`SELECT MAX(created_at) t FROM entries WHERE customer_id = ? AND deleted = 0 AND type != 'void'
      AND id NOT IN (SELECT ref_id FROM entries WHERE type = 'void' AND deleted = 0 AND ref_id IS NOT NULL)`, id).t || 0;
    // seen after the last dealing with the shop (30 minutes' grace for the same stay)
    const seenSince = this.db.get('SELECT COUNT(*) n FROM visits WHERE customer_id = ? AND deleted = 0 AND at > ?', id, lastTx + 1800000).n;
    // walked past without coming in (older visits, from before this was told apart, count as passes)
    const passedSince = this.db.get("SELECT COUNT(*) n FROM visits WHERE customer_id = ? AND deleted = 0 AND at > ? AND COALESCE(kind, 'pass') = 'pass'", id, lastTx + 1800000).n;
    return { lastPaid, seenSince, passedSince, promise: this.promiseOf(this.db.getRow('customers', id)) };
  }
  /** Every visit is recorded: a new visit whenever the customer is seen again after being out of
   *  the camera's sight for gapMinutes (default 2). While they stay in view it is the same visit. */
  visitCount() { this.session.require('customer.view'); return this.db.get('SELECT COUNT(*) n FROM visits WHERE deleted = 0').n; }
  /** Owner only: delete visit history - one visit (visitId), one customer's (customerId) or all (all). */
  /** Camera recordings are kept in the activity log: who started, stopped or deleted which. */
  logRecording({ action, camera, file }) {
    if (!['started', 'stopped', 'deleted'].includes(action)) throw err('Unknown recording action', 'invalid');
    if (action === 'deleted') this.session.require('cameras.manage'); else this.session.require('customer.view');
    this.audit('recording.' + action, String(camera || '').slice(0, 80), { file: String(file || '').slice(0, 200) });
    return true;
  }

  deleteVisits({ visitId, customerId, all }) {
    this.session.require('customer.delete');
    let rows;
    if (visitId) rows = this.db.all('SELECT * FROM visits WHERE id = ? AND deleted = 0', String(visitId));
    else if (customerId) { this.customerOrThrow(customerId); rows = this.db.all('SELECT * FROM visits WHERE customer_id = ? AND deleted = 0', String(customerId)); }
    else if (all === true) rows = this.db.all('SELECT * FROM visits WHERE deleted = 0');
    else throw err('Nothing to delete', 'invalid');
    this.db.tx(() => { for (const r of rows) this.save('visits', { ...r, deleted: 1 }); });
    if (this.openVisits) { if (all === true) this.openVisits.clear(); else for (const r of rows) this.openVisits.delete(r.customer_id); }
    this.audit('visits.deleted', customerId || visitId || 'all', { count: rows.length });
    this.changed('visits');
    return { deleted: rows.length };
  }
  /**
   * Every sighting. A new visit starts when the customer is seen again after being out of sight for
   * gapMinutes (default 2); while they stay in view the same visit goes on. Each visit is told apart:
   * 'came' (seen by a counter camera, in view for passSec seconds or more, or bought / paid during
   * it) or 'pass' (walked past the door without coming in).
   */
  recordVisit({ id, camera, gapMinutes, role, passSec }) {
    this.session.requireWatch('customer.view');
    this.customerOrThrow(id);
    const gap = Math.max(1, Math.min(24 * 60, Number(gapMinutes) || 2)) * 60000;
    const dwell = Math.max(2, Math.min(600, Number(passSec) || 10)) * 1000;
    if (!this.openVisits) this.openVisits = new Map();
    const now = Date.now();
    let open = this.openVisits.get(id);
    if (!open) {
      // after a restart: the last visit may still be going on
      const r = this.db.get('SELECT * FROM visits WHERE customer_id = ? AND deleted = 0 ORDER BY at DESC LIMIT 1', id);
      if (r) open = { row: r, last: r.ended_at || r.at, saved: r.ended_at || r.at };
    }
    if (!open || now - open.last >= gap) {
      const row = { id: uid(), customer_id: id, at: now, camera: str(camera, 80), device_id: this.ctx.deviceId(), kind: role === 'counter' ? 'came' : 'pass', seen_s: 0, ended_at: now };
      this.save('visits', row);
      this.openVisits.set(id, { row, last: now, saved: now });
      this.changed('visits');
      return { newVisit: true, visitId: row.id, ...this.seenSincePaid(id) };
    }
    open.last = now;
    const was = open.row.kind;
    const seen = Math.round((now - open.row.at) / 1000);
    const kind = was === 'came' || role === 'counter' || seen * 1000 >= dwell ? 'came' : 'pass';
    // write it down when it changes, and otherwise at most every 15 s (not on every picture)
    if (kind !== was || now - open.saved >= 15000) {
      open.row = { ...open.row, kind, seen_s: seen, ended_at: now };
      open.saved = now;
      this.save('visits', open.row);
      if (kind !== was) this.changed('visits');
    }
    this.openVisits.set(id, open);
    return { newVisit: false, visitId: open.row.id, kind };
  }

  /** Bought or paid: the visit going on (or just ended) was a real visit, not a pass. */
  markCame(customerId) {
    const r = this.db.get('SELECT * FROM visits WHERE customer_id = ? AND deleted = 0 AND COALESCE(ended_at, at) > ? ORDER BY at DESC LIMIT 1', customerId, Date.now() - 30 * 60000);
    if (!r || r.kind === 'came') return;
    const row = { ...r, kind: 'came', ended_at: Math.max(Date.now(), (r.ended_at || r.at) + 1) };
    this.save('visits', row);
    if (this.openVisits && this.openVisits.get(customerId)) this.openVisits.get(customerId).row = row;
  }

  // ---------- promises to pay ----------
  /** { at, amount, note, setAt, status: 'pending' | 'missed', paid } or null. Kept promises are cleared when paid. */
  promiseOf(c) {
    if (!c || !c.promise_at) return null;
    const paid = this.db.get(`SELECT COALESCE(SUM(CASE type WHEN 'payment' THEN amount WHEN 'sale' THEN paid ELSE 0 END), 0) s FROM entries
      WHERE customer_id = ? AND deleted = 0 AND created_at >= ? AND type IN ('payment', 'sale')
      AND id NOT IN (SELECT ref_id FROM entries WHERE type = 'void' AND deleted = 0 AND ref_id IS NOT NULL)`, c.id, c.promise_set_at || 0).s;
    return { at: c.promise_at, amount: c.promise_amount || 0, note: c.promise_note || '', setAt: c.promise_set_at || 0, paid,
      status: Date.now() > c.promise_at ? 'missed' : 'pending' };
  }
  setPromise({ id, at, amount, note }) {
    this.session.require('payment.create');
    const c = this.customerOrThrow(id);
    const when = Number(at);
    if (!Number.isFinite(when) || when < Date.now() - 86400000 || when > Date.now() + 400 * 86400000) throw err('Pick a date for the promise', 'invalid');
    const amt = Math.max(0, Math.round(Number(amount) || 0));
    // the end of that day
    const end = new Date(when); end.setHours(23, 59, 59, 0);
    this.save('customers', { ...c, promise_at: end.getTime(), promise_amount: amt, promise_set_at: Date.now(), promise_note: str(note, 200) || null });
    this.audit('promise.set', id, { at: end.getTime(), amount: amt });
    this.changed('customers');
    return { at: end.getTime() };
  }
  clearPromise({ id, reason }) {
    this.session.require('payment.create');
    const c = this.customerOrThrow(id);
    if (!c.promise_at) return true;
    this.save('customers', { ...c, promise_at: null, promise_amount: null, promise_set_at: null, promise_note: null });
    this.audit('promise.' + (reason === 'kept' ? 'kept' : 'cleared'), id);
    this.changed('customers');
    return true;
  }
  /** After money came in: a promise paid in full is kept (and cleared). */
  checkPromise(customerId) {
    const c = this.db.getRow('customers', customerId);
    const p = this.promiseOf(c);
    if (!p) return;
    const due = this.db.get(`SELECT COALESCE(SUM(CASE type WHEN 'sale' THEN total - paid WHEN 'payment' THEN -amount WHEN 'adjust' THEN amount WHEN 'return' THEN -(amount - COALESCE(refunded, 0)) ELSE 0 END), 0) d
      FROM entries WHERE customer_id = ? AND deleted = 0 AND type != 'void' AND id NOT IN (SELECT ref_id FROM entries WHERE type = 'void' AND deleted = 0 AND ref_id IS NOT NULL)`, customerId).d;
    if (p.paid > 0 && (p.paid >= p.amount || due <= 0)) {
      this.save('customers', { ...c, promise_at: null, promise_amount: null, promise_set_at: null, promise_note: null });
      this.audit('promise.kept', customerId, { paid: p.paid });
    }
  }

  // ---------- reminders ----------
  /** A due reminder was sent (SMS or WhatsApp, from the phone). */
  /**
   * A phone call about the due. The app only opens the dialer, so it cannot know whether the call
   * connected: what is written down is what the shopkeeper tapped afterwards.
   */
  logCall({ id, result }) {
    this.session.require('customer.view');
    const c = this.customerOrThrow(id);
    const r = ['dialer', 'no_answer', 'promised', 'paying'].includes(result) ? result : null;
    if (!r) throw err('Unknown call result', 'invalid');
    if (r === 'no_answer') this.save('customers', { ...c, no_answer_at: Date.now() });
    this.audit('call.' + r, id);
    if (r === 'no_answer') this.changed('customers');
    return true;
  }
  logReminder({ id, via }) {
    this.session.require('customer.view');
    const c = this.customerOrThrow(id);
    this.save('customers', { ...c, reminded_at: Date.now() });
    this.audit('reminder.sent', id, { via: via === 'wa' ? 'whatsapp' : 'sms' });
    this.changed('customers');
    return true;
  }

  /**
   * The day in one look: customers who owe money and walked past without coming in, how many times,
   * promises missed, money received. from/to: the day (ms).
   */
  daySummary({ from, to }) {
    this.session.requireWatch('customer.view');
    const a = Number(from) || 0, b = Number(to) || Date.now();
    const dueOf = Object.fromEntries(this.listCustomers().map((c) => [c.id, c]));
    const passes = this.db.all(`SELECT customer_id, COUNT(*) n FROM visits WHERE deleted = 0 AND at >= ? AND at < ? AND COALESCE(kind, 'pass') = 'pass' GROUP BY customer_id`, a, b);
    const passed = passes.filter((p) => dueOf[p.customer_id] && dueOf[p.customer_id].due > 0)
      .map((p) => ({ id: p.customer_id, name: dueOf[p.customer_id].name, due: dueOf[p.customer_id].due, passes: p.n }))
      .sort((x, y) => y.due - x.due);
    const came = this.db.get('SELECT COUNT(DISTINCT customer_id) n FROM visits WHERE deleted = 0 AND at >= ? AND at < ? AND kind = \'came\'', a, b).n;
    const missed = Object.values(dueOf).filter((c) => c.promise_at && c.promise_at < b && c.promise_at >= a - 86400000 * 30 && c.due > 0).map((c) => ({ id: c.id, name: c.name, due: c.due, at: c.promise_at }));
    const received = this.db.get(`SELECT COALESCE(SUM(CASE type WHEN 'payment' THEN amount WHEN 'sale' THEN paid ELSE 0 END), 0) s FROM entries
      WHERE deleted = 0 AND created_at >= ? AND created_at < ? AND type IN ('payment', 'sale') AND customer_id IS NOT NULL
      AND id NOT IN (SELECT ref_id FROM entries WHERE type = 'void' AND deleted = 0 AND ref_id IS NOT NULL)`, a, b).s;
    return { passed, passedDue: passed.reduce((s, p) => s + p.due, 0), came, missed, received };
  }

  /**
   * The camera put the wrong name on someone. The visit it made for that customer is removed, a look
   * the app learned from that sighting is unlearned, and - if the owner said who it really was - that
   * customer gets this face code and the visit.
   */
  correctRecognition({ wrongId, rightId, visitId, learned, code, kind }) {
    this.session.require('customer.view');
    const wrong = this.customerOrThrow(wrongId);
    if (visitId) {
      const v = this.db.getRow('visits', String(visitId));
      if (v && v.customer_id === wrongId && !v.deleted && v.at > Date.now() - 3 * 3600000) this.save('visits', { ...v, deleted: 1 });
    }
    if (this.openVisits) this.openVisits.delete(wrongId);
    const col = kind === 'sface' ? 'sface' : 'descriptors';
    const isCode = (d) => Array.isArray(d) && d.length === 128 && d.every((n) => typeof n === 'number' && isFinite(n));
    if (isCode(learned) && Array.isArray(wrong[col])) {
      const keep = wrong[col].filter((d) => distance(d, learned) > 1e-4);
      if (keep.length && keep.length < wrong[col].length) this.save('customers', { ...wrong, [col]: keep });
    }
    let taught = false;
    if (rightId) {
      const right = this.customerOrThrow(rightId);
      if (isCode(code) && right.consent_at) {
        const have = Array.isArray(right[col]) ? right[col] : [];
        this.save('customers', { ...right, [col]: pruneDescriptors([...have, code], 12) });
        taught = true;
      }
      this.save('visits', { id: uid(), customer_id: rightId, at: Date.now(), camera: null, device_id: this.ctx.deviceId(), kind: 'came', seen_s: 0, ended_at: Date.now() });
    }
    this.audit('recognition.corrected', wrongId, { right: rightId || null });
    this.changed('customers'); this.changed('visits');
    return { taught };
  }

  // ---------- ledger ----------
  createSale({ customerId, items, paid, note, method, discount }) {
    const staff = this.session.require('sale.create');
    this.requireWritable('sale');
    this.customerOrThrow(customerId);
    // snapshot each line against the catalogue: cost (for profit) and unit are frozen at sale time
    const clean = (items || []).map((it) => {
      const name = str(it.name, 120);
      if (!name) return null;
      const pid = it.productId || productId(name);
      const p = this.db.getRow('products', pid);
      const cost = it.cost !== undefined && it.cost !== null ? Math.max(0, Number(it.cost) || 0) : (p && Number.isFinite(p.cost) ? p.cost : 0);
      const unit = str(it.unit || (p && p.unit) || '', 16);
      const line = { name, qty: Number(it.qty), price: Number(it.price), cost, product_id: pid };
      if (unit) line.unit = unit;
      return line;
    }).filter(Boolean);
    const gross = money.sumItems(clean);
    const disc = Math.max(0, Math.min(gross, Number(discount) || 0));
    const net = gross - disc;
    const roundTo = Math.min(50000, Math.max(0, Number((this.getSettings().counter || {}).roundTo) || 0));
    const total = roundTo > 0 ? Math.round(net / roundTo) * roundTo : net;
    const roundoff = total - net;
    // more money than the bill (no change in the drawer): the bill is paid in full, and the rest is
    // kept on the customer's account - it clears an old due first, and what is left is change the shop owes
    const given = Number(paid) || 0;
    const extra = Number.isFinite(given) && given > total ? Math.round(given - total) : 0;
    if (extra > 0) this.session.require('payment.create');
    paid = extra > 0 ? total : given;
    const entry = { id: uid(), customer_id: customerId, type: 'sale', items: clean, total, discount: disc, roundoff, paid: Number(paid) || 0, note: str(note, 300), method: str(method, 30), staff_id: staff.id, device_id: this.ctx.deviceId() };
    const e = validateEntry(entry);
    if (e) throw err(e, 'invalid');
    this.db.tx(() => {
      this.save('entries', entry);
      for (const it of clean) { // learn the last-sold price without wiping managed cost/unit/barcode
        const ex = this.db.getRow('products', it.product_id);
        this.save('products', { ...(ex || {}), id: it.product_id, name: it.name, price: it.price, active: ex && ex.active != null ? ex.active : 1 });
        this.stockMove(it.product_id, -toQtyMilli(it.qty), 'sale', entry.id); // goods leave stock
      }
      this.audit('sale.create', entry.id, { customerId, total, paid: entry.paid, discount: disc, roundoff });
      if (extra > 0) {
        const pay = { id: uid(), customer_id: customerId, type: 'payment', amount: extra, note: '#change', method: str(method, 30), staff_id: staff.id, device_id: this.ctx.deviceId() };
        const pe = validateEntry(pay);
        if (pe) throw err(pe, 'invalid');
        this.save('entries', pay);
        this.audit('payment.create', pay.id, { customerId, amount: extra, change: true });
      }
    });
    this.changed('entries', 'products', 'stock_moves');
    this.markCame(customerId);
    if (entry.paid > 0) this.checkPromise(customerId);
    const balance = extra > 0 ? this.balanceOf(customerId) : 0;
    return { id: entry.id, total, roundoff, due: total - entry.paid, extra, changeOwed: balance < 0 ? -balance : 0 };
  }
  balanceOf(customerId) {
    return this.db.get(`SELECT COALESCE(SUM(CASE type WHEN 'sale' THEN total - paid WHEN 'payment' THEN -amount WHEN 'adjust' THEN amount WHEN 'return' THEN -(amount - COALESCE(refunded, 0)) ELSE 0 END), 0) d
      FROM entries WHERE customer_id = ? AND deleted = 0 AND type != 'void' AND id NOT IN (SELECT ref_id FROM entries WHERE type = 'void' AND deleted = 0 AND ref_id IS NOT NULL)`, customerId).d;
  }
  /** The shop handed back change it owed (all of it, or part). */
  giveChange({ customerId, amount }) {
    const staff = this.session.require('payment.create');
    this.customerOrThrow(customerId);
    const owed = -this.balanceOf(customerId);
    if (!(owed > 0)) throw err('The shop does not owe this customer any change', 'invalid');
    const amt = amount == null || amount === '' ? owed : Math.round(Number(amount));
    if (!(amt > 0) || amt > owed) throw err('Enter an amount up to what the shop owes', 'invalid');
    const entry = { id: uid(), customer_id: customerId, type: 'adjust', amount: amt, note: '#change-back', staff_id: staff.id, device_id: this.ctx.deviceId() };
    const e = validateEntry(entry);
    if (e) throw err(e, 'invalid');
    this.db.tx(() => { this.save('entries', entry); this.audit('change.given', entry.id, { customerId, amount: amt }); });
    this.changed('entries');
    return { id: entry.id, left: owed - amt };
  }
  createReturn({ customerId, amount, refunded, note }) {
    const staff = this.session.require('entry.void'); // returns correct money, so manager+
    this.customerOrThrow(customerId);
    const entry = { id: uid(), customer_id: customerId, type: 'return', amount: Number(amount), refunded: Math.max(0, Number(refunded) || 0), note: str(note, 300), staff_id: staff.id, device_id: this.ctx.deviceId() };
    const e = validateEntry(entry);
    if (e) throw err(e, 'invalid');
    this.db.tx(() => { this.save('entries', entry); this.audit('return.create', entry.id, { customerId, amount: entry.amount, refunded: entry.refunded }); });
    this.changed('entries');
    return { id: entry.id };
  }

  // ---------- expenses / cash book ----------
  addExpense({ amount, category, note }) {
    const staff = this.session.require('payment.create');
    const amt = Number(amount);
    if (!money.isValidPaisa(amt) || amt <= 0) throw err('Enter an amount', 'invalid');
    const row = this.save('expenses', { id: uid(), amount: amt, category: str(category, 40), note: str(note, 300), at: Date.now(), staff_id: staff.id, device_id: this.ctx.deviceId() });
    this.audit('expense.add', row.id, { amount: amt, category });
    this.changed('expenses');
    return { id: row.id };
  }
  deleteExpense({ id }) {
    this.session.require('entry.void');
    const r = this.db.getRow('expenses', id);
    if (!r || r.deleted) throw err('Not found', 'not_found');
    this.save('expenses', { ...r, deleted: 1 });
    this.audit('expense.delete', id, { amount: r.amount });
    this.changed('expenses');
    return { ok: true };
  }
  listExpenses({ from, to }) {
    this.session.require('reports.view');
    from = Number(from) || 0; to = Number(to) || Date.now() + 1;
    const names = Object.fromEntries(this.db.all('SELECT id, name FROM staff').map((s) => [s.id, s.name]));
    return this.db.all('SELECT * FROM expenses WHERE deleted = 0 AND at >= ? AND at < ? ORDER BY at DESC', from, to)
      .map((e) => ({ id: e.id, amount: e.amount, category: e.category, note: e.note, at: e.at, staff: names[e.staff_id] || '' }));
  }
  createPayment({ customerId, amount, note, method }) {
    const staff = this.session.require('payment.create');
    this.customerOrThrow(customerId);
    const entry = { id: uid(), customer_id: customerId, type: 'payment', amount: Number(amount), note: str(note, 300), method: str(method, 30), staff_id: staff.id, device_id: this.ctx.deviceId() };
    const e = validateEntry(entry);
    if (e) throw err(e, 'invalid');
    this.db.tx(() => { this.save('entries', entry); this.audit('payment.create', entry.id, { customerId, amount: entry.amount }); this.markCame(customerId); this.checkPromise(customerId); });
    this.changed('entries');
    return { id: entry.id };
  }
  adjustDue({ customerId, amount, note }) {
    const staff = this.session.require('due.adjust');
    this.customerOrThrow(customerId);
    if (!str(note, 300)) throw err('Please give a reason for the adjustment', 'invalid');
    const entry = { id: uid(), customer_id: customerId, type: 'adjust', amount: Number(amount), note: str(note, 300), staff_id: staff.id, device_id: this.ctx.deviceId() };
    const e = validateEntry(entry);
    if (e) throw err(e, 'invalid');
    this.db.tx(() => { this.save('entries', entry); this.audit('due.adjust', entry.id, { customerId, amount: entry.amount, note }); });
    this.changed('entries');
    return { id: entry.id };
  }
  voidEntry({ entryId, reason }) {
    const staff = this.session.require('entry.void');
    const target = this.db.getRow('entries', entryId);
    if (!target || target.deleted) throw err('Entry not found', 'not_found');
    if (target.type === 'void') throw err('This entry cannot be cancelled', 'invalid');
    if (this.db.get("SELECT 1 FROM entries WHERE type = 'void' AND ref_id = ? AND deleted = 0", entryId)) throw err('Already cancelled', 'invalid');
    if (!str(reason, 300)) throw err('Please give a reason', 'invalid');
    const entry = { id: uid(), customer_id: target.customer_id, type: 'void', ref_id: entryId, note: str(reason, 300), staff_id: staff.id, device_id: this.ctx.deviceId() };
    this.db.tx(() => {
      this.save('entries', entry);
      if (target.type === 'sale') for (const it of target.items || []) { // cancelling a sale puts the goods back
        if (it.product_id) this.stockMove(it.product_id, toQtyMilli(it.qty), 'reverse', entry.id);
      }
      this.audit('entry.void', entryId, { reason, type: target.type });
    });
    this.changed('entries', 'stock_moves');
    return { id: entry.id };
  }
  getEntry({ id }) {
    this.session.require('receipt.print');
    const e = this.db.getRow('entries', id);
    if (!e) throw err('Entry not found', 'not_found');
    const c = this.db.getRow('customers', e.customer_id);
    const staff = e.staff_id ? this.db.getRow('staff', e.staff_id) : null;
    const after = summarize(this.entriesOf(e.customer_id).filter((x) => x.created_at <= e.created_at || x.type === 'void')).due;
    return { entry: e, customer: c ? { id: c.id, name: c.name, phone: c.phone } : null, staff: staff ? staff.name : '', dueAfter: after, dueNow: summarize(this.entriesOf(e.customer_id)).due, voided: !!this.db.get("SELECT 1 FROM entries WHERE type='void' AND ref_id = ? AND deleted = 0", id) };
  }
  products() { // price hints for the sale box (any logged-in user)
    this.session.require('customer.view');
    return this.db.all('SELECT name, price FROM products WHERE deleted = 0 ORDER BY name');
  }
  listProducts({ includeArchived } = {}) {
    this.session.require('customer.view');
    const where = includeArchived ? '' : ' AND (active IS NULL OR active = 1)';
    return this.db.all(`SELECT id, name, price, cost, unit, barcode, category, active, reorder, expiry,
      CASE WHEN photo IS NOT NULL AND photo != '' THEN updated_at ELSE 0 END AS pv FROM products WHERE deleted = 0${where} ORDER BY category, name`);
  }
  /** Product pictures, fetched apart from the list (they are big). */
  productPhotos({ ids }) {
    this.session.require('customer.view');
    const out = {};
    for (const id of (ids || []).slice(0, 300)) {
      const r = this.db.get('SELECT photo, updated_at FROM products WHERE id = ? AND deleted = 0', String(id));
      if (r && r.photo) out[id] = { photo: r.photo, v: r.updated_at };
    }
    return out;
  }
  findByBarcode({ code }) {
    this.session.require('customer.view');
    const bc = str(code, 40);
    if (!bc) return null;
    const r = this.db.get('SELECT id, name, price, cost, unit, barcode, category, active FROM products WHERE barcode = ? AND deleted = 0 LIMIT 1', bc);
    if (r) return r;
    // the same code read with/without leading zeros (UPC-A 12 digits vs EAN-13 "0..." from some scanners)
    const bare = bc.replace(/^0+/, '');
    if (!bare) return null;
    return this.db.get("SELECT id, name, price, cost, unit, barcode, category, active FROM products WHERE ltrim(barcode, '0') = ? AND barcode <> '' AND deleted = 0 LIMIT 1", bare) || null;
  }
  saveProduct({ id, name, price, cost, unit, barcode, category, active, reorder, expiry, photo }) {
    this.session.require('product.manage');
    name = str(name, 120);
    if (!name) throw err('Name is required', 'invalid');
    const pid = id || productId(name);
    const bc = str(barcode, 40);
    if (bc) {
      const clash = this.db.get('SELECT id FROM products WHERE barcode = ? AND deleted = 0 AND id != ?', bc, pid);
      if (clash) throw err('That barcode is already used by another product', 'invalid');
    }
    const ex = this.db.getRow('products', pid);
    const row = {
      ...(ex || {}), id: pid, name,
      price: price !== undefined ? Math.max(0, Number(price) || 0) : (ex ? ex.price : 0),
      cost: cost !== undefined ? Math.max(0, Number(cost) || 0) : (ex ? ex.cost : 0),
      unit: unit !== undefined ? str(unit, 16) : (ex ? ex.unit : ''),
      barcode: barcode !== undefined ? bc : (ex ? ex.barcode : ''),
      category: category !== undefined ? str(category, 40) : (ex ? ex.category : ''),
      active: active !== undefined ? (active ? 1 : 0) : (ex && ex.active != null ? ex.active : 1),
      reorder: reorder !== undefined ? Math.max(0, toQtyMilli(reorder)) : (ex ? ex.reorder : 0), // stored in milli-units
      expiry: expiry !== undefined ? (expiry ? Number(expiry) : 0) : (ex ? ex.expiry : 0),
      photo: photo !== undefined ? (/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(String(photo || '')) && String(photo).length <= 200000 ? String(photo) : null) : (ex ? ex.photo || null : null),
    };
    this.save('products', row);
    this.audit('product.save', pid, { name: row.name });
    this.changed('products');
    return { id: pid };
  }
  archiveProduct({ id, active }) {
    this.session.require('product.manage');
    const p = this.db.getRow('products', id);
    if (!p) throw err('Product not found', 'not_found');
    this.save('products', { ...p, active: active ? 1 : 0 });
    this.audit('product.archive', id, { active: active ? 1 : 0 });
    this.changed('products');
    return { id };
  }
  deleteProduct({ id }) {
    this.session.require('product.manage');
    const p = this.db.getRow('products', id);
    if (!p || p.deleted) throw err('Product not found', 'not_found');
    this.save('products', { ...p, deleted: 1 });
    this.audit('product.delete', id, { name: p.name });
    this.changed('products');
    return { id };
  }

  // ---------- stock ----------
  stockMove(productId, qtyMilli, kind, refId) { // internal; always inside a tx
    if (!productId || !qtyMilli) return;
    this.save('stock_moves', { id: uid(), product_id: productId, qty: qtyMilli, kind, ref_id: refId || '', at: Date.now(), staff_id: this.session.staff ? this.session.staff.id : '', device_id: this.ctx.deviceId() });
  }
  stockLevels() { // { product_id: qty } for products that have any movement
    this.session.require('customer.view');
    const out = {};
    for (const r of this.db.all('SELECT product_id, SUM(qty) m FROM stock_moves WHERE deleted = 0 GROUP BY product_id')) out[r.product_id] = fromQtyMilli(r.m);
    return out;
  }
  adjustStock({ productId, qty, note }) { // set/correct the on-hand count; qty is the NEW level
    this.session.require('product.manage');
    const p = this.db.getRow('products', productId);
    if (!p || p.deleted) throw err('Product not found', 'not_found');
    const cur = this.db.get('SELECT SUM(qty) m FROM stock_moves WHERE product_id = ? AND deleted = 0', productId);
    const delta = toQtyMilli(qty) - (cur && cur.m ? cur.m : 0);
    if (!delta) return { id: productId };
    this.db.tx(() => { this.stockMove(productId, delta, 'adjust', ''); this.audit('stock.adjust', productId, { to: qty, note: str(note, 120) }); });
    this.changed('stock_moves');
    return { id: productId };
  }
  stockReport() {
    this.session.require('reports.view');
    const levels = this.stockLevels();
    const prods = this.db.all('SELECT id, name, unit, cost, price, reorder, expiry, category, active FROM products WHERE deleted = 0 ORDER BY name');
    const now = Date.now(), SOON = 30 * 86400e3;
    const rows = prods.map((p) => ({ ...p, stock: levels[p.id] || 0, reorderQty: fromQtyMilli(p.reorder || 0) }));
    const stockValue = rows.reduce((s, p) => s + Math.round(Math.max(0, p.stock) * (p.cost || 0)), 0);
    return {
      stockValue,
      lowStock: rows.filter((p) => p.active !== 0 && p.reorder > 0 && toQtyMilli(p.stock) <= p.reorder).sort((a, b) => a.stock - b.stock),
      expiringSoon: rows.filter((p) => p.expiry && p.expiry <= now + SOON && p.stock > 0).sort((a, b) => a.expiry - b.expiry),
      items: rows.filter((p) => p.active !== 0).sort((a, b) => a.name.localeCompare(b.name)),
    };
  }

  // ---------- suppliers & purchasing ----------
  supplierOrThrow(id) { const s = this.db.getRow('suppliers', id); if (!s || s.deleted) throw err('Supplier not found', 'not_found'); return s; }
  purchasesOf(id) { return this.db.all('SELECT * FROM purchases WHERE supplier_id = ? AND deleted = 0', id).map((e) => this.db.decode('purchases', e)); }
  listSuppliers() {
    this.session.require('customer.view');
    const sup = this.db.all("SELECT id, name, phone, notes, active, created_at FROM suppliers WHERE deleted = 0 ORDER BY name");
    const owed = Object.fromEntries(this.db.all(`SELECT supplier_id, SUM(CASE type WHEN 'purchase' THEN total - paid WHEN 'payment' THEN -amount WHEN 'return' THEN -(amount - COALESCE(refunded, 0)) ELSE 0 END) owed, MAX(created_at) last_tx
      FROM purchases WHERE deleted = 0 AND type != 'void' AND id NOT IN (SELECT ref_id FROM purchases WHERE type = 'void' AND deleted = 0 AND ref_id IS NOT NULL) GROUP BY supplier_id`).map((r) => [r.supplier_id, r]));
    return sup.map((s) => ({ ...s, owed: (owed[s.id] && owed[s.id].owed) || 0, last_tx: owed[s.id] && owed[s.id].last_tx }));
  }
  getSupplier({ id }) {
    this.session.require('customer.view');
    const s = this.supplierOrThrow(id);
    const rows = this.purchasesOf(id).sort((a, b) => b.created_at - a.created_at);
    return { supplier: s, ...summarizePurchases(rows), ledger: rows };
  }
  saveSupplier({ id, name, phone, notes, active }) {
    this.session.require('product.manage');
    name = str(name, 120);
    if (!name) throw err('Name is required', 'invalid');
    const ex = id ? this.db.getRow('suppliers', id) : null;
    const row = { ...(ex || {}), id: id || uid(), name, phone: str(phone, 30), notes: str(notes, 500), active: active !== undefined ? (active ? 1 : 0) : (ex && ex.active != null ? ex.active : 1) };
    this.save('suppliers', row);
    this.audit('supplier.save', row.id, { name });
    this.changed('suppliers');
    return { id: row.id };
  }
  deleteSupplier({ id }) {
    this.session.require('product.manage');
    const s = this.supplierOrThrow(id);
    this.save('suppliers', { ...s, deleted: 1 });
    this.audit('supplier.delete', id, { name: s.name });
    this.changed('suppliers');
    return { id };
  }
  createPurchase({ supplierId, items, paid, note }) { // stock-in from a supplier
    const staff = this.session.require('product.manage');
    this.requireWritable('purchase');
    this.supplierOrThrow(supplierId);
    const clean = (items || []).map((it) => {
      const name = str(it.name, 120); if (!name) return null;
      const pid = it.productId || productId(name);
      const line = { name, qty: Number(it.qty), cost: Number(it.cost), product_id: pid };
      if (it.expiry) line.expiry = Number(it.expiry);
      return line;
    }).filter(Boolean);
    const total = clean.reduce((s, it) => s + Math.round(it.qty * it.cost), 0);
    const entry = { id: uid(), supplier_id: supplierId, type: 'purchase', items: clean, total, paid: Number(paid) || 0, note: str(note, 300), staff_id: staff.id, device_id: this.ctx.deviceId() };
    const e = validatePurchase(entry);
    if (e) throw err(e, 'invalid');
    this.db.tx(() => {
      this.save('purchases', entry);
      for (const it of clean) {
        const ex = this.db.getRow('products', it.product_id);
        this.save('products', { ...(ex || {}), id: it.product_id, name: it.name, cost: it.cost, active: ex && ex.active != null ? ex.active : 1, ...(it.expiry ? { expiry: it.expiry } : {}) });
        this.stockMove(it.product_id, toQtyMilli(it.qty), 'purchase', entry.id); // goods arrive
      }
      this.audit('purchase.create', entry.id, { supplierId, total, paid: entry.paid });
    });
    this.changed('purchases', 'products', 'stock_moves');
    return { id: entry.id, total, owed: total - entry.paid };
  }
  paySupplier({ supplierId, amount, note }) {
    const staff = this.session.require('payment.create');
    this.requireWritable('purchase');
    this.supplierOrThrow(supplierId);
    const entry = { id: uid(), supplier_id: supplierId, type: 'payment', amount: Math.round(Number(amount) || 0), note: str(note, 300), staff_id: staff.id, device_id: this.ctx.deviceId() };
    const e = validatePurchase(entry);
    if (e) throw err(e, 'invalid');
    this.db.tx(() => { this.save('purchases', entry); this.audit('supplier.pay', entry.id, { supplierId, amount: entry.amount }); });
    this.changed('purchases');
    return { id: entry.id };
  }
  voidPurchase({ purchaseId, reason }) {
    const staff = this.session.require('entry.void');
    const target = this.db.getRow('purchases', purchaseId);
    if (!target || target.deleted) throw err('Entry not found', 'not_found');
    if (target.type === 'void') throw err('This entry cannot be cancelled', 'invalid');
    if (this.db.get("SELECT 1 FROM purchases WHERE type = 'void' AND ref_id = ? AND deleted = 0", purchaseId)) throw err('Already cancelled', 'invalid');
    if (!str(reason, 300)) throw err('Please give a reason', 'invalid');
    const entry = { id: uid(), supplier_id: target.supplier_id, type: 'void', ref_id: purchaseId, note: str(reason, 300), staff_id: staff.id, device_id: this.ctx.deviceId() };
    this.db.tx(() => {
      this.save('purchases', entry);
      if (target.type === 'purchase') for (const it of target.items || []) {
        if (it.product_id) this.stockMove(it.product_id, -toQtyMilli(it.qty), 'reverse', entry.id); // undo the stock-in
      }
      this.audit('purchase.void', purchaseId, { reason, type: target.type });
    });
    this.changed('purchases', 'stock_moves');
    return { id: entry.id };
  }

  // ---------- settings (shared by all PCs of the shop) ----------
  getSettings() {
    const out = {};
    for (const k of Object.keys(DEFAULT_SETTINGS)) {
      const r = this.db.getRow('settings', k);
      out[k] = { ...DEFAULT_SETTINGS[k], ...((r && r.value) || {}) };
    }
    if (!out.shop.name) { const shop = this.db.kvGet('shop'); if (shop && shop.name) out.shop.name = shop.name; } // name given at activation
    // a shop that still has the old built-in Bangla reminder text (never edited) gets the new wording
    if (typeof out.sms.template_bn === 'string' && out.sms.template_bn.normalize('NFC') === OLD_TEMPLATE_BN) out.sms.template_bn = DEFAULT_SETTINGS.sms.template_bn;
    return out;
  }
  saveSettings({ key, value }) {
    this.session.require('settings.manage');
    if (!DEFAULT_SETTINGS[key]) throw err('Unknown setting', 'invalid');
    const clean = {};
    for (const k of Object.keys(DEFAULT_SETTINGS[key])) if (value && value[k] !== undefined) clean[k] = str(value[k], 1000);
    if (key === 'privacy' && clean.faceRetentionMonths !== undefined && !RETENTION_CHOICES.includes(clean.faceRetentionMonths)) throw err('Invalid retention period', 'invalid');
    const cur = this.db.getRow('settings', key);
    this.save('settings', { id: key, created_at: cur ? cur.created_at : Date.now(), value: { ...((cur && cur.value) || {}), ...clean } });
    this.audit('settings.update', key);
    this.changed('settings');
    if (key === 'privacy') this.purgeExpiredFaces(); // apply a shortened window straight away
    return this.getSettings();
  }

  // ---------- SMS ----------
  smsPreview({ customerId, lang }) {
    this.session.require('sms.send');
    const c = this.customerOrThrow(customerId);
    const s = this.getSettings();
    const l = lang || s.sms.lang || 'bn';
    const due = summarize(this.entriesOf(customerId)).due;
    const text = fillTemplate(l === 'bn' ? s.sms.template_bn : s.sms.template_en, { name: c.name, shop: s.shop.name || (l === 'bn' ? 'আমাদের দোকান' : 'our shop'), due: money.format(due, { lang: l, symbol: l === 'bn' ? '৳' : 'Tk' }), phone: s.shop.phone });
    return { text, phone: c.phone, valid: !!normalizeBD(c.phone), optOut: !!c.sms_opt_out, due, ...smsParts(text) };
  }
  sendSms({ customerId, message }) {
    const staff = this.session.require('sms.send');
    this.requireWritable('sms');
    const c = this.customerOrThrow(customerId);
    if (c.sms_opt_out) throw err('This customer asked not to receive SMS', 'opt_out');
    if (!normalizeBD(c.phone)) throw err('Customer has no valid mobile number', 'invalid');
    const text = str(message, 700);
    if (!text) throw err('Message is empty', 'invalid');
    const recent = this.db.get('SELECT created_at FROM sms WHERE customer_id = ? AND deleted = 0 ORDER BY created_at DESC LIMIT 1', customerId);
    const row = this.save('sms', { id: uid(), customer_id: customerId, phone: c.phone, message: text, status: 'queued', staff_id: staff.id });
    this.audit('sms.queue', row.id, { customerId });
    this.changed('sms');
    return { id: row.id, warnRecent: !!(recent && Date.now() - recent.created_at < 24 * 3600e3) };
  }
  smsBulkTargets({ minDue }) {
    this.session.require('reports.view');
    return this.listCustomers().filter((c) => c.due >= (Number(minDue) || 1) && !c.sms_opt_out && normalizeBD(c.phone)).map((c) => ({ id: c.id, name: c.name, due: c.due }));
  }

  // ---------- reports ----------
  /**
   * De-identified usage counts for the developer's anonymous stats. Counts and shop-catalogue labels
   * only — never a customer name, phone, face, or any per-customer row. The installId identifies the
   * shop's device (so the developer can see per-shop trends), not any customer.
   */
  usageStats() {
    const now = Date.now(), D30 = now - 30 * 86400000;
    const kv = (k, d) => (this.db.kvGet ? this.db.kvGet(k, d) : d);
    const custs = this.listCustomers();
    let withDue = 0, dueTotal = 0; const aging = { d0: 0, d30: 0, d60: 0, d90: 0 };
    const lastPay = Object.fromEntries(this.db.all("SELECT customer_id, MAX(created_at) p FROM entries WHERE deleted = 0 AND type = 'payment' GROUP BY customer_id").map((r) => [r.customer_id, r.p]));
    for (const c of custs) {
      if (c.due > 0) { withDue++; dueTotal += c.due; const d = (now - (lastPay[c.id] || c.created_at || now)) / 86400000; aging[d <= 30 ? 'd0' : d <= 60 ? 'd30' : d <= 90 ? 'd60' : 'd90']++; }
    }
    const sales30 = this.db.get("SELECT COUNT(*) n, COALESCE(SUM(total),0) billed, COALESCE(SUM(paid),0) paid FROM entries WHERE deleted = 0 AND type = 'sale' AND created_at >= ?", D30);
    const pay30 = this.db.get("SELECT COUNT(*) n, COALESCE(SUM(amount),0) s FROM entries WHERE deleted = 0 AND type = 'payment' AND created_at >= ?", D30);
    return {
      installId: kv('offline.installId', null),
      firstRun: kv('offline.firstRun', 0) || null,
      customers: custs.length,
      withDue, dueTotal, aging,
      activeCustomers30: this.db.get('SELECT COUNT(DISTINCT customer_id) n FROM visits WHERE deleted = 0 AND at >= ?', D30).n,
      newCustomers30: this.db.get('SELECT COUNT(*) n FROM customers WHERE deleted = 0 AND created_at >= ?', D30).n,
      sales30: { n: sales30.n, billed: sales30.billed, collected: sales30.paid },
      payments30: { n: pay30.n, amount: pay30.s },
      visits30: this.db.get('SELECT COUNT(*) n FROM visits WHERE deleted = 0 AND at >= ?', D30).n,
      products: this.db.get('SELECT COUNT(*) n FROM products WHERE deleted = 0').n,
      categories: this.db.all("SELECT COALESCE(NULLIF(TRIM(category), ''), '-') c, COUNT(*) n FROM products WHERE deleted = 0 GROUP BY c ORDER BY n DESC LIMIT 6").map((r) => ({ c: r.c, n: r.n })),
      staff: this.db.get('SELECT COUNT(*) n FROM staff WHERE deleted = 0').n,
    };
  }

  report({ from, to }) {
    this.session.require('reports.view');
    from = Number(from); to = Number(to);
    if (!(to > from)) throw err('Invalid date range', 'invalid');
    const voided = new Set(this.db.all("SELECT ref_id FROM entries WHERE type = 'void' AND deleted = 0").map((r) => r.ref_id));
    const rows = this.db.all("SELECT * FROM entries WHERE deleted = 0 AND type != 'void' AND created_at >= ? AND created_at < ? ORDER BY created_at", from, to).map((e) => this.db.decode('entries', e));
    const staffNames = Object.fromEntries(this.db.all('SELECT id, name FROM staff').map((s) => [s.id, s.name]));
    const custNames = Object.fromEntries(this.db.all('SELECT id, name FROM customers').map((s) => [s.id, s.name]));
    const t = { sales: 0, billed: 0, cashFromSales: 0, credit: 0, payments: 0, paymentCount: 0, adjustments: 0, returns: 0, refunds: 0, changeBack: 0, discounts: 0, roundoff: 0, cogs: 0, costedRevenue: 0, costedDiscount: 0, voidedCount: 0 };
    const items = new Map(), byStaff = new Map(), byDay = new Map();
    const dayKey = (ts) => new Date(ts + 6 * 3600e3).toISOString().slice(0, 10); // Bangladesh date
    for (const e of rows) {
      if (voided.has(e.id)) { t.voidedCount++; continue; }
      const st = byStaff.get(e.staff_id) || { id: e.staff_id, name: staffNames[e.staff_id] || '—', sales: 0, billed: 0, collected: 0 };
      const d = byDay.get(dayKey(e.created_at)) || { day: dayKey(e.created_at), billed: 0, collected: 0, credit: 0 };
      if (e.type === 'sale') {
        t.sales++; t.billed += e.total; t.cashFromSales += e.paid; t.credit += e.total - e.paid; t.discounts += e.discount || 0; t.roundoff += e.roundoff || 0;
        st.sales++; st.billed += e.total; st.collected += e.paid;
        d.billed += e.total; d.collected += e.paid; d.credit += e.total - e.paid;
        // Profit is counted only on lines whose cost price is known. A line with no cost used to count as
        // pure profit, which made the profit figure (and its %) far too high for shops that enter few costs.
        let gross = 0, costed = 0;
        for (const it of e.items || []) {
          const k = it.name.trim();
          const cur = items.get(k) || { name: k, qty: 0, amount: 0, cost: 0, costed: 0, unit: it.unit || '' };
          const lineAmt = Math.round(it.qty * it.price), lineCost = Math.round(it.qty * (it.cost || 0));
          cur.qty += it.qty; cur.amount += lineAmt; cur.cost += lineCost;
          gross += lineAmt;
          if (lineCost > 0) { cur.costed += lineAmt; costed += lineAmt; }
          items.set(k, cur);
          t.cogs += lineCost;
        }
        t.costedRevenue += costed;
        if (gross > 0 && costed > 0) t.costedDiscount += Math.round(((e.discount || 0) - (e.roundoff || 0)) * (costed / gross)); // the bill discount's share
      } else if (e.type === 'payment') {
        t.payments += e.amount; t.paymentCount++; st.collected += e.amount; d.collected += e.amount;
      } else if (e.type === 'adjust') { t.adjustments += e.amount; if (e.note === '#change-back') t.changeBack += e.amount; }
      else if (e.type === 'return') { t.returns += e.amount || 0; t.refunds += e.refunded || 0; }
      byStaff.set(e.staff_id, st); byDay.set(d.day, d);
    }
    const customers = this.listCustomers();
    // due-aging: group outstanding by time since the customer's last payment (or since they were created)
    const lastPay = Object.fromEntries(this.db.all("SELECT customer_id, MAX(created_at) p FROM entries WHERE deleted = 0 AND type = 'payment' GROUP BY customer_id").map((r) => [r.customer_id, r.p]));
    const DAY = 86400000, nowTs = Date.now();
    const aging = { d0: 0, d30: 0, d60: 0, d90: 0, n0: 0, n30: 0, n60: 0, n90: 0 };
    for (const c of customers) {
      if (c.due <= 0) continue;
      const ref = lastPay[c.id] || c.created_at || nowTs;
      const days = (nowTs - ref) / DAY;
      const k = days <= 30 ? '0' : days <= 60 ? '30' : days <= 90 ? '60' : '90';
      aging['d' + k] += c.due; aging['n' + k] += 1;
    }
    const visitors = this.db.get('SELECT COUNT(DISTINCT customer_id) n, COUNT(*) v FROM visits WHERE deleted = 0 AND at >= ? AND at < ?', from, to);
    const expenseRows = this.db.all('SELECT id, amount, category, note, at, staff_id FROM expenses WHERE deleted = 0 AND at >= ? AND at < ? ORDER BY at DESC', from, to);
    const expensesTotal = expenseRows.reduce((s, x) => s + x.amount, 0);
    const expByCat = new Map();
    for (const x of expenseRows) { const k = x.category || '—'; expByCat.set(k, (expByCat.get(k) || 0) + x.amount); }
    const cashIn = t.cashFromSales + t.payments;
    const cashOut = t.refunds + t.changeBack + expensesTotal; // (change handed back later is cash out of the drawer)
    return {
      from, to,
      totals: { ...t, collected: cashIn, profit: t.costedRevenue - t.costedDiscount - t.cogs, uncostedRevenue: Math.max(0, t.billed - (t.costedRevenue - t.costedDiscount)), netDueChange: t.credit - t.payments + t.adjustments - (t.returns - t.refunds) },
      cash: { in: cashIn, fromSales: t.cashFromSales, fromDues: t.payments, refunds: t.refunds, changeBack: t.changeBack, expenses: expensesTotal, out: cashOut, net: cashIn - cashOut },
      expenses: expenseRows.map((x) => ({ id: x.id, amount: x.amount, category: x.category, note: x.note, at: x.at, staff: staffNames[x.staff_id] || '' })),
      expensesByCategory: [...expByCat.entries()].map(([category, amount]) => ({ category, amount })).sort((a, b) => b.amount - a.amount),
      outstanding: customers.reduce((s, c) => s + Math.max(0, c.due), 0),
      debtors: customers.filter((c) => c.due > 0).sort((a, b) => b.due - a.due).slice(0, 50).map((c) => ({ id: c.id, name: c.name, phone: c.phone, due: c.due, lastVisit: c.last_visit, lastTx: c.last_tx, lastPayment: lastPay[c.id] || null })),
      dueAging: aging,
      newCustomers: customers.filter((c) => c.created_at >= from && c.created_at < to).length,
      visitors: visitors.n, visits: visitors.v,
      items: [...items.values()].map((i) => ({ ...i, profit: i.costed - i.cost })).sort((a, b) => b.amount - a.amount).slice(0, 30),
      staff: [...byStaff.values()].sort((a, b) => b.billed - a.billed).map((s) => ({ ...s, photo: (this.db.get('SELECT photo FROM staff WHERE id = ?', s.id || '') || {}).photo || null })),
      days: [...byDay.values()].sort((a, b) => (a.day < b.day ? -1 : 1)),
      transactions: rows.map((e) => ({ id: e.id, at: e.created_at, type: e.type, customer: custNames[e.customer_id] || '', total: e.total, paid: e.paid, amount: e.amount, staff: staffNames[e.staff_id] || '', voided: voided.has(e.id), note: e.note })),
    };
  }
  auditLog({ limit }) {
    this.session.require('settings.manage');
    const names = Object.fromEntries(this.db.all('SELECT id, name FROM staff').map((s) => [s.id, s.name]));
    return this.db.all('SELECT * FROM audit ORDER BY created_at DESC LIMIT ?', Math.min(1000, Number(limit) || 200)).map((a) => ({ ...a, staff: names[a.staff_id] || '' }));
  }
}

module.exports = { Service, DEFAULT_SETTINGS, productId };
