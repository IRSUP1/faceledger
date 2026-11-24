// GENERATED from desktop/src/main/rtsp.js by scripts/sync-shared.js - edit the original.
'use strict';
/*
 * Reads IP/CCTV camera streams (RTSP, HTTP MJPEG, or a video file for demos)
 * with ffmpeg and turns them into a stream of JPEG frames for the recogniser.
 * Reconnects automatically if the camera or network drops.
 */
const { spawn } = require('child_process');
const EventEmitter = require('events');

const SOI = Buffer.from([0xff, 0xd8]);
const EOI = Buffer.from([0xff, 0xd9]);

/** Incremental MJPEG splitter: feed() chunks, get complete JPEG buffers back. */
class MjpegSplitter {
  constructor(maxBytes = 8 * 1024 * 1024) { this.buf = Buffer.alloc(0); this.max = maxBytes; }
  feed(chunk) {
    this.buf = this.buf.length ? Buffer.concat([this.buf, chunk]) : chunk;
    const frames = [];
    for (;;) {
      const start = this.buf.indexOf(SOI);
      if (start < 0) { this.buf = this.buf.length && this.buf[this.buf.length - 1] === 0xff ? this.buf.subarray(-1) : Buffer.alloc(0); break; }
      const end = this.buf.indexOf(EOI, start + 2);
      if (end < 0) {
        if (start > 0) this.buf = this.buf.subarray(start);
        if (this.buf.length > this.max) this.buf = Buffer.alloc(0); // corrupt stream; resync
        break;
      }
      frames.push(Buffer.from(this.buf.subarray(start, end + 2)));
      this.buf = this.buf.subarray(end + 2);
    }
    return frames;
  }
}

const maskUrl = (u) => String(u).replace(/\/\/([^:@/]+):([^@/]+)@/, '//$1:****@');

function ffmpegArgs(url, { fps = 4, width = 1280 } = {}) {
  const args = ['-hide_banner', '-loglevel', 'error', '-nostdin'];
  if (/^rtsps?:\/\//i.test(url)) args.push('-rtsp_transport', 'tcp', '-timeout', '10000000', '-fflags', 'nobuffer', '-flags', 'low_delay');
  else if (/^https?:\/\//i.test(url)) args.push('-rw_timeout', '10000000', '-reconnect', '1', '-reconnect_streamed', '1', '-reconnect_delay_max', '5');
  else args.push('-re', '-stream_loop', '-1'); // local file: play in real time, loop (demo/testing)
  args.push('-i', url, '-an', '-sn', '-vf', `fps=${fps},scale='min(${width},iw)':-2`, '-q:v', '5', '-f', 'mjpeg', 'pipe:1');
  return args;
}

class CameraStream extends EventEmitter {
  constructor({ id, url, fps, width, ffmpegPath, log }) {
    super();
    Object.assign(this, { id, url, fps: fps || 4, width: width || 1280, ffmpegPath, log: log || console });
    this.proc = null; this.stopped = true; this.retry = 0; this.lastFrame = 0; this.status = 'stopped';
  }
  setStatus(s, detail) { if (this.status !== s || detail) { this.status = s; this.emit('status', s, detail || ''); } }
  start() {
    if (!this.stopped) return;
    this.stopped = false;
    this.spawn();
    this.watchdog = setInterval(() => {
      if (this.proc && this.status === 'live' && Date.now() - this.lastFrame > 15000) {
        this.log.warn(`[camera ${this.id}] no frames for 15s, restarting`);
        this.kill();
      }
    }, 5000);
  }
  spawn() {
    if (this.stopped) return;
    this.setStatus('connecting');
    const splitter = new MjpegSplitter();
    let stderr = '';
    const p = spawn(this.ffmpegPath, ffmpegArgs(this.url, this), { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    this.proc = p;
    p.stdout.on('data', (chunk) => {
      for (const f of splitter.feed(chunk)) {
        this.lastFrame = Date.now();
        if (this.status !== 'live') { this.retry = 0; this.setStatus('live'); }
        this.emit('frame', f);
      }
    });
    p.stderr.on('data', (d) => { stderr = (stderr + d.toString()).slice(-1000); });
    p.on('error', (e) => { stderr += e.message; });
    p.on('close', (code) => {
      if (this.proc === p) this.proc = null;
      if (this.stopped) return;
      const delay = Math.min(60000, 2000 * 2 ** Math.min(this.retry++, 5));
      const msg = stderr.trim().split('\n').pop() || `ffmpeg exited (${code})`;
      this.log.warn(`[camera ${this.id}] ${maskUrl(this.url)}: ${maskUrl(msg)} - retrying in ${delay / 1000}s`);
      this.setStatus('error', maskUrl(msg));
      this.restartTimer = setTimeout(() => this.spawn(), delay);
    });
  }
  kill() { if (this.proc) { try { this.proc.kill('SIGKILL'); } catch (e) {} } }
  stop() {
    this.stopped = true;
    clearInterval(this.watchdog); clearTimeout(this.restartTimer);
    this.kill();
    this.setStatus('stopped');
  }
}

/** Probe a URL once: resolves with a single JPEG frame or rejects with ffmpeg's error. */
function testStream(ffmpegPath, url, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    const args = ffmpegArgs(url, { fps: 1, width: 640 }).filter((a) => a !== '-re' && a !== '-stream_loop' && a !== '-1');
    args.splice(args.indexOf('-f'), 0, '-frames:v', '1');
    const p = spawn(ffmpegPath, args, { windowsHide: true });
    const splitter = new MjpegSplitter();
    let err = '', done = false;
    const t = setTimeout(() => { if (!done) { done = true; p.kill('SIGKILL'); reject(new Error('Timed out connecting to camera')); } }, timeoutMs);
    p.stdout.on('data', (c) => { const f = splitter.feed(c); if (f.length && !done) { done = true; clearTimeout(t); p.kill('SIGKILL'); resolve(f[0]); } });
    p.stderr.on('data', (d) => { err += d; });
    p.on('error', (e) => { if (!done) { done = true; clearTimeout(t); reject(e); } });
    p.on('close', () => { if (!done) { done = true; clearTimeout(t); reject(new Error(maskUrl(err.trim().split('\n').pop() || 'Could not read the camera'))); } });
  });
}

module.exports = { CameraStream, MjpegSplitter, ffmpegArgs, testStream, maskUrl };
