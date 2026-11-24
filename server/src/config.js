'use strict';
const path = require('path');

function load(env = process.env) {
  const dataDir = path.resolve(env.DATA_DIR || path.join(__dirname, '..', 'data'));
  const cfg = {
    port: parseInt(env.PORT || '8080', 10),
    host: env.HOST || '0.0.0.0',
    dataDir,
    webDir: path.resolve(env.WEB_DIR || path.join(__dirname, '..', '..', 'web', 'dist')),
    adminToken: env.ADMIN_TOKEN || '',
    dataKey: env.DATA_KEY || '', // 64 hex chars; generated into DATA_DIR if empty
    trustProxy: env.TRUST_PROXY ? env.TRUST_PROXY === 'true' || env.TRUST_PROXY : 'loopback',
    production: env.NODE_ENV === 'production',
    sms: {
      provider: env.SMS_PROVIDER || 'console', // console | http | disabled
      url: env.SMS_HTTP_URL || '',
      method: (env.SMS_HTTP_METHOD || 'GET').toUpperCase(),
      body: env.SMS_HTTP_BODY || '',
      contentType: env.SMS_HTTP_CONTENT_TYPE || 'application/x-www-form-urlencoded',
      headers: env.SMS_HTTP_HEADERS ? JSON.parse(env.SMS_HTTP_HEADERS) : {},
      successRegex: env.SMS_HTTP_SUCCESS_REGEX || '',
      timeoutMs: parseInt(env.SMS_HTTP_TIMEOUT_MS || '15000', 10),
      intervalMs: parseInt(env.SMS_WORKER_INTERVAL_MS || '5000', 10),
      perShopPerMinute: parseInt(env.SMS_PER_SHOP_PER_MINUTE || '30', 10),
    },
    licence: {
      graceDays: parseInt(env.LICENCE_GRACE_DAYS || '7', 10),
    },
    reminders: {
      enabled: env.REMINDERS_ENABLED === '1' || env.REMINDERS_ENABLED === 'true',
      hour: parseInt(env.REMINDERS_HOUR || '10', 10), // Bangladesh local hour to send
      minDue: parseInt(env.REMINDERS_MIN_DUE || '1', 10), // paisa
      cooldownDays: parseInt(env.REMINDERS_COOLDOWN_DAYS || '7', 10),
    },
  };
  if (cfg.production && (!cfg.adminToken || cfg.adminToken.length < 24)) {
    throw new Error('ADMIN_TOKEN must be set to a random string of at least 24 characters in production');
  }
  return cfg;
}

module.exports = { load };
