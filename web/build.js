#!/usr/bin/env node
/*
 * Builds the installable web app into web/dist from the SAME screens and core
 * logic as the desktop app:
 *   desktop/src/renderer/*  -> screens (app.js, vision.js, i18n.js, receipt.js, styles.css)
 *   desktop/src/main/*      -> backend bundled into worker.js (business rules, sync, licences)
 *   desktop/src/shared/*    -> money / matching / phone helpers
 *
 *   node build.js [--server https://your-domain] [--public-key-file key.pem]
 * Without --server the app talks to whatever site it is served from (normal case).
 */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const esbuild = require('esbuild');

const ROOT = path.join(__dirname, '..');
const DESK = path.join(ROOT, 'desktop');
const OUT = path.join(__dirname, 'dist');
const arg = (n) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : null; };
const pkg = require('./package.json');

function copy(src, dst) { fs.mkdirSync(path.dirname(dst), { recursive: true }); fs.copyFileSync(src, dst); }
function copyDir(src, dst) { for (const f of fs.readdirSync(src)) { const s = path.join(src, f), d = path.join(dst, f); fs.statSync(s).isDirectory() ? copyDir(s, d) : copy(s, d); } }

async function main() {
  fs.rmSync(OUT, { recursive: true, force: true });
  fs.mkdirSync(OUT, { recursive: true });
  // face recognition library + models (from the desktop install if present, else from web/node_modules)
  const deskVendor = path.join(DESK, 'src', 'renderer', 'vendor');
  if (fs.existsSync(path.join(deskVendor, 'face-api.js'))) copyDir(deskVendor, path.join(OUT, 'vendor'));
  else {
    const fa = path.dirname(require.resolve('@vladmandic/face-api/package.json'));
    copy(path.join(fa, 'dist', 'face-api.js'), path.join(OUT, 'vendor', 'face-api.js'));
    for (const f of fs.readdirSync(path.join(fa, 'model'))) if (/^(tiny_face_detector|ssd_mobilenetv1|face_landmark_68|face_recognition)_model/.test(f)) copy(path.join(fa, 'model', f), path.join(OUT, 'vendor', 'models', f));
  }

  // 1. backend worker
  const shim = (p) => path.join(__dirname, 'src', 'shims', p);
  await esbuild.build({
    entryPoints: [path.join(__dirname, 'src', 'worker.js')],
    bundle: true, format: 'esm', platform: 'browser', target: ['chrome100', 'edge100', 'firefox115', 'safari16'],
    outfile: path.join(OUT, 'worker.js'), minify: true, sourcemap: false, legalComments: 'none',
    alias: { fs: shim('empty.js'), path: shim('empty.js'), 'node:sqlite': shim('empty.js'), 'node:crypto': shim('crypto.js'), crypto: shim('crypto.js') },
    inject: [shim('buffer-global.js')],
    logLevel: 'warning',
  });
  copy(require.resolve('@sqlite.org/sqlite-wasm/package.json').replace('package.json', 'dist/sqlite3.wasm'), path.join(OUT, 'sqlite3.wasm'));

  // 2. screens + helpers (same files as the desktop app)
  for (const f of ['app.js', 'vision.js', 'i18n.js', 'receipt.js', 'styles.css']) copy(path.join(DESK, 'src', 'renderer', f), path.join(OUT, f));
  for (const f of ['money.js', 'matcher.js', 'phone.js']) copy(path.join(DESK, 'src', 'shared', f), path.join(OUT, 'shared', f));
  await esbuild.build({ entryPoints: [path.join(__dirname, 'src', 'fl-web.js')], outfile: path.join(OUT, 'fl-web.js'), minify: true, target: ['chrome100'], logLevel: 'warning' });
  copyDir(path.join(__dirname, 'public'), OUT);

  // 3. config + index.html
  const cfg = { version: pkg.version };
  if (arg('--server')) cfg.serverUrl = arg('--server').replace(/\/+$/, '');
  if (arg('--public-key-file')) cfg.licencePublicKey = fs.readFileSync(arg('--public-key-file'), 'utf8');
  fs.writeFileSync(path.join(OUT, 'config.js'), 'window.FL_CONFIG = ' + JSON.stringify(cfg) + ';\n');
  let html = fs.readFileSync(path.join(DESK, 'src', 'renderer', 'index.html'), 'utf8');
  html = html.replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/, '<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">\n<meta name="theme-color" content="#1c1a17">\n<link rel="manifest" href="manifest.webmanifest">\n<link rel="icon" href="icon-192.png">\n<link rel="apple-touch-icon" href="icon-192.png">')
    .replace(/\.\.\/shared\//g, 'shared/')
    .replace('<script src="shared/money.js"></script>', '<script src="config.js"></script>\n<script src="fl-web.js"></script>\n<script src="shared/money.js"></script>');
  fs.writeFileSync(path.join(OUT, 'index.html'), html);

  // 4. offline cache list + version
  const files = [];
  (function walk(d, rel) { for (const f of fs.readdirSync(d)) { const p = path.join(d, f), r = rel ? rel + '/' + f : f; if (fs.statSync(p).isDirectory()) walk(p, r); else files.push(r); } })(OUT, '');
  const hash = crypto.createHash('sha256');
  for (const f of files.sort()) hash.update(f).update(fs.readFileSync(path.join(OUT, f)));
  const version = pkg.version + '-' + hash.digest('hex').slice(0, 10);
  const sw = fs.readFileSync(path.join(__dirname, 'src', 'sw.js'), 'utf8')
    .replace('__VERSION__', version)
    .replace('__FILES__', JSON.stringify(['./', ...files.filter((f) => f !== 'sw.js')]));
  fs.writeFileSync(path.join(OUT, 'sw.js'), sw);
  fs.writeFileSync(path.join(OUT, 'version.json'), JSON.stringify({ version, built: new Date().toISOString() }));
  const size = files.reduce((s, f) => s + fs.statSync(path.join(OUT, f)).size, 0);
  console.log(`web app built: ${files.length + 1} files, ${(size / 1048576).toFixed(1)} MB, version ${version}`);
}
main().catch((e) => { console.error(e); process.exit(1); });
