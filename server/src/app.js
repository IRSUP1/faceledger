'use strict';
const express = require('express');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const path = require('path');
const fs = require('fs');
const { SCHEMA_VERSION } = require('./shared/schema');
const shops = require('./shops');
const sync = require('./sync');
const { usedThisMonth } = require('./sms');
const { safeEqual } = require('./crypto');

const MIN_APP_SCHEMA = 1;

function createApp(ctx) {
  const { db, cfg } = ctx;
  const log = ctx.log || console;
  const app = express();
  app.set('trust proxy', cfg.trustProxy);
  app.disable('x-powered-by');
  app.use(helmet({
    contentSecurityPolicy: { directives: { defaultSrc: ["'self'"], scriptSrc: ["'self'"], styleSrc: ["'self'", "'unsafe-inline'"], imgSrc: ["'self'", 'data:'] } },
  }));

  const limiter = (windowMs, max) => rateLimit({ windowMs, max, standardHeaders: 'draft-7', legacyHeaders: false, message: { error: 'Too many requests, slow down', code: 'rate_limited' } });

  app.get('/healthz', (req, res) => {
    try { db.prepare('SELECT 1').get(); res.json({ ok: true, time: Date.now() }); } catch (e) { res.status(503).json({ ok: false }); }
  });

  // ---------- device API ----------
  const api = express.Router();
  api.use(express.json({ limit: '20mb' }));

  api.post('/activate', limiter(15 * 60e3, 20), (req, res, next) => {
    try {
      const out = shops.activate(ctx, req.body || {}, req.ip);
      log.info(`[activate] shop=${out.shop.code} device=${out.deviceId}`);
      res.json(out);
    } catch (e) { next(e); }
  });

  const deviceAuth = (req, res, next) => {
    const m = /^Bearer (.+)$/.exec(req.get('authorization') || '');
    const a = m && shops.authDevice(ctx, m[1], req.ip, req.get('x-app-version'));
    if (!a) return res.status(401).json({ error: 'Not authorised', code: 'bad_token' });
    if (a.revoked) return res.status(401).json({ error: 'This PC has been removed from the shop account', code: 'device_revoked' });
    req.device = a.device; req.shop = a.shop;
    next();
  };

  const appOnly = (req, res, next) => (req.device.kind === 'bridge' ? res.status(403).json({ error: 'Not allowed for camera bridges', code: 'forbidden' }) : next());

  api.post('/sync', limiter(60e3, 120), deviceAuth, appOnly, (req, res, next) => {
    try {
      const body = req.body || {};
      if (body.schema && body.schema < MIN_APP_SCHEMA) return res.status(426).json({ error: 'Please update the FaceLedger app', code: 'upgrade_required' });
      if (Array.isArray(body.changes) && body.changes.length > 1000) return res.status(413).json({ error: 'Too many changes in one request', code: 'too_many' });
      const pushed = sync.applyPush(ctx, req.shop.id, body.changes || []);
      if (pushed.rejected.length) log.warn(`[sync] shop=${req.shop.code} rejected ${pushed.rejected.length}: ${JSON.stringify(pushed.rejected.slice(0, 3))}`);
      const pulled = sync.pull(ctx, req.shop.id, Number(body.cursor) || 0);
      res.json({
        pushed, ...pulled,
        licence: shops.issueLicence(ctx, req.shop, req.device.id),
        serverTime: Date.now(),
        schema: SCHEMA_VERSION,
        sms: { used: usedThisMonth(db, req.shop.id), quota: req.shop.sms_quota },
      });
    } catch (e) { next(e); }
  });

  // ---- camera bridges ----
  api.post('/bridge/pair-code', limiter(10 * 60e3, 20), deviceAuth, appOnly, (req, res, next) => {
    try { res.json(shops.createPairCode(ctx, req.shop.id, req.device.id)); } catch (e) { next(e); }
  });
  api.post('/bridge/pair', limiter(15 * 60e3, 20), (req, res, next) => {
    try {
      const out = shops.pairBridge(ctx, req.body || {}, req.ip);
      log.info(`[bridge] paired shop=${out.shop.code} bridge=${out.deviceId}`);
      res.json(out);
    } catch (e) { next(e); }
  });
  api.get('/bridges', deviceAuth, appOnly, (req, res) => res.json(ctx.signaling ? ctx.signaling.bridgeList(req.shop.id) : []));
  api.post('/bridges/:id/remove', deviceAuth, appOnly, (req, res) => {
    const d = db.prepare("SELECT id FROM devices WHERE id = ? AND shop_id = ? AND kind = 'bridge'").get(req.params.id, req.shop.id);
    if (!d) return res.status(404).json({ error: 'Bridge not found' });
    db.prepare('UPDATE devices SET revoked = 1 WHERE id = ?').run(d.id);
    if (ctx.signaling) ctx.signaling.kick(d.id);
    res.json({ ok: true });
  });

  api.get('/licence', deviceAuth, appOnly, (req, res) => res.json({ licence: shops.issueLicence(ctx, req.shop, req.device.id), serverTime: Date.now() }));

  app.use('/api/v1', api);

  // ---------- admin API (for you, the service provider) ----------
  const admin = express.Router();
  admin.use(express.json({ limit: '1mb' }));
  admin.use(limiter(60e3, 120));
  admin.use((req, res, next) => {
    const m = /^Bearer (.+)$/.exec(req.get('authorization') || '');
    if (!cfg.adminToken || !m || !safeEqual(m[1], cfg.adminToken)) return res.status(401).json({ error: 'Admin token required', code: 'bad_admin' });
    next();
  });
  const audit = (req, action, shopId, detail) =>
    db.prepare('INSERT INTO admin_audit (action, shop_id, detail, ip, created_at) VALUES (?, ?, ?, ?, ?)').run(action, shopId || null, detail ? JSON.stringify(detail).slice(0, 2000) : null, req.ip, Date.now());

  admin.get('/shops', (req, res) => {
    const list = db.prepare(`SELECT s.*,
        (SELECT COUNT(*) FROM devices d WHERE d.shop_id = s.id AND d.revoked = 0) AS devices,
        (SELECT MAX(last_seen) FROM devices d WHERE d.shop_id = s.id) AS last_sync,
        (SELECT COUNT(*) FROM records r WHERE r.shop_id = s.id AND r.tbl = 'customers' AND r.deleted = 0) AS customers
      FROM shops s ORDER BY s.created_at DESC`).all();
    res.json(list.map((s) => ({ ...shops.publicShop(s), smsUsed: usedThisMonth(db, s.id) })));
  });
  admin.post('/shops', (req, res, next) => {
    try { const out = shops.createShop(ctx, req.body || {}); audit(req, 'create_shop', out.shop.id, { name: out.shop.name }); res.status(201).json(out); } catch (e) { next(e); }
  });
  admin.patch('/shops/:id', (req, res, next) => {
    try { const s = shops.updateShop(ctx, req.params.id, req.body || {}); audit(req, 'update_shop', req.params.id, req.body); res.json(s); } catch (e) { next(e); }
  });
  admin.post('/shops/:id/reset-key', (req, res, next) => {
    try { const key = shops.resetActivationKey(ctx, req.params.id); audit(req, 'reset_key', req.params.id); res.json({ activationKey: key }); } catch (e) { next(e); }
  });
  admin.get('/shops/:id/devices', (req, res) => {
    res.json(db.prepare('SELECT id, name, kind, app_version, created_at, last_seen, last_ip, revoked FROM devices WHERE shop_id = ? ORDER BY created_at').all(req.params.id));
  });
  admin.post('/devices/:id/revoke', (req, res) => {
    const d = db.prepare('SELECT shop_id FROM devices WHERE id = ?').get(req.params.id);
    if (!d) return res.status(404).json({ error: 'Device not found' });
    db.prepare('UPDATE devices SET revoked = 1 WHERE id = ?').run(req.params.id);
    if (ctx.signaling) ctx.signaling.kick(req.params.id);
    audit(req, 'revoke_device', d.shop_id, { device: req.params.id });
    res.json({ ok: true });
  });
  admin.get('/shops/:id/sms', (req, res) => {
    res.json(db.prepare('SELECT to_phone, parts, status, response, created_at FROM sms_log WHERE shop_id = ? ORDER BY id DESC LIMIT 200').all(req.params.id));
  });
  admin.post('/reminders/run', (req, res, next) => {
    try { const queued = require('./reminders').runReminders(ctx, req.body || {}); audit(req, 'run_reminders', null, { queued }); res.json({ queued }); } catch (e) { next(e); }
  });
  admin.get('/stats', (req, res) => {
    const now = Date.now();
    res.json({
      shops: db.prepare('SELECT COUNT(*) n FROM shops').get().n,
      activeShops: db.prepare('SELECT COUNT(*) n FROM shops WHERE suspended = 0 AND valid_until > ?').get(now).n,
      expiringSoon: db.prepare('SELECT COUNT(*) n FROM shops WHERE suspended = 0 AND valid_until BETWEEN ? AND ?').get(now, now + 7 * 86400e3).n,
      devicesOnline24h: db.prepare('SELECT COUNT(*) n FROM devices WHERE revoked = 0 AND last_seen > ?').get(now - 86400e3).n,
      smsQueued: db.prepare("SELECT COUNT(*) n FROM sms_queue WHERE status = 'queued'").get().n,
      smsProvider: cfg.sms.provider,
      publicKey: ctx.keys.licencePublicKey,
    });
  });
  admin.get('/audit', (req, res) => res.json(db.prepare('SELECT * FROM admin_audit ORDER BY id DESC LIMIT 300').all()));
  app.use('/api/admin', admin);

  // ---------- the installable web app (PWA) ----------
  if (cfg.webDir && fs.existsSync(path.join(cfg.webDir, 'index.html'))) {
    const appCsp = ["default-src 'self'", "script-src 'self' 'wasm-unsafe-eval'", "worker-src 'self' blob:", "connect-src 'self' wss: ws:", "img-src 'self' data: blob:",
      "media-src 'self' blob: mediastream:", "style-src 'self' 'unsafe-inline'", "manifest-src 'self'", "frame-src 'self' blob: data:", "object-src 'none'", "base-uri 'self'"].join('; ');
    app.use('/app', (req, res, next) => {
      res.setHeader('Content-Security-Policy', appCsp);
      res.setHeader('Permissions-Policy', 'camera=(self), microphone=()');
      if (/\/(index\.html|sw\.js|manifest\.webmanifest|version\.json)?$/.test(req.path)) res.setHeader('Cache-Control', 'no-cache');
      next();
    }, express.static(cfg.webDir, { index: 'index.html', setHeaders: (res, p) => { if (p.endsWith('.wasm')) res.setHeader('Content-Type', 'application/wasm'); } }));
    app.get('/app', (req, res) => res.redirect('/app/'));
  }

  // ---------- static: admin panel + desktop app updates ----------
  app.use('/admin', express.static(path.join(__dirname, '..', 'public'), { index: 'admin.html' }));
  const updatesDir = path.join(cfg.dataDir, 'updates');
  fs.mkdirSync(updatesDir, { recursive: true });
  app.use('/updates', express.static(updatesDir, { fallthrough: false }));
  app.get('/', (req, res) => res.redirect(cfg.webDir && fs.existsSync(path.join(cfg.webDir, 'index.html')) ? '/app/' : '/admin/'));

  // ---------- errors ----------
  app.use((req, res) => res.status(404).json({ error: 'Not found' }));
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err.type === 'entity.too.large') return res.status(413).json({ error: 'Request too large', code: 'too_large' });
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid JSON', code: 'bad_json' });
    const status = err.status || 500;
    if (status >= 500) log.error('[http] ' + req.method + ' ' + req.path, err);
    res.status(status).json({ error: status >= 500 ? 'Server error' : err.message, code: err.code || 'error' });
  });
  return app;
}

module.exports = { createApp };
