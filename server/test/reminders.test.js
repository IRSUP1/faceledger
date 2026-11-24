'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('node:crypto');
const config = require('../src/config');
const dbm = require('../src/db');
const { loadKeys } = require('../src/crypto');
const shops = require('../src/shops');
const { applyPush } = require('../src/sync');
const { runReminders } = require('../src/reminders');
const { processOnce, makeProvider } = require('../src/sms');

const quiet = { info() {}, warn() {}, error() {} };
const row = (o) => ({ id: crypto.randomUUID(), created_at: Date.now(), updated_at: Date.now(), deleted: 0, ...o });

function ctxFor() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fl-rem-'));
  const cfg = config.load({ DATA_DIR: dir, ADMIN_TOKEN: 'x'.repeat(30), SMS_PROVIDER: 'console' });
  return { cfg, keys: loadKeys(cfg, quiet), db: dbm.open(dir), log: quiet };
}

test('scheduled reminders: queue once per customer, respect cooldown, deliver', async () => {
  const ctx = ctxFor();
  const { shop } = shops.createShop(ctx, { name: 'Karim Store', ownerName: 'Karim', months: 1, smsQuota: 100 });

  // a customer who owes, and one who is clear / opted out / has no phone
  const owing = row({ name: 'Rahim', phone: '01711234567' });
  const clear = row({ name: 'Paid Up', phone: '01722222222' });
  const optedOut = row({ name: 'NoSms', phone: '01733333333', sms_opt_out: 1 });
  const noPhone = row({ name: 'Nameless' });
  const saleOwing = row({ customer_id: owing.id, type: 'sale', items: [{ name: 'Rice', qty: 2, price: 5000 }], total: 10000, paid: 4000 }); // due 6000
  const saleClear = row({ customer_id: clear.id, type: 'sale', items: [{ name: 'Oil', qty: 1, price: 3000 }], total: 3000, paid: 3000 });
  const saleOut = row({ customer_id: optedOut.id, type: 'sale', items: [{ name: 'X', qty: 1, price: 9000 }], total: 9000, paid: 0 });
  const res = applyPush(ctx, shop.id, [
    { t: 'customers', r: owing }, { t: 'customers', r: clear }, { t: 'customers', r: optedOut }, { t: 'customers', r: noPhone },
    { t: 'entries', r: saleOwing }, { t: 'entries', r: saleClear }, { t: 'entries', r: saleOut },
  ]);
  assert.equal(res.accepted, 7);

  // reminders are opt-in: off by default -> nothing queued
  assert.equal(runReminders(ctx, {}), 0);

  // turn them on for this shop
  ctx.db.prepare('UPDATE shops SET reminders_enabled = 1 WHERE id = ?').run(shop.id);
  const queued = runReminders(ctx, {});
  assert.equal(queued, 1); // only the owing, phone-having, opted-in customer

  const rec = require('../src/sync').getRecord(ctx, shop.id, 'sms', 'rem-' + owing.id + '-' + require('../src/reminders').ymdDhaka(Date.now()));
  assert.ok(rec, 'reminder sms record created');
  assert.equal(rec.phone, '01711234567');
  assert.match(rec.message, /Rahim/);
  assert.match(rec.message, /৬০|60/); // the ৳60 due appears (Bangla numerals by default)
  assert.equal(ctx.db.prepare("SELECT COUNT(*) n FROM sms_queue WHERE shop_id = ? AND status = 'queued'").get(shop.id).n, 1);

  // running again the same day does not double-send (dedup + cooldown)
  assert.equal(runReminders(ctx, {}), 0);

  // the normal SMS worker delivers it
  const sent = await processOnce(ctx, makeProvider(ctx.cfg, quiet));
  assert.equal(sent, 1);
  assert.equal(ctx.db.prepare("SELECT status FROM sms_log WHERE shop_id = ? ORDER BY id DESC LIMIT 1").get(shop.id).status, 'sent');

  // a later run, past the cooldown, reminds again
  ctx.db.prepare('UPDATE reminder_log SET at = ? WHERE shop_id = ?').run(Date.now() - 10 * 86400000, shop.id);
  const again = runReminders(ctx, { now: Date.now() + 10 * 86400000 });
  assert.equal(again, 1);
});
