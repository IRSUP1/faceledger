'use strict';
const crypto = require('node:crypto');
const { sign } = require('./shared/licence');
const { tx } = require('./db');
const { randomToken, sha256, safeEqual, humanCode } = require('./crypto');

const DAY = 86400000;

function addMonths(ts, months) {
  const d = new Date(ts);
  d.setUTCMonth(d.getUTCMonth() + months);
  return d.getTime();
}

function newActivationKey() {
  const k = humanCode(16);
  return k.match(/.{4}/g).join('-');
}
const normKey = (k) => String(k || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

function createShop(ctx, { name, ownerName = '', phone = '', plan = 'standard', months = 1, days = 0, maxDevices = 2, smsQuota = 500, notes = '' }) {
  if (!name || String(name).trim().length < 2) throw httpError(400, 'Shop name is required');
  const now = Date.now();
  let code;
  for (let i = 0; i < 10; i++) {
    code = 'FL-' + humanCode(6);
    if (!ctx.db.prepare('SELECT 1 FROM shops WHERE code = ?').get(code)) break;
  }
  const activationKey = newActivationKey();
  const shop = {
    id: crypto.randomUUID(), code, name: String(name).trim().slice(0, 120), owner_name: String(ownerName).slice(0, 120), phone: String(phone).slice(0, 30),
    plan: String(plan).slice(0, 30), valid_until: addMonths(now, +months || 0) + (+days || 0) * DAY, suspended: 0,
    max_devices: clampInt(maxDevices, 1, 50), sms_quota: clampInt(smsQuota, 0, 1000000), activation_key_hash: sha256(normKey(activationKey)),
    notes: String(notes).slice(0, 1000), created_at: now, updated_at: now,
  };
  ctx.db.prepare(`INSERT INTO shops (id, code, name, owner_name, phone, plan, valid_until, suspended, max_devices, sms_quota, activation_key_hash, notes, created_at, updated_at)
    VALUES (:id, :code, :name, :owner_name, :phone, :plan, :valid_until, :suspended, :max_devices, :sms_quota, :activation_key_hash, :notes, :created_at, :updated_at)`).run(shop);
  return { shop: publicShop(shop), activationKey };
}

function updateShop(ctx, id, patch) {
  const shop = getShop(ctx, id);
  if (!shop) throw httpError(404, 'Shop not found');
  const upd = {};
  if (patch.name !== undefined) upd.name = String(patch.name).trim().slice(0, 120);
  if (patch.ownerName !== undefined) upd.owner_name = String(patch.ownerName).slice(0, 120);
  if (patch.phone !== undefined) upd.phone = String(patch.phone).slice(0, 30);
  if (patch.plan !== undefined) upd.plan = String(patch.plan).slice(0, 30);
  if (patch.notes !== undefined) upd.notes = String(patch.notes).slice(0, 1000);
  if (patch.maxDevices !== undefined) upd.max_devices = clampInt(patch.maxDevices, 1, 50);
  if (patch.smsQuota !== undefined) upd.sms_quota = clampInt(patch.smsQuota, 0, 1000000);
  if (patch.suspended !== undefined) upd.suspended = patch.suspended ? 1 : 0;
  if (patch.validUntil !== undefined) upd.valid_until = +patch.validUntil;
  if (patch.extendMonths) upd.valid_until = addMonths(Math.max(Date.now(), shop.valid_until), +patch.extendMonths);
  if (patch.extendDays) upd.valid_until = Math.max(Date.now(), upd.valid_until || shop.valid_until) + +patch.extendDays * DAY;
  if (!Object.keys(upd).length) return publicShop(shop);
  upd.updated_at = Date.now();
  const sets = Object.keys(upd).map((k) => `${k} = :${k}`).join(', ');
  ctx.db.prepare(`UPDATE shops SET ${sets} WHERE id = :id`).run({ ...upd, id });
  return publicShop(getShop(ctx, id));
}

function resetActivationKey(ctx, id) {
  const key = newActivationKey();
  const r = ctx.db.prepare('UPDATE shops SET activation_key_hash = ?, updated_at = ? WHERE id = ?').run(sha256(normKey(key)), Date.now(), id);
  if (!r.changes) throw httpError(404, 'Shop not found');
  return key;
}

const getShop = (ctx, id) => ctx.db.prepare('SELECT * FROM shops WHERE id = ?').get(id);

function publicShop(s) {
  if (!s) return null;
  const { activation_key_hash, ...rest } = s;
  return { ...rest };
}

function activate(ctx, { shopCode, activationKey, deviceName, appVersion }, ip) {
  const shop = ctx.db.prepare('SELECT * FROM shops WHERE code = ?').get(String(shopCode || '').trim().toUpperCase());
  if (!shop || !safeEqual(shop.activation_key_hash, sha256(normKey(activationKey)))) throw httpError(401, 'Shop code or activation key is wrong', 'bad_credentials');
  if (shop.suspended) throw httpError(403, 'This shop account is suspended. Contact your provider.', 'suspended');
  return tx(ctx.db, () => {
    const count = ctx.db.prepare('SELECT COUNT(*) n FROM devices WHERE shop_id = ? AND revoked = 0').get(shop.id).n;
    if (count >= shop.max_devices) throw httpError(403, `This shop already uses its ${shop.max_devices} allowed PC(s). Remove an old PC in the admin panel first.`, 'device_limit');
    const token = randomToken(32);
    const device = { id: crypto.randomUUID(), shop_id: shop.id, name: String(deviceName || 'Shop PC').slice(0, 80), token_hash: sha256(token), app_version: String(appVersion || '').slice(0, 20), created_at: Date.now(), last_seen: Date.now(), last_ip: ip || '' };
    ctx.db.prepare('INSERT INTO devices (id, shop_id, name, token_hash, app_version, created_at, last_seen, last_ip) VALUES (:id, :shop_id, :name, :token_hash, :app_version, :created_at, :last_seen, :last_ip)').run(device);
    return {
      deviceId: device.id, token,
      shop: { id: shop.id, code: shop.code, name: shop.name },
      licence: issueLicence(ctx, shop, device.id),
      publicKey: ctx.keys.licencePublicKey,
    };
  });
}

function authDevice(ctx, token, ip, appVersion) {
  if (!token) return null;
  const d = ctx.db.prepare('SELECT d.*, s.id AS sid FROM devices d JOIN shops s ON s.id = d.shop_id WHERE d.token_hash = ?').get(sha256(token));
  if (!d) return null;
  if (d.revoked) return { revoked: true };
  const now = Date.now();
  if (!d.last_seen || now - d.last_seen > 60000 || (appVersion && appVersion !== d.app_version)) {
    ctx.db.prepare('UPDATE devices SET last_seen = ?, last_ip = ?, app_version = COALESCE(?, app_version) WHERE id = ?').run(now, ip || '', appVersion || null, d.id);
  }
  return { device: d, shop: getShop(ctx, d.shop_id) };
}

function issueLicence(ctx, shop, deviceId) {
  return sign({
    v: 1, shopId: shop.id, shopCode: shop.code, shopName: shop.name, deviceId, plan: shop.plan,
    validUntil: shop.valid_until, suspended: !!shop.suspended, smsQuota: shop.sms_quota, issuedAt: Date.now(),
  }, ctx.keys.licencePrivateKey);
}

function clampInt(v, min, max) { const n = parseInt(v, 10); return isFinite(n) ? Math.min(max, Math.max(min, n)) : min; }
function httpError(status, message, code) { const e = new Error(message); e.status = status; e.code = code || 'error'; return e; }

module.exports = { createShop, updateShop, resetActivationKey, getShop, publicShop, activate, authDevice, issueLicence, httpError, addMonths };
