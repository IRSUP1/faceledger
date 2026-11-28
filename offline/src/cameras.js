/*
 * Wi-Fi / IP cameras for the offline edition.
 *
 * A web page cannot open RTSP connections, so the pictures come from one of two places:
 *   - inside the Android app: the native FLCamera plugin (Android's own RTSP player + MJPEG reader)
 *   - on a PC: the FaceLedger Camera Helper (the camera-bridge program in local mode, ffmpeg),
 *     reached at http://127.0.0.1:47321
 * Either way each picture reaches the recogniser as a 'cam-frame' (id, jpegBytes) event —
 * the same contract the desktop edition uses — and the page acknowledges it with ackFrame(id)
 * before the next one is sent, so a slow phone never builds up a backlog.
 */
export const HELPER = 'http://127.0.0.1:47321';

const SOI0 = 0xff, SOI1 = 0xd8, EOI1 = 0xd9;
const tr = (k) => (window.I18N && window.I18N.t ? window.I18N.t(k) : k);

function nativeCap() {
  const cap = window.Capacitor;
  return cap && cap.isNativePlatform && cap.isNativePlatform() && cap.Plugins && cap.Plugins.FLCamera ? cap : null;
}

function b64ToBytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Split a growing byte buffer into complete JPEGs (SOI ... EOI). */
function splitJpegs(buf) {
  const frames = [];
  let start = -1, i = 0;
  for (; i < buf.length - 1; i++) {
    if (start < 0) { if (buf[i] === SOI0 && buf[i + 1] === SOI1) start = i; }
    else if (buf[i] === SOI0 && buf[i + 1] === EOI1) { frames.push(buf.slice(start, i + 2)); start = -1; i++; }
  }
  const rest = start >= 0 ? buf.slice(start) : (buf.length && buf[buf.length - 1] === SOI0 ? buf.slice(-1) : new Uint8Array(0));
  return { frames, rest: rest.length > 8 * 1024 * 1024 ? new Uint8Array(0) : rest };
}

