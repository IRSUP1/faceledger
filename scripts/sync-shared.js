#!/usr/bin/env node
// Copies /shared into server/src/shared and desktop/src/shared so each package
// can be deployed on its own. Run after editing anything in /shared:  node scripts/sync-shared.js
'use strict';
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const src = path.join(root, 'shared');
for (const dest of ['server/src/shared', 'desktop/src/shared']) {
  const d = path.join(root, dest);
  fs.mkdirSync(d, { recursive: true });
  for (const f of fs.readdirSync(src)) {
    const banner = '// GENERATED from /shared/' + f + ' by scripts/sync-shared.js - edit the original.\n';
    fs.writeFileSync(path.join(d, f), banner + fs.readFileSync(path.join(src, f), 'utf8'));
  }
  console.log('shared ->', dest);
}
// The camera bridge reuses the desktop app's camera reader and bridge code.
const bdir = path.join(root, 'bridge', 'src');
fs.mkdirSync(bdir, { recursive: true });
for (const f of ['rtsp.js', 'bridge.js', 'lanscan.js']) {
  fs.writeFileSync(path.join(bdir, f), '// GENERATED from desktop/src/main/' + f + ' by scripts/sync-shared.js - edit the original.\n' + fs.readFileSync(path.join(root, 'desktop', 'src', 'main', f), 'utf8'));
}
console.log('bridge code -> bridge/src');
