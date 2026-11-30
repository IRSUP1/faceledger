/*
 * Prepare mobile/www for the APK.
 *
 * The Android app wraps the OFFLINE edition (single self-contained .htm: screens, rules, SQLite
 * engine and face models, persisted in IndexedDB) — the same build shops run today, which carries
 * the 30-day key model, feature tiers and at-rest encryption. We build that template and personalise
 * it with the seller's public key, exactly as the Key Generator does, then drop it in as index.html.
 *
 * Environment:
 *   FL_SELLER_PUBKEY  base64 ed25519 public key from your Key Generator vault (REQUIRED for a
 *                     production build — it is what verifies the keys you sell). Omit for a demo
 *                     build that runs on the trial only.
 *   FL_SELLER_NAME / FL_SELLER_PHONE   shown to shops as who to contact for a new key.
 *   FL_TRIAL_DAYS     free trial length before a key is required (default 30).
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const ROOT = path.join(__dirname, '..', '..');
const nacl = require(path.join(ROOT, 'offline', 'node_modules', 'tweetnacl'));

const TEMPLATE = path.join(ROOT, 'offline', 'dist', 'FaceLedger-template.htm');
const WWW = path.join(__dirname, '..', 'www');

// 1. build the offline template
console.log('building the offline template…');
execFileSync(process.execPath, [path.join(ROOT, 'offline', 'build.js')], { stdio: 'inherit' });

// 2. personalise it (same transform the Key Generator applies)
const guardSrc = fs.readFileSync(path.join(ROOT, 'offline', 'src', 'guard.js'), 'utf8');
const SLOT = /const SLOT = '([^']+)'/.exec(guardSrc)[1];
const MASK = JSON.parse(/const MASK = (\[[^\]]+\])/.exec(guardSrc)[1].replace(/0x([0-9a-f]+)/gi, (m, h) => String(parseInt(h, 16))));

const trialDays = Math.max(0, parseInt(process.env.FL_TRIAL_DAYS || '30', 10));
const name = process.env.FL_SELLER_NAME || 'FaceLedger';
const phone = process.env.FL_SELLER_PHONE || '';
let publicKey, mode;
if (process.env.FL_SELLER_PUBKEY) {
  publicKey = Buffer.from(process.env.FL_SELLER_PUBKEY, 'base64');
  if (publicKey.length !== 32) throw new Error('FL_SELLER_PUBKEY must be a base64-encoded 32-byte ed25519 public key');
  mode = 'production (seller public key embedded)';
} else {
  publicKey = Buffer.from(nacl.sign.keyPair().publicKey);
  mode = 'DEMO (ephemeral key — trial only; set FL_SELLER_PUBKEY for a build that accepts your keys)';
}

const html = fs.readFileSync(TEMPLATE, 'utf8');
const seller = JSON.stringify({ publicKey: publicKey.toString('base64'), name, phone, trialDays });
const slot = Array.from(publicKey, (b, i) => (b ^ MASK[i]).toString(16).padStart(2, '0')).join('') + Math.min(255, trialDays).toString(16).padStart(2, '0');
let out = html.replace('window.FL_SELLER = null; /*__FL_SELLER__*/', () => `window.FL_SELLER = ${seller}; /*__FL_SELLER__*/`).replace(SLOT, () => slot);
if (out === html || out.includes(SLOT)) throw new Error('personalise: markers not found in template');

// anonymous, de-identified usage stats sent to the developer's Google Apps Script endpoint.
// No endpoint -> the app never sends anything. The URL + token are not secret-grade (they sit in the
// app), so the token only keeps random posts out; the endpoint must only ever accept de-identified data.
const statsUrl = process.env.FL_STATS_URL || '';
if (statsUrl && !/^https:\/\/script\.google(usercontent)?\.com\//.test(statsUrl)) throw new Error('FL_STATS_URL must be a https://script.google.com/... Apps Script web-app URL');
const stats = statsUrl ? JSON.stringify({ url: statsUrl, token: process.env.FL_STATS_TOKEN || '' }) : 'null';
out = out.replace('window.FL_STATS = null; /*__FL_STATS__*/', () => `window.FL_STATS = ${stats}; /*__FL_STATS__*/`);

// show the build number in the app (Settings > About), e.g. "1.2.0 · b018", to match the APK file name
let page = out;
if (process.env.FL_BUILD) {
  const b = 'b' + String(parseInt(process.env.FL_BUILD, 10)).padStart(3, '0');
  page = out.replace(/window\.FL_VERSION = "([^"]+)";/, (m, v) => `window.FL_VERSION = "${v} · ${b}";`);
}

fs.rmSync(WWW, { recursive: true, force: true });
fs.mkdirSync(WWW, { recursive: true });
fs.writeFileSync(path.join(WWW, 'index.html'), page);
// the fonts (also embedded in the page) and their licence texts
fs.cpSync(path.join(ROOT, 'offline', 'fonts'), path.join(WWW, 'fonts'), { recursive: true });
console.log(`www/index.html ready — ${mode}; trial ${trialDays} days; contact "${name} ${phone}"; stats ${statsUrl ? 'ON' : 'off'}.`);
