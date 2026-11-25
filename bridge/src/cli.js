#!/usr/bin/env node
/*
 * FaceLedger Camera Bridge - command line program.
 *
 * First run:   faceledger-bridge                 (asks for the server address and the 8-digit pairing code)
 *              faceledger-bridge --server https://your-domain --pair 12345678 --name "Back office PC"
 * After that:  faceledger-bridge                 (runs, reconnects on its own)
 * Options:     --config <file>   --install-startup (Windows: start with the PC)   --unpair   --status
 *
 * Not paired with a server? It runs as the FaceLedger Camera Helper: it lets the OFFLINE app
 * (FaceLedger.htm) on this PC use Wi-Fi/IP cameras. Force that with --local; add --no-local
 * to a paired bridge to skip the helper.
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const readline = require('readline');
const { CameraBridge } = require('./bridge');
const { startLocalHelper } = require('./local');

const VERSION = require('../package.json').version;
const argv = process.argv.slice(2);
const arg = (n) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : null; };
const flag = (n) => argv.includes(n);

const configDir = process.platform === 'win32'
  ? path.join(process.env.APPDATA || os.homedir(), 'FaceLedgerBridge')
  : path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'faceledger-bridge');
const configFile = path.resolve(arg('--config') || path.join(configDir, 'config.json'));
const logFile = path.join(path.dirname(configFile), 'bridge.log');

function readJson(f) { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return null; } }
function save(cfg) {
  fs.mkdirSync(path.dirname(configFile), { recursive: true });
  fs.writeFileSync(configFile + '.tmp', JSON.stringify(cfg, null, 2), { mode: 0o600 });
  fs.renameSync(configFile + '.tmp', configFile);
}

// log to console and a small rotating file
function makeLog() {
  fs.mkdirSync(path.dirname(logFile), { recursive: true });
  try { if (fs.statSync(logFile).size > 2 * 1024 * 1024) fs.renameSync(logFile, logFile + '.old'); } catch (e) {}
  const out = (lvl) => (...a) => {
    const line = `${new Date().toISOString()} ${lvl} ${a.map((x) => (x instanceof Error ? x.message : typeof x === 'string' ? x : JSON.stringify(x))).join(' ')}`;
    (lvl === 'ERROR' ? console.error : console.log)(line);
    try { fs.appendFileSync(logFile, line + '\n'); } catch (e) {}
  };
  return { info: out('INFO'), warn: out('WARN'), error: out('ERROR') };
}

function findFfmpeg() {
  const exe = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg';
  const besideExe = path.join(path.dirname(process.execPath), exe); // packaged build ships ffmpeg next to the program
  if (fs.existsSync(besideExe) && !/node(\.exe)?$/i.test(process.execPath)) return besideExe;
  try { return require('ffmpeg-static'); } catch (e) { return exe; }
}

function ask(q) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((r) => rl.question(q, (a) => { rl.close(); r(a.trim()); }));
}

async function pair(serverUrl, code, name) {
  const res = await fetch(serverUrl.replace(/\/+$/, '') + '/api/v1/bridge/pair', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ code, name, appVersion: VERSION }),
    signal: AbortSignal.timeout(20000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Pairing failed (' + res.status + ')');
  return data;
}

function installStartup() {
  if (process.platform !== 'win32') {
    console.log('On Linux, run the bridge as a service. Example systemd unit:\n');
    console.log(`[Unit]\nDescription=FaceLedger Camera Bridge\nAfter=network-online.target\n\n[Service]\nExecStart=${process.execPath} ${/node$/.test(process.execPath) ? path.resolve(__filename) : ''} --config ${configFile}\nRestart=always\nUser=${os.userInfo().username}\n\n[Install]\nWantedBy=multi-user.target`);
    return;
  }
  const startup = path.join(process.env.APPDATA, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup');
  const target = /node\.exe$/i.test(process.execPath) ? `"${process.execPath}" "${path.resolve(__filename)}"` : `"${process.execPath}"`;
  fs.writeFileSync(path.join(startup, 'FaceLedger Camera Bridge.cmd'), `@echo off\r\nstart "FaceLedger Camera Bridge" /min ${target} --config "${configFile}"\r\n`);
  console.log('The camera bridge will now start automatically when this PC starts.');
}

async function main() {
  console.log(`FaceLedger Camera Bridge ${VERSION}`);
  if (flag('--install-startup')) { installStartup(); return; }
  let cfg = readJson(configFile) || {};
  if (flag('--unpair')) { save({ serverUrl: cfg.serverUrl }); console.log('Unpaired. Run again to pair with a new code.'); return; }

  const baked = readJson(path.join(path.dirname(process.execPath), 'bridge-server.json')) || {};
  const wantsPairing = arg('--pair') || arg('--server') || baked.serverUrl || cfg.serverUrl;
  if (flag('--local') || (!cfg.token && !wantsPairing)) return runLocalOnly();

  if (!cfg.token || arg('--pair')) {
    let serverUrl = arg('--server') || cfg.serverUrl || baked.serverUrl;
    if (!serverUrl) serverUrl = await ask('FaceLedger server address (e.g. https://faceledger.example.com): ');
    let code = arg('--pair');
    if (!code) {
      console.log('\nIn the FaceLedger app: Settings -> Cameras -> "Pair a camera bridge". Type the 8-digit code shown there.');
      code = await ask('Pairing code: ');
    }
    const name = arg('--name') || os.hostname();
    const res = await pair(serverUrl, code, name);
    cfg = { serverUrl, token: res.token, bridgeId: res.deviceId, shop: res.shop, name };
    save(cfg);
    console.log(`\nPaired with shop "${res.shop.name}". This bridge is now available in the FaceLedger app.\n`);
  }

  const log = makeLog();
  const bridge = new CameraBridge({
    serverUrl: cfg.serverUrl, token: cfg.token, ffmpegPath: findFfmpeg(), log, version: VERSION,
    allowFiles: process.env.FL_BRIDGE_ALLOW_FILES === '1',
    onRevoked: () => { save({ serverUrl: cfg.serverUrl }); log.error('This bridge was removed from the shop. Run the bridge again to pair it with a new code.'); process.exit(3); },
  });
  bridge.on('status', (s, d) => log.info(`[status] ${s}${d ? ' - ' + d : ''}`));
  bridge.start();
  if (!flag('--no-local')) startLocalHelper({ ffmpegPath: findFfmpeg(), log, version: VERSION }).catch((e) => log.warn('[helper] not started: ' + e.message));
  if (flag('--status')) setInterval(() => log.info('[info] ' + JSON.stringify(bridge.info())), 30000).unref();
  const quit = () => { log.info('stopping'); bridge.stop(); setTimeout(() => process.exit(0), 300); };
  process.on('SIGINT', quit);
  process.on('SIGTERM', quit);
  process.on('uncaughtException', (e) => log.error('[crash] ' + (e.stack || e.message)));
  process.on('unhandledRejection', (e) => log.error('[rejection] ' + (e && e.stack || e)));
}

// Offline shops: no server, just let FaceLedger.htm on this PC read the Wi-Fi/IP cameras.
async function runLocalOnly() {
  const log = makeLog();
  try {
    await startLocalHelper({ ffmpegPath: findFfmpeg(), log, version: VERSION, allowFiles: process.env.FL_BRIDGE_ALLOW_FILES === '1' });
  } catch (e) {
    if (e.code === 'EADDRINUSE') { console.log('The FaceLedger Camera Helper is already running on this PC.'); return; }
    throw e;
  }
  console.log('\nFaceLedger Camera Helper is running. Keep this window open (or minimise it) while FaceLedger uses Wi-Fi cameras.');
  console.log(process.platform === 'win32' ? 'To start it automatically with Windows, run it once with --install-startup.\n' : '');
  const quit = () => { log.info('stopping'); setTimeout(() => process.exit(0), 200); };
  process.on('SIGINT', quit);
  process.on('SIGTERM', quit);
  process.on('uncaughtException', (e) => log.error('[crash] ' + (e.stack || e.message)));
}

main().catch((e) => { console.error('\n' + e.message); process.exitCode = 1; });
