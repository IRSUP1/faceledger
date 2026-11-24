'use strict';
/*
 * Scheduled due-reminder SMS. Opt-in per shop (shops.reminders_enabled). Once a day the server
 * reconstructs each shop's customer dues from its synced records and queues a reminder SMS for
 * anyone over the threshold who has not been reminded within the cooldown. The existing SMS worker
 * then delivers them, and the delivery status syncs back to the shop like any other SMS.
 */
const { summarize } = require('./shared/schema');
const money = require('./shared/money');
const { decrypt } = require('./crypto');
const { getRecord, putRecord } = require('./sync');

const DEFAULT_BN = 'প্রিয় {name}, {shop} এ আপনার বকেয়া {due}। অনুগ্রহ করে পরিশোধ করুন। ধন্যবাদ।';
const DEFAULT_EN = 'Dear {name}, your due at {shop} is {due}. Please pay at your convenience. Thank you.';
const DAY = 86400000, TZ = 6 * 3600 * 1000; // Bangladesh offset

function fill(tpl, vars) { return String(tpl).replace(/\{(\w+)\}/g, (m, k) => (vars[k] != null ? vars[k] : m)); }
function ymdDhaka(now) { return new Date(now + TZ).toISOString().slice(0, 10); }

function listTable(ctx, shopId, tbl) {
  return ctx.db.prepare('SELECT data FROM records WHERE shop_id = ? AND tbl = ? AND deleted = 0').all(shopId, tbl)
    .map((r) => { try { return JSON.parse(decrypt(ctx.keys.dataKey, r.data)); } catch (e) { return null; } }).filter(Boolean);
}
function settingsOf(ctx, shopId) {
  const out = {};
  for (const r of listTable(ctx, shopId, 'settings')) out[r.id] = r.value || {};
  return out;
}

/** Queue reminders for all opted-in shops. Returns the number queued. Pure enough to unit-test. */
function runReminders(ctx, { now = Date.now(), minDue = 1, cooldownDays = 7 } = {}) {
  const shops = ctx.db.prepare('SELECT * FROM shops WHERE reminders_enabled = 1 AND suspended = 0 AND valid_until >= ?').all(now);
  let queued = 0;
  for (const shop of shops) {
    const entries = listTable(ctx, shop.id, 'entries');
    const byCust = new Map();
    for (const e of entries) { const a = byCust.get(e.customer_id) || []; a.push(e); byCust.set(e.customer_id, a); }
    const settings = settingsOf(ctx, shop.id);
    const sms = settings.sms || {};
    const shopName = (settings.shop || {}).name || 'our shop';
    const lang = sms.defaultLang === 'en' ? 'en' : 'bn';
    const tpl = lang === 'en' ? (sms.template_en || DEFAULT_EN) : (sms.template_bn || DEFAULT_BN);
    const ymd = ymdDhaka(now);
    for (const c of listTable(ctx, shop.id, 'customers')) {
      if (c.deleted || c.sms_opt_out || !c.phone) continue;
      const due = summarize(byCust.get(c.id) || []).due;
      if (due < minDue) continue;
      const last = ctx.db.prepare('SELECT MAX(at) at FROM reminder_log WHERE shop_id = ? AND customer_id = ?').get(shop.id, c.id);
      if (last && last.at && now - last.at < cooldownDays * DAY) continue;
      const recId = 'rem-' + c.id + '-' + ymd;
      if (getRecord(ctx, shop.id, 'sms', recId)) continue; // already queued today
      const message = fill(tpl, { name: c.name, shop: shopName, due: money.format(due, { lang, symbol: lang === 'bn' ? '৳' : 'Tk' }), phone: (settings.shop || {}).phone || '' });
      putRecord(ctx, shop.id, 'sms', { id: recId, customer_id: c.id, phone: c.phone, message, status: 'queued', created_at: now, updated_at: now, deleted: 0 });
      ctx.db.prepare("INSERT OR IGNORE INTO sms_queue (shop_id, record_id, status, attempts, next_at) VALUES (?, ?, 'queued', 0, ?)").run(shop.id, recId, now);
      ctx.db.prepare('INSERT INTO reminder_log (shop_id, customer_id, at) VALUES (?, ?, ?)').run(shop.id, c.id, now);
      queued++;
    }
  }
  return queued;
}

/** Fire runReminders once a day, at the configured Bangladesh hour. */
function startReminderScheduler(ctx, log = console) {
  const cfg = (ctx.cfg && ctx.cfg.reminders) || {};
  if (!cfg.enabled) { log.info && log.info('[reminders] disabled'); return { stop() {} }; }
  let lastRunDay = null;
  const tick = () => {
    const now = Date.now();
    const local = new Date(now + TZ);
    const day = local.toISOString().slice(0, 10);
    if (local.getUTCHours() === (cfg.hour != null ? cfg.hour : 10) && lastRunDay !== day) {
      lastRunDay = day;
      try { const n = runReminders(ctx, { now, minDue: cfg.minDue || 1, cooldownDays: cfg.cooldownDays || 7 }); if (n) log.info && log.info(`[reminders] queued ${n}`); }
      catch (e) { log.error && log.error('[reminders] error', e); }
    }
  };
  const timer = setInterval(tick, 60000);
  if (timer.unref) timer.unref();
  log.info && log.info('[reminders] scheduler started');
  return { stop() { clearInterval(timer); }, runNow: (opts) => runReminders(ctx, opts) };
}

module.exports = { runReminders, startReminderScheduler, fill, ymdDhaka };
