#!/usr/bin/env node
// Packages the bridge as ONE program file for THIS operating system using Node's built-in
// "single executable application" support (no Node install needed on the shop PC),
// with ffmpeg next to it:   dist/<os>-<arch>/faceledger-bridge(.exe) + ffmpeg(.exe)
//   node scripts/build.js [--server https://your-domain]
// --server writes bridge-server.json so shop staff only have to type the pairing code.
'use strict';
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const esbuild = require('esbuild');
const root = path.join(__dirname, '..');
const i = process.argv.indexOf('--server');
const server = i > 0 ? process.argv[i + 1] : null;
const osName = process.platform === 'win32' ? 'win' : process.platform === 'darwin' ? 'macos' : 'linux';
const out = path.join(root, 'dist', `${osName}-${process.arch}`);
const work = path.join(root, 'dist', '.work');
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
fs.mkdirSync(work, { recursive: true });

// 1. one self-contained script
esbuild.buildSync({ entryPoints: [path.join(root, 'src', 'cli.js')], bundle: true, platform: 'node', target: 'node22', format: 'cjs', outfile: path.join(work, 'bridge.cjs'), external: ['ffmpeg-static'], logLevel: 'warning', minify: false });
// 2. embed it into a copy of node
fs.writeFileSync(path.join(work, 'sea.json'), JSON.stringify({ main: path.join(work, 'bridge.cjs'), output: path.join(work, 'bridge.blob'), disableExperimentalSEAWarning: true, useCodeCache: false }));
execFileSync(process.execPath, ['--experimental-sea-config', path.join(work, 'sea.json')], { stdio: 'inherit' });
const exe = path.join(out, osName === 'win' ? 'faceledger-bridge.exe' : 'faceledger-bridge');
fs.copyFileSync(process.execPath, exe);
const args = [require.resolve('postject/dist/cli.js'), exe, 'NODE_SEA_BLOB', path.join(work, 'bridge.blob'), '--sentinel-fuse', 'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2'];
if (osName === 'macos') args.push('--macho-segment-name', 'NODE_SEA');
execFileSync(process.execPath, args, { stdio: 'inherit' });
if (osName !== 'win') fs.chmodSync(exe, 0o755);
// 3. ffmpeg + notes
const ff = require('ffmpeg-static');
fs.copyFileSync(ff, path.join(out, path.basename(ff)));
if (osName !== 'win') fs.chmodSync(path.join(out, path.basename(ff)), 0o755);
if (server) fs.writeFileSync(path.join(out, 'bridge-server.json'), JSON.stringify({ serverUrl: server.replace(/\/+$/, '') }, null, 2));
const name = path.basename(exe);
fs.writeFileSync(path.join(out, 'README.txt'), [
  'FaceLedger Camera Bridge / Camera Helper',
  '',
  'OFFLINE EDITION (FaceLedger.htm on this PC) - Wi-Fi cameras such as Imou, Hikvision/Ezviz, Tapo, Reolink, or a phone running IP Webcam / DroidCam:',
  '  Run ' + (osName === 'win' ? 'faceledger-bridge.exe' : './faceledger-bridge') + ' and keep it open. That is all - FaceLedger finds it by itself (Settings > Cameras).',
  '  ' + (osName === 'win' ? 'To start it automatically with Windows run once:  faceledger-bridge.exe --install-startup' : 'To run it at startup:  ./faceledger-bridge --install-startup  (prints a systemd unit)'),
  '  The PC and the cameras must be on the same Wi-Fi / router.',
  '',
  'ONLINE (web) EDITION - share this PC\'s cameras with the FaceLedger web app:',
  '1. Put this folder on a PC in the shop that is on the same network as the CCTV cameras / DVR.',
  '2. Run ' + name + '. Type the 8-digit code shown in the FaceLedger app (Settings > Cameras > Pair a camera bridge).',
  '3. Leave it running. ' + (osName === 'win' ? 'To start it automatically with Windows run:  ' + name + ' --install-startup' : 'To run it as a service:  ./' + name + ' --install-startup  (prints a systemd unit)'),
  '',
  'Logs: ' + (osName === 'win' ? '%APPDATA%\\FaceLedgerBridge\\bridge.log' : '~/.config/faceledger-bridge/bridge.log'),
].join(osName === 'win' ? '\r\n' : '\n'));
fs.rmSync(work, { recursive: true, force: true });
console.log('built', out);
