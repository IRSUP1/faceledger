'use strict';
/*
 * Tiny WebSocket relay that lets a shop's phones/PCs find that shop's camera
 * bridges and exchange WebRTC connection details. Video never passes through
 * the server - once connected, frames go directly over the shop's network.
 *
 * Protocol (JSON text frames):
 *   client -> {type:'auth', token}
 *   server -> {type:'ready', deviceId, kind, shop}
 *   server -> {type:'bridges', list:[{id, name, online}]}           (to app devices)
 *   client -> {type:'signal', to, payload}  =>  target gets {type:'signal', from, fromName, payload}
 *   server -> {type:'error', code, message}
 */
const { WebSocketServer } = require('ws');
const shops = require('./shops');

const MAX_MSG = 64 * 1024;
const RATE_PER_10S = 300;

function attachSignaling(server, ctx) {
  const log = ctx.log || console;
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_MSG });
  const hub = new Map(); // shopId -> Map(deviceId -> {ws, kind, name})

  server.on('upgrade', (req, socket, head) => {
    if (!req.url || !req.url.startsWith('/api/v1/signal')) { socket.destroy(); return; }
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
  });

  const bridgeList = (shopId) => {
    const online = hub.get(shopId) || new Map();
    return ctx.db.prepare("SELECT id, name, app_version, last_seen FROM devices WHERE shop_id = ? AND kind = 'bridge' AND revoked = 0 ORDER BY created_at").all(shopId)
      .map((b) => ({ id: b.id, name: b.name, version: b.app_version, online: online.has(b.id), lastSeen: b.last_seen }));
  };
  const announce = (shopId) => {
    const peers = hub.get(shopId);
    if (!peers) return;
    const msg = JSON.stringify({ type: 'bridges', list: bridgeList(shopId) });
    for (const p of peers.values()) if (p.kind === 'app' && p.ws.readyState === 1) p.ws.send(msg);
  };

  wss.on('connection', (ws, req) => {
    let me = null;
    let count = 0, windowStart = Date.now();
    ws.isAlive = true;
    ws.on('pong', () => { ws.isAlive = true; });
    const send = (o) => { if (ws.readyState === 1) ws.send(JSON.stringify(o)); };
    const authTimer = setTimeout(() => { if (!me) ws.close(4001, 'auth timeout'); }, 10000);
    const ip = (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').toString().split(',')[0].trim();

    ws.on('message', (raw, isBinary) => {
      if (isBinary) return;
      const now = Date.now();
      if (now - windowStart > 10000) { windowStart = now; count = 0; }
      if (++count > RATE_PER_10S) { ws.close(4029, 'rate limited'); return; }
      let msg;
      try { msg = JSON.parse(raw.toString()); } catch (e) { return send({ type: 'error', code: 'bad_json' }); }

      if (!me) {
        if (msg.type !== 'auth') return send({ type: 'error', code: 'auth_required' });
        const a = shops.authDevice(ctx, String(msg.token || ''), ip, msg.version);
        if (!a || a.revoked) { send({ type: 'error', code: a ? 'device_revoked' : 'bad_token' }); ws.close(4003, 'unauthorised'); return; }
        clearTimeout(authTimer);
        me = { id: a.device.id, shopId: a.shop.id, kind: a.device.kind || 'app', name: a.device.name, ws };
        if (!hub.has(me.shopId)) hub.set(me.shopId, new Map());
        const peers = hub.get(me.shopId);
        const old = peers.get(me.id);
        if (old && old.ws !== ws) try { old.ws.close(4000, 'replaced'); } catch (e) {}
        peers.set(me.id, me);
        send({ type: 'ready', deviceId: me.id, kind: me.kind, shop: { id: a.shop.id, name: a.shop.name } });
        if (me.kind === 'bridge') announce(me.shopId);
        else send({ type: 'bridges', list: bridgeList(me.shopId) });
        return;
      }

      if (msg.type === 'bridges') return send({ type: 'bridges', list: bridgeList(me.shopId) });
      if (msg.type === 'signal') {
        const peers = hub.get(me.shopId);
        const target = peers && peers.get(String(msg.to || ''));
        // apps may talk to bridges and bridges to apps; never across shops
        if (!target || target.kind === me.kind) return send({ type: 'error', code: 'offline', to: msg.to });
        target.ws.send(JSON.stringify({ type: 'signal', from: me.id, fromName: me.name, fromKind: me.kind, payload: msg.payload }));
        return;
      }
      if (msg.type === 'ping') return send({ type: 'pong', t: now });
    });

    ws.on('close', () => {
      clearTimeout(authTimer);
      if (!me) return;
      const peers = hub.get(me.shopId);
      if (peers && peers.get(me.id) && peers.get(me.id).ws === ws) {
        peers.delete(me.id);
        if (me.kind === 'bridge') announce(me.shopId);
        if (!peers.size) hub.delete(me.shopId);
      }
    });
    ws.on('error', (e) => log.warn('[signal] socket error ' + e.message));
  });

  const beat = setInterval(() => {
    for (const ws of wss.clients) {
      if (!ws.isAlive) { ws.terminate(); continue; }
      ws.isAlive = false;
      try { ws.ping(); } catch (e) {}
    }
  }, 25000);
  beat.unref();

  /** Disconnect a device right away (e.g. after it is revoked). */
  function kick(deviceId) {
    for (const [shopId, peers] of hub) {
      const p = peers.get(deviceId);
      if (p) { try { p.ws.close(4003, 'revoked'); } catch (e) {} peers.delete(deviceId); if (p.kind === 'bridge') announce(shopId); }
    }
  }
  const close = () => { clearInterval(beat); for (const ws of wss.clients) ws.terminate(); wss.close(); };
  return { wss, hub, bridgeList, kick, close };
}

module.exports = { attachSignaling };
