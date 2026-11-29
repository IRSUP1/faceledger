#!/usr/bin/env node
/* Camera sticker QR -> auto-connect (Android plugins simulated):
 * scanning an Imou sticker reads the safety code, the app searches the Wi-Fi, tries the code on
 * every camera found and keeps the one that answers. Also: the "nothing accepted the code" case.
 *   xvfb-run -a node test/sticker.js
 */
'use strict';
const { chromium } = require('../../desktop/node_modules/playwright-core');
const fs = require('fs'); const os = require('os'); const path = require('path');
const { personalise } = require('./personalise');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'fl-st-'));
const OUT = path.join(__dirname, 'out'); fs.mkdirSync(OUT, { recursive: true });
const APP = path.join(TMP, 'FaceLedger.htm');
personalise(path.join(__dirname, '..', 'dist', 'FaceLedger-template.htm'), APP, { trialDays: 7, name: 'Rafiq Tech' });
const until = async (page, fn, arg, ms, what) => { const end = Date.now() + ms; while (Date.now() < end) { if (await page.evaluate(fn, arg).catch(() => false)) return; await new Promise((r) => setTimeout(r, 400)); } throw new Error('timed out: ' + what); };
const ok = (m) => console.log('  ✓ ' + m);
const JPEG = '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAAMCAgICAgMCAgIDAwMDBAYEBAQEBAgGBgUGCQgKCgkICQkKDA8MCgsOCwkJDRENDg8QEBEQCgwSExIQEw8QEBD/yQALCAABAAEBAREA/8wABgAQEAX/2gAIAQEAAD8A0s8g/9k=';

const FAKE = (jpeg) => {
  window.__native = { calls: [], qr: '', goodPass: 'L2AB34CD' };
  window.Capacitor = {
    isNativePlatform: () => true, Plugins: { FLCamera: {}, FLDevice: {} }, addListener() { return { remove() {} }; },
    nativePromise(plugin, method, o) {
      window.__native.calls.push({ plugin, method, o });
      if (method === 'scanBarcode') return Promise.resolve({ code: window.__native.qr });
      if (method === 'status') return Promise.resolve({ notifications: true, battery: true, reopen: true, running: true, sdk: 34 });
      if (plugin === 'FLCamera' && method === 'scan') return Promise.resolve({ found: [
        { ip: '192.168.0.1', ports: [80], guess: 'http' },                 // the router
        { ip: '192.168.0.23', ports: [554, 80, 37777], guess: 'imou' },      // a neighbour's / other camera
        { ip: '192.168.0.47', ports: [554, 37777], guess: 'imou' },          // the shop's camera
      ] });
      if (plugin === 'FLCamera' && method === 'snapshot') {
        const good = o.url === `rtsp://admin:${window.__native.goodPass}@192.168.0.47:554/cam/realmonitor?channel=1&subtype=0` || o.url === `rtsp://admin:${window.__native.goodPass}@192.168.0.47:554/cam/realmonitor?channel=1&subtype=1`;
        return new Promise((res, rej) => setTimeout(() => (good ? res({ jpeg }) : rej(new Error('cam_err_auth'))), good ? 600 : 300));
      }
      return Promise.resolve({});
    },
  };
};

