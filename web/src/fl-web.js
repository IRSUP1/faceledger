/*
 * window.fl for the web app: the same API the desktop app's preload exposes,
 * implemented with a background worker (data + rules), browser printing and
 * downloads, and WebRTC links to the shop's camera bridges for CCTV.
 */
(function () {
  'use strict';
  const CFG = window.FL_CONFIG || {};
  const listeners = new Map();
  const emit = (event, ...args) => { for (const cb of listeners.get(event) || []) { try { cb(...args); } catch (e) { console.error(e); } } };

  // ---------- worker ----------
  const worker = new Worker('worker.js', { type: 'module' });
  let seq = 0;
  const pending = new Map();
  worker.onmessage = (e) => {
    const m = e.data;
    if (m.t === 'reply') { const p = pending.get(m.id); if (p) { pending.delete(m.id); p(m.result); } }
    else if (m.t === 'event') { if (m.event === 'state') onState(m.args[0]); emit(m.event, ...m.args); }
    else if (m.t === 'fatal') showFatal(m.message);
  };
  worker.onerror = (e) => showFatal('The app could not start: ' + (e.message || 'worker error'));
  worker.postMessage({ t: 'init', serverUrl: CFG.serverUrl || location.origin, publicKey: CFG.licencePublicKey || '', appVersion: CFG.version || 'web' });
  // reload / close: the database is released before the next page asks for it
  addEventListener('pagehide', (e) => { if (!e.persisted) worker.postMessage({ t: 'close' }); });
  const workerCall = (name, args) => new Promise((resolve) => { const id = ++seq; pending.set(id, resolve); worker.postMessage({ t: 'call', id, name, args }); });

  function showFatal(msg) {
    const el = document.createElement('div');
    el.style.cssText = 'position:fixed;inset:0;background:#f3f0ea;display:flex;align-items:center;justify-content:center;padding:24px;z-index:9999;font:16px system-ui;text-align:center';
    el.innerHTML = '<div style="max-width:440px"><h2 style="margin:0 0 10px">FaceLedger</h2><p></p><button onclick="location.reload()" style="padding:10px 18px;border-radius:8px;border:1px solid #ccc;background:#fff">Reload</button></div>';
    el.querySelector('p').textContent = msg;
    document.body.appendChild(el);
  }

  // ---------- browser-side actions ----------
  const download = (blob, name) => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  };
  const local = {
    'app.openLogs': () => null,
    'app.installUpdate': () => location.reload(),
    'print.printers': () => [],
    'print.html': ({ html }) => new Promise((resolve) => {
      const f = document.createElement('iframe');
      f.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0';
      f.srcdoc = String(html);
      f.onload = () => {
        setTimeout(() => {
          try { f.contentWindow.focus(); f.contentWindow.print(); } catch (e) { console.error(e); }
          setTimeout(() => { f.remove(); resolve(true); }, 1500);
        }, 150);
      };
      document.body.appendChild(f);
    }),
    'file.saveText': ({ name, content, ext }) => { download(new Blob([(ext === 'csv' ? '﻿' : '') + String(content)], { type: ext === 'csv' ? 'text/csv' : 'text/plain' }), name || 'export.' + (ext || 'txt')); return name; },
    'backup.export': async () => {
      const r = await workerCall('backup.export', {});
      if (!r.ok) throw r;
      download(new Blob([r.data.bytes], { type: 'application/octet-stream' }), r.data.name);
      return r.data.name;
    },
    'backup.restore': () => new Promise((resolve, reject) => {
      const inp = document.createElement('input');
      inp.type = 'file'; inp.accept = '.db,application/octet-stream';
      inp.onchange = async () => {
        const file = inp.files[0];
        if (!file) return resolve(null);
        const r = await workerCall('backup.restore', { bytes: await file.arrayBuffer() });
        if (!r.ok) return reject(r);
        location.reload();
        resolve(true);
      };
      inp.click();
    }),
    'camera.test': ({ url, bridgeId }) => bridges.test(bridgeId, url),
    'camera.status': () => bridges.statuses(),
    'bridge.list': () => bridges.list,
    'app.install': async () => { if (!deferredInstall) return false; deferredInstall.prompt(); const c = await deferredInstall.userChoice; deferredInstall = null; return c.outcome === 'accepted'; },
    'app.canInstall': () => !!deferredInstall,
  };

  async function call(name, args) {
    if (local[name]) {
      try { return await local[name](args || {}); }
      catch (e) { throw { name: 'FaceLedgerError', message: e.error || e.message || String(e), code: e.code || 'error' }; }
    }
    const r = await workerCall(name, args);
    if (!r || !r.ok) throw { name: 'FaceLedgerError', message: (r && r.error) || 'Something went wrong', code: (r && r.code) || 'error' };
    return r.data;
  }

  // ---------- camera bridges over WebRTC ----------
  const ICE = [{ urls: 'stun:stun.l.google.com:19302' }];
  const CHUNK_HEADER = 12;

  class BridgeLink {
    constructor(owner, bridgeId) {
      this.owner = owner; this.id = bridgeId; this.pc = null; this.dc = null; this.state = 'idle';
      this.frames = new Map(); this.waiters = new Map(); this.retry = 0; this.timer = null; this.subKey = '';
    }
    connect() {
      if (this.pc || this.closed) return;
      clearTimeout(this.timer);
      this.state = 'connecting';
      this.owner.setCamStatus(this.id, 'connecting');
      const pc = this.pc = new RTCPeerConnection({ iceServers: ICE });
      const dc = this.dc = pc.createDataChannel('fl', { ordered: true });
      dc.binaryType = 'arraybuffer';
      dc.onopen = () => { this.state = 'open'; this.retry = 0; this.subKey = ''; this.owner.resubscribe(this.id); };
      dc.onclose = () => this.fail('closed');
      dc.onmessage = (e) => this.onMessage(e.data);
      pc.onconnectionstatechange = () => { if (['failed', 'closed'].includes(pc.connectionState)) this.fail(pc.connectionState); };
      (async () => {
        try {
          await pc.setLocalDescription(await pc.createOffer());
          await new Promise((r) => { if (pc.iceGatheringState === 'complete') return r(); pc.addEventListener('icegatheringstatechange', () => pc.iceGatheringState === 'complete' && r()); setTimeout(r, 2500); });
          this.owner.signal(this.id, { kind: 'offer', sdp: pc.localDescription.sdp });
          this.answerTimer = setTimeout(() => { if (this.state !== 'open') this.fail('no answer'); }, 20000);
        } catch (e) { this.fail(e.message); }
      })();
    }
    async onSignal(p) {
      if (p.kind === 'answer' && this.pc && !this.pc.currentRemoteDescription) {
        clearTimeout(this.answerTimer);
        try { await this.pc.setRemoteDescription({ type: 'answer', sdp: p.sdp }); } catch (e) { this.fail(e.message); }
      }
      if (p.kind === 'busy') this.fail(p.reason || 'bridge busy');
    }
    fail(why) {
      if (!this.pc && this.state !== 'connecting') return;
      clearTimeout(this.answerTimer);
      try { this.pc && this.pc.close(); } catch (e) {}
      this.pc = null; this.dc = null; this.state = 'down';
      for (const [, w] of this.waiters) w.reject(new Error('Camera bridge disconnected'));
      this.waiters.clear();
      this.owner.setCamStatus(this.id, 'error', why);
      if (this.closed) return;
      const delay = Math.min(30000, 2000 * 2 ** Math.min(this.retry++, 4));
      this.timer = setTimeout(() => { if (this.owner.isOnline(this.id)) this.connect(); }, delay);
    }
    close() { this.closed = true; clearTimeout(this.timer); clearTimeout(this.answerTimer); try { this.pc && this.pc.close(); } catch (e) {} this.pc = null; this.dc = null; }
    send(o) { if (this.dc && this.dc.readyState === 'open') { this.dc.send(JSON.stringify(o)); return true; } return false; }
    onMessage(data) {
      if (typeof data === 'string') {
        let m; try { m = JSON.parse(data); } catch (e) { return; }
        if (m.t === 'status') emit('cam-status', m.id, m.status, m.detail || '');
        if (m.t === 'test') { const w = this.waiters.get(m.reqId); if (w) { this.waiters.delete(m.reqId); m.ok ? w.resolve('data:image/jpeg;base64,' + m.jpeg) : w.reject(new Error(m.error || 'Camera test failed')); } }
        return;
      }
      // binary frame chunk: [seq u32][idx u16][count u16][camIndex u8][3 reserved] + bytes
      const dv = new DataView(data);
      const fseq = dv.getUint32(0), idx = dv.getUint16(4), count = dv.getUint16(6), cam = dv.getUint8(8);
      const camId = (this.subList || [])[cam];
      if (!camId) return;
      let f = this.frames.get(cam);
      if (!f || f.seq !== fseq) { f = { seq: fseq, parts: new Array(count), got: 0 }; this.frames.set(cam, f); }
      if (!f.parts[idx]) { f.parts[idx] = new Uint8Array(data, CHUNK_HEADER); f.got++; }
      if (f.got === count) { this.frames.delete(cam); this.owner.deliver(camId, f.parts); }
    }
    test(url) {
      return new Promise((resolve, reject) => {
        const reqId = Math.random().toString(36).slice(2);
        this.waiters.set(reqId, { resolve, reject });
        if (!this.send({ t: 'test', reqId, url })) { this.waiters.delete(reqId); reject(new Error('Camera bridge is not connected')); }
        setTimeout(() => { if (this.waiters.has(reqId)) { this.waiters.delete(reqId); reject(new Error('Timed out connecting to camera')); } }, 25000);
      });
    }
  }

  const bridges = {
    ws: null, list: [], links: new Map(), cams: [], busy: new Map(), token: null, wsRetry: 0, statusById: {},
    async start() {
      if (this.started) return;
      this.started = true;
      this.openSocket();
    },
    async openSocket() {
      try {
        const t = await workerCall('bridge.token', {});
        if (!t.ok || !t.data.token) { this.started = false; return; }
        this.token = t.data.token;
      } catch (e) { this.started = false; return; }
      const url = (CFG.serverUrl || location.origin).replace(/^http/, 'ws') + '/api/v1/signal';
      const ws = this.ws = new WebSocket(url);
      ws.onopen = () => { this.wsRetry = 0; ws.send(JSON.stringify({ type: 'auth', token: this.token, version: CFG.version })); };
      ws.onmessage = (e) => {
        let m; try { m = JSON.parse(e.data); } catch (_) { return; }
        if (m.type === 'bridges') { this.list = m.list; this.reconcile(); emit('bridges', m.list); }
        if (m.type === 'signal') { const l = this.links.get(m.from); if (l) l.onSignal(m.payload || {}); }
        if (m.type === 'error' && m.code === 'offline' && this.links.get(m.to)) this.links.get(m.to).fail('bridge offline');
      };
      ws.onclose = () => {
        this.ws = null;
        if (!this.started) return;
        const delay = Math.min(30000, 2000 * 2 ** Math.min(this.wsRetry++, 4));
        setTimeout(() => this.openSocket(), delay);
      };
    },
    stop() { this.started = false; try { this.ws && this.ws.close(); } catch (e) {} for (const l of this.links.values()) l.close(); this.links.clear(); },
    signal(to, payload) { if (this.ws && this.ws.readyState === 1) this.ws.send(JSON.stringify({ type: 'signal', to, payload })); },
    isOnline(id) { const b = this.list.find((x) => x.id === id); return !!(b && b.online); },
    link(id) {
      let l = this.links.get(id);
      if (!l) { l = new BridgeLink(this, id); this.links.set(id, l); }
      if (!l.pc && this.isOnline(id)) l.connect();
      return l;
    },
    setCameras(cams) { this.cams = cams.filter((c) => c.enabled && c.kind === 'stream' && c.bridgeId && c.url); this.reconcile(); },
    reconcile() {
      const need = new Set(this.cams.map((c) => c.bridgeId));
      for (const [id, l] of this.links) if (!need.has(id) && !l.keep) { l.close(); this.links.delete(id); }
      for (const id of need) {
        if (!this.isOnline(id)) { this.setCamStatus(id, 'error', 'bridge offline'); continue; }
        const l = this.link(id);
        if (l.state === 'open') this.resubscribe(id);
      }
    },
    resubscribe(bridgeId) {
      const l = this.links.get(bridgeId);
      if (!l || l.state !== 'open') return;
      const mine = this.cams.filter((c) => c.bridgeId === bridgeId);
      const key = JSON.stringify(mine.map((c) => [c.id, c.url, c.fps]));
      if (key === l.subKey) return;
      l.subKey = key;
      l.subList = mine.map((c) => c.id);
      l.send({ t: 'sub', cams: mine.map((c) => ({ id: c.id, url: c.url, fps: c.fps || 5 })) });
    },
    setCamStatus(bridgeId, status, detail) {
      for (const c of this.cams) if (c.bridgeId === bridgeId) { this.statusById[c.id] = status; emit('cam-status', c.id, status, detail || ''); }
    },
    deliver(camId, parts) {
      if (this.busy.get(camId)) return; // still decoding the previous frame
      let len = 0; for (const p of parts) len += p.length;
      const out = new Uint8Array(len);
      let o = 0; for (const p of parts) { out.set(p, o); o += p.length; }
      this.busy.set(camId, true);
      emit('cam-frame', camId, out);
    },
    async test(bridgeId, url) {
      if (!bridgeId) throw new Error('Choose a camera bridge first');
      if (!this.isOnline(bridgeId)) throw new Error('That camera bridge is offline');
      const l = this.link(bridgeId);
      l.keep = true;
      for (let i = 0; i < 100 && l.state !== 'open'; i++) await new Promise((r) => setTimeout(r, 150));
      try { return await l.test(url); } finally { l.keep = false; }
    },
    statuses() { return { ...this.statusById }; },
  };

  // ---------- app state hooks ----------
  let lastCamKey = '';
  function onState(st) {
    if (!st) return;
    if (st.me && st.activated) bridges.start(); else if (!st.me) bridges.stop();
    const key = JSON.stringify(st.local && st.local.cameras);
    if (key !== lastCamKey) { lastCamKey = key; bridges.setCameras((st.local && st.local.cameras) || []); }
  }
  // first state, so bridges start after a page reload while logged in
  workerCall('app.state', {}).then((r) => { if (r.ok) onState(r.data); });

  // ---------- installability, screen on, durable storage ----------
  let deferredInstall = null;
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferredInstall = e; emit('install-available', true); });
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  let wakeLock = null;
  const keepAwake = async () => { try { if ('wakeLock' in navigator && document.visibilityState === 'visible' && !wakeLock) { wakeLock = await navigator.wakeLock.request('screen'); wakeLock.addEventListener('release', () => { wakeLock = null; }); } } catch (e) {} };
  document.addEventListener('visibilitychange', keepAwake);
  document.addEventListener('click', keepAwake, { once: true });
  if ('serviceWorker' in navigator && !CFG.noServiceWorker) {
    navigator.serviceWorker.register('sw.js').then((reg) => {
      reg.addEventListener('updatefound', () => {
        const nw = reg.installing;
        nw && nw.addEventListener('statechange', () => { if (nw.state === 'installed' && navigator.serviceWorker.controller) emit('update', { version: 'new' }); });
      });
      setInterval(() => reg.update().catch(() => {}), 3600e3);
    }).catch((e) => console.warn('[sw]', e));
  }

  window.fl = {
    platform: 'web',
    call,
    on(event, cb) {
      if (!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event).add(cb);
      return () => listeners.get(event).delete(cb);
    },
    ackFrame(camId) { bridges.busy.set(camId, false); },
  };
})();
