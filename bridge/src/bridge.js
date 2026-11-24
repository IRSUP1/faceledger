// GENERATED from desktop/src/main/bridge.js by scripts/sync-shared.js - edit the original.
'use strict';
/*
 * FaceLedger Camera Bridge.
 *
 * Runs on any PC in the shop that can reach the CCTV cameras. It reads the
 * cameras with ffmpeg and sends JPEG frames straight to the shop's phones,
 * tablets and browsers over an encrypted WebRTC data channel. The central
 * server is only used to introduce the two sides (a few small messages);
 * video never goes through it.
 *
 * Used by the standalone bridge program (bridge/) and by the desktop app's
 * "share this PC's cameras" option.
 */
const EventEmitter = require('events');
const WebSocket = require('ws');
const { RTCPeerConnection } = require('werift');
const { CameraStream, testStream, maskUrl } = require('./rtsp');

const CHUNK = 60000;
const HEADER = 12;
const MAX_PEERS = 8;
const MAX_CAMS_PER_PEER = 4;
const MAX_BUFFERED = 1.5 * 1024 * 1024; // skip frames for a slow phone instead of queueing
const DEFAULT_ICE = [{ urls: 'stun:stun.l.google.com:19302' }];

class CameraBridge extends EventEmitter {
  /**
   * @param {{serverUrl:string, token:string, ffmpegPath:string, log?:object, version?:string,
   *          onRevoked?:Function, allowFiles?:boolean, iceServers?:Array}} o
   */
  constructor(o) {
    super();
    this.o = o;
    this.log = o.log || console;
    this.peers = new Map(); // appDeviceId -> {pc, dc, cams:[{id,key}], name}
    this.streams = new Map(); // key -> {stream, users:Set(peerId), stopTimer}
    this.ws = null; this.stopped = true; this.retry = 0; this.status = 'stopped';
  }

  setStatus(s, detail) { this.status = s; this.emit('status', s, detail || ''); }

  start() {
    if (!this.stopped) return;
    this.stopped = false;
    this.connect();
  }

  stop() {
    this.stopped = true;
    clearTimeout(this.wsTimer);
    try { this.ws && this.ws.close(); } catch (e) {}
    for (const id of [...this.peers.keys()]) this.dropPeer(id);
    for (const s of this.streams.values()) { clearTimeout(s.stopTimer); s.stream.stop(); }
    this.streams.clear();
    this.setStatus('stopped');
  }

  // ---------- signaling connection to the FaceLedger server ----------
  connect() {
    if (this.stopped) return;
    const url = this.o.serverUrl.replace(/\/+$/, '').replace(/^http/, 'ws') + '/api/v1/signal';
    this.setStatus('connecting');
    const ws = this.ws = new WebSocket(url, { handshakeTimeout: 15000 });
    ws.on('open', () => ws.send(JSON.stringify({ type: 'auth', token: this.o.token, version: this.o.version || '' })));
    ws.on('message', (raw) => {
      let m; try { m = JSON.parse(raw.toString()); } catch (e) { return; }
      if (m.type === 'ready') { this.retry = 0; this.shop = m.shop; this.setStatus('online', m.shop && m.shop.name); this.log.info(`[bridge] online for shop "${m.shop && m.shop.name}"`); }
      else if (m.type === 'signal') this.onSignal(m.from, m.fromName, m.payload || {});
      else if (m.type === 'error' && (m.code === 'device_revoked' || m.code === 'bad_token')) {
        this.log.warn('[bridge] this bridge was removed from the shop or its key is invalid - pair it again');
        this.revoked = true;
      }
    });
    ws.on('close', (code) => {
      this.ws = null;
      if (this.stopped) return;
      if (this.revoked || code === 4003) {
        this.setStatus('revoked');
        this.stop();
        if (this.o.onRevoked) this.o.onRevoked();
        return;
      }
      const delay = Math.min(60000, 2000 * 2 ** Math.min(this.retry++, 5));
      this.setStatus('offline', `retrying in ${Math.round(delay / 1000)}s`);
      this.wsTimer = setTimeout(() => this.connect(), delay);
    });
    ws.on('error', (e) => this.log.warn('[bridge] server connection: ' + e.message));
  }

  sendSignal(to, payload) { if (this.ws && this.ws.readyState === 1) this.ws.send(JSON.stringify({ type: 'signal', to, payload })); }

  // ---------- WebRTC with each phone/browser ----------
  async onSignal(from, name, p) {
    if (p.kind !== 'offer' || typeof p.sdp !== 'string' || p.sdp.length > 20000) return;
    if (this.peers.has(from)) this.dropPeer(from); // a reconnect replaces the old link
    if (this.peers.size >= MAX_PEERS) { this.sendSignal(from, { kind: 'busy', reason: 'too many devices connected to this camera bridge' }); return; }
    const pc = new RTCPeerConnection({ iceServers: this.o.iceServers || DEFAULT_ICE });
    const peer = { pc, dc: null, cams: [], name, seq: 0 };
    this.peers.set(from, peer);
    pc.onDataChannel.subscribe((dc) => {
      peer.dc = dc;
      dc.onMessage.subscribe((msg) => this.onPeerMessage(from, msg));
      dc.stateChanged.subscribe((st) => { if (st === 'closed') this.dropPeer(from); });
      this.log.info(`[bridge] ${name || from} connected`);
    });
    pc.connectionStateChange.subscribe((st) => { if (st === 'failed' || st === 'closed') this.dropPeer(from); });
    try {
      await pc.setRemoteDescription({ type: 'offer', sdp: p.sdp });
      await pc.setLocalDescription(await pc.createAnswer());
      await new Promise((resolve) => {
        if (pc.iceGatheringState === 'complete') return resolve();
        const sub = pc.iceGatheringStateChange.subscribe((s) => { if (s === 'complete') { sub.unSubscribe(); resolve(); } });
        setTimeout(resolve, 3000);
      });
      this.sendSignal(from, { kind: 'answer', sdp: pc.localDescription.sdp });
    } catch (e) {
      this.log.warn('[bridge] could not answer: ' + e.message);
      this.dropPeer(from);
    }
  }

