'use strict';
const crypto = require('node:crypto');
const fs = require('fs');
const path = require('path');

/** Load or create the server secrets kept in DATA_DIR (data key + Ed25519 licence keys). */
function loadKeys(cfg, log = console) {
  fs.mkdirSync(cfg.dataDir, { recursive: true });
  const keyFile = path.join(cfg.dataDir, 'secrets.json');
  let secrets = {};
  if (fs.existsSync(keyFile)) secrets = JSON.parse(fs.readFileSync(keyFile, 'utf8'));
  let changed = false;
  if (!secrets.dataKey && !cfg.dataKey) {
    secrets.dataKey = crypto.randomBytes(32).toString('hex');
    changed = true;
    log.warn('[keys] generated a new data encryption key in ' + keyFile + ' - back this file up, data cannot be read without it');
  }
  if (!secrets.licencePrivateKey) {
    const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
    secrets.licencePrivateKey = privateKey.export({ type: 'pkcs8', format: 'pem' });
    secrets.licencePublicKey = publicKey.export({ type: 'spki', format: 'pem' });
    changed = true;
    log.warn('[keys] generated a new licence signing key pair');
  }
  if (changed) {
    fs.writeFileSync(keyFile + '.tmp', JSON.stringify(secrets, null, 2), { mode: 0o600 });
    fs.renameSync(keyFile + '.tmp', keyFile);
  }
  const hex = cfg.dataKey || secrets.dataKey;
  if (!/^[0-9a-fA-F]{64}$/.test(hex)) throw new Error('DATA_KEY must be 64 hex characters');
  return { dataKey: Buffer.from(hex, 'hex'), licencePrivateKey: secrets.licencePrivateKey, licencePublicKey: secrets.licencePublicKey };
}

/** AES-256-GCM. Output layout: iv(12) | tag(16) | ciphertext */
function encrypt(key, plaintext) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([c.update(plaintext, 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), ct]);
}
function decrypt(key, blob) {
  const b = Buffer.from(blob);
  const d = crypto.createDecipheriv('aes-256-gcm', key, b.subarray(0, 12));
  d.setAuthTag(b.subarray(12, 28));
  return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8');
}

const randomToken = (bytes = 32) => crypto.randomBytes(bytes).toString('base64url');
const sha256 = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
function safeEqual(a, b) {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

/** Human-friendly codes without look-alike characters (no 0/O, 1/I/L). */
const ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
function humanCode(len) {
  const bytes = crypto.randomBytes(len);
  let s = '';
  for (let i = 0; i < len; i++) s += ALPHABET[bytes[i] % ALPHABET.length];
  return s;
}

module.exports = { loadKeys, encrypt, decrypt, randomToken, sha256, safeEqual, humanCode };