(async () => {
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const ctx = await browser.newContext({ viewport: { width: 390, height: 800 }, isMobile: true, hasTouch: true,
    userAgent: 'Mozilla/5.0 (Linux; Android 13; SM-A145F) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36' });
  await ctx.addInitScript(FAKE, JPEG);
  const page = await ctx.newPage();
  const errs = []; page.on('pageerror', (e) => errs.push(e.message));
  try {
    await page.goto('file://' + APP);
    await page.waitForSelector('#setupForm', { timeout: 60000 });
    await page.evaluate(async () => { await window.fl.call('local.set', { lang: 'en' }); await window.fl.call('auth.setupOwner', { name: 'Owner', pin: '1234' }); });
    await page.waitForSelector('#camGrid', { timeout: 30000 });

    // the sticker parser
    const parsed = await page.evaluate(() => {
      const p = window.FLCamSticker.parseCameraSticker;
      return [p('{SN:8H0A1B2PAZ12345,DT:IPC-A26LP-D,SC:L2AB34CD,NC:009}'), p('www.ezviz.com\rCS-C6N\rD12345678\r123456789\rABCDEF'), p('https://example.com/manual'), p('8901234567890')];
    });
    if (parsed[0].preset !== 'imou' || parsed[0].pass !== 'L2AB34CD' || parsed[0].sn !== '8H0A1B2PAZ12345') throw new Error('Imou sticker: ' + JSON.stringify(parsed[0]));
    if (parsed[1].preset !== 'hikvision' || parsed[1].pass !== 'ABCDEF') throw new Error('Ezviz sticker: ' + JSON.stringify(parsed[1]));
    if (parsed[2] || parsed[3]) throw new Error('non-sticker codes must be refused');
    ok('reads Imou and Ezviz stickers; refuses other QR codes and product barcodes');

    await page.click('#nav [data-tab=settings]'); await page.click('[data-st=cameras]');
    await page.click('#addStream'); await page.waitForSelector('.cqr');
    await page.screenshot({ path: path.join(OUT, 'st-button.png') });

    // 1. a wrong code: found cameras, none accepts it
    await page.evaluate(() => { window.__native.qr = '{SN:8H0A1B2PAZ12345,DT:IPC-A26LP-D,SC:WRONG123,NC:009}'; });
    await page.click('.cqr');
    await page.waitForSelector('text=none accepted the code', { timeout: 15000 });
    await page.screenshot({ path: path.join(OUT, 'st-failed.png') });
    await page.click('dialog[open] [data-close]');
    if ((await page.inputValue('.cpass')) !== 'WRONG123') throw new Error('password from the sticker should still be filled in');
    ok('no camera accepts the code -> clear message, password still filled in');

    // 2. the right sticker: connects to the camera that answers
    await page.evaluate(() => { window.__native.qr = '{SN:8H0A1B2PAZ12345,DT:IPC-A26LP-D,SC:L2AB34CD,NC:009}'; });
    await page.click('.cqr');
    await page.waitForFunction(() => document.querySelector('.cip') && document.querySelector('.cip').value === '192.168.0.47', null, { timeout: 15000 });
    await page.waitForSelector('.ctestres img');
    const tried = await page.evaluate(() => window.__native.calls.filter((c) => c.method === 'snapshot').map((c) => c.o.url.replace(/.*@/, '').replace(/:554.*/, '')));
    if (tried.includes('192.168.0.1')) throw new Error('tried the router');
    await page.screenshot({ path: path.join(OUT, 'st-connected.png') });
    await page.click('#camSave');
    await until(page, async () => ((await window.fl.call('local.get')).cameras || []).some((c) => c.url === 'rtsp://admin:L2AB34CD@192.168.0.47:554/cam/realmonitor?channel=1&subtype=0'), null, 10000, 'camera saved');
    ok('right sticker -> found on 192.168.0.47 among 2 cameras, picture shown, saved');

    // 3. the sticker from a PHOTO in the gallery (settings): a big photo with the sticker small and off-centre
    const photo = async (text) => Buffer.from(await page.evaluate((text) => {
      const c = document.createElement('canvas'); c.width = 3000; c.height = 2200;
      const g = c.getContext('2d');
      g.fillStyle = '#b9b3a8'; g.fillRect(0, 0, c.width, c.height);
      g.fillStyle = '#5d6b7a'; g.fillRect(200, 1500, 900, 500);
      if (text) {
        const Z = window.ZXing, m = new Z.QRCodeWriter().encode(text, Z.BarcodeFormat.QR_CODE, 0, 0, new Map());
        const n = m.getWidth(), px = 9, x0 = 1900, y0 = 300;
        g.fillStyle = '#fff'; g.fillRect(x0 - 40, y0 - 40, n * px + 80, n * px + 80);
        g.fillStyle = '#111';
        for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (m.get(x, y)) g.fillRect(x0 + x * px, y0 + y * px, px, px);
      }
      return c.toDataURL('image/jpeg', 0.85).split(',')[1];
    }, text), 'base64');
    const pick = async (sel, buf) => { const [fc] = await Promise.all([page.waitForEvent('filechooser'), page.click(sel)]); await fc.setFiles({ name: 'sticker.jpg', mimeType: 'image/jpeg', buffer: buf }); };
    await page.click('#addStream');
    await page.waitForFunction(() => document.querySelectorAll('.cqrp').length === 2);
    await pick('.cam-cfg:last-of-type .cqrp', await photo(''));
    await page.waitForSelector('text=No QR code could be read', { timeout: 20000 });
    ok('a photo with no QR code -> clear message');
    await pick('.cam-cfg:last-of-type .cqrp', await photo('{SN:8H0A1B2PAZ12345,DT:IPC-A26LP-D,SC:L2AB34CD,NC:009}'));
    await page.waitForFunction(() => { const all = document.querySelectorAll('.cip'); return all.length === 2 && all[1].value === '192.168.0.47'; }, null, { timeout: 30000 });
    await page.screenshot({ path: path.join(OUT, 'st-photo.png') });
    ok('settings: "Scan sticker from a photo" reads a small sticker in a big gallery photo and connects the camera');

    // 4. the same from the "No camera set up" box on the counter
    await page.evaluate(async () => { await window.fl.call('local.set', { cameras: [] }); });
    await page.reload();
    await page.waitForSelector('.staff-tiles, #camGrid', { timeout: 60000 });
    if (await page.$('.pinpad')) { for (const d of '1234') await page.click(`.pinpad [data-k="${d}"]`); await page.click('.pinpad [data-k=ok]'); }
    await page.waitForSelector('#qrPhotoCam', { timeout: 30000 });
    await page.screenshot({ path: path.join(OUT, 'st-empty.png') });
    await pick('#qrPhotoCam', await photo('{SN:8H0A1B2PAZ12345,DT:IPC-A26LP-D,SC:L2AB34CD,NC:009}'));
    await until(page, async () => { const c = (await window.fl.call('local.get')).cameras || []; return c.length === 1 && c[0].enabled && c[0].ip === '192.168.0.47' && c[0].pass === 'L2AB34CD'; }, null, 30000, 'camera added from the photo');
    ok('counter: "Scan sticker from a photo" in the No-camera box adds and connects the Wi-Fi camera');

    if (errs.length) throw new Error('page errors: ' + errs.join(' | '));
    console.log('\nSTICKER TEST PASSED');
  } catch (e) {
    await page.screenshot({ path: path.join(OUT, 'st-fail.png') }).catch(() => {});
    console.error('FAILED:', e.message, errs);
    process.exitCode = 1;
  } finally { await browser.close(); }
})();
