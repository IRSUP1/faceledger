/*
 * FaceLedger Key Generator (the seller's private tool, runs offline).
 *  - creates the seller's signing keys once, protected with a password (PBKDF2 + AES-GCM)
 *  - personalises the shop app template with the seller's public key, name and phone
 *  - issues signed keys for a shop's Install ID (default 30 days) and keeps a register
 * Keep this file and its backup private: anyone with the backup AND the password can make keys.
 */
(function () {
  'use strict';
  const K = window.FLOfflineKey;
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const toB64 = (u8) => btoa(String.fromCharCode(...u8));
  const fromB64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  const VAULT = 'flkg.vault', REG = 'flkg.register', META = 'flkg.meta';
  // Backup copy of the public key placed in the shop file, so a swapped visible key is detected. Must match offline/src/guard.js.
  const SLOT = 'Hq3vN8pLx2TzW6rK000000000000000000000000000000000000000000000000000000000000000000';
  const MASK = [0x5a, 0x13, 0xc7, 0x2e, 0x91, 0x08, 0x6b, 0xf4, 0x33, 0xd9, 0x47, 0xa2, 0x1c, 0x86, 0xe5, 0x70, 0x2b, 0x9f, 0x64, 0x0d, 0xb8, 0x51, 0xce, 0x37, 0x82, 0x1a, 0xf6, 0x4c, 0x95, 0x2d, 0x6e, 0xc3];
  const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch (e) { return d; } };
  const store = (k, v) => localStorage.setItem(k, JSON.stringify(v));
  let secretKey = null, tab = 'issue', prefill = null;
  const todayDay = () => K.dayOf(Date.now());
  const fmtDay = (d) => new Date(K.dayStart(d) + 6 * 3600e3).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

  // ---------- password vault ----------
  async function deriveKey(password, salt) {
    const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: 310000, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  }
  async function seal(sk, password) {
    const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await deriveKey(password, salt), sk));
    return { salt: toB64(salt), iv: toB64(iv), ct: toB64(ct) };
  }
  async function open(v, password) {
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64(v.iv) }, await deriveKey(password, fromB64(v.salt)), fromB64(v.ct));
    return new Uint8Array(pt);
  }

  function render() {
    const vault = load(VAULT, null);
    $('#nav').classList.toggle('hidden', !secretKey);
    $('#lockBtn').classList.toggle('hidden', !secretKey);
    if (!vault) return renderSetup();
    if (!secretKey) return renderUnlock(vault);
    $('#nav').innerHTML = [['issue', 'Issue key'], ['shops', 'Shops'], ['app', 'Shop app file'], ['backup', 'Backup']].map(([k, l]) => `<button data-t="${k}" class="${tab === k ? 'on' : ''}">${l}</button>`).join('');
    $$('#nav [data-t]').forEach((b) => (b.onclick = () => { tab = b.dataset.t; render(); }));
    ({ issue: renderIssue, shops: renderShops, app: renderApp, backup: renderBackup })[tab]();
    backupNag();
  }
  // Remind the seller to back up: after new keys were issued, or every 7 days
  function backupNag() {
    const meta = load(META, {});
    const last = meta.lastBackup || 0;
    const newKeys = load(REG, []).filter((r) => r.issuedAt > last).length;
    if (tab === 'backup' || (!newKeys && Date.now() - last < 7 * 86400000 && last)) return;
    const msg = !last ? 'You have not downloaded a backup of your seller keys yet.' : newKeys ? `You issued ${newKeys} key(s) since your last backup.` : 'Your last backup is more than a week old.';
    $('#main').insertAdjacentHTML('afterbegin', `<div class="banner" id="nag">${msg} <button id="nagBtn">Download backup</button></div>`);
    $('#nagBtn').onclick = () => { downloadBackup(); $('#nag').remove(); };
  }
  function downloadBackup() {
    download(new Blob([JSON.stringify({ app: 'FaceLedger-KeyGenerator', exported: new Date().toISOString(), vault: load(VAULT), meta: load(META, {}), register: load(REG, []) }, null, 1)], { type: 'application/json' }), `FaceLedger-KeyGenerator-backup-${new Date().toISOString().slice(0, 10)}.json`);
    store(META, { ...load(META, {}), lastBackup: Date.now() });
  }
  $('#lockBtn').onclick = () => { secretKey = null; render(); };

  function renderSetup() {
    $('#main').innerHTML = `<div class="card narrow"><h1>Set up your seller keys</h1>
      <p class="muted">This is done once. Your keys sign every licence key you sell. They are stored in this browser, locked with a password.</p>
      <form class="form" id="f"><label>Your business name (shown to shops)<input name="name" required></label>
      <label>Your phone / WhatsApp (shown to shops for renewals)<input name="phone"></label>
      <div class="g2"><label>Password (min 8 characters)<input name="p1" type="password" required minlength="8" autocomplete="new-password"></label><label>Repeat password<input name="p2" type="password" required autocomplete="new-password"></label></div>
      <div class="err" id="e"></div><button class="primary">Create seller keys</button></form>
      <hr style="border:none;border-top:1px solid var(--line);margin:18px 0"><p class="muted">Already have a Key Generator backup?</p><button id="imp">Restore from backup file…</button></div>`;
    $('#f').onsubmit = async (e) => {
      e.preventDefault();
      const f = e.target;
      if (f.p1.value !== f.p2.value) { $('#e').textContent = 'Passwords do not match'; return; }
      const kp = nacl.sign.keyPair();
      store(VAULT, { v: 1, pk: toB64(kp.publicKey), ...(await seal(kp.secretKey, f.p1.value)), created: Date.now() });
      store(META, { name: f.name.value.trim(), phone: f.phone.value.trim(), trialDays: 0 });
      secretKey = kp.secretKey; tab = 'backup';
      render();
      $('#main').insertAdjacentHTML('afterbegin', '<div class="banner"><b>Next:</b> download a backup now (below), then make your shop app file in the “Shop app file” tab.</div>');
    };
    $('#imp').onclick = importBackup;
  }

  function renderUnlock(vault) {
    $('#main').innerHTML = `<div class="card narrow"><h1>Unlock</h1><form class="form" id="f"><label>Password<input name="p" type="password" autofocus autocomplete="current-password"></label><div class="err" id="e"></div><button class="primary">Unlock</button></form></div>`;
    $('#f').onsubmit = async (e) => {
      e.preventDefault();
      try { secretKey = await open(vault, e.target.p.value); render(); }
      catch (err) { $('#e').textContent = 'Wrong password'; }
    };
  }

  // ---------- issue keys ----------
  function lastFor(installId) {
    return load(REG, []).filter((r) => r.installId === installId).sort((a, b) => b.untilDay - a.untilDay)[0] || null;
  }
  function renderIssue() {
    const p = prefill || {}; prefill = null;
    $('#main').innerHTML = `<div class="card"><h2>Issue a key</h2><form class="form" id="f">
      <div class="g2"><label>Install ID (from the shop's screen)<input name="id" value="${esc(p.installId || '')}" placeholder="XXX-XXX-XXX" autocomplete="off" style="font-family:ui-monospace,Consolas,monospace;font-size:18px;letter-spacing:2px"></label>
      <div><label>&nbsp;</label><div id="idInfo" class="muted"></div></div></div>
      <div class="g3"><label>Shop name<input name="shop" value="${esc(p.shop || '')}"></label><label>Shop phone<input name="phone" value="${esc(p.phone || '')}" placeholder="01XXXXXXXXX"></label><label>Amount received (Tk, for your records)<input name="price" inputmode="decimal" value="${esc(p.price || '')}"></label></div>
      <div class="g3"><label>Starts<input name="from" type="date"></label>
      <label>Length<select name="len"><option value="30" selected>30 days</option><option value="7">7 days (trial)</option><option value="60">60 days</option><option value="90">90 days</option><option value="180">180 days</option><option value="365">365 days</option></select></label>
      <label>Ends (last day)<input name="until" type="date"></label></div>
      <div class="g2"><label>Plan<select name="tier"><option value="2">Pro — everything</option><option value="1">Standard — + inventory & profit</option><option value="0">Basic — billing & customers</option></select></label>
      <label>Notes<input name="notes" value="${esc(p.notes || '')}"></label></div>
      <div class="err" id="e"></div><div class="row"><button class="primary">Make key</button></div></form></div><div id="out"></div>`;
    const f = $('#f');
    const syncEnd = () => { if (f.from.value) f.until.value = K.dayToDate(K.dateToDay(f.from.value) + (+f.len.value) - 1); };
    const onId = () => {
      const raw = K.parseInstallId(f.id.value);
      const info = $('#idInfo');
      if (!f.id.value.trim()) { info.textContent = ''; return; }
      if (!raw) { info.innerHTML = '<span class="err">Install ID looks mistyped (checksum does not match)</span>'; return; }
      const id = K.formatInstallId(raw);
      const last = lastFor(id);
      if (last) {
        info.innerHTML = `Known shop: <b>${esc(last.shop)}</b> · current key ends <b>${fmtDay(last.untilDay)}</b>`;
        if (!f.shop.value) f.shop.value = last.shop;
        if (!f.phone.value) f.phone.value = last.phone || '';
        if (last.tier != null) f.tier.value = String(last.tier); // keep the shop on the same plan when renewing
        f.from.value = K.dayToDate(Math.max(todayDay(), last.untilDay + 1)); // renewal continues from the old end date
      } else { info.innerHTML = '<span class="okc">New shop</span>'; f.from.value = K.dayToDate(todayDay()); }
      syncEnd();
    };
    f.id.oninput = onId; f.len.onchange = syncEnd; f.from.onchange = syncEnd;
    f.from.value = K.dayToDate(todayDay()); syncEnd(); onId();
    f.onsubmit = (e) => {
      e.preventDefault();
      $('#e').textContent = '';
      const raw = K.parseInstallId(f.id.value);
      if (!raw) { $('#e').textContent = 'Check the Install ID'; return; }
      const installId = K.formatInstallId(raw);
      const fromDay = K.dateToDay(f.from.value), untilDay = K.dateToDay(f.until.value);
      if (!(untilDay >= fromDay)) { $('#e').textContent = 'End date must be after the start date'; return; }
      if (untilDay < todayDay()) { $('#e').textContent = 'That key would already be expired'; return; }
      const serial = crypto.getRandomValues(new Uint32Array(1))[0] & 0xffffff; // 24-bit: tier lives in the high byte
      const tier = +f.tier.value || 0;
      const key = K.makeKey(nacl, secretKey, { installId, fromDay, untilDay, serial, tier });
      const check = K.verifyKey(nacl, fromB64(load(VAULT).pk), key);
      if (!check.ok) { $('#e').textContent = 'Internal check failed - key not saved'; return; }
      const rec = { serial, tier, installId, shop: f.shop.value.trim(), phone: f.phone.value.trim(), notes: f.notes.value.trim(), price: f.price.value.trim(), fromDay, untilDay, issuedAt: Date.now(), key };
      const reg = load(REG, []); reg.push(rec); store(REG, reg);
      const meta = load(META, {});
      const planName = ['Basic', 'Standard', 'Pro'][tier] || 'Basic';
      const msg = `FaceLedger key for ${rec.shop || 'your shop'} (${planName} plan, valid until ${fmtDay(untilDay)}):\n${key}\n\nFaceLedger → Settings → About & sync → Enter new key.${meta.name ? '\n— ' + meta.name : ''}`;
      const wa = FLPhone.normalizeBD(rec.phone);
      $('#out').innerHTML = `<div class="card"><h2>Key for ${esc(rec.shop || installId)} — valid ${fmtDay(fromDay)} to ${fmtDay(untilDay)}</h2>
        <div class="keybox" id="key">${esc(key)}</div><br><div class="row"><button class="primary" id="cp">Copy key</button><button id="cpm">Copy message</button>
        ${wa ? `<a class="btn" target="_blank" rel="noopener" href="https://wa.me/${wa}?text=${encodeURIComponent(msg)}">Send on WhatsApp</a>` : ''}</div></div>`;
      $('#cp').onclick = () => navigator.clipboard.writeText(key).then(() => ($('#cp').textContent = 'Copied'));
      $('#cpm').onclick = () => navigator.clipboard.writeText(msg).then(() => ($('#cpm').textContent = 'Copied'));
    };
  }

  // ---------- register ----------
  function renderShops() {
    const reg = load(REG, []);
    const by = new Map();
    for (const r of reg) { const s = by.get(r.installId) || { installId: r.installId, keys: [], paid: 0 }; s.keys.push(r); s.paid += parseFloat(r.price) || 0; by.set(r.installId, s); }
    const today = todayDay();
    const shops = [...by.values()].map((s) => { s.keys.sort((a, b) => b.untilDay - a.untilDay); s.last = s.keys[0]; return s; }).sort((a, b) => a.last.untilDay - b.last.untilDay);
    $('#main').innerHTML = `<div class="card"><div class="row" style="margin-bottom:10px"><h2 style="margin:0;flex:1">Shops (${shops.length})</h2><input id="q" placeholder="Search…" style="max-width:240px"><button id="csv">Export CSV</button></div>
      <table><thead><tr><th>Shop</th><th>Install ID</th><th>Key ends</th><th>Keys</th><th>Received</th><th></th></tr></thead><tbody id="tb"></tbody></table></div>`;
    const draw = () => {
      const q = $('#q').value.toLowerCase();
      $('#tb').innerHTML = shops.filter((s) => !q || (s.last.shop + s.installId + s.last.phone).toLowerCase().includes(q)).map((s) => {
        const left = s.last.untilDay - today;
        const chip = left < 0 ? `<span class="chip bad">expired ${-left}d ago</span>` : left <= 5 ? `<span class="chip warn">${left + 1}d left</span>` : `<span class="chip ok">${left + 1}d left</span>`;
        const tiers = ['Basic', 'Standard', 'Pro'];
        const tierBadge = `<span class="chip">${tiers[s.last.tier || 0]}</span>`;
        return `<tr><td><b>${esc(s.last.shop || '—')}</b><br><small class="muted">${esc(s.last.phone || '')}</small></td><td><code>${esc(s.installId)}</code></td><td>${fmtDay(s.last.untilDay)}<br>${chip} ${tierBadge}</td><td>${s.keys.length}</td><td>${s.paid ? 'Tk ' + s.paid.toLocaleString() : ''}</td>
          <td><button data-renew="${esc(s.installId)}">Renew</button> <button data-hist="${esc(s.installId)}">History</button></td></tr>
          <tr class="hidden" data-h="${esc(s.installId)}"><td colspan="6">${s.keys.map((k) => `<div><small>${fmtDay(k.fromDay)} → ${fmtDay(k.untilDay)} · issued ${new Date(k.issuedAt).toLocaleDateString('en-GB')} ${k.price ? '· Tk ' + esc(k.price) : ''} ${k.notes ? '· ' + esc(k.notes) : ''}</small><div class="keybox" style="font-size:12px;padding:6px 8px;margin:3px 0 8px">${esc(k.key)}</div></div>`).join('')}</td></tr>`;
      }).join('') || '<tr><td colspan="6" class="muted">No keys issued yet.</td></tr>';
      $$('[data-renew]').forEach((b) => (b.onclick = () => { const s = by.get(b.dataset.renew); prefill = { installId: s.installId, shop: s.last.shop, phone: s.last.phone }; tab = 'issue'; render(); }));
      $$('[data-hist]').forEach((b) => (b.onclick = () => $(`[data-h="${b.dataset.hist}"]`).classList.toggle('hidden')));
    };
    $('#q').oninput = draw; draw();
    $('#csv').onclick = () => {
      const rows = [['shop', 'phone', 'install_id', 'from', 'until', 'issued', 'amount', 'notes', 'key'], ...reg.map((r) => [r.shop, r.phone, r.installId, K.dayToDate(r.fromDay), K.dayToDate(r.untilDay), new Date(r.issuedAt).toISOString(), r.price, r.notes, r.key])];
      download(new Blob(['﻿' + rows.map((r) => r.map((v) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }).join(',')).join('\r\n')], { type: 'text/csv' }), 'faceledger-keys.csv');
    };
  }

  // ---------- personalise the shop app ----------
  function renderApp() {
    const meta = load(META, {});
    $('#main').innerHTML = `<div class="card"><h2>Make your shop app file</h2>
      <p class="muted">Choose the <b>FaceLedger-template.htm</b> file. This tool puts your public key and contact details into it and saves <b>FaceLedger.htm</b> — the one file you give to every shop. Shops can only use it with keys you issue here.</p>
      <form class="form" id="f"><div class="g3"><label>Business name shown to shops<input name="name" value="${esc(meta.name || '')}"></label><label>Phone / WhatsApp for renewals<input name="phone" value="${esc(meta.phone || '')}"></label>
      <label>Free trial before a key is needed<select name="trial"><option value="0">No trial</option><option value="3">3 days</option><option value="7">7 days</option><option value="14">14 days</option></select></label></div>
      <label>Shop app template<input type="file" name="tpl" accept=".htm,.html"></label><div class="err" id="e"></div><div class="row"><button class="primary">Create FaceLedger.htm</button></div></form></div>`;
    const f = $('#f');
    f.trial.value = String(meta.trialDays || 0);
    f.onsubmit = async (e) => {
      e.preventDefault();
      $('#e').textContent = '';
      const file = f.tpl.files[0];
      if (!file) { $('#e').textContent = 'Choose the FaceLedger-template.htm file'; return; }
      const html = await file.text();
      const marker = /window\.FL_SELLER = (null|\{[^\n]*?\}); \/\*__FL_SELLER__\*\//;
      if (!marker.test(html)) { $('#e').textContent = 'That is not a FaceLedger template file'; return; }
      if (html.split(SLOT).length !== 2) { $('#e').textContent = 'Please choose the original FaceLedger-template.htm (not a file that was already personalised).'; return; }
      const m2 = { ...load(META, {}), name: f.name.value.trim(), phone: f.phone.value.trim(), trialDays: +f.trial.value };
      store(META, m2);
      const seller = JSON.stringify({ publicKey: load(VAULT).pk, name: m2.name, phone: m2.phone, trialDays: m2.trialDays }).replace(/</g, '\\u003c');
      const pkBytes = fromB64(load(VAULT).pk);
      const slot = Array.from(pkBytes, (b, i) => (b ^ MASK[i]).toString(16).padStart(2, '0')).join('') + Math.min(255, m2.trialDays).toString(16).padStart(2, '0');
      const out = html.replace(marker, () => `window.FL_SELLER = ${seller}; /*__FL_SELLER__*/`).replace(SLOT, () => slot);
      download(new Blob([out], { type: 'text/html' }), 'FaceLedger.htm');
    };
  }

  // ---------- backup ----------
  function renderBackup() {
    const v = load(VAULT);
    $('#main').innerHTML = `<div class="card"><h2>Backup</h2>
      <p><b>Important:</b> if this browser's data is cleared or this PC breaks, you can no longer make keys for the shops that already have your FaceLedger.htm — unless you have this backup. The backup is locked with your password. Keep a copy on a USB stick and in your email or Google Drive.</p>
      <div class="row"><button class="primary" id="exp">Download backup</button><button id="imp">Restore from backup…</button></div>
      <p class="muted"><small>Public key fingerprint: <code>${esc(v.pk.slice(0, 12))}…</code> · created ${new Date(v.created || Date.now()).toLocaleDateString('en-GB')}</small></p></div>
      <div class="card"><h2>Public key (for the Android app)</h2>
      <p class="muted">Paste this into GitHub as the secret <b>FL_SELLER_PUBKEY</b> so the Android app accepts the keys you make here. It is safe to share — it can only check keys, not make them.</p>
      <div class="row"><input id="pkFull" readonly value="${esc(v.pk)}" style="flex:1;font-family:monospace"><button id="pkCopy">Copy public key</button></div></div>
      <div class="card"><h2>Change password</h2><form class="form" id="pw"><div class="g2"><label>New password<input name="p1" type="password" minlength="8" required autocomplete="new-password"></label><label>Repeat<input name="p2" type="password" required autocomplete="new-password"></label></div><div class="err" id="pe"></div><div class="row"><button>Change password</button></div></form></div>`;
    const lb = load(META, {}).lastBackup;
    $('#exp').insertAdjacentHTML('afterend', `<span class="muted"> Last backup: ${lb ? new Date(lb).toLocaleString('en-GB') : 'never'}</span>`);
    $('#exp').onclick = () => { downloadBackup(); render(); };
    $('#imp').onclick = importBackup;
    $('#pkCopy').onclick = () => { const i = $('#pkFull'); i.select(); (navigator.clipboard ? navigator.clipboard.writeText(i.value) : Promise.resolve(document.execCommand('copy'))).then(() => { $('#pkCopy').textContent = 'Copied ✓'; }); };
    $('#pw').onsubmit = async (e) => {
      e.preventDefault();
      const f = e.target;
      if (f.p1.value !== f.p2.value) { $('#pe').textContent = 'Passwords do not match'; return; }
      store(VAULT, { ...load(VAULT), ...(await seal(secretKey, f.p1.value)) });
      $('#pe').innerHTML = '<span class="okc">Password changed. Download a new backup.</span>';
    };
  }
  function importBackup() {
    const inp = document.createElement('input');
    inp.type = 'file'; inp.accept = '.json';
    inp.onchange = async () => {
      try {
        const d = JSON.parse(await inp.files[0].text());
        if (d.app !== 'FaceLedger-KeyGenerator' || !d.vault || !d.vault.pk) throw new Error();
        const cur = load(VAULT, null);
        if (cur && cur.pk !== d.vault.pk && !confirm('This backup has DIFFERENT seller keys than the ones in this browser. Replace them? Shops using your current FaceLedger.htm will not accept keys from the other set.')) return;
        store(VAULT, d.vault); store(META, d.meta || {});
        const reg = load(REG, []); const seen = new Set(reg.map((r) => r.serial));
        for (const r of d.register || []) if (!seen.has(r.serial)) reg.push(r);
        store(REG, reg);
        secretKey = null; render();
      } catch (e) { alert('That is not a FaceLedger Key Generator backup.'); }
    };
    inp.click();
  }
  function download(blob, name) {
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }

  render();
})();
