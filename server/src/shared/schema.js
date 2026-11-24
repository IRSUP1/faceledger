// GENERATED from /shared/schema.js by scripts/sync-shared.js - edit the original.
/*
 * The single source of truth for every table that syncs between shop PCs and the
 * central server. Both sides validate rows against this before storing them.
 *
 * Conflict rules:
 *  - appendOnly tables (ledger entries, visits, audit) are never edited after
 *    creation: money is corrected by adding a "void" or "adjust" entry, so two
 *    PCs can never overwrite each other's sales.
 *  - other tables use last-write-wins on updated_at (ties broken by row content hash).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.FLSchema = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const SCHEMA_VERSION = 1;

  // type: text | int | json ; max = max length (text/json serialized)
  const TABLES = {
    customers: {
      appendOnly: false,
      columns: {
        name: { type: 'text', max: 120, required: true },
        phone: { type: 'text', max: 30 },
        notes: { type: 'text', max: 500 },
        photo: { type: 'text', max: 80000 }, // small JPEG data URL
        descriptors: { type: 'json', max: 60000 }, // array of up to 12 x 128 floats
        consent_at: { type: 'int' },
        sms_opt_out: { type: 'int' },
        credit_limit: { type: 'int' }, // 0 = no limit
        tags: { type: 'text', max: 120 }, // comma-separated, e.g. "vip,bad-debt"
      },
    },
    entries: {
      appendOnly: true,
      columns: {
        customer_id: { type: 'text', max: 64, required: true },
        type: { type: 'text', max: 10, required: true, enum: ['sale', 'payment', 'adjust', 'void', 'return'] },
        items: { type: 'json', max: 30000 }, // [{name, qty, price(paisa), cost(paisa, snapshot), unit, product_id}]
        total: { type: 'int' },
        paid: { type: 'int' },
        amount: { type: 'int' },
        discount: { type: 'int' }, // sale: money taken off the bill
        roundoff: { type: 'int' }, // sale: small +/- so the total lands on a round figure
        refunded: { type: 'int' }, // return: cash handed back to the customer
        ref_id: { type: 'text', max: 64 },
        note: { type: 'text', max: 300 },
        method: { type: 'text', max: 30 },
        staff_id: { type: 'text', max: 64 },
        device_id: { type: 'text', max: 64 },
      },
    },
    visits: {
      appendOnly: true,
      columns: {
        customer_id: { type: 'text', max: 64, required: true },
        at: { type: 'int', required: true },
        camera: { type: 'text', max: 80 },
        device_id: { type: 'text', max: 64 },
      },
    },
    products: {
      appendOnly: false,
      columns: {
        name: { type: 'text', max: 120, required: true },
        price: { type: 'int' }, // selling price (paisa)
        cost: { type: 'int' }, // purchase/cost price (paisa), for profit
        unit: { type: 'text', max: 16 }, // pcs, kg, litre, …
        barcode: { type: 'text', max: 40 }, // scanned/typed code, unique per shop when set
        category: { type: 'text', max: 40 },
        active: { type: 'int' }, // 1 = shown in quick-sell, 0 = archived
      },
    },
    expenses: {
      appendOnly: false,
      columns: {
        amount: { type: 'int', required: true },
        category: { type: 'text', max: 40 },
        note: { type: 'text', max: 300 },
        at: { type: 'int', required: true },
        staff_id: { type: 'text', max: 64 },
        device_id: { type: 'text', max: 64 },
      },
    },
    staff: {
      appendOnly: false,
      columns: {
        name: { type: 'text', max: 80, required: true },
        role: { type: 'text', max: 10, required: true, enum: ['owner', 'manager', 'cashier'] },
        pin_hash: { type: 'text', max: 200, required: true },
        active: { type: 'int' },
      },
    },
    audit: {
      appendOnly: true,
      columns: {
        staff_id: { type: 'text', max: 64 },
        action: { type: 'text', max: 40, required: true },
        target_id: { type: 'text', max: 64 },
        detail: { type: 'text', max: 1000 },
        device_id: { type: 'text', max: 64 },
      },
    },
    sms: {
      appendOnly: false,
      columns: {
        customer_id: { type: 'text', max: 64 },
        phone: { type: 'text', max: 30, required: true },
        message: { type: 'text', max: 700, required: true },
        status: { type: 'text', max: 10, required: true, enum: ['queued', 'sent', 'failed', 'rejected'] },
        error: { type: 'text', max: 300 },
        sent_at: { type: 'int' },
        staff_id: { type: 'text', max: 64 },
      },
    },
    settings: {
      appendOnly: false,
      columns: {
        value: { type: 'json', max: 20000 },
      },
    },
  };

  const BASE_COLUMNS = ['id', 'created_at', 'updated_at', 'deleted'];
  const ID_RE = /^[A-Za-z0-9_.:-]{1,64}$/;

  function columnsOf(table) {
    return BASE_COLUMNS.concat(Object.keys(TABLES[table].columns));
  }

  /**
   * Validate and normalise a row coming from another machine.
   * Returns { ok: true, row } or { ok: false, error }.
   */
  function validateRow(table, input) {
    const def = TABLES[table];
    if (!def) return { ok: false, error: 'unknown table ' + table };
    if (!input || typeof input !== 'object') return { ok: false, error: 'row must be an object' };
    const row = {};
    if (typeof input.id !== 'string' || !ID_RE.test(input.id)) return { ok: false, error: 'bad id' };
    row.id = input.id;
    for (const k of ['created_at', 'updated_at']) {
      if (!Number.isSafeInteger(input[k]) || input[k] < 0) return { ok: false, error: 'bad ' + k };
      row[k] = input[k];
    }
    row.deleted = input.deleted ? 1 : 0;
    for (const [name, col] of Object.entries(def.columns)) {
      let v = input[name];
      if (v === undefined || v === null || v === '') {
        if (col.required && !row.deleted) return { ok: false, error: name + ' is required' };
        row[name] = col.type === 'text' ? '' : null;
        continue;
      }
      if (col.type === 'int') {
        if (!Number.isSafeInteger(v)) return { ok: false, error: name + ' must be an integer' };
      } else if (col.type === 'text') {
        if (typeof v !== 'string') return { ok: false, error: name + ' must be text' };
        if (v.length > col.max) return { ok: false, error: name + ' too long' };
        if (col.enum && !col.enum.includes(v)) return { ok: false, error: name + ' invalid value' };
      } else if (col.type === 'json') {
        const s = typeof v === 'string' ? v : JSON.stringify(v);
        if (s.length > col.max) return { ok: false, error: name + ' too large' };
        try { v = JSON.parse(s); } catch (e) { return { ok: false, error: name + ' invalid json' }; }
      }
      row[name] = v;
    }
    if (table === 'entries' && !row.deleted) {
      const err = validateEntry(row);
      if (err) return { ok: false, error: err };
    }
    if (table === 'customers' && row.descriptors != null) {
      const d = row.descriptors;
      if (!Array.isArray(d) || d.length > 12 || d.some((x) => !Array.isArray(x) || x.length !== 128 || x.some((n) => typeof n !== 'number' || !isFinite(n))))
        return { ok: false, error: 'descriptors invalid' };
    }
    return { ok: true, row };
  }

  const MAX = 100000000000;
  const isMoney = (n, neg) => Number.isSafeInteger(n) && Math.abs(n) <= MAX && (neg || n >= 0);

  function validateEntry(e) {
    switch (e.type) {
      case 'sale': {
        if (!Array.isArray(e.items) || !e.items.length || e.items.length > 200) return 'sale needs 1-200 items';
        let sum = 0;
        for (const it of e.items) {
          if (!it || typeof it.name !== 'string' || !it.name.trim() || it.name.length > 120) return 'item name invalid';
          if (typeof it.qty !== 'number' || !(it.qty > 0) || it.qty > 1000000) return 'item qty invalid';
          if (!isMoney(it.price)) return 'item price invalid';
          if (it.cost !== undefined && it.cost !== null && !isMoney(it.cost)) return 'item cost invalid';
          sum += Math.round(it.qty * it.price);
        }
        const discount = e.discount || 0;
        if (!isMoney(discount) || discount > sum) return 'discount invalid';
        const roundoff = e.roundoff || 0;
        if (!isMoney(roundoff, true) || Math.abs(roundoff) >= 100000) return 'roundoff invalid';
        if (!isMoney(e.total) || e.total !== sum - discount + roundoff) return 'sale total does not match items';
        if (!isMoney(e.paid) || e.paid > e.total) return 'paid invalid';
        return null;
      }
      case 'payment':
        return isMoney(e.amount) && e.amount > 0 ? null : 'payment amount invalid';
      case 'adjust':
        return isMoney(e.amount, true) && e.amount !== 0 ? null : 'adjust amount invalid';
      case 'return': {
        if (!isMoney(e.amount) || e.amount <= 0) return 'return amount invalid';
        const refunded = e.refunded || 0;
        if (!isMoney(refunded) || refunded > e.amount) return 'refund invalid';
        return null;
      }
      case 'void':
        return e.ref_id ? null : 'void needs ref_id';
      default:
        return 'unknown entry type';
    }
  }

  /** Effect of a single entry on the customer's due (paisa). */
  function dueDelta(e) {
    if (e.type === 'sale') return e.total - e.paid;
    if (e.type === 'payment') return -e.amount;
    if (e.type === 'adjust') return e.amount;
    if (e.type === 'return') return -((e.amount || 0) - (e.refunded || 0)); // goods returned reduce the due; cash refunded does not
    return 0;
  }

  /** Compute due and stats from a customer's entries, honouring voids. */
  function summarize(entries) {
    const voided = new Set(entries.filter((e) => e.type === 'void' && !e.deleted).map((e) => e.ref_id));
    let due = 0, billed = 0, collected = 0, returned = 0, refunded = 0;
    for (const e of entries) {
      if (e.deleted || e.type === 'void' || voided.has(e.id)) continue;
      due += dueDelta(e);
      if (e.type === 'sale') { billed += e.total; collected += e.paid; }
      if (e.type === 'payment') collected += e.amount;
      if (e.type === 'return') { returned += e.amount || 0; refunded += e.refunded || 0; }
    }
    return { due, billed, collected, returned, refunded, voided };
  }

  /** Deterministic tie-breaker for LWW when two edits share a timestamp. */
  function rowHash(row) {
    const s = JSON.stringify(row);
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
  }

  /** Should `incoming` replace `existing`? */
  function wins(table, incoming, existing) {
    if (!existing) return true;
    if (TABLES[table].appendOnly) return false; // never overwritten
    if (incoming.updated_at !== existing.updated_at) return incoming.updated_at > existing.updated_at;
    return rowHash(incoming) > rowHash(existing);
  }

  return { SCHEMA_VERSION, TABLES, BASE_COLUMNS, columnsOf, validateRow, validateEntry, dueDelta, summarize, wins, ID_RE };
});
