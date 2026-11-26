#!/usr/bin/env node
/* Wi-Fi camera in the offline .htm: the settings form (brand, IP, login, sub-stream) builds the
 * right address, the page warns when the Camera Helper is not running, and with the helper
 * running a "Wi-Fi camera" feed (a test video served by the helper, like an Imou RTSP feed)
 * goes live and a face is recognised from it.
 *   xvfb-run -a node test/wifi-camera.js <face video .mp4>
 */
'use strict';
const { chromium } = require('../../desktop/node_modules/playwright-core');
const fs = require('fs'); const os = require('os'); const path = require('path');
const { personalise } = require('./personalise');
const { startLocalHelper } = require('../../bridge/src/local');
const VIDEO = path.resolve(process.argv[2]);
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'fl-wifi-'));
const OUT = path.join(__dirname, 'out'); fs.mkdirSync(OUT, { recursive: true });
const APP = path.join(TMP, 'FaceLedger.htm');
personalise(path.join(__dirname, '..', 'dist', 'FaceLedger-template.htm'), APP, { trialDays: 7, name: 'Rafiq Tech' });
const until = async (page, fn, arg, ms, what) => { const end = Date.now() + ms; while (Date.now() < end) { if (await page.evaluate(fn, arg).catch(() => false)) return; await new Promise((r) => setTimeout(r, 400)); } throw new Error('timed out: ' + what); };
const ok = (m) => console.log('  ✓ ' + m);
// the same bundled ffmpeg the desktop app and camera bridge ship with
const FFMPEG = require(require.resolve('ffmpeg-static', { paths: [path.join(__dirname, '..', '..', 'desktop'), path.join(__dirname, '..', '..', 'bridge')] }));
const quiet = { info() {}, warn() {}, error: (...a) => console.error(...a), log() {} };

(async () => {
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 860 } });
  const page = await ctx.newPage();
  const errs = []; page.on('pageerror', (e) => errs.push(e.message));
  let helper = null;
  try {
    await page.goto('file://' + APP);
    await page.waitForSelector('#setupForm', { timeout: 60000 });
    await page.click('[data-lang=en]'); await page.waitForSelector('text=Create the owner account');
    await page.fill('input[name=shop]', 'Test Shop');
    await page.fill('input[name=name]', 'Owner'); await page.fill('input[name=pin]', '1234'); await page.fill('input[name=pin2]', '1234');
    await page.click('#setupForm button.primary');
    await page.waitForSelector('#camGrid', { timeout: 30000 });

    // 1. settings form without the helper: banner shows, Wi-Fi camera can still be filled in
    await page.click('#nav [data-tab=settings]');
    await page.click('[data-st=cameras]');
    await page.waitForSelector('#addStream');
    if (!(await page.isVisible('.helper-box'))) throw new Error('helper banner missing while helper is off');
    ok('"Camera Helper" banner shown while it is not running');
    await page.click('#addStream');
    await page.waitForSelector('.cpreset');
    if ((await page.inputValue('.cpreset')) !== 'imou') throw new Error('new Wi-Fi camera should default to Imou');
    await page.fill('.cip', '192.168.1.37');
    await page.fill('.cpass', 'L2AB34');
    await page.click('#camSave');
    await until(page, async () => (await window.fl.call('local.get')).cameras.some((c) => c.kind === 'stream'), null, 10000, 'camera saved');
    const saved = await page.evaluate(async () => (await window.fl.call('local.get')).cameras.find((c) => c.kind === 'stream'));
    const want = 'rtsp://admin:L2AB34@192.168.1.37:554/cam/realmonitor?channel=1&subtype=1';
    if (!saved || saved.url !== want || saved.preset !== 'imou' || saved.ip !== '192.168.1.37') throw new Error('saved camera wrong: ' + JSON.stringify(saved));
    ok('Imou form builds ' + want.replace('L2AB34', '******'));

    // brand switch keeps the IP and rebuilds the address
    await page.selectOption('.cpreset', 'ipwebcam');
    await page.waitForFunction(() => !document.querySelector('.csub'));
    if ((await page.inputValue('.cip')) !== '192.168.1.37') throw new Error('IP lost on brand change');
    await page.selectOption('.cpreset', 'imou');
    ok('switching brand keeps the IP address');

    // the camera shows a "helper not running" status on the counter
    await page.click('#nav [data-tab=counter]');
    await page.waitForFunction(() => /Camera Helper is not running/.test(document.querySelector('#camGrid').textContent), null, { timeout: 20000 });
    ok('counter camera says the Camera Helper is not running');

    // 2. start the helper (test mode reads a local video in place of the camera) and point the camera at it
    helper = await startLocalHelper({ ffmpegPath: FFMPEG, log: quiet, version: 'test', allowFiles: true });
    await page.evaluate((url) => window.fl.call('local.set', {
      cameras: [{ id: 'w1', name: 'Imou Ranger', kind: 'stream', preset: 'custom', url, fps: 4, enabled: true }],
      recognition: { threshold: 0.5, margin: 0.04, mode: 'fast', intervalMs: 300, visitGapMin: 10, sound: false, minFace: 50 },
    }), VIDEO);
    await page.waitForFunction(() => window.__fl.vision && window.__fl.vision.ready, null, { timeout: 120000 });
    await page.waitForSelector('#unkBar:not(.hidden)', { timeout: 120000 });
    ok('Wi-Fi feed is live and a new face is seen');
    await page.click('#unkReg');
    await page.waitForFunction(() => +document.querySelector('#enCount').textContent >= 3, null, { timeout: 90000 });
    await page.fill('dialog input[name=name]', 'Karim');
    await page.check('dialog input[name=consent]').catch(() => {});
    await page.click('dialog button.primary');
    await page.waitForSelector('#detail-counter h2:has-text("Karim")', { timeout: 30000 });
    ok('customer registered from the Wi-Fi camera');
    await page.screenshot({ path: path.join(OUT, 'w01-wifi-camera.png') });

    // settings: helper found -> banner gone, "Find" button offered
    await page.click('#nav [data-tab=settings]');
    await page.click('[data-st=cameras]');
    await page.waitForSelector('#addStream');
    if (await page.isVisible('.helper-box')) throw new Error('banner still shown with helper running');
    await page.click('#addStream');
    await page.waitForSelector('.cscan');
    await page.click('.cscan');
    await page.waitForSelector('#scanRes .empty, #scanRes table', { timeout: 90000 });
    ok('"Find cameras" scan runs through the helper');
    await page.screenshot({ path: path.join(OUT, 'w02-scan.png') });

    if (errs.length) throw new Error('page errors: ' + errs.join(' | '));
    console.log('\nWIFI CAMERA TEST PASSED');
  } catch (e) {
    await page.screenshot({ path: path.join(OUT, 'w-fail.png') }).catch(() => {});
    console.error('FAILED:', e.message, errs);
    process.exitCode = 1;
  } finally {
    if (helper) await helper.close();
    await browser.close();
  }
})();
