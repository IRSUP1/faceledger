#!/usr/bin/env node
/*
 * Builds the offline edition:
 *   dist/FaceLedger-template.htm      ONE file: screens + rules + database engine + face models.
 *                                      Not usable by shops until the seller personalises it in the Key Generator.
 *   dist/FaceLedger-KeyGenerator.htm  The seller's private tool: creates seller keys, personalises
 *                                      the shop app, issues 30-day keys, keeps a register of shops.
 *
 *   node build.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const esbuild = require('esbuild');

const ROOT = path.join(__dirname, '..');
const DESK = path.join(ROOT, 'desktop', 'src');
const OUT = path.join(__dirname, 'dist');
const NM = path.join(__dirname, 'node_modules');
const pkg = require('./package.json');
const read = (p) => fs.readFileSync(p, 'utf8');
const JavaScriptObfuscator = require('javascript-obfuscator');
// The hidden copy of the seller key is written into this string by the Key Generator, so it must stay findable.
const SLOT = /const SLOT = '([^']+)'/.exec(fs.readFileSync(path.join(__dirname, 'src', 'guard.js'), 'utf8'))[1];

/** Scramble the engine (rules, licence and the hidden check) so it is hard to read or patch. */
function scramble(code) {
  return JavaScriptObfuscator.obfuscate(code, {
    compact: true,
    selfDefending: true, // stops working if someone reformats the code to study it
    stringArray: true, stringArrayEncoding: ['base64'], stringArrayThreshold: 1, stringArrayRotate: true, stringArrayShuffle: true,
    identifierNamesGenerator: 'hexadecimal', renameGlobals: false,
    controlFlowFlattening: false, deadCodeInjection: false, debugProtection: false, // keep it fast and CSP-safe (no eval)
    reservedStrings: ['^' + SLOT + '$'], target: 'browser', seed: 0,
  }).getObfuscatedCode();
}
async function minify(code) { return (await esbuild.transform(code, { minify: true, target: 'chrome100', legalComments: 'none' })).code; }
const b64 = (p) => fs.readFileSync(p).toString('base64');
// The official WhatsApp logo for the "WhatsApp" button. The file must be the unmodified one from WhatsApp's
// brand resources (meta.com/brand/resources/whatsapp), saved as offline/assets/whatsapp-logo.svg or .png.
// When it is not there the button shows the word only: the app never draws its own version of the logo.
function waLogoData() {
  for (const [f, mime] of [['whatsapp-logo.svg', 'image/svg+xml'], ['whatsapp-logo.png', 'image/png']]) {
    const p = path.join(__dirname, 'assets', f);
    if (fs.existsSync(p)) return `data:${mime};base64,${b64(p)}`;
  }
  return '';
}
// Inline <script> blocks must never contain "</script" or "<!--"
const safeJs = (js) => js.replace(/<\/script/gi, '<\\/script').replace(/<!--/g, '<\\!--');
const script = (js) => `<script>\n${safeJs(js)}\n</script>`;

async function bundle(entry, globalName) {
  const shim = (p) => path.join(ROOT, 'web', 'src', 'shims', p);
  const r = await esbuild.build({
    entryPoints: [entry], bundle: true, write: false, format: 'iife', globalName, platform: 'browser',
    target: ['chrome100', 'edge100'], minify: true, legalComments: 'none', logLevel: 'warning', nodePaths: [NM],
    alias: { fs: shim('empty.js'), 'node:fs': shim('empty.js'), path: shim('empty.js'), 'node:path': shim('empty.js'), 'node:sqlite': shim('empty.js'), 'node:crypto': shim('crypto.js'), crypto: shim('crypto.js') },
    inject: [shim('buffer-global.js')],
  });
  return r.outputFiles[0].text;
}

