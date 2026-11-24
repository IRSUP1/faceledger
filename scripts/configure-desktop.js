#!/usr/bin/env node
/*
 * Points the desktop app at your server before you build the installer.
 *
 *   node scripts/configure-desktop.js https://faceledger.example.com
 *
 * Fetches nothing secret: it asks your server's admin API for the licence
 * PUBLIC key (needs ADMIN_TOKEN in the environment) and writes desktop/config.json.
 */
'use strict';
const fs = require('fs');
const path = require('path');

async function main() {
  const url = (process.argv[2] || '').replace(/\/+$/, '');
  if (!/^https?:\/\//.test(url)) { console.error('usage: ADMIN_TOKEN=... node scripts/configure-desktop.js https://your-server'); process.exit(2); }
  const token = process.env.ADMIN_TOKEN;
  if (!token) { console.error('Set ADMIN_TOKEN in the environment'); process.exit(2); }
  const res = await fetch(url + '/api/admin/stats', { headers: { authorization: 'Bearer ' + token } });
  if (!res.ok) { console.error('Server answered', res.status, await res.text()); process.exit(1); }
  const { publicKey } = await res.json();
  const file = path.join(__dirname, '..', 'desktop', 'config.json');
  const cfg = { serverUrl: url, licencePublicKey: publicKey, updateUrl: url + '/updates' };
  fs.writeFileSync(file, JSON.stringify(cfg, null, 2) + '\n');
  const pkgFile = path.join(__dirname, '..', 'desktop', 'package.json');
  const pkg = JSON.parse(fs.readFileSync(pkgFile, 'utf8'));
  pkg.build.publish = [{ provider: 'generic', url: url + '/updates' }];
  fs.writeFileSync(pkgFile, JSON.stringify(pkg, null, 2) + '\n');
  console.log('desktop/config.json and package.json updated for', url);
}
main().catch((e) => { console.error(e); process.exit(1); });