  dropPeer(id) {
    const peer = this.peers.get(id);
    if (!peer) return;
    this.peers.delete(id);
    for (const c of peer.cams) this.release(c.key, id);
    try { peer.pc.close(); } catch (e) {}
  }

  sendJson(peer, o) { try { if (peer.dc && peer.dc.readyState === 'open') peer.dc.send(JSON.stringify(o)); } catch (e) {} }

  validUrl(url) {
    if (typeof url !== 'string' || !url || url.length > 500) return false;
    if (/^(rtsps?|https?):\/\//i.test(url)) return true;
    return !!this.o.allowFiles; // local video files only in test/demo mode
  }

  async onPeerMessage(from, msg) {
    const peer = this.peers.get(from);
    if (!peer || typeof msg !== 'string') return;
    let m; try { m = JSON.parse(msg); } catch (e) { return; }
    if (m.t === 'sub' && Array.isArray(m.cams)) {
      const next = m.cams.slice(0, MAX_CAMS_PER_PEER).filter((c) => c && this.validUrl(c.url))
        .map((c) => ({ id: String(c.id).slice(0, 64), url: c.url, fps: Math.min(10, Math.max(1, +c.fps || 5)) }));
      const nextKeys = next.map((c) => c.url + '|' + c.fps);
      for (const c of peer.cams) if (!nextKeys.includes(c.key)) this.release(c.key, from);
      peer.cams = next.map((c, i) => ({ id: c.id, key: nextKeys[i], index: i }));
      next.forEach((c, i) => this.acquire(nextKeys[i], c, from));
      for (const c of m.cams) if (c && !this.validUrl(c.url)) this.sendJson(peer, { t: 'status', id: c.id, status: 'error', detail: 'Only rtsp:// or http(s):// camera addresses are allowed' });
    } else if (m.t === 'test') {
      if (!this.validUrl(m.url)) return this.sendJson(peer, { t: 'test', reqId: m.reqId, ok: false, error: 'Only rtsp:// or http(s):// camera addresses are allowed' });
      try {
        const jpeg = await testStream(this.o.ffmpegPath, m.url);
        this.sendJson(peer, { t: 'test', reqId: m.reqId, ok: true, jpeg: jpeg.toString('base64') });
      } catch (e) {
        this.sendJson(peer, { t: 'test', reqId: m.reqId, ok: false, error: e.message });
      }
    }
  }

  // ---------- shared camera readers ----------
  acquire(key, cam, peerId) {
    let s = this.streams.get(key);
    if (!s) {
      const stream = new CameraStream({ id: key, url: cam.url, fps: cam.fps, ffmpegPath: this.o.ffmpegPath, log: this.log });
      s = { stream, users: new Set(), stopTimer: null, last: 'connecting', detail: '' };
      stream.on('frame', (jpeg) => this.fanOut(key, jpeg));
      stream.on('status', (st, detail) => {
        s.last = st; s.detail = detail;
        for (const uid of s.users) { const p = this.peers.get(uid); if (p) for (const c of p.cams) if (c.key === key) this.sendJson(p, { t: 'status', id: c.id, status: st, detail }); }
      });
      this.streams.set(key, s);
      this.log.info('[bridge] reading camera ' + maskUrl(cam.url));
      stream.start();
    }
    clearTimeout(s.stopTimer);
    s.users.add(peerId);
    const p = this.peers.get(peerId);
    if (p) this.sendJson(p, { t: 'status', id: cam.id, status: s.last === 'live' ? 'live' : 'connecting', detail: '' });
  }
  release(key, peerId) {
    const s = this.streams.get(key);
    if (!s) return;
    s.users.delete(peerId);
    if (!s.users.size) {
      clearTimeout(s.stopTimer);
      s.stopTimer = setTimeout(() => { if (!s.users.size) { s.stream.stop(); this.streams.delete(key); } }, 15000);
    }
  }
  fanOut(key, jpeg) {
    const s = this.streams.get(key);
    if (!s) return;
    for (const uid of s.users) {
      const p = this.peers.get(uid);
      if (!p || !p.dc || p.dc.readyState !== 'open') continue;
      if ((p.dc.bufferedAmount || 0) > MAX_BUFFERED) continue; // phone is behind: skip this frame
      const cam = p.cams.find((c) => c.key === key);
      if (!cam) continue;
      const seq = (p.seq = (p.seq + 1) >>> 0);
      const count = Math.ceil(jpeg.length / CHUNK);
      for (let i = 0; i < count; i++) {
        const body = jpeg.subarray(i * CHUNK, Math.min(jpeg.length, (i + 1) * CHUNK));
        const buf = Buffer.alloc(HEADER + body.length);
        buf.writeUInt32BE(seq, 0); buf.writeUInt16BE(i, 4); buf.writeUInt16BE(count, 6); buf.writeUInt8(cam.index, 8);
        body.copy(buf, HEADER);
        try { p.dc.send(buf); } catch (e) { break; }
      }
    }
  }

  info() {
    return { status: this.status, shop: this.shop, peers: [...this.peers.values()].map((p) => p.name), cameras: [...this.streams.entries()].map(([k, s]) => ({ url: maskUrl(k.split('|')[0]), status: s.last, viewers: s.users.size })) };
  }
}

module.exports = { CameraBridge };
