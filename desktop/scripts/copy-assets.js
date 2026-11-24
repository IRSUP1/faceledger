#!/usr/bin/env node
// Copies the face recognition library and its models into the app so it works
// fully offline (nothing is loaded from the internet at runtime).
'use strict';
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const pkg = path.join(root, 'node_modules', '@vladmandic', 'face-api');
const dest = path.join(root, 'src', 'renderer', 'vendor');
if (!fs.existsSync(pkg)) { console.warn('[assets] @vladmandic/face-api not installed - skipping'); process.exit(0); }
fs.mkdirSync(path.join(dest, 'models'), { recursive: true });
fs.copyFileSync(path.join(pkg, 'dist', 'face-api.js'), path.join(dest, 'face-api.js'));
const want = /^(tiny_face_detector|ssd_mobilenetv1|face_landmark_68|face_recognition)_model/;
for (const f of fs.readdirSync(path.join(pkg, 'model'))) if (want.test(f)) fs.copyFileSync(path.join(pkg, 'model', f), path.join(dest, 'models', f));
console.log('[assets] face-api + models copied to', path.relative(root, dest));
