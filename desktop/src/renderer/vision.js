/*
 * Cameras + face recognition in the page.
 * - USB/built-in cameras via getUserMedia
 * - CCTV/IP cameras: JPEG frames decoded by ffmpeg in the main process
 * Detection runs round-robin over cameras; results are smoothed per camera with
 * a TemporalVoter so a single bad frame never shows the wrong customer.
 */
(function (root) {
  'use strict';
  const { FaceIndex, TemporalVoter, FaceTracker, enrollmentQuality, distance, meanDescriptor, shouldLearn } = root.FLMatcher;
  // Faces saved on the phone get only phone-engine codes (no PC version for now). Turn on to also save classic codes for a PC.
  const SAVE_PC_CODES = false;
  // Wi-Fi cameras arrive as JPEG frames. The phone's own camera is live video while the app is on screen
  // (smooth); only in the background (Android app, watching) does the native reader send it as frames.
  const framed = (cam) => cam.kind !== 'webcam' || !!(root.fl && root.fl.nativeWebcam && hidden() && bgWatch());
  const hidden = () => typeof document !== 'undefined' && document.hidden;
  const bgWatch = () => !!(root.fl && root.fl.watchInBackground && root.fl.watchInBackground());

  // ---------------------------------------------------------------------------------------------
  // Face engines. Both give plain results: [{ box:{x,y,width,height}, score, landmarks:[{x,y}], descriptor }]
  //  - MainEngine: the face library on this page, GPU (WebGL). PCs and the web app.
  //  - WorkerEngine: the same library in a background worker on the CPU (WebAssembly). The Android app:
  //    Android's web view runs no GPU work in the background, and a CPU engine on the page would freeze
  //    the live picture during each check; in a worker the picture stays smooth.
  // ---------------------------------------------------------------------------------------------
  const plain = (dets) => dets.map((d) => ({
    box: { x: d.detection.box.x, y: d.detection.box.y, width: d.detection.box.width, height: d.detection.box.height },
    score: d.detection.score, landmarks: d.landmarks.positions.map((p) => ({ x: p.x, y: p.y })), descriptor: d.descriptor,
  }));
  function detectorOptions(spec, hasSsd) {
    if (spec.accurate && hasSsd) return new faceapi.SsdMobilenetv1Options({ minConfidence: spec.minConfidence || 0.5 });
    return new faceapi.TinyFaceDetectorOptions({ inputSize: spec.inputSize || 416, scoreThreshold: spec.scoreThreshold || 0.5 });
  }

  class MainEngine {
    async init() {
      const tf = faceapi.tf;
      try { await tf.setBackend('webgl'); } catch (e) { /* falls back to cpu */ }
      await tf.ready();
      const embedded = root.FL_EMBEDDED_MODELS; // single-file build: models are inside the page
      if (embedded) {
        const load = async (net, name) => {
          const m = embedded[name];
          const bin = Uint8Array.from(atob(m.bin), (c) => c.charCodeAt(0));
          const specs = m.manifest.reduce((all, g) => all.concat(g.weights), []);
          await net.loadFromWeightMap(faceapi.tf.io.decodeWeights(bin.buffer, specs));
        };
        await load(faceapi.nets.tinyFaceDetector, 'tiny_face_detector');
        await load(faceapi.nets.faceLandmark68Net, 'face_landmark_68');
        await load(faceapi.nets.faceRecognitionNet, 'face_recognition');
        if (embedded.ssd_mobilenetv1) await load(faceapi.nets.ssdMobilenetv1, 'ssd_mobilenetv1');
      } else {
        const url = './vendor/models';
        await Promise.all([faceapi.nets.tinyFaceDetector.loadFromUri(url), faceapi.nets.ssdMobilenetv1.loadFromUri(url),
          faceapi.nets.faceLandmark68Net.loadFromUri(url), faceapi.nets.faceRecognitionNet.loadFromUri(url)]);
      }
      // warm up: the first run prepares the GPU programs; do it now, while "loading" is shown
      try {
        const c = document.createElement('canvas'); c.width = c.height = 160;
        const g = c.getContext('2d'); g.fillStyle = '#888'; g.fillRect(0, 0, 160, 160);
        await faceapi.detectAllFaces(c, new faceapi.TinyFaceDetectorOptions({ inputSize: 416, scoreThreshold: 0.5 }));
        await faceapi.nets.faceLandmark68Net.detectLandmarks(c);
        await faceapi.computeFaceDescriptor(c);
      } catch (e) { /* warm-up is only an optimisation */ }
      this.hasSsd = !!(faceapi.nets.ssdMobilenetv1 && faceapi.nets.ssdMobilenetv1.isLoaded);
      this.backend = tf.getBackend();
    }
    async detect(source, spec) {
      return plain(await faceapi.detectAllFaces(source, detectorOptions(spec, this.hasSsd)).withFaceLandmarks().withFaceDescriptors());
    }
  }

  // runs inside the worker, after the face library's own code
  const WORKER_MAIN = `
    var OC = self.OffscreenCanvas;
    // no window/document here: give the library a worker environment (canvases are OffscreenCanvas)
    faceapi.env.setEnv({ Canvas: OC, CanvasRenderingContext2D: self.OffscreenCanvasRenderingContext2D, Image: function(){}, ImageData: self.ImageData,
      Video: function(){}, createCanvasElement: function(){ return new OC(1, 1); }, createImageElement: function(){ return {}; },
      fetch: self.fetch ? self.fetch.bind(self) : undefined, readFile: function(){ throw new Error('readFile'); } });
    var hasSsd = false, canvas = null, ctx = null;
    function plain(dets){ return dets.map(function(d){ var b = d.detection.box; return { box: { x: b.x, y: b.y, width: b.width, height: b.height }, score: d.detection.score,
      landmarks: d.landmarks.positions.map(function(p){ return { x: p.x, y: p.y }; }), descriptor: new Float32Array(d.descriptor) }; }); }
    function opts(spec){ return spec.accurate && hasSsd ? new faceapi.SsdMobilenetv1Options({ minConfidence: spec.minConfidence || 0.5 })
      : new faceapi.TinyFaceDetectorOptions({ inputSize: spec.inputSize || 416, scoreThreshold: spec.scoreThreshold || 0.5 }); }
    async function run(bitmap, spec){
      if (!canvas || canvas.width !== bitmap.width || canvas.height !== bitmap.height) { canvas = new OC(bitmap.width, bitmap.height); ctx = canvas.getContext('2d', { willReadFrequently: true }); }
      ctx.drawImage(bitmap, 0, 0); bitmap.close();
      var t = faceapi.tf.browser.fromPixels(ctx.getImageData(0, 0, canvas.width, canvas.height));
      try { return plain(await faceapi.detectAllFaces(t, opts(spec)).withFaceLandmarks().withFaceDescriptors()); } finally { t.dispose(); }
    }
    async function load(net, m){ var bin = Uint8Array.from(atob(m.bin), function(c){ return c.charCodeAt(0); });
      var specs = m.manifest.reduce(function(all, g){ return all.concat(g.weights); }, []);
      await net.loadFromWeightMap(faceapi.tf.io.decodeWeights(bin.buffer, specs)); }
    self.onmessage = async function(e){
      var m = e.data;
      try {
        if (m.type === 'init') {
          var tf = faceapi.tf, backend = 'cpu';
          if (m.wasm && tf.setWasmPaths) {
            var simd = 'data:application/wasm;base64,' + m.wasm.simd, pl = 'data:application/wasm;base64,' + m.wasm.plain;
            tf.setWasmPaths({ 'tfjs-backend-wasm.wasm': pl, 'tfjs-backend-wasm-simd.wasm': simd, 'tfjs-backend-wasm-threaded-simd.wasm': simd });
            try { if (await tf.setBackend('wasm')) backend = 'wasm'; } catch (x) {}
          }
          if (backend !== 'wasm') await tf.setBackend('cpu');
          await tf.ready();
          await load(faceapi.nets.tinyFaceDetector, m.models.tiny_face_detector);
          await load(faceapi.nets.faceLandmark68Net, m.models.face_landmark_68);
          await load(faceapi.nets.faceRecognitionNet, m.models.face_recognition);
          if (m.models.ssd_mobilenetv1) { await load(faceapi.nets.ssdMobilenetv1, m.models.ssd_mobilenetv1); hasSsd = true; }
          var w = new OC(160, 160), g = w.getContext('2d'); g.fillStyle = '#888'; g.fillRect(0, 0, 160, 160);
          await run(await createImageBitmap(w), { inputSize: 416 });   // warm-up
          self.postMessage({ type: 'ready', backend: tf.getBackend(), hasSsd: hasSsd });
        } else if (m.type === 'detect') {
          var faces = await run(m.bitmap, m.spec);
          self.postMessage({ type: 'result', id: m.id, faces: faces }, faces.map(function(f){ return f.descriptor.buffer; }));
        }
      } catch (err) { self.postMessage({ type: m.type === 'init' ? 'failed' : 'result', id: m.id, error: String(err && err.message || err) }); }
    };`;

  class WorkerEngine {
    async init() {
      const src = document.getElementById('fl-faceapi');
      const models = root.FL_EMBEDDED_MODELS;
      if (!src || !models || typeof OffscreenCanvas === 'undefined') throw new Error('worker engine not available');
      const url = URL.createObjectURL(new Blob([src.textContent, '\n;', WORKER_MAIN], { type: 'text/javascript' }));
      this.w = new Worker(url);
      this.pending = new Map(); this.seq = 0;
      const ready = new Promise((resolve, reject) => {
        this.w.onmessage = (e) => {
          const m = e.data;
          if (m.type === 'ready') { this.backend = m.backend + ' (worker)'; this.hasSsd = m.hasSsd; resolve(); }
          else if (m.type === 'failed') reject(new Error(m.error));
          else if (m.type === 'result') { const p = this.pending.get(m.id); this.pending.delete(m.id); if (p) (m.error ? p.reject(new Error(m.error)) : p.resolve(m.faces)); }
        };
        this.w.onerror = (e) => reject(new Error(e.message || 'face worker failed'));
      });
      this.w.postMessage({ type: 'init', models, wasm: root.FL_TF_WASM || null });
      await ready;
    }
    async detect(source, spec) {
      const bitmap = await createImageBitmap(source);
      const id = ++this.seq;
      return new Promise((resolve, reject) => {
        this.pending.set(id, { resolve, reject });
        this.w.postMessage({ type: 'detect', id, bitmap, spec }, [bitmap]);
      });
    }
  }

  // diagnostics: main-thread work that took long (tests read root.__flTrace)
  const trace = (name, t0) => { const d = performance.now() - t0; if (d < 40) return; const a = (root.__flTrace = root.__flTrace || []); a.push([name, Math.round(t0), Math.round(d)]); if (a.length > 300) a.shift(); };
  root.__flTraceAdd = trace;

  // Timers in a hidden page are slowed to once a minute by the browser; a worker's are not.
  // While watching in the background the recogniser's pauses come from this worker.
  let ticker = null, tickId = 0;
  const waits = new Map();
  function sleep(ms) {
    if (!hidden()) return new Promise((r) => setTimeout(r, ms));
    try {
      if (!ticker) {
        const src = 'onmessage=(e)=>setTimeout(()=>postMessage(e.data.id),e.data.ms)';
        ticker = new Worker(URL.createObjectURL(new Blob([src], { type: 'text/javascript' })));
        ticker.onmessage = (e) => { const r = waits.get(e.data); waits.delete(e.data); if (r) r(); };
      }
      const id = ++tickId;
      return new Promise((r) => { waits.set(id, r); ticker.postMessage({ id, ms }); });
    } catch (e) { return new Promise((r) => setTimeout(r, ms)); }
  }

  /**
   * Android app: the phone's own face engine (YuNet finds faces, SFace makes the face codes; OpenCV,
   * on the phone, see FaceEngine.java). Several times faster than the classic engine and better with
   * small, far, dark and turned faces. Its face codes differ from the classic engine's, so customers
   * are moved over as they are recognised (see Vision.maybeMove).
   */
  const nat = (method, o) => root.fl.faceNative(method, o);
  class NativeFaceEngine {
    async init() {
      const t0 = performance.now();
      let r = null;
      for (let i = 0; i < 60; i++) {
        r = await nat('faceEngine', {});
        if (!r || r.ready === undefined) throw new Error('no face engine in this app');
        if (r.ready || r.error) break;
        await sleep(250); // the models are still loading
      }
      if (!r || !r.ready) throw new Error((r && r.error) || 'face engine not ready');
      this.kind = 'sface'; this.backend = 'phone engine (YuNet + SFace)'; this.loadMs = Math.round(performance.now() - t0);
    }
    conv(r, sc = 1, dx = 0, dy = 0) {
      this.last = r;
      return (r.faces || []).map((f) => ({
        box: { x: f.x * sc + dx, y: f.y * sc + dy, width: f.w * sc, height: f.h * sc }, score: f.score,
        landmarks: [0, 2, 4, 6, 8].map((k) => ({ x: f.lm[k] * sc + dx, y: f.lm[k + 1] * sc + dy })),
        descriptor: f.d ? Float32Array.from(f.d) : null,
      }));
    }
    /** A camera's picture, already in the app (by its number): nothing is copied. codes false: find faces only (see codes()). */
    async camera(id, seq, spec, roi, codes = true) {
      const r = await nat('faces', { id, seq: seq || 0, width: spec.nativeWidth || 640, score: spec.nativeScore || 0.6, roi: roi || null, features: codes });
      const dets = this.conv(r);
      dets.from = { id, seq: r.seq };
      return dets;
    }
    /** Face codes for some of the faces just found (the app still has that picture). */
    async codes(from, faces) {
      const r = await nat('faceCodes', { id: from.id, seq: from.seq, faces: faces.map((f) => ({ x: f.box.x, y: f.box.y, w: f.box.width, h: f.box.height, lm: f.landmarks.flatMap((p) => [p.x, p.y]) })) });
      this.lastCodesMs = r.featureMs;
      return r.codes || [];
    }
    /** A picture from the page (phone camera on screen, a photo): sent over as a JPEG. */
    async detect(source, spec) {
      const w = source.videoWidth || source.naturalWidth || source.width, h = source.videoHeight || source.naturalHeight || source.height;
      if (!w || !h) return [];
      // 960 px is plenty (faces are found at 640); the JPEG is made by the browser off the page's
      // thread (toBlob), so the live picture does not stutter
      const sc = Math.min(1, 960 / w);
      if (!this.c) this.c = document.createElement('canvas');
      this.c.width = Math.round(w * sc); this.c.height = Math.round(h * sc);
      this.c.getContext('2d').drawImage(source, 0, 0, this.c.width, this.c.height);
      const blob = await new Promise((res) => this.c.toBlob(res, 'image/jpeg', 0.88));
      if (!blob) return [];
      const jpeg = await new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(String(fr.result).split(',')[1]); fr.onerror = rej; fr.readAsDataURL(blob); });
      return this.conv(await nat('faces', { jpeg, width: (spec && spec.nativeWidth) || 640, score: (spec && spec.nativeScore) || 0.6 }), 1 / sc);
    }
  }

  class CameraView {
    constructor(cam, host) {
      this.cam = cam;
      this.el = document.createElement('div');
      this.el.className = 'cam';
      this.el.innerHTML = `<div class="cam-status"></div><div class="cam-name"></div><canvas class="overlay"></canvas>`;
      this.el.querySelector('.cam-name').textContent = cam.name;
      this.statusEl = this.el.querySelector('.cam-status');
      this.overlay = this.el.querySelector('.overlay');
      this.octx = this.overlay.getContext('2d');
      this.framed = framed(cam);
      this.quickRetries = 6; // the phone camera may still be closing after a hand-over: retry fast at first
      if (!this.framed) {
        this.display = document.createElement('video');
        this.display.muted = true; this.display.playsInline = true;
      } else {
        this.display = document.createElement('canvas');
        this.dctx = this.display.getContext('2d', { willReadFrequently: true });
      }
      this.display.className = 'display';
      this.el.prepend(this.display);
      // Android app, Wi-Fi camera: the full-quality video (up to 4K 60) is shown by the app itself over
      // this tile; the pictures that come here are only for face recognition
      this.nativeVideo = this.framed && !!(root.fl && root.fl.nativeVideo) && /^rtsp:/i.test(cam.url || '');
      if (this.nativeVideo) this.el.classList.add('native-video');
      host.appendChild(this.el);
      this.tracker = new FaceTracker({ window: 5, need: 3, keep: 4, forgetMs: 4000 });
      this.ready = false; this.stopped = false; this.fresh = false; this.seq = 0; this.drawnSeq = 0;
      this.unknownSince = 0; this.lastFaceAt = 0; this.unknownReported = false;
      this.setStatus('connecting');
    }
    setStatus(s, detail) {
      this.status = s;
      const T = root.I18N.t;
      // the platform may send an i18n key (e.g. helper_not_running) instead of raw text
      const d = detail && /^[a-z_]+$/.test(detail) ? T(detail) : detail;
      this.statusEl.textContent = s === 'live' ? '' : s === 'connecting' ? T('cam_connecting') : T('cam_error') + (d ? ' · ' + d : '');
      this.statusEl.classList.toggle('show', s !== 'live');
    }
    async start() {
      if (this.framed) return; // frames arrive via onFrame
      try {
        // with a chosen camera use it; otherwise hint a facing direction so phones pick a sensible lens
        const video = this.cam.deviceId ? { deviceId: { exact: this.cam.deviceId } } : { facingMode: { ideal: this.cam.facing || 'environment' } };
        this.stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { ...video, width: { ideal: 1280 }, height: { ideal: 720 } } });
        if (this.stopped) { this.stream.getTracks().forEach((tr) => tr.stop()); return; }
        this.display.srcObject = this.stream;
        await this.display.play();
        this.ready = true; this.setStatus('live');
        this.stream.getVideoTracks()[0].addEventListener('ended', () => this.retry('ended'));
      } catch (e) {
        this.retry(e.name === 'NotFoundError' || e.name === 'OverconstrainedError' ? 'not found' : e.message);
      }
    }
    retry(why) {
      this.ready = false;
      this.setStatus('error', why);
      if (this.stream) this.stream.getTracks().forEach((tr) => tr.stop());
      if (!this.stopped) this.retryTimer = setTimeout(() => this.start(), this.quickRetries-- > 0 ? 800 : 5000);
    }
    async onFrame(bytes, nseq) {
      if (nseq) this.nseqIn = nseq;
      this.received = (this.received || 0) + 1; // pictures that arrived (vs shown), for diagnostics
      // in the background nothing is shown: keep only the newest picture and decode it when it is checked
      if (hidden()) { this.pending = bytes; this.pendingN = nseq; this.ready = true; this.fresh = true; if (this.status !== 'live') this.setStatus('live'); return; }
      this.pending = null;
      return this.decode(bytes, ++this.seq, nseq);
    }
    async decodePending() { if (this.pending) { const b = this.pending, n = this.pendingN; this.pending = null; await this.decode(b, 0, n); this.fresh = true; } }
    async decode(bytes, seq, nseq) {
      try {
        const bmp = await createImageBitmap(new Blob([bytes], { type: 'image/jpeg' }));
        // two pictures can be decoding at once: never draw an older one over a newer one
        if (seq && seq < (this.drawnSeq || 0)) { bmp.close(); return; }
        if (seq) this.drawnSeq = seq;
        if (nseq) this.nseq = nseq; // the app's number for the picture now drawn (its face engine looks at the same one)
        if (this.display.width !== bmp.width || this.display.height !== bmp.height) { this.display.width = bmp.width; this.display.height = bmp.height; }
        const td = performance.now();
        this.dctx.drawImage(bmp, 0, 0);
        // movement sample taken from the decoded picture (memory), never read back from the screen
        if (Date.now() - this.lastFaceAt > 2500) this.mgrey = await this.sample(bmp);
        trace('decode', td);
        bmp.close();
        this.shown = (this.shown || 0) + 1; // pictures shown, for tests and diagnostics
        this.ready = true; this.fresh = true;
        if (this.status !== 'live') this.setStatus('live');
      } catch (e) { /* corrupt frame - skip */ }
    }
    get width() { return this.framed ? this.display.width : this.display.videoWidth; }
    get height() { return this.framed ? this.display.height : this.display.videoHeight; }
    canDetect() { return this.ready && this.width > 0 && (this.framed ? this.fresh : this.display.readyState >= 2); }
    crop(box) {
      const side = Math.min(Math.max(box.width, box.height) * 1.7, this.width, this.height);
      const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
      const sx = Math.min(Math.max(0, cx - side / 2), this.width - side), sy = Math.min(Math.max(0, cy - side / 2), this.height - side);
      const c = document.createElement('canvas'); c.width = c.height = 160;
      c.getContext('2d').drawImage(this.display, sx, sy, side, side, 0, 0, 160, 160);
      return c.toDataURL('image/jpeg', 0.8);
    }
    // Watch zone: the part of the picture the owner wants watched (the door, the street), in pixels.
    zoneRect() {
      const z = this.cam.zone, w = this.width, h = this.height;
      if (!z || !(z.w > 0.02 && z.h > 0.02) || !w || !h) return null;
      const x = Math.max(0, Math.round(z.x * w)), y = Math.max(0, Math.round(z.y * h));
      return { x, y, w: Math.max(8, Math.min(w - x, Math.round(z.w * w))), h: Math.max(8, Math.min(h - y, Math.round(z.h * h))) };
    }
    // How much the picture (inside the zone) changed since the last look: 0..1. Very cheap (64x36 grey).
    // 64x36 grey copy of the watched part of a picture (a CPU canvas: cheap to read)
    async sample(src) {
      const r = this.zoneRect() || { x: 0, y: 0, w: this.width, h: this.height };
      if (!r.w || !r.h) return null;
      if (!this.mctx) { const c = document.createElement('canvas'); c.width = 64; c.height = 36; this.mctx = c.getContext('2d', { willReadFrequently: true }); }
      // the browser shrinks the picture off the main thread; only 64x36 pixels are read here
      let small;
      try { small = await createImageBitmap(src, r.x, r.y, r.w, r.h, { resizeWidth: 64, resizeHeight: 36, resizeQuality: 'low' }); } catch (e) { return null; }
      this.mctx.drawImage(small, 0, 0); small.close();
      const px = this.mctx.getImageData(0, 0, 64, 36).data, g = new Uint8Array(64 * 36);
      let sum = 0;
      for (let i = 0, j = 0; j < g.length; i += 4, j++) { g[j] = (px[i] * 3 + px[i + 1] * 6 + px[i + 2]) / 10; sum += g[j]; }
      this.luma = sum / g.length; // how bright the scene is (0-255)
      return g;
    }
    async motion() {
      // Wi-Fi pictures: the sample made when the picture was decoded; live video: sample it now
      const g = this.framed ? this.mgrey : await this.sample(this.display);
      if (!g) return 1;
      if (g === this.mprev) return 0; // no new picture since the last look
      const prev = this.mprev; this.mprev = g;
      if (!prev) return 1;
      let changed = 0;
      for (let j = 0; j < g.length; j++) if (Math.abs(g[j] - prev[j]) > 18) changed++;
      return changed / g.length;
    }
    // the source the detector looks at: only the zone, when one is set (so faces are bigger to it)
    detectSource() {
      const r = this.zoneRect();
      if (!r) return { src: this.display, dx: 0, dy: 0 };
      if (!this.zc) { this.zc = document.createElement('canvas'); this.zctx = this.zc.getContext('2d'); }
      if (this.zc.width !== r.w || this.zc.height !== r.h) { this.zc.width = r.w; this.zc.height = r.h; }
      this.zctx.drawImage(this.display, r.x, r.y, r.w, r.h, 0, 0, r.w, r.h);
      return { src: this.zc, dx: r.x, dy: r.y };
    }
    /** Face boxes and the watch zone, to the app's own video view (as fractions of the picture). */
    drawNative(faces) {
      const w = this.width, h = this.height;
      if (!w || !h) return;
      const z = this.zoneRect();
      const o = {
        faces: faces.map((f) => ({ x: f.box.x / w, y: f.box.y / h, w: f.box.width / w, h: f.box.height / h, color: f.color, label: f.label || '' })),
        zone: z ? { x: z.x / w, y: z.y / h, w: z.w / w, h: z.h / h } : null,
      };
      const key = JSON.stringify(o, (k, v) => (typeof v === 'number' ? Math.round(v * 500) / 500 : v));
      if (key === this.nativeKey) return;
      this.nativeKey = key;
      root.fl.videoOverlay(this.cam.id, o);
    }
    draw(faces) {
      if (this.nativeVideo) this.drawNative(faces);
      const w = this.width, h = this.height;
      if (this.overlay.width !== w || this.overlay.height !== h) { this.overlay.width = w; this.overlay.height = h; }
      const ctx = this.octx;
      ctx.clearRect(0, 0, w, h);
      const zr = this.zoneRect();
      if (zr) { ctx.save(); ctx.setLineDash([Math.max(6, w / 90), Math.max(4, w / 140)]); ctx.lineWidth = Math.max(2, w / 400); ctx.strokeStyle = 'rgba(255,214,10,.85)'; ctx.strokeRect(zr.x, zr.y, zr.w, zr.h); ctx.restore(); }
      const lw = Math.max(2, w / 360), fs = Math.max(14, Math.round(w / 50));
      ctx.font = `600 ${fs}px "Noto Sans Bengali", system-ui, sans-serif`;
      for (const f of faces) {
        const { x, y, width, height } = f.box;
        ctx.lineWidth = lw; ctx.strokeStyle = f.color; ctx.strokeRect(x, y, width, height);
        if (!f.label) continue;
        const tw = ctx.measureText(f.label).width + fs * 0.8, th = fs * 1.55;
        const ly = y - th - 4 < 0 ? y + height + 4 : y - th - 4;
        ctx.fillStyle = f.color; ctx.fillRect(x - lw / 2, ly, tw, th);
        ctx.fillStyle = '#111'; ctx.fillText(f.label, x + fs * 0.4, ly + fs * 1.1);
      }
    }
    clearOverlay() { this.octx.clearRect(0, 0, this.overlay.width, this.overlay.height); if (this.nativeVideo) this.drawNative([]); }
    /** Where the app should show this camera's video now (or hide it). CSS pixels. */
    nativePlace() {
      const hide = { show: false };
      if (this.stopped || document.hidden || this.status !== 'live' || !this.el.isConnected) return hide;
      const r = this.el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) return hide;
      // the part in view: inside the window and inside every scrolling box around it
      let L = Math.max(r.left, 0), T = Math.max(r.top, 0), R = Math.min(r.right, innerWidth), B = Math.min(r.bottom, innerHeight);
      for (let p = this.el.parentElement; p && p !== document.body; p = p.parentElement) {
        const cs = getComputedStyle(p);
        if (cs.display === 'none' || cs.visibility === 'hidden') return hide;
        if (cs.overflow === 'visible' && cs.overflowY === 'visible' && cs.overflowX === 'visible') continue;
        const q = p.getBoundingClientRect();
        L = Math.max(L, q.left); T = Math.max(T, q.top); R = Math.min(R, q.right); B = Math.min(B, q.bottom);
      }
      if (R - L < 2 || B - T < 2) return hide;
      // anything over the tile: a bar along its top or bottom (the "new face" bar) -> the video stops at
      // the bar; anything else (a dialog, a menu, a message) -> the video hides so it does not cover it
      const pts = [[0.5, 0.5], [0.06, 0.06], [0.94, 0.06], [0.06, 0.94], [0.94, 0.94], [0.5, 0.06], [0.5, 0.94]];
      for (let round = 0, clear = false; !clear; round++) {
        if (round > 3 || R - L < 2 || B - T < 40) return hide;
        clear = true;
        for (const [fx, fy] of pts) {
          const e = document.elementFromPoint(L + (R - L) * fx, T + (B - T) * fy);
          if (!e || this.el.contains(e)) continue;
          let x = e; // the whole thing on top (the bar, not the text inside it)
          while (x.parentElement && !x.parentElement.contains(this.el)) x = x.parentElement;
          const q = x.getBoundingClientRect();
          if (q.width < 0.5 * (R - L) || q.height > 0.45 * (B - T)) return hide;
          if (q.top + q.height / 2 < (T + B) / 2) T = Math.max(T, q.bottom); else B = Math.min(B, q.top);
          clear = false; break;
        }
      }
      const n = (v) => Math.round(v * 10) / 10;
      return { show: true, x: n(r.left), y: n(r.top), w: n(r.width), h: n(r.height), cx: n(L), cy: n(T), cw: n(R - L), ch: n(B - T), dpr: devicePixelRatio || 1, name: this.cam.name || '', rec: this.recSince || 0 };
    }
    /** Recording: a red REC badge with the time (here and on the app's own video view). */
    setRecording(since) {
      this.recSince = since || 0;
      let b = this.el.querySelector('.cam-rec');
      if (!this.recSince) { if (b) b.remove(); return; }
      if (!b) { b = document.createElement('div'); b.className = 'cam-rec'; b.innerHTML = '<i></i>REC'; this.el.appendChild(b); }
    }
    destroy() {
      if (this.nativeVideo && root.fl.videoPlace) root.fl.videoPlace(this.cam.id, { show: false });
      this.stopped = true;
      clearTimeout(this.retryTimer);
      if (this.stream) this.stream.getTracks().forEach((tr) => tr.stop());
      this.el.remove();
    }
  }

  class Vision {
    setRecording(id, since) { const v = this.views.get(id); if (v) v.setRecording(since); if (this.nativeSchedule) this.nativeSchedule(); }
    /** Keep the app's video views exactly over their tiles: on scroll, resize, any change on the page. */
    watchNativeVideo() {
      if (this.nativeWatch) return;
      this.nativeWatch = true;
      let pending = false;
      const run = () => {
        pending = false;
        const t0 = performance.now();
        for (const v of this.views.values()) if (v.nativeVideo) root.fl.videoPlace(v.cam.id, v.nativePlace());
        trace('nativePlace', t0);
      };
      const schedule = () => { if (!pending) { pending = true; requestAnimationFrame(run); } };
      this.nativeSchedule = schedule;
      addEventListener('scroll', schedule, { capture: true, passive: true });
      addEventListener('resize', schedule);
      document.addEventListener('visibilitychange', () => { if (document.hidden) run(); else schedule(); });
      new MutationObserver(schedule).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['open', 'class', 'style', 'hidden'] });
      setInterval(schedule, 400); // anything else (animations, the keyboard)
      schedule();
    }
    constructor(opts) {
      this.o = opts; // {onRecognized(id, cam), onUnknown(info), onFaceCount(n), labelFor(id), settings()}
      this.views = new Map();
      this.index = new FaceIndex();
      this.ready = false; this.running = false; this.rr = 0; this.enroll = null;
      this.stats = { loops: 0, detections: 0, background: 0, faces: 0, skipped: 0 }; // for tests and diagnostics
      this.lastFaceAt = 0;
      root.fl.on('cam-frame', (id, bytes, nseq) => {
        const v = this.views.get(id);
        const done = () => root.fl.ackFrame(id);
        if (v) v.onFrame(bytes, nseq).finally(done); else done();
      });
      // Android app: the phone camera switches between live video (on screen) and native frames (background)
      if (typeof document !== 'undefined') document.addEventListener('visibilitychange', () => {
        let changed = false;
        for (const [id, v] of this.views) if (v.cam.kind === 'webcam' && v.framed !== framed(v.cam)) { v.destroy(); this.views.delete(id); changed = true; }
        if (changed && this.lastCams) this.setCameras(this.lastCams, this.host);
      });
      root.fl.on('cam-status', (id, st, detail) => { const v = this.views.get(id); if (v) v.setStatus(st === 'live' ? (v.ready ? 'live' : 'connecting') : st, detail); });
    }
    async init() {
      // Android app: the phone's own face engine; if it cannot load (or the owner chose the classic
      // engine), the classic engine in a worker; on a PC, the classic engine on the GPU
      const want = (this.o.settings && this.o.settings()) || {};
      if (root.fl && root.fl.nativeDevice && root.fl.faceNative && want.engine !== 'classic' && !root.__flNoNativeFaces) {
        try { const n = new NativeFaceEngine(); await n.init(); this.engine = n; } catch (e) { console.warn('[vision] phone face engine unavailable, using the classic engine', e); }
      }
      if (!this.engine && root.fl && root.fl.nativeDevice) {
        try { const w = new WorkerEngine(); await w.init(); this.engine = w; } catch (e) { console.warn('[vision] worker engine unavailable, using the page', e); }
      }
      if (!this.engine) { const m = new MainEngine(); await m.init(); this.engine = m; }
      this.kind = this.engine.kind || 'classic';
      this.ready = true;
      this.backend = this.engine.backend;
      if (this.faces) this.setIndex(this.faces);
    }
    /**
     * The classic engine, alongside the phone engine: only to move customers saved before the phone
     * engine over to it. It is loaded only while some customer still waits to be moved.
     */
    classic() {
      if (this.kind !== 'sface') return Promise.resolve(this.engine);
      if (!this.classicP) {
        this.classicP = (async () => { const w = new WorkerEngine(); await w.init(); this.classicReady = true; return w; })()
          .catch((e) => { console.warn('[vision] classic engine unavailable', e); this.classicFailed = true; return null; });
      }
      return this.classicP;
    }
    /** The classic engine's face code for one face (null if it is not loaded yet or sees no face). */
    async classicCode(source, box, wait) {
      if (this.kind !== 'sface') return null;
      if (!this.classicReady && !wait) { this.classic(); return null; }
      const eng = await this.classic();
      if (!eng) return null;
      const W = source.videoWidth || source.naturalWidth || source.width, H = source.videoHeight || source.naturalHeight || source.height;
      const side = Math.min(Math.max(box.width, box.height) * 2.2, W, H);
      const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
      const sx = Math.min(Math.max(0, cx - side / 2), W - side), sy = Math.min(Math.max(0, cy - side / 2), H - side);
      const c = document.createElement('canvas'); c.width = c.height = 256;
      c.getContext('2d').drawImage(source, sx, sy, side, side, 0, 0, 256, 256);
      const t0 = performance.now();
      const dets = await eng.detect(c, { inputSize: 224, scoreThreshold: 0.3 });
      this.stats.classicMs = Math.round(performance.now() - t0);
      if (!dets.length) return null;
      dets.sort((a, b) => b.box.width * b.box.height - a.box.width * a.box.height);
      return Array.from(dets[0].descriptor);
    }
    // Enroll from a still photo: detect one face in an <img> and return its descriptor + a square crop.
    async describeImage(img) {
      if (!this.ready) await this.init();
      const area = (b) => b.width * b.height;
      const spec = this.engine.hasSsd ? { accurate: true, minConfidence: 0.4 } : { inputSize: 512, scoreThreshold: 0.4, nativeWidth: 960, nativeScore: 0.5 };
      const dets = await this.engine.detect(img, spec);
      if (!dets.length) { const e = new Error('no_face'); e.code = 'no_face'; throw e; }
      dets.sort((a, b) => area(b.box) - area(a.box));
      if (dets.length > 1 && area(dets[1].box) > area(dets[0].box) * 0.6) { const e = new Error('many_faces'); e.code = 'many_faces'; throw e; }
      const b = dets[0].box, S = 160, pad = b.width * 0.2;
      const sx = Math.max(0, b.x - pad), sy = Math.max(0, b.y - pad);
      const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
      const sw = Math.min(iw - sx, b.width + pad * 2), sh = Math.min(ih - sy, b.height + pad * 2);
      const cv = document.createElement('canvas'); cv.width = S; cv.height = S;
      cv.getContext('2d').drawImage(img, sx, sy, sw, sh, 0, 0, S, S);
      const old = this.kind === 'sface' && SAVE_PC_CODES ? await this.classicCode(img, b, true).catch(() => null) : null;
      return { descriptor: Array.from(dets[0].descriptor), kind: this.kind || 'classic', old, photo: cv.toDataURL('image/jpeg', 0.82) };
    }
    /**
     * faces: [{id, descriptors (classic), sface (phone engine)}]. With the phone engine, customers who
     * have no phone-engine code yet wait in oldIndex until the classic engine recognises them for
     * certain; then they are moved over (maybeMove).
     */
    setIndex(faces) {
      this.faces = faces || [];
      const has = (a) => Array.isArray(a) && a.length;
      if (this.kind === 'sface') {
        this.index = FaceIndex.from(this.faces.filter((f) => has(f.sface)).map((f) => ({ id: f.id, descriptors: f.sface })));
        const waiting = this.faces.filter((f) => !has(f.sface) && has(f.descriptors));
        this.oldIndex = FaceIndex.from(waiting.map((f) => ({ id: f.id, descriptors: f.descriptors })));
        this.stats.toMove = waiting.length;
        if (waiting.length) this.classic(); // loads in the background
        else if (this.classicP) this.dropClassic();
      } else {
        this.index = FaceIndex.from(this.faces.filter((f) => has(f.descriptors)).map((f) => ({ id: f.id, descriptors: f.descriptors })));
        this.oldIndex = null;
      }
    }
    /** Certain match by the classic engine: keep this phone-engine code for the customer (moving over). */
    maybeMove(mo, f, v) {
      if (!this.o.onMove || !f.descriptor || !(mo.distance < 0.42) || !(mo.second - mo.distance >= 0.12)) return;
      const q = enrollmentQuality({ box: f.box, score: f.score, landmarks: f.landmarks, frameWidth: v.width, minSize: 70, minScore: 0.7 });
      if (!q.ok) return;
      this.index.add(mo.id, f.descriptor);
      this.oldIndex.entries = this.oldIndex.entries.filter((e) => e.id !== mo.id);
      this.stats.moved = (this.stats.moved || 0) + 1;
      this.stats.toMove = Math.max(0, (this.stats.toMove || 1) - 1);
      this.o.onMove(mo.id, Array.from(f.descriptor));
      if (!this.oldIndex.entries.length) this.dropClassic();
    }
    /** Everyone has moved to the phone engine: the classic engine is no longer needed (frees memory). */
    dropClassic() {
      const p = this.classicP;
      this.classicP = null; this.classicReady = false; this.oldIndex = null;
      if (p) p.then((w) => { try { if (w && w.w) w.w.terminate(); } catch (e) {} }).catch(() => {});
    }
    setCameras(cams, host) {
      this.lastCams = cams; this.host = host;
      const wanted = cams.filter((c) => c.enabled);
      const key = (c) => [c.id, c.kind, c.deviceId, c.url, c.name].join('|');
      for (const [id, v] of this.views) if (!wanted.find((c) => c.id === id && key(c) === key(v.cam))) { v.destroy(); this.views.delete(id); }
      for (const c of wanted) if (!this.views.has(c.id)) { const v = new CameraView(c, host); this.views.set(c.id, v); v.el.addEventListener('click', (e) => this.tap(v, e)); v.start(); if (v.nativeVideo) this.watchNativeVideo(); }
        else this.views.get(c.id).cam = c; // settings that need no restart (watch zone)
      // keep DOM order as configured
      for (const c of wanted) host.appendChild(this.views.get(c.id).el);
      host.dataset.n = String(Math.min(4, wanted.length));
    }
    /**
     * A tap on the live picture. On a face: a customer the camera knows is opened; anyone else can be
     * added as a new customer, with this face. (The tap area is a little bigger than the box: small
     * faces far from the camera are hard to hit with a finger.)
     */
    tap(v, e) {
      if (!this.o.onFaceTap || !v.onScreen || Date.now() - v.onScreen.at > 3000 || !v.width || !v.height) return;
      const r = v.overlay.getBoundingClientRect();
      if (!r.width || !r.height) return;
      const sc = Math.min(r.width / v.width, r.height / v.height); // the picture is fitted inside the tile
      const px = (e.clientX - r.left - (r.width - v.width * sc) / 2) / sc, py = (e.clientY - r.top - (r.height - v.height * sc) / 2) / sc;
      let best = null, bestD = Infinity;
      for (const f of v.onScreen.faces) {
        const b = f.box, pad = Math.max(b.width * 0.3, 22 / sc);
        if (px < b.x - pad || px > b.x + b.width + pad || py < b.y - pad || py > b.y + b.height + pad) continue;
        const d = Math.hypot(px - (b.x + b.width / 2), py - (b.y + b.height / 2));
        if (d < bestD) { bestD = d; best = f; }
      }
      if (!best) return;
      const id = best.id || null;
      let photo = ''; try { photo = v.crop(best.box); } catch (x) {}
      this.o.onFaceTap({ id, cam: v.cam, descriptor: !id && best.descriptor ? Array.from(best.descriptor) : null, kind: this.kind || 'classic', photo });
    }
    /** Close one camera and open it again from scratch (stuck picture, lost connection). */
    reloadCamera(id) {
      const v = this.views.get(id);
      if (!v || !this.host) return false;
      v.destroy(); this.views.delete(id);
      this.setCameras(this.lastCams || [], this.host);
      return this.views.has(id);
    }
    start() { if (this.running) return; this.running = true; this.loop(); }
    stop() { this.running = false; for (const v of this.views.values()) v.clearOverlay(); }

    async loop() {
      if (!this.running) return;
      const bg = hidden();
      // in the background: keep watching only if the owner wants it (Android app); otherwise rest
      if (bg && !bgWatch()) { await sleep(1000); this.loop(); return; }
      const s = this.o.settings();
      const started = performance.now();
      try {
        const views = [...this.views.values()].filter((v) => v.canDetect());
        if (this.ready && views.length) {
          const v = views[this.rr++ % views.length];
          // nothing moving and nobody in view: skip the (expensive) face check. A full check still
          // runs every few seconds, and any movement or a face brings full checks straight back.
          if (bg) await v.decodePending();
          const still = !this.enroll && Date.now() - v.lastFaceAt > 3000 && Date.now() - (v.lastCheck || 0) < (bg ? 8000 : 4000) && (await v.motion()) < 0.004;
          if (still) { this.stats.skipped++; v.fresh = false; } else { v.lastCheck = Date.now(); await this.detect(v, s, bg); }
        }
      } catch (e) { console.error('[vision]', e); }
      this.stats.loops++;
      // background: slower and nothing drawn; nobody in view for 10 s: look less often. Both save battery,
      // and a face brings it straight back to full speed.
      const idle = Date.now() - this.lastFaceAt > 10000;
      let every = bg ? Math.max(450, s.intervalMs || 250) : (s.intervalMs || 250);
      if (idle && !this.enroll) every = Math.max(every, bg ? 1500 : 700);
      const wait = Math.max(30, every / Math.max(1, this.views.size) - (performance.now() - started));
      await sleep(wait);
      this.loop();
    }

    async detect(v, s, background) {
      const t0 = performance.now();
      try { await this.detectOnce(v, s, background); } finally {
        this.stats.lastMs = Math.round(performance.now() - t0);
        this.stats.checkMsSum = (this.stats.checkMsSum || 0) + this.stats.lastMs; this.stats.checkCount = (this.stats.checkCount || 0) + 1;
      }
    }
    async detectOnce(v, s, background) {
      await v.decodePending();
      v.fresh = false;
      this.stats.detections++;
      if (background) this.stats.background++;
      const spec = s.mode === 'accurate'
        ? (this.engine.hasSsd ? { accurate: true, minConfidence: 0.5 } : { inputSize: 608, scoreThreshold: 0.45 })
        : { inputSize: 416, scoreThreshold: 0.4 }; // 0.4: finds faces in dim light too; who it is is checked separately
      // the closer look found someone far away a moment ago: keep looking closely while they are there
      // (an HD picture is searched at a larger size, or its small faces would be shrunk away again)
      const close = { inputSize: (v.width || 0) > 900 ? 832 : 608, scoreThreshold: 0.35 };
      if (s.mode !== 'accurate' && Date.now() < (v.closeUntil || 0)) Object.assign(spec, close);
      let dets;
      if (this.kind === 'sface') {
        // the phone engine finds far, small and dark faces at 640 px by itself: no second, closer look
        const nspec = { nativeWidth: s.mode === 'accurate' ? 960 : 640, nativeScore: 0.6 };
        const z = v.zoneRect();
        const t0 = performance.now();
        // find faces first; face codes only for the faces that need one (afterDetect)
        if (v.framed && v.nseq) dets = await this.engine.camera(v.cam.id, v.nseq, nspec, z ? { x: Math.round(z.x), y: Math.round(z.y), w: Math.round(z.w), h: Math.round(z.h) } : null, false);
        else {
          const { src, dx: zx, dy: zy } = v.detectSource();
          dets = await this.engine.detect(src, nspec);
          if (zx || zy) dets = dets.map((d) => ({ ...d, box: { ...d.box, x: d.box.x + zx, y: d.box.y + zy }, landmarks: d.landmarks.map((p) => ({ x: p.x + zx, y: p.y + zy })) }));
        }
        const L = this.engine.last || {};
        this.stats.engineMs = { find: Math.round(performance.now() - t0), decode: L.decodeMs, detect: L.detectMs };
        return this.afterDetect(v, s, background, dets);
      }
      const { src, dx, dy } = v.detectSource();
      dets = await this.engine.detect(src, spec);
      // no face found: look again more closely, for a face far from the camera or in poor light (finds
      // far faces the quick look misses). At most every 1.2 s, so it costs little.
      if (!dets.length && !this.enroll && s.retry !== false && spec.inputSize < close.inputSize && Date.now() - (v.retryAt || 0) > 1200) {
        v.retryAt = Date.now(); this.stats.retries = (this.stats.retries || 0) + 1;
        dets = await this.engine.detect(src, close);
        if (dets.length) { this.stats.retryFound = (this.stats.retryFound || 0) + 1; v.closeUntil = Date.now() + 6000; }
      } else if (dets.length && spec.inputSize === close.inputSize && s.mode !== 'accurate') {
        this.stats.closeChecks = (this.stats.closeChecks || 0) + 1;
        if (dets.some((d) => d.box.width < 0.11 * (v.width || 640))) v.closeUntil = Date.now() + 6000; // still far: stay close
      }
      if (dx || dy) dets = dets.map((d) => ({ ...d, box: { ...d.box, x: d.box.x + dx, y: d.box.y + dy }, landmarks: d.landmarks.map((p) => ({ x: p.x + dx, y: p.y + dy })) }));
      return this.afterDetect(v, s, background, dets);
    }
    async afterDetect(v, s, background, dets) {
      // the phone engine's face codes hold up on much smaller faces (tested down to about 27 px across)
      const minFace = this.kind === 'sface' ? Math.min(s.minFace || 24, 24) : (s.minFace || 45);
      const threshold = s.threshold || 0.5, margin = s.margin || 0.04;
      // per face: 'id' sure, 'unsure' (close to someone, or between two people), 'unknown' clearly new
      const labelOf = (m) => m.id ? m.id : (m.ambiguous || m.distance < threshold + 0.06) ? 'unsure' : 'unknown';
      const now = Date.now();
      const faces = dets.map((d) => ({ box: { ...d.box }, score: d.score, descriptor: d.descriptor, landmarks: d.landmarks, id: null, color: '#9aa0a6', label: '' }));
      let big = faces.filter((f) => f.box.width >= minFace); // smaller: too far to trust
      if (!this.enroll) v.tracker.update(big, now);
      if (dets.from) {
        // Phone engine: a face recognised for certain a moment ago, still in the same place, keeps its
        // face code (checked again every second); only new or unsure faces are coded now. With a
        // customer standing at the counter, most checks then only look for faces (fast).
        const t1 = performance.now();
        const need = big.filter((f) => this.enroll || !f.track || !f.track.sure || !f.track.lastCode || now - (f.track.codedAt || 0) > 1000);
        if (need.length) {
          const codes = await this.engine.codes(dets.from, need).catch(() => []);
          need.forEach((f, i) => {
            f.descriptor = codes[i] ? Float32Array.from(codes[i]) : null;
            const t = f.track;
            if (t && f.descriptor) { t.lastCode = f.descriptor; t.codedAt = now; t.descs.push(f.descriptor); if (t.descs.length > 4) t.descs.shift(); }
          });
        }
        for (const f of big) if (!f.descriptor && f.track && f.track.lastCode && !need.includes(f)) { f.descriptor = f.track.lastCode; f.reused = true; }
        this.stats.coded = (this.stats.coded || 0) + need.length;
        this.stats.reused = (this.stats.reused || 0) + (big.length - need.length);
        if (this.stats.engineMs) { this.stats.engineMs.codes = need.length ? Math.round(performance.now() - t1) : 0; this.stats.engineMs.total = this.stats.engineMs.find + this.stats.engineMs.codes; }
        big = big.filter((f) => f.descriptor);
      }
      const primary = big.slice().sort((a, b) => b.box.width * b.box.height - a.box.width * a.box.height)[0];
      for (const f of big) {
        const m = this.index.match(f.descriptor, { threshold, margin });
        f.match = m; f.ambiguous = m.ambiguous; f.distance = m.distance;
        let lab = labelOf(m);
        // the owner said "not this person" for a face like this one: do not put that name on it again
        if (lab !== 'unknown' && lab !== 'unsure' && this.isCorrected(lab, f.descriptor)) lab = 'unsure';
        // the same face over the last few checks, averaged: steadier in poor light or at an angle
        const t = f.track;
        if (t && t.descs.length >= 2) {
          const mm = this.index.match(meanDescriptor(t.descs), { threshold, margin });
          const ml = labelOf(mm);
          if (ml !== 'unknown' && ml !== 'unsure' && (lab === 'unknown' || lab === 'unsure' || lab === ml)) lab = ml;
        }
        // moving to the phone engine: a face it does not know may be a customer only the classic engine knows yet
        // (at most 3 classic checks per person in view, so passers-by cost little)
        if (this.kind === 'sface' && t && (lab === 'unknown' || lab === 'unsure') && this.oldIndex && this.oldIndex.size && f.descriptor && !this.classicFailed) {
          if (Date.now() - (t.oldAt || 0) > 1200 && (t.oldTries || 0) < 3) {
            t.oldAt = Date.now();
            const od = await this.classicCode(v.display, f.box);
            if (this.classicReady) { t.oldTries = (t.oldTries || 0) + 1; t.oldChecked = true; } // looked (even if it saw no face)
            if (od) {
              this.stats.oldChecks = (this.stats.oldChecks || 0) + 1;
              const mo = this.oldIndex.match(od, { threshold, margin });
              if (mo.id) { t.oldId = mo.id; t.oldIdAt = Date.now(); this.maybeMove(mo, f, v); }
            }
          }
          if (t.oldId && Date.now() - t.oldIdAt < 4000) lab = t.oldId;
        }
        f.vote = t ? t.voter.push(lab) : null;
        const shown = f.vote && f.vote !== 'unknown' && f.vote !== 'unsure' ? f.vote : (lab !== 'unknown' && lab !== 'unsure' ? lab : null);
        f.id = shown;
        if (shown) {
          const info = this.o.labelFor(shown) || { name: '?', due: 0 };
          f.color = info.due > 0 ? '#ff5a4e' : '#2fd38a';
          f.label = info.label || info.name;
        } else { f.color = '#f5a524'; f.label = '?'; }
      }
      if (background) { if (!v.blank) { v.clearOverlay(); v.blank = true; } } else { v.draw(faces); v.blank = false; }
      if (faces.length) { this.stats.faces++; this.lastFaceAt = Date.now(); }
      this.lastFaces = faces.map((f) => ({ box: f.box, cam: v.cam.id, id: f.id })); // diagnostics / tests
      v.onScreen = { at: Date.now(), faces }; // what is on screen now: a tap on a face opens that person
      this.o.onFaceCount && this.o.onFaceCount(v.cam.id, faces.length);

      if (this.enroll) { this.enrollStep(v, primary); return; }

      if (primary) v.lastFaceAt = now;
      // every person in view is recognised and recorded, not only the nearest one
      for (const f of big) {
        const t = f.track, voted = f.vote;
        if (t) t.sure = voted && voted !== 'unknown' && voted !== 'unsure' ? voted : null;
        if (voted && voted !== 'unknown' && voted !== 'unsure') {
          t.unknownSince = 0;
          if (f.descriptor) { if (!this.lastSeenCode) this.lastSeenCode = new Map(); this.lastSeenCode.set(voted, { code: Array.from(f.descriptor), kind: this.kind || 'classic', at: Date.now() }); }
          this.stats.recognized = (this.stats.recognized || 0) + 1;
          this.o.onRecognized(voted, v.cam, f === primary);
          this.maybeLearn(voted, f, v, s);
        } else if (f === primary && voted === 'unknown' && !f.ambiguous) {
          if (!t.unknownSince) t.unknownSince = now;
          // while customers are still being moved, wait for the classic engine's look first (never more than 6 s)
          const waitClassic = this.kind === 'sface' && this.oldIndex && this.oldIndex.size && !this.classicFailed && !t.oldChecked && now - t.unknownSince <= 6000;
          if (!waitClassic && !t.unknownReported && now - t.unknownSince > 1500) {
            const q = enrollmentQuality({ box: f.box, score: f.score, landmarks: f.landmarks, frameWidth: v.width });
            if (q.ok) {
              t.unknownReported = true;
              const info = { cam: v.cam, descriptor: Array.from(f.descriptor), kind: this.kind || 'classic', photo: v.crop(f.box) };
              // (the classic code too, for a PC: off while the app is for Android phones only)
              if (this.kind === 'sface' && SAVE_PC_CODES) this.classicCode(v.display, f.box, true).then((od) => { info.old = od; }).catch(() => {});
              this.o.onUnknown(info);
            }
          }
        }
      }
    }

    /** What "not this person" needs: the face last seen as this customer, and a look learned from it. */
    forCorrection(id) {
      const seen = this.lastSeenCode && this.lastSeenCode.get(id);
      const l = this.lastLearned && this.lastLearned.get(id);
      const fresh = (x) => x && Date.now() - x.at < 15 * 60000;
      return { code: fresh(seen) ? seen.code : null, kind: (seen && seen.kind) || this.kind || 'classic', learned: fresh(l) ? l.code : null };
    }
    /** Remember a wrong name (last 50, 30 days, kept on this phone) and stop learning that customer for an hour. */
    corrected(wrongId, code) {
      if (!this.learnedAt) this.learnedAt = new Map();
      this.learnedAt.set(wrongId, Date.now() + 3600000);
      if (this.lastLearned) this.lastLearned.delete(wrongId);
      if (this.lastSeenCode) this.lastSeenCode.delete(wrongId);
      if (!code) return;
      const list = this.corrections().concat([{ id: wrongId, code: Array.from(code).map((n) => Math.round(n * 1e4) / 1e4), kind: this.kind || 'classic', at: Date.now() }]).slice(-50);
      this.corr = list;
      try { localStorage.setItem('fl.corrections', JSON.stringify(list)); } catch (e) {}
    }
    corrections() {
      if (!this.corr) { try { this.corr = JSON.parse(localStorage.getItem('fl.corrections') || '[]'); } catch (e) { this.corr = []; } }
      const old = Date.now() - 30 * 86400000;
      this.corr = (Array.isArray(this.corr) ? this.corr : []).filter((c) => c && c.at > old && Array.isArray(c.code));
      return this.corr;
    }
    isCorrected(id, d) {
      if (!d) return false;
      const k = this.kind || 'classic';
      return this.corrections().some((c) => c.id === id && c.kind === k && c.code.length === d.length && distance(c.code, d) < 0.25);
    }

    /**
     * A customer seen certainly, from a new angle or in different light: keep that look too, so this
     * camera knows them better next time. Very strict, so a wrong person is never learned.
     */
    maybeLearn(id, f, v, s) {
      if (s.learn === false || !this.o.onLearn || f.reused || !f.match || f.match.id !== id) return;
      if (!this.learnedAt) this.learnedAt = new Map();
      if (Date.now() - (this.learnedAt.get(id) || 0) < (root.__flLearnEveryMs || 10 * 60000)) return;
      const quality = enrollmentQuality({ box: f.box, score: f.score, landmarks: f.landmarks, frameWidth: v.width, minSize: 80, minScore: 0.7 });
      if (!shouldLearn({ match: { ...f.match, vec: f.descriptor }, stored: this.index.vectorsOf(id), quality })) return;
      this.learnedAt.set(id, Date.now());
      this.index.add(id, f.descriptor);
      if (!this.lastLearned) this.lastLearned = new Map();
      this.lastLearned.set(id, { code: Array.from(f.descriptor), at: Date.now() });
      this.stats.learned = (this.stats.learned || 0) + 1;
      this.o.onLearn(id, Array.from(f.descriptor), this.kind || 'classic');
    }

    /** Enrollment: collect diverse, good-quality samples of the largest face. */
    beginEnroll({ onSample, onHint, max = 6 }) { this.enroll = { onSample, onHint, max, samples: [], last: 0 }; }
    endEnroll() { this.enroll = null; for (const v of this.views.values()) v.tracker.reset(); }
    enrollStep(v, f) {
      const e = this.enroll;
      if (e.samples.length >= e.max) return;
      if (!f) { e.onHint(['no_face']); return; }
      const q = enrollmentQuality({ box: f.box, score: f.score, landmarks: f.landmarks, frameWidth: v.width });
      if (!q.ok) { e.onHint(q.reasons); return; }
      const now = Date.now();
      const d = Array.from(f.descriptor);
      // same person check: must stay close to first sample, but differ a bit from the others
      if (e.samples.length && distance(d, e.samples[0]) > 0.55) { e.onHint(['face_only_one']); return; }
      if (now - e.last < 400 || e.samples.some((s) => distance(s, d) < 0.06)) { e.onHint([]); return; }
      e.samples.push(d); e.last = now;
      e.onHint([]);
      const sample = { descriptor: d, kind: this.kind || 'classic', photo: v.crop(f.box), count: e.samples.length };
      if (this.kind === 'sface' && SAVE_PC_CODES) this.classicCode(v.display, f.box, true).then((od) => { sample.old = od; }).catch(() => {});
      e.onSample(sample);
    }
    get cameraCount() { return this.views.size; }
  }

  root.Vision = Vision;
})(window);