async function main() {
  fs.mkdirSync(OUT, { recursive: true });

  // ---------- shop app (single file) ----------
  const fa = path.join(NM, '@vladmandic', 'face-api');
  const models = {};
  for (const name of ['tiny_face_detector', 'face_landmark_68', 'face_recognition']) {
    models[name] = { manifest: JSON.parse(read(path.join(fa, 'model', `${name}_model-weights_manifest.json`))), bin: b64(path.join(fa, 'model', `${name}_model.bin`)) };
  }
  const engine = scramble(await bundle(path.join(__dirname, 'src', 'main.js')));
  if (engine.split(SLOT).length !== 2) throw new Error('hidden key slot lost during scrambling');
  // Fonts travel inside the file (the app is offline): Inter for Latin text, Noto Sans Bengali for Bangla.
  // Inter is listed first in font-family; Bangla letters (and the ৳ sign) fall through to Noto.
  const FONTS = path.join(__dirname, 'fonts');
  const face = (family, file, weight, range) => `@font-face{font-family:'${family}';font-style:normal;font-weight:${weight};font-display:swap;src:url(data:font/woff2;base64,${b64(path.join(FONTS, file))}) format('woff2');unicode-range:${range}}`;
  const fontCss = [400, 500, 600, 700].map((w) => [
    face('Inter', `inter-latin-${w}-normal.woff2`, w, 'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD'),
    face('Noto Sans Bengali', `noto-sans-bengali-bengali-${w}-normal.woff2`, w, 'U+0951-0952,U+0964-0965,U+0980-09FE,U+1CD0,U+1CD2,U+1CD5-1CD6,U+1CD8,U+1CE1,U+1CEA,U+1CED,U+1CF2,U+1CF5-1CF7,U+200C-200D,U+20B9,U+25CC,U+A8F1'),
  ].join('\n')).join('\n');
  const css = fontCss + '\n' + read(path.join(DESK, 'renderer', 'styles.css'));
  const csp = "default-src 'none'; script-src 'unsafe-inline' 'wasm-unsafe-eval'; style-src 'unsafe-inline'; img-src data: blob:; font-src 'self' data:; media-src blob: mediastream:; connect-src 'self' data: blob: http://127.0.0.1:47321 https://api.github.com https://script.google.com https://script.googleusercontent.com; frame-src 'self' data: blob: about:; worker-src blob:; base-uri 'none'";
  const app = [
    '<!DOCTYPE html>',
    '<html lang="bn">',
    '<head>',
    '<meta charset="utf-8">',
    `<meta http-equiv="Content-Security-Policy" content="${csp}">`,
    '<meta name="viewport" content="width=device-width,initial-scale=1">',
    '<title>FaceLedger</title>',
    `<style>\n${css}\n</style>`,
    '</head>',
    '<body>',
    '<div id="root"><div class="center"><div class="card"><div class="brand-big">Face<span>Ledger</span></div><p>Loading… / লোড হচ্ছে…</p></div></div></div>',
    '<div id="toasts"></div>',
    '<dialog id="dlg"><form id="dlgForm" method="dialog"></form></dialog>',
    '<datalist id="productList"></datalist>',
    // the seller's Key Generator replaces the next line with the seller's public key, name and phone
    `<script>window.FL_VERSION = ${JSON.stringify(pkg.version)};\nwindow.FL_SELLER = null; /*__FL_SELLER__*/\nwindow.FL_STATS = null; /*__FL_STATS__*/</script>`,
    script(`window.FL_SQL_WASM = "${b64(path.join(NM, 'sql.js', 'dist', 'sql-wasm.wasm'))}";`),
    script(`window.FL_EMBEDDED_MODELS = ${JSON.stringify(models)};`),
    // CPU face engine for the Android app: unlike the GPU engine it keeps working with the app in the
    // background / screen off (Android's web view only runs GPU work while it is on screen)
    script(`window.FL_TF_WASM = ${JSON.stringify({ plain: b64(path.join(NM, '@tensorflow', 'tfjs-backend-wasm', 'dist', 'tfjs-backend-wasm.wasm')), simd: b64(path.join(NM, '@tensorflow', 'tfjs-backend-wasm', 'dist', 'tfjs-backend-wasm-simd.wasm')) })};`),
    // id: the Android app also starts this library in a background worker (smooth video while recognising)
    script(read(path.join(fa, 'dist', 'face-api.js'))).replace('<script>', '<script id="fl-faceapi">'),
    // barcode reading on the camera picture, for phones without Google's scanner (works offline)
    script(read(path.join(NM, '@zxing', 'library', 'umd', 'index.min.js'))),
    ...(await Promise.all(['money.js', 'matcher.js', 'phone.js'].map(async (f) => script(await minify(read(path.join(DESK, 'shared', f))))))),
    script(engine),
    ...(await Promise.all(['i18n.js', 'vision.js', 'receipt.js', 'app.js'].map(async (f) => script(await minify(read(path.join(DESK, 'renderer', f)).replace('__WA_LOGO_DATA__', waLogoData())))))),
    '</body>',
    '</html>',
  ].join('\n');
  if (!app.includes('window.FL_SELLER = null; /*__FL_SELLER__*/')) throw new Error('placeholder missing');
  fs.writeFileSync(path.join(OUT, 'FaceLedger-template.htm'), app);

  // ---------- seller's key generator ----------
  let kg = read(path.join(__dirname, 'keygen', 'keygen.html'));
  const libs = [read(path.join(NM, 'tweetnacl', 'nacl-fast.min.js')), read(path.join(DESK, 'shared', 'offline-key.js')), read(path.join(DESK, 'shared', 'phone.js')), read(path.join(__dirname, 'keygen', 'keygen.js'))];
  kg = kg.replace('<!--SCRIPTS-->', () => libs.map(script).join('\n')).replace('__VERSION__', pkg.version);
  fs.writeFileSync(path.join(OUT, 'FaceLedger-KeyGenerator.htm'), kg);

  const mb = (f) => (fs.statSync(path.join(OUT, f)).size / 1048576).toFixed(1) + ' MB';
  console.log(`built dist/FaceLedger-template.htm (${mb('FaceLedger-template.htm')}) and dist/FaceLedger-KeyGenerator.htm (${mb('FaceLedger-KeyGenerator.htm')})`);
}
main().catch((e) => { console.error(e); process.exit(1); });
