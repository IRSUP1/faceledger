'use strict';
(function () {
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const DAY = 86400000;
  let token = sessionStorage.getItem('fl_admin') || '';
  let shops = [];

  async function api(method, url, body) {
    const res = await fetch('/api/admin' + url, { method, headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401) { logout(); throw new Error('Signed out'); }
    if (!res.ok) throw new Error(data.error || 'Request failed');
    return data;
  }
  const fmtDate = (t) => (t ? new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '—');
  const ago = (t) => { if (!t) return 'never'; const m = (Date.now() - t) / 60000; if (m < 2) return 'just now'; if (m < 60) return Math.round(m) + ' min ago'; if (m < 1440) return Math.round(m / 60) + ' h ago'; return Math.round(m / 1440) + ' d ago'; };

  function logout() { token = ''; sessionStorage.removeItem('fl_admin'); $('#app').hidden = true; $('#login').hidden = false; $('#logoutBtn').hidden = true; }
  $('#logoutBtn').onclick = logout;
  $('#loginForm').onsubmit = async (e) => {
    e.preventDefault();
    token = $('#tokenIn').value.trim();
    try { await api('GET', '/stats'); sessionStorage.setItem('fl_admin', token); start(); } catch (err) { $('#loginErr').textContent = 'Wrong token'; }
  };

  async function start() {
    $('#login').hidden = true; $('#app').hidden = false; $('#logoutBtn').hidden = false;
    await refresh();
  }

  async function refresh() {
    const [stats, list] = await Promise.all([api('GET', '/stats'), api('GET', '/shops')]);
    shops = list;
    $('#stats').innerHTML = [
      ['Shops', stats.shops], ['Active', stats.activeShops], ['Expiring in 7 days', stats.expiringSoon],
      ['PCs online (24h)', stats.devicesOnline24h], ['SMS queued', stats.smsQueued], ['SMS provider', esc(stats.smsProvider)],
    ].map(([k, v]) => `<div class="stat"><b>${v}</b><span>${k}</span></div>`).join('');
    $('#pubkey').textContent = stats.publicKey;
    renderShops();
    api('GET', '/audit').then((rows) => {
      $('#audit tbody').innerHTML = rows.map((r) => `<tr><td>${new Date(r.created_at).toLocaleString()}</td><td>${esc(r.action)}</td><td>${esc((shops.find((s) => s.id === r.shop_id) || {}).name || '')}</td><td><small>${esc(r.detail || '')}</small></td></tr>`).join('');
    }).catch(() => {});
  }

  function renderShops() {
    const q = $('#q').value.trim().toLowerCase();
    const now = Date.now();
    $('#shops tbody').innerHTML = shops.filter((s) => !q || (s.name + s.code + (s.owner_name || '') + (s.phone || '')).toLowerCase().includes(q)).map((s) => {
      let tag;
      if (s.suspended) tag = '<span class="tag bad">Suspended</span>';
      else if (s.valid_until < now) tag = '<span class="tag bad">Expired</span>';
      else if (s.valid_until < now + 7 * DAY) tag = '<span class="tag warn">Expiring</span>';
      else tag = '<span class="tag ok">Active</span>';
      return `<tr data-id="${esc(s.id)}">
        <td><b>${esc(s.name)}</b><br>${tag}</td>
        <td><code>${esc(s.code)}</code></td>
        <td>${esc(s.owner_name)}<br><small>${esc(s.phone)}</small></td>
        <td>${esc(s.plan)}</td>
        <td>${fmtDate(s.valid_until)}</td>
        <td>${s.devices}/${s.max_devices}</td>
        <td>${s.customers}</td>
        <td>${s.smsUsed} / ${s.sms_quota}</td>
        <td>${ago(s.last_sync)}</td>
        <td><div class="acts">
          <button data-a="extend">Extend</button><button data-a="edit">Edit</button><button data-a="devices">PCs</button>
          <button data-a="sms">SMS log</button><button data-a="key">New key</button>
          <button data-a="suspend" class="${s.suspended ? '' : 'danger'}">${s.suspended ? 'Resume' : 'Suspend'}</button>
        </div></td></tr>`;
    }).join('') || '<tr><td colspan="10" class="muted">No shops yet. Create one to get an activation key.</td></tr>';
  }
  $('#q').oninput = renderShops;

  $('#shops').onclick = async (e) => {
    const b = e.target.closest('button[data-a]');
    if (!b) return;
    const s = shops.find((x) => x.id === b.closest('tr').dataset.id);
    try {
      if (b.dataset.a === 'extend') extendDialog(s);
      if (b.dataset.a === 'edit') shopDialog(s);
      if (b.dataset.a === 'devices') devicesDialog(s);
      if (b.dataset.a === 'sms') smsDialog(s);
      if (b.dataset.a === 'key' && confirm(`Create a new activation key for ${s.name}? The old key stops working for new PCs (already-activated PCs keep working).`)) {
        const r = await api('POST', `/shops/${s.id}/reset-key`, {});
        showKey(s.name, s.code, r.activationKey);
      }
      if (b.dataset.a === 'suspend' && confirm(`${s.suspended ? 'Resume' : 'Suspend'} ${s.name}?`)) { await api('PATCH', `/shops/${s.id}`, { suspended: !s.suspended }); refresh(); }
    } catch (err) { alert(err.message); }
  };

  const dlg = $('#dlg');
  function open(html, onSubmit) {
    $('#dlgBody').innerHTML = html;
    dlg.showModal();
    $('#dlgBody').querySelectorAll('[data-close]').forEach((x) => (x.onclick = () => dlg.close()));
    const f = $('#dlgBody form');
    if (f && onSubmit) f.onsubmit = async (e) => { e.preventDefault(); try { await onSubmit(f); } catch (err) { const el = f.querySelector('.err'); if (el) el.textContent = err.message; } };
  }

  $('#newShopBtn').onclick = () => shopDialog(null);
  function shopDialog(s) {
    open(`<form><h2>${s ? 'Edit shop' : 'New shop'}</h2>
      <label>Shop name<input name="name" required value="${esc(s ? s.name : '')}"></label>
      <div class="grid2"><label>Owner name<input name="ownerName" value="${esc(s ? s.owner_name : '')}"></label><label>Phone<input name="phone" value="${esc(s ? s.phone : '')}"></label></div>
      <div class="grid2"><label>Plan<input name="plan" value="${esc(s ? s.plan : 'standard')}"></label>
      ${s ? '' : '<label>Months paid<input name="months" type="number" min="0" value="1"></label>'}</div>
      ${s ? '' : '<label>Extra free trial days<input name="days" type="number" min="0" value="0"></label>'}
      <div class="grid2"><label>Max PCs<input name="maxDevices" type="number" min="1" value="${s ? s.max_devices : 2}"></label><label>SMS per month<input name="smsQuota" type="number" min="0" value="${s ? s.sms_quota : 500}"></label></div>
      <label>Notes<textarea name="notes" rows="2">${esc(s ? s.notes : '')}</textarea></label>
      <p class="err"></p>
      <div class="foot"><button type="button" data-close>Cancel</button><button class="primary">${s ? 'Save' : 'Create shop'}</button></div></form>`,
    async (f) => {
      const body = Object.fromEntries(new FormData(f).entries());
      if (s) { await api('PATCH', `/shops/${s.id}`, body); dlg.close(); refresh(); }
      else { const r = await api('POST', '/shops', body); refresh(); showKey(r.shop.name, r.shop.code, r.activationKey); }
    });
  }
  function showKey(name, code, key) {
    open(`<h2>Activation details — ${esc(name)}</h2>
      <p>Give these to the shop. Enter them in the FaceLedger app on first start. <b>The key is shown only once.</b></p>
      <label>Shop code</label><div class="keybox">${esc(code)}</div><br>
      <label>Activation key</label><div class="keybox">${esc(key)}</div>
      <div class="foot"><button class="primary" data-close>Done</button></div>`);
  }
  function extendDialog(s) {
    open(`<form><h2>Extend ${esc(s.name)}</h2><p class="muted">Currently valid until ${fmtDate(s.valid_until)}. Extension starts from today if already expired.</p>
      <div class="grid2"><label>Add months<input name="extendMonths" type="number" min="0" value="1"></label><label>Add days<input name="extendDays" type="number" min="0" value="0"></label></div>
      <p class="err"></p><div class="foot"><button type="button" data-close>Cancel</button><button class="primary">Extend</button></div></form>`,
    async (f) => { await api('PATCH', `/shops/${s.id}`, { extendMonths: +f.extendMonths.value || 0, extendDays: +f.extendDays.value || 0 }); dlg.close(); refresh(); });
  }
  async function devicesDialog(s) {
    const list = await api('GET', `/shops/${s.id}/devices`);
    open(`<h2>PCs — ${esc(s.name)}</h2><table><thead><tr><th>Name</th><th>Version</th><th>Last seen</th><th></th></tr></thead><tbody>
      ${list.map((d) => `<tr><td>${esc(d.name)}<br><small>activated ${fmtDate(d.created_at)}</small></td><td>${esc(d.app_version || '')}</td><td>${ago(d.last_seen)}<br><small>${esc(d.last_ip || '')}</small></td>
      <td>${d.revoked ? '<span class="tag bad">Removed</span>' : `<button class="danger" data-rev="${esc(d.id)}">Remove</button>`}</td></tr>`).join('') || '<tr><td colspan="4">No PCs activated yet.</td></tr>'}
      </tbody></table><div class="foot"><button data-close>Close</button></div>`);
    $('#dlgBody').querySelectorAll('[data-rev]').forEach((b) => (b.onclick = async () => {
      if (!confirm('Remove this PC? It will stop syncing and must be activated again.')) return;
      await api('POST', `/devices/${b.dataset.rev}/revoke`, {}); dlg.close(); refresh();
    }));
  }
  async function smsDialog(s) {
    const list = await api('GET', `/shops/${s.id}/sms`);
    open(`<h2>SMS log — ${esc(s.name)}</h2><div class="table-wrap"><table><thead><tr><th>Time</th><th>To</th><th>Parts</th><th>Status</th><th>Gateway reply</th></tr></thead><tbody>
      ${list.map((r) => `<tr><td>${new Date(r.created_at).toLocaleString()}</td><td>${esc(r.to_phone)}</td><td>${r.parts}</td><td>${esc(r.status)}</td><td><small>${esc((r.response || '').slice(0, 80))}</small></td></tr>`).join('') || '<tr><td colspan="5">No SMS sent yet.</td></tr>'}
      </tbody></table></div><div class="foot"><button data-close>Close</button></div>`);
  }

  if (token) start().catch(logout);
})();
