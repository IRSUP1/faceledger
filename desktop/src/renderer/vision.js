/*
 * Cameras + face recognition in the page.
 * - USB/built-in cameras via getUserMedia
 * - CCTV/IP cameras: JPEG frames decoded by ffmpeg in the main process
 * Detection runs round-robin over cameras; results are smoothed per camera with
 * a TemporalVoter so a single bad frame never shows the wrong customer.
 */
(function (root) {
  'use strict';
  const { FaceIndex, TemporalVoter, enrollmentQuality, distance } = root.FLMatcher;
  // Android app: the phone's own camera also arrives as JPEG frames from the native reader
  const framed = (cam) => cam.kind !== 'webcam' || !!(root.fl && root.fl.nativeWebcam);
  const hidden = () => typeof document !== 'undefined' && document.hidden;
  const bgWatch = () => !!(root.fl && root.fl.watchInBackground && root.fl.watchInBackground());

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
      if (!framed(cam)) {
        this.display = document.createElement('video');
        this.display.muted = true; this.display.playsInline = true;
      } else {
        this.display = document.createElement('canvas');
        this.dctx = this.display.getContext('2d', { willReadFrequently: true });
      }
      this.display.className = 'display';
      this.el.prepend(this.display);
      host.appendChild(this.el);
      this.voter = new TemporalVoter({ window: 5, need: 3 });
      this.ready = false; this.stopped = false; this.fresh = false;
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
      if (framed(this.cam)) return; // frames arrive via onFrame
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
      if (!this.stopped) this.retryTimer = setTimeout(() => this.start(), 5000);
    }
    async onFrame(bytes) {
      // in the background nothing is shown: keep only the newest picture and decode it when it is checked
      if (hidden()) { this.pending = bytes; this.ready = true; this.fresh = true; if (this.status !== 'live') this.setStatus('live'); return; }
      this.pending = null;
      return this.decode(bytes);
    }
    async decodePending() { if (this.pending) { const b = this.pending; this.pending = null; await this.decode(b); this.fresh = true; } }
    async decode(bytes) {
      try {
        const bmp = await createImageBitmap(new Blob([bytes], { type: 'image/jpeg' }));
        if (this.display.width !== bmp.width || this.display.height !== bmp.height) { this.display.width = bmp.width; this.display.height = bmp.height; }
        this.dctx.drawImage(bmp, 0, 0);
        bmp.close();
        this.ready = true; this.fresh = true;
        if (this.status !== 'live') this.setStatus('live');
      } catch (e) { /* corrupt frame - skip */ }
    }
    get width() { return framed(this.cam) ? this.display.width : this.display.videoWidth; }
    get height() { return framed(this.cam) ? this.display.height : this.display.videoHeight; }
    canDetect() { return this.ready && this.width > 0 && (framed(this.cam) ? this.fresh : this.display.readyState >= 2); }
    crop(box) {
      const side = Math.min(Math.max(box.width, box.height) * 1.7, this.width, this.height);
      const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
      const sx = Math.min(Math.max(0, cx - side / 2), this.width - side), sy = Math.min(Math.max(0, cy - side / 2), this.height - side);
      const c = document.createElement('canvas'); c.width = c.height = 160;
      c.getContext('2d').drawImage(this.display, sx, sy, side, side, 0, 0, 160, 160);
      return c.toDataURL('image/jpeg', 0.8);
    }
    draw(faces) {
      const w = this.width, h = this.height;
      if (this.overlay.width !== w || this.overlay.height !== h) { this.overlay.width = w; this.overlay.height = h; }
      const ctx = this.octx;
      ctx.clearRect(0, 0, w, h);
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
    clearOverlay() { this.octx.clearRect(0, 0, this.overlay.width, this.overlay.height); }
    destroy() {
      this.stopped = true;
      clearTimeout(this.retryTimer);
      if (this.stream) this.stream.getTracks().forEach((tr) => tr.stop());
      this.el.remove();
    }
  }

  class Vision {
    constructor(opts) {
      this.o = opts; // {onRecognized(id, cam), onUnknown(info), onFaceCount(n), labelFor(id), settings()}
      this.views = new Map();
      this.index = new FaceIndex();
      this.ready = false; this.running = false; this.rr = 0; this.enroll = null;
      this.stats = { loops: 0, detections: 0, background: 0, faces: 0 }; // for tests and diagnostics
      this.lastFaceAt = 0;
      root.fl.on('cam-frame', (id, bytes) => {
        const v = this.views.get(id);
        const done = () => root.fl.ackFrame(id);
        if (v) v.onFrame(bytes).finally(done); else done();
      });
      root.fl.on('cam-status', (id, st, detail) => { const v = this.views.get(id); if (v) v.setStatus(st === 'live' ? (v.ready ? 'live' : 'connecting') : st, detail); });
    }
    async init() {
      const tf = faceapi.tf;
      // Android app: use the CPU (WebAssembly) engine. Android's web view only runs GPU work while the
      // app is on screen, so the GPU engine would stop recognising in the background.
      // Everywhere else the GPU engine (WebGL) is used: faster on PCs.
      let backend = 'webgl';
      const W = root.FL_TF_WASM;
      if (root.fl && root.fl.nativeDevice && W && tf.setWasmPaths) {
        try {
          const simd = 'data:application/wasm;base64,' + W.simd, plain = 'data:application/wasm;base64,' + W.plain;
          tf.setWasmPaths({ 'tfjs-backend-wasm.wasm': plain, 'tfjs-backend-wasm-simd.wasm': simd, 'tfjs-backend-wasm-threaded-simd.wasm': simd });
          if (await tf.setBackend('wasm')) backend = 'wasm';
        } catch (e) { console.warn('[vision] wasm engine unavailable', e); }
      }
      if (backend === 'webgl') { try { await tf.setBackend('webgl'); } catch (e) { /* falls back to cpu */ } }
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
        await Promise.all([
          faceapi.nets.tinyFaceDetector.loadFromUri(url),
          faceapi.nets.ssdMobilenetv1.loadFromUri(url),
          faceapi.nets.faceLandmark68Net.loadFromUri(url),
          faceapi.nets.faceRecognitionNet.loadFromUri(url),
        ]);
      }
      // warm up: the first run prepares the GPU programs (seconds on a phone); do it now, while
      // "loading" is shown, instead of when the first customer walks in
      try {
        const c = document.createElement('canvas'); c.width = c.height = 160;
        const g = c.getContext('2d'); g.fillStyle = '#888'; g.fillRect(0, 0, 160, 160);
        await faceapi.detectAllFaces(c, new faceapi.TinyFaceDetectorOptions({ inputSize: 416, scoreThreshold: 0.5 }));
        await faceapi.nets.faceLandmark68Net.detectLandmarks(c);
        await faceapi.computeFaceDescriptor(c);
      } catch (e) { /* warm-up is only an optimisation */ }
      this.ready = true;
      this.backend = tf.getBackend();
    }
    // Enroll from a still photo: detect one face in an <img> and return its descriptor + a square crop.
    async describeImage(img) {
      if (!this.ready) await this.init();
      const area = (b) => b.width * b.height;
      const useSsd = faceapi.nets.ssdMobilenetv1 && faceapi.nets.ssdMobilenetv1.isLoaded;
      const opts = useSsd ? new faceapi.SsdMobilenetv1Options({ minConfidence: 0.4 }) : new faceapi.TinyFaceDetectorOptions({ inputSize: 512, scoreThreshold: 0.4 });
      const dets = await faceapi.detectAllFaces(img, opts).withFaceLandmarks().withFaceDescriptors();
      if (!dets.length) { const e = new Error('no_face'); e.code = 'no_face'; throw e; }
      dets.sort((a, b) => area(b.detection.box) - area(a.detection.box));
      if (dets.length > 1 && area(dets[1].detection.box) > area(dets[0].detection.box) * 0.6) { const e = new Error('many_faces'); e.code = 'many_faces'; throw e; }
      const b = dets[0].detection.box, S = 160, pad = b.width * 0.2;
      const sx = Math.max(0, b.x - pad), sy = Math.max(0, b.y - pad);
      const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
      const sw = Math.min(iw - sx, b.width + pad * 2), sh = Math.min(ih - sy, b.height + pad * 2);
      const cv = document.createElement('canvas'); cv.width = S; cv.height = S;
      cv.getContext('2d').drawImage(img, sx, sy, sw, sh, 0, 0, S, S);
      return { descriptor: Array.from(dets[0].descriptor), photo: cv.toDataURL('image/jpeg', 0.82) };
    }
    setIndex(faces) { this.index = FaceIndex.from(faces); }
    setCameras(cams, host) {
      const wanted = cams.filter((c) => c.enabled);
      const key = (c) => [c.id, c.kind, c.deviceId, c.url, c.name].join('|');
      for (const [id, v] of this.views) if (!wanted.find((c) => c.id === id && key(c) === key(v.cam))) { v.destroy(); this.views.delete(id); }
      for (const c of wanted) if (!this.views.has(c.id)) { const v = new CameraView(c, host); this.views.set(c.id, v); v.start(); }
      // keep DOM order as configured
      for (const c of wanted) host.appendChild(this.views.get(c.id).el);
      host.dataset.n = String(Math.min(4, wanted.length));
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
          await this.detect(v, s, bg);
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
      try { await this.detectOnce(v, s, background); } finally { this.stats.lastMs = Math.round(performance.now() - t0); }
    }
    async detectOnce(v, s, background) {
      await v.decodePending();
      v.fresh = false;
      this.stats.detections++;
      if (background) this.stats.background++;
      const ssd = faceapi.nets.ssdMobilenetv1.isLoaded;
      const opts = s.mode === 'accurate'
        ? (ssd ? new faceapi.SsdMobilenetv1Options({ minConfidence: 0.5 }) : new faceapi.TinyFaceDetectorOptions({ inputSize: 608, scoreThreshold: 0.45 }))
        : new faceapi.TinyFaceDetectorOptions({ inputSize: background ? 320 : 416, scoreThreshold: 0.5 });
      const dets = await faceapi.detectAllFaces(v.display, opts).withFaceLandmarks().withFaceDescriptors();
      const minFace = s.minFace || 60;
      const faces = dets.map((d) => {
        const box = d.detection.box;
        const f = { box: { x: box.x, y: box.y, width: box.width, height: box.height }, score: d.detection.score, descriptor: d.descriptor, landmarks: d.landmarks.positions, id: null, color: '#9aa0a6', label: '' };
        if (box.width < minFace) return f; // too far to trust
        const m = this.index.match(d.descriptor, { threshold: s.threshold || 0.5, margin: s.margin || 0.04 });
        f.id = m.id; f.ambiguous = m.ambiguous; f.distance = m.distance;
        if (m.id) {
          const info = this.o.labelFor(m.id) || { name: '?', due: 0 };
          f.color = info.due > 0 ? '#ff5a4e' : '#2fd38a';
          f.label = info.label || info.name;
        } else { f.color = '#f5a524'; f.label = '?'; }
        return f;
      });
      if (background) { if (!v.blank) { v.clearOverlay(); v.blank = true; } } else { v.draw(faces); v.blank = false; }
      if (faces.length) { this.stats.faces++; this.lastFaceAt = Date.now(); }
      this.o.onFaceCount && this.o.onFaceCount(v.cam.id, faces.length);
      const primary = faces.filter((f) => f.box.width >= minFace).sort((a, b) => b.box.width * b.box.height - a.box.width * a.box.height)[0];

      if (this.enroll) { this.enrollStep(v, primary); return; }

      const voted = v.voter.push(primary ? (primary.id || 'unknown') : null);
      const now = Date.now();
      if (primary) v.lastFaceAt = now;
      if (voted && voted !== 'unknown') {
        v.unknownSince = 0;
        this.o.onRecognized(voted, v.cam);
      } else if (voted === 'unknown' && primary && !primary.id && !primary.ambiguous) {
        if (!v.unknownSince) v.unknownSince = now;
        if (!v.unknownReported && now - v.unknownSince > 1500) {
          const q = enrollmentQuality({ box: primary.box, score: primary.score, landmarks: primary.landmarks, frameWidth: v.width });
          if (q.ok) {
            v.unknownReported = true;
            this.o.onUnknown({ cam: v.cam, descriptor: Array.from(primary.descriptor), photo: v.crop(primary.box) });
          }
        }
      }
      if (!primary && now - v.lastFaceAt > 3000) { v.unknownSince = 0; v.unknownReported = false; v.voter.reset(); }
    }

    /** Enrollment: collect diverse, good-quality samples of the largest face. */
    beginEnroll({ onSample, onHint, max = 6 }) { this.enroll = { onSample, onHint, max, samples: [], last: 0 }; }
    endEnroll() { this.enroll = null; for (const v of this.views.values()) { v.voter.reset(); v.unknownReported = false; } }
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
      e.onSample({ descriptor: d, photo: v.crop(f.box), count: e.samples.length });
    }
    get cameraCount() { return this.views.size; }
  }

  root.Vision = Vision;
})(window);
