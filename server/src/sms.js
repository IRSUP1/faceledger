'use strict';
/*
 * SMS delivery worker. Desktop apps create "sms" rows with status=queued; they
 * sync here, get sent through the configured gateway, and the final status
 * (sent / failed / rejected) syncs back to every PC in the shop.
 *
 * The "http" provider works with most Bangladeshi SMS gateways (BulkSMSBD,
 * SSL Wireless, Alpha SMS, Elitbuzz, …) - you only configure the URL template.
 */
const { normalizeBD, smsParts } = require('./shared/phone');
const { getRecord, serverUpdate } = require('./sync');

const BACKOFF_MS = [60e3, 5 * 60e3, 15 * 60e3, 60 * 60e3];
const MAX_ATTEMPTS = BACKOFF_MS.length + 1;

/** Start of the current month in Bangladesh time (UTC+6), as a UTC timestamp. */
function monthStartDhaka(now = Date.now()) {
  const off = 6 * 3600e3;
  const d = new Date(now + off);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) - off;
}

function usedThisMonth(db, shopId, now = Date.now()) {
  return db.prepare("SELECT COALESCE(SUM(parts), 0) n FROM sms_log WHERE shop_id = ? AND status = 'sent' AND created_at >= ?").get(shopId, monthStartDhaka(now)).n;
}

function makeProvider(cfg, log = console) {
  const s = cfg.sms;
  if (s.provider === 'disabled') return { name: 'disabled', send: async () => ({ ok: false, retry: false, response: 'SMS sending is disabled on this server' }) };
  if (s.provider === 'console') {
    return { name: 'console', send: async (to, text) => { log.info(`[sms:console] to=${to} text=${JSON.stringify(text)}`); return { ok: true, response: 'logged' }; } };
  }
  if (s.provider === 'http') {
    if (!s.url) throw new Error('SMS_HTTP_URL is required for SMS_PROVIDER=http');
    const okRe = s.successRegex ? new RegExp(s.successRegex, 'i') : null;
    return {
      name: 'http',
      async send(to, text) {
        const isJson = /json/i.test(s.contentType);
        const enc = (v) => encodeURIComponent(v);
        const bodyEnc = (v) => (isJson ? JSON.stringify(v).slice(1, -1) : encodeURIComponent(v));
        const url = s.url.replace(/\{to\}/g, enc(to)).replace(/\{message\}/g, enc(text));
        const init = { method: s.method, headers: { ...s.headers }, signal: AbortSignal.timeout(s.timeoutMs) };
        if (s.method !== 'GET' && s.body) {
          init.body = s.body.replace(/\{to\}/g, bodyEnc(to)).replace(/\{message\}/g, bodyEnc(text));
          init.headers['content-type'] = s.contentType;
        }
        let res, body = '';
        try {
          res = await fetch(url, init);
          body = (await res.text()).slice(0, 500);
        } catch (e) {
          return { ok: false, retry: true, response: 'network: ' + e.message };
        }
        if (res.status >= 500 || res.status === 429) return { ok: false, retry: true, response: `HTTP ${res.status} ${body}` };
        if (res.status >= 400) return { ok: false, retry: false, response: `HTTP ${res.status} ${body}` };
        if (okRe && !okRe.test(body)) return { ok: false, retry: false, response: body };
        return { ok: true, response: body };
      },
    };
  }
  throw new Error('Unknown SMS_PROVIDER ' + s.provider);
}

async function processOnce(ctx, provider, now = Date.now()) {
  const { db, cfg } = ctx;
  const jobs = db.prepare("SELECT * FROM sms_queue WHERE status = 'queued' AND next_at <= ? ORDER BY next_at LIMIT 50").all(now);
  const perShop = new Map();
  let processed = 0;
  for (const job of jobs) {
    const finish = (status, error, extra = {}) => {
      db.prepare('UPDATE sms_queue SET status = ? WHERE shop_id = ? AND record_id = ?').run(status === 'queued' ? 'queued' : 'done', job.shop_id, job.record_id);
      if (status !== 'queued') serverUpdate(ctx, job.shop_id, 'sms', job.record_id, { status, error: (error || '').slice(0, 300), ...extra });
    };
    const rec = getRecord(ctx, job.shop_id, 'sms', job.record_id);
    if (!rec || rec.deleted) { finish('rejected', 'deleted'); continue; }
    const shop = db.prepare('SELECT * FROM shops WHERE id = ?').get(job.shop_id);
    if (!shop || shop.suspended || shop.valid_until < now) { finish('rejected', 'Subscription is not active'); continue; }
    const to = normalizeBD(rec.phone);
    if (!to) { finish('rejected', 'Invalid mobile number'); continue; }
    const { parts } = smsParts(rec.message);
    if (usedThisMonth(db, shop.id, now) + parts > shop.sms_quota) { finish('rejected', 'Monthly SMS limit reached'); continue; }
    const n = (perShop.get(shop.id) || 0) + 1;
    perShop.set(shop.id, n);
    if (n > cfg.sms.perShopPerMinute) { db.prepare('UPDATE sms_queue SET next_at = ? WHERE shop_id = ? AND record_id = ?').run(now + 60e3, job.shop_id, job.record_id); continue; }

    let r;
    try { r = await provider.send(to, rec.message); } catch (e) { r = { ok: false, retry: true, response: e.message }; }
    db.prepare('INSERT INTO sms_log (shop_id, record_id, to_phone, parts, status, response, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(shop.id, rec.id, to, parts, r.ok ? 'sent' : 'error', String(r.response || '').slice(0, 500), Date.now());
    processed++;
    if (r.ok) { finish('sent', '', { sent_at: Date.now() }); continue; }
    const attempts = job.attempts + 1;
    if (r.retry && attempts < MAX_ATTEMPTS) {
      db.prepare('UPDATE sms_queue SET attempts = ?, next_at = ? WHERE shop_id = ? AND record_id = ?').run(attempts, now + BACKOFF_MS[attempts - 1], job.shop_id, job.record_id);
    } else {
      finish('failed', String(r.response || 'failed'));
    }
  }
  return processed;
}

function startWorker(ctx, log = console) {
  const provider = makeProvider(ctx.cfg, log);
  let running = false, stopped = false;
  const tick = async () => {
    if (running || stopped) return;
    running = true;
    try { await processOnce(ctx, provider); } catch (e) { log.error('[sms] worker error', e); }
    running = false;
  };
  const timer = setInterval(tick, ctx.cfg.sms.intervalMs);
  timer.unref();
  log.info(`[sms] worker started (provider=${provider.name})`);
  return { stop: () => { stopped = true; clearInterval(timer); }, tick };
}

module.exports = { makeProvider, processOnce, startWorker, usedThisMonth, monthStartDhaka };