export function createCameraManager({ emit, getCameras, helper = HELPER, keepInBackground = () => false }) {
  const running = new Map(); // id -> { url, stop }
  const busy = new Map();
  const status = new Map();
  let listenersReady = false;

  const setStatus = (id, s, detail) => { status.set(id, s); emit('cam-status', id, s, detail || ''); };
  const deliver = (id, bytes, nseq) => {
    if (busy.get(id)) return false; // the page is still working on the previous picture
    busy.set(id, true);
    if (status.get(id) !== 'live') setStatus(id, 'live');
    emit('cam-frame', id, bytes, nseq); // nseq: the app's own number for this picture (its face engine uses it)
    return true;
  };

  // ---------- Android: native plugin ----------
  function nativeListeners(cap) {
    if (listenersReady) return;
    listenersReady = true;
    cap.addListener('FLCamera', 'frame', (d) => {
      if (!d || !running.has(d.id)) return;
      if (d.jpeg) { deliver(d.id, b64ToBytes(d.jpeg)); return; }
      // the picture itself is a plain image file served by the app (no text to decode: sharper pictures, more of them)
      if (busy.get(d.id)) return;
      fetch(`/_flcam/${encodeURIComponent(d.id)}/${d.seq}`, { cache: 'no-store' })
        .then((r) => (r.ok ? r.arrayBuffer() : null))
        .then((b) => { if (b && running.has(d.id)) { if (!deliver(d.id, new Uint8Array(b), d.seq)) ack0(d.id); } else ack0(d.id); })
        .catch(() => ack0(d.id));
    });
    cap.addListener('FLCamera', 'status', (d) => { if (d && running.has(d.id) && d.status !== 'live') setStatus(d.id, d.status, d.detail); });
    // what the camera really sends (picture size, pictures per second), measured on the phone
    cap.addListener('FLCamera', 'recording', (d) => { if (d) emit('cam-recording', d.id, d); });
    cap.addListener('FLCamera', 'info', (d) => { if (d && running.has(d.id)) emit('cam-info', d.id, { width: d.width, height: d.height, fps: d.fps }); });
  }

  // Android app: the full-quality video is shown by the app itself, laid over the camera's tile
  const placed = new Map();
  function place(id, r) {
    const cap = nativeCap(); if (!cap) return;
    const key = JSON.stringify(r);
    if (placed.get(id) === key) return; // unchanged
    placed.set(id, key);
    cap.nativePromise('FLCamera', 'view', { id, ...r }).catch(() => {});
  }
  // Android app: recording (see Recorder.java)
  function rec(method, o) {
    const cap = nativeCap();
    if (!cap) return Promise.reject(new Error('rec_not_supported'));
    nativeListeners(cap);
    return cap.nativePromise('FLCamera', method, o || {});
  }
  function overlay(id, o) { const cap = nativeCap(); if (cap) cap.nativePromise('FLCamera', 'overlay', { id, ...o }).catch(() => {}); }
  function startNative(cap, c) {
    nativeListeners(cap);
    setStatus(c.id, 'connecting');
    cap.nativePromise('FLCamera', 'start', { id: c.id, url: c.url, fps: c.fps || 4, width: c.width || 960, pull: true })
      .catch((e) => setStatus(c.id, 'error', (e && e.message) || String(e)));
    return () => { cap.nativePromise('FLCamera', 'stop', { id: c.id }).catch(() => {}); };
  }

  // ---------- PC: the Camera Helper ----------
  function startHelper(c) {
    let stopped = false, ctl = null;
    const url = `${helper}/stream?fps=${c.fps || 10}&width=${c.width || 1280}&url=${encodeURIComponent(c.url)}`;
    const why = async () => {
      try { const s = await (await fetch(`${helper}/stream-status?url=${encodeURIComponent(c.url)}`)).json(); return s.detail || ''; } catch (e) { return ''; }
    };
    (async () => {
      while (!stopped) {
        setStatus(c.id, 'connecting');
        let gotFrame = false;
        try {
          ctl = new AbortController();
          const r = await fetch(url, { signal: ctl.signal });
          if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'HTTP ' + r.status);
          const reader = r.body.getReader();
          let buf = new Uint8Array(0), last = Date.now();
          const watchdog = setInterval(async () => {
            if (Date.now() - last > 12000) { const d = await why(); if (!stopped) setStatus(c.id, 'error', d || tr('cam_no_picture')); }
          }, 4000);
          try {
            for (;;) {
              const { value, done } = await reader.read();
              if (done || stopped) break;
              const joined = new Uint8Array(buf.length + value.length);
              joined.set(buf); joined.set(value, buf.length);
              const { frames, rest } = splitJpegs(joined);
              buf = rest;
              if (frames.length) { last = Date.now(); gotFrame = true; deliver(c.id, frames[frames.length - 1]); } // newest picture only
            }
          } finally { clearInterval(watchdog); }
        } catch (e) {
          if (stopped) return;
          const helperDown = e instanceof TypeError; // fetch could not reach the helper at all
          setStatus(c.id, 'error', helperDown ? tr('helper_not_running') : String(e.message || e));
        }
        if (!stopped) await new Promise((r) => setTimeout(r, gotFrame ? 1000 : 5000));
      }
    })();
    return () => { stopped = true; if (ctl) ctl.abort(); };
  }

  function wanted() {
    const native = !!nativeCap();
    return (getCameras() || []).filter((c) => c.enabled && (
      (c.kind === 'stream' && c.url && !c.bridgeId)
      // Android app: the phone's own camera goes through the native reader as well
      // Android app, in the background: the phone's own camera through the native reader
      // (on screen it is live video in the page, much smoother)
      || (native && c.kind === 'webcam' && document.hidden && keepInBackground())))
      .map((c) => (c.kind === 'webcam' ? { ...c, url: 'phone:' + (c.facing === 'user' ? 'front' : 'back'), fps: 6, width: 720 }
        // a smooth picture: ~12 pictures a second (the camera's own stream is unchanged; the recogniser
        // still checks at its own pace, and in the background the native side drops to 3 a second)
        // Android: the video itself is shown by the app at full quality, so the pictures sent here are
        // only for face recognition (8 a second is plenty); the phone camera still needs 15
        : { ...c, fps: native ? (/^rtsp:/i.test(c.url || '') && !window.__flNoNativeVideo ? 8 : 15) : 10, width: native ? 1280 : (c.width || 1280) }));
  }

  function sync() {
    const want = new Map(wanted().map((c) => [c.id, c]));
    for (const [id, r] of running) {
      const c = want.get(id);
      if (!c || c.url !== r.url || (c.fps || 4) !== r.fps) { r.stop(); running.delete(id); busy.delete(id); status.delete(id); }
    }
    const cap = nativeCap();
    for (const c of want.values()) {
      if (running.has(c.id)) continue;
      const stop = cap ? startNative(cap, c) : startHelper(c);
      running.set(c.id, { url: c.url, fps: c.fps || 4, stop });
    }
  }

  /** The reload button: close this camera's connection and open it again. */
  function restart(id) {
    const r = running.get(id);
    if (r) { r.stop(); running.delete(id); busy.delete(id); status.delete(id); placed.delete(id); }
    sync();
    return running.has(id);
  }

  function stopAll() { for (const r of running.values()) r.stop(); running.clear(); busy.clear(); }

  // a backgrounded phone should not keep pulling video: stop, and pick up again when the app returns
  // hidden app: keep the cameras only when background watching is on (they then send fewer pictures)
  // Android app: hidden -> keep watching (the phone camera moves to the native reader) or rest; shown -> back
  if (nativeCap()) document.addEventListener('visibilitychange', () => { if (document.hidden && !keepInBackground()) stopAll(); else sync(); });

  // a picture the page could not take (gone, or still busy): tell the camera reader so it keeps sending
  function ack0(id) { const cap = nativeCap(); if (cap && running.has(id)) cap.nativePromise('FLCamera', 'ack', { id }).catch(() => {}); }

  function ack(id) {
    busy.set(id, false);
    const cap = nativeCap();
    if (cap && running.has(id)) cap.nativePromise('FLCamera', 'ack', { id }).catch(() => {});
  }

  async function snapshot(url) {
    const cap = nativeCap();
    if (cap) { const r = await cap.nativePromise('FLCamera', 'snapshot', { url }); return 'data:image/jpeg;base64,' + r.jpeg; }
    let res;
    try { res = await fetch(`${helper}/snapshot?url=${encodeURIComponent(url)}`); } catch (e) { throw new Error(tr('helper_not_running')); }
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'HTTP ' + res.status);
    const blob = await res.blob();
    return new Promise((resolve) => { const fr = new FileReader(); fr.onload = () => resolve(fr.result); fr.readAsDataURL(blob); });
  }

  async function scan() {
    const cap = nativeCap();
    if (cap) return cap.nativePromise('FLCamera', 'scan', {});
    try { return await (await fetch(`${helper}/scan`)).json(); } catch (e) { throw new Error(tr('helper_not_running')); }
  }

  async function helperInfo() {
    if (nativeCap()) return { native: true, available: true };
    try {
      const r = await fetch(`${helper}/status`, { signal: AbortSignal.timeout ? AbortSignal.timeout(2500) : undefined });
      const j = await r.json();
      return { native: false, available: true, version: j.version };
    } catch (e) { return { native: false, available: false }; }
  }

  return { sync, restart, stopAll, ack, snapshot, scan, helperInfo, place, overlay, rec, status: () => Object.fromEntries(status) };
}

export const _test = { splitJpegs };
