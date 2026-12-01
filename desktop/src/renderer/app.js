/* FaceLedger desktop UI */
(function () {
  'use strict';
  const { t, ago, fmtDate, fmtTime, fmtNum, digits } = I18N;
  const M = FLMoney;
  const esc = Receipts.esc;
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const fmt = (p, sym = true) => M.format(p || 0, { lang: I18N.getLang(), symbol: sym ? '৳' : '' });
  // feather-style line icons for the ERPNext-style sidebar
  const NAV_ICONS = {
    counter: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8M12 17v4"/></svg>',
    customers: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/></svg>',
    reports: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 3v18h18"/><rect x="7" y="11" width="3" height="6"/><rect x="12" y="7" width="3" height="10"/><rect x="17" y="13" width="3" height="4"/></svg>',
    settings: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>',
  };
  // Android app: keep watching the counter in the background and behind the lock screen
  const NATIVE = !!(window.fl && window.fl.nativeDevice);
  const keepWatching = () => !!(window.fl && window.fl.watchInBackground && window.fl.watchInBackground());
  const amountsHidden = () => !!(S.app && S.app.local && S.app.local.hideAmounts);
  const highDueThreshold = () => Number((S.settings && S.settings.counter && S.settings.counter.highDue) || 0) || 0;
  const tagChips = (tags) => (tags || '').split(',').map((x) => x.trim()).filter(Boolean).map((x) => `<span class="chip ${x === 'bad-debt' ? 'owes' : x === 'vip' ? 'vip' : 'tag'}">${x === 'vip' ? t('tag_vip') : x === 'bad-debt' ? t('tag_bad') : esc(x)}</span>`).join(' ');
  // masked money for lists (no per-row reveal); `reveal` lets the open customer card show the real figure
  const amt = (p, sym = true) => `<span class="amt">${fmt(p, sym)}</span>`;
  const fmtDue = (p, reveal) => (amountsHidden() && !reveal ? '•••' : fmt(p));
  const noteText = (n) => (n === 'Opening due' ? t('opening_due_note') : n === 'Adjustment' ? t('tx_adjust') : n === '#change' ? t('note_change_kept') : n === '#change-back' ? '' : n);
  const visitsText = (n) => (n === 1 ? t('visit_one') : t('visits', { n }));
  const initials = (n) => (n || '?').trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
  const DAY = 86400000;
  const OFFLINE = window.fl.platform === 'offline';
  const WEB = window.fl.platform === 'web' || OFFLINE;
  const ONLINE_WEB = window.fl.platform === 'web'; // only the web app reads CCTV through a paired bridge
  // Phone layout (the Android app, or any phone browser): bottom tabs in portrait, a side rail in landscape.
  const PHONE = !!((window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform())
    || (/Android|iPhone|iPod/i.test(navigator.userAgent) && Math.min(screen.width, screen.height) < 600));
  document.documentElement.classList.toggle('phone', PHONE);
  const ICON = {
    lock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>',
    logout: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="M16 17l5-5-5-5M21 12H9"/></svg>',
    back: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 18l-6-6 6-6"/></svg>',
    scan: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M3 7V5a2 2 0 0 1 2-2h2M17 3h2a2 2 0 0 1 2 2v2M21 17v2a2 2 0 0 1-2 2h-2M7 21H5a2 2 0 0 1-2-2v-2"/><path d="M7 8v8M10 8v8M13 8v8M16 8v8" stroke-width="1.6"/><path d="M3 12h18" stroke="#e5484d" stroke-width="1.6"/></svg>',
  };

  const S = {
    app: null, customers: [], byId: new Map(), photos: new Map(), products: [], settings: null,
    tab: 'counter', current: null, live: false, flash: false, detail: null,
    q: '', onlyDue: false, sort: 'due', unknown: null, faceCounts: {}, settingsTab: 'about',
    rep: { preset: 'today', from: null, to: null, data: null }, lastVisitCall: new Map(), lastVisit: new Map(),
    visionState: 'loading', update: null, screen: '', revealDetail: false, hideGettingStarted: false,
  };
  let vision = null;
  if (NATIVE) {
    window.fl.notify = (o) => window.fl.call('device.notify', o).catch(() => {});
    window.fl.on('open-customer', (id) => {
      if (!S.app || S.screen !== 'main') { S.pendingOpen = id; return; }
      if (!id) { setTab('counter'); return; } // "new face" alert: just show the counter
      if (S.app.locked) { S.pendingOpen = id; return; }
      setTab('counter'); showCustomer(id, false, false);
    });
  }

  // ---------- basics ----------
  function toast(msg, kind) {
    const el = document.createElement('div');
    el.className = 'toast' + (kind ? ' ' + kind : '');
    el.textContent = msg;
    $('#toasts').appendChild(el);
    setTimeout(() => el.remove(), kind === 'bad' ? 5000 : 2800);
  }
  async function call(name, args, { quiet } = {}) {
    try { return await fl.call(name, args); }
    catch (e) {
      if (e.code === 'not_logged_in') refreshState();
      if (!quiet) toast(e.message || t('err_generic'), 'bad');
      throw e;
    }
  }
  const can = (p) => !!(S.app && S.app.permissions && S.app.permissions[p]);
  // Feature gating by licence tier. Only the offline edition is tiered; other editions get everything.
  // Before the licence loads (features unknown) nothing is hidden, so the UI never flickers items away.
  const hasFeature = (f) => { const ft = S.app && S.app.licence && S.app.licence.features; return !OFFLINE || !ft ? true : !!ft[f]; };
  const avatar = (c, cls = 'av') => {
    const ph = c && getPhoto(c);
    return ph ? `<img class="${cls}" src="${esc(ph)}" alt="">` : `<span class="${cls}">${esc(initials(c && c.name))}</span>`;
  };
  async function refreshState() { S.app = await fl.call('app.state'); I18N.setLang(S.app.local.lang); applyTheme(); route(); }
  function applyTheme() {
    const pref = (S.app && S.app.local && S.app.local.theme) || 'light';
    const dark = pref === 'dark' || (pref === 'auto' && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  }
  if (window.matchMedia) { try { window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => applyTheme()); } catch (e) {} }

  // photos are fetched lazily and cached by customer version
  const photoQueue = new Set();
  let photoTimer = null;
  function getPhoto(c) {
    const p = S.photos.get(c.id);
    if (!p || p.v !== c.updated_at) {
      if (c.has_photo === 0) return '';
      photoQueue.add(c.id);
      clearTimeout(photoTimer);
      photoTimer = setTimeout(flushPhotos, 30);
    }
    return p ? p.photo : '';
  }
  async function flushPhotos() {
    const ids = [...photoQueue]; photoQueue.clear();
    if (!ids.length) return;
    try {
      const res = await fl.call('svc.photos', { ids });
      let changed = false;
      for (const [id, v] of Object.entries(res)) { const old = S.photos.get(id); if (!old || old.photo !== v.photo || old.v !== v.v) changed = true; S.photos.set(id, v); }
      if (changed) { renderArrivals(); renderCustomerList(); renderDetail(); }
    } catch (e) {}
  }

  // ---------- routing ----------
  function screenOf(a) {
    if (!a) return '';
    if (!a.activated) return 'activate';
    if (a.offline && a.licence && a.licence.state === 'none') return 'licence';
    if (a.ownerSetup) return 'setup';
    if (!a.me) return 'login';
    return 'main';
  }
  function route() {
    const scr = screenOf(S.app);
    if (scr !== S.screen) {
      if (S.screen === 'main') teardownMain();
      S.screen = scr;
      if (scr === 'activate') renderActivation();
      else if (scr === 'licence') renderLicence();
      else if (scr === 'setup') renderSetup();
      else if (scr === 'login') renderLogin();
      else buildMain();
    } else if (scr === 'main') {
      updateChrome();
    }
  }

  // ---------- activation / setup / login ----------
  function langSwitch() {
    return `<div class="lang-switch"><button type="button" data-lang="bn">বাংলা</button><button type="button" data-lang="en">English</button></div>`;
  }
  function wireLang(root) {
    $$('[data-lang]', root).forEach((b) => (b.onclick = async () => { await fl.call('local.set', { lang: b.dataset.lang }); S.app.local.lang = b.dataset.lang; I18N.setLang(b.dataset.lang); S.screen = ''; route(); }));
  }

  function renderActivation() {
    $('#root').innerHTML = `<div class="center"><div class="card">
      <div class="brand-big">Face<span>Ledger</span></div>
      <h1>${t('act_title')}</h1><p class="muted">${t('act_intro')}</p>
      <form id="actForm">
        <label>${t('act_code')}<input name="code" required placeholder="FL-XXXXXX" autocomplete="off"></label>
        <label>${t('act_key')}<input name="key" required placeholder="XXXX-XXXX-XXXX-XXXX" autocomplete="off"></label>
        <label>${t('act_pc')}<input name="pc" value="Counter PC" autocomplete="off"></label>
        <div class="err" id="actErr"></div>
        <button class="primary big">${t('act_btn')}</button>
        <small class="muted">${t('act_server')}: ${esc(S.app.serverUrl || '—')}</small>
      </form>${langSwitch()}</div></div>`;
    wireLang($('#root'));
    $('#actForm').onsubmit = async (e) => {
      e.preventDefault();
      const f = e.target, btn = f.querySelector('button.primary');
      btn.disabled = true; btn.textContent = t('act_working'); $('#actErr').textContent = '';
      try {
        await fl.call('activation.activate', { shopCode: f.code.value, activationKey: f.key.value, deviceName: f.pc.value });
        await refreshState();
      } catch (err) { $('#actErr').textContent = err.message; btn.disabled = false; btn.textContent = t('act_btn'); }
    };
  }

  const sellerName = () => (S.app.seller && S.app.seller.name) || t('the_seller');
  const sellerLine = () => (S.app.seller && (S.app.seller.name || S.app.seller.phone) ? `<p><b>${t('seller_contact')}:</b> ${esc(S.app.seller.name || '')} ${S.app.seller.phone ? '· ' + esc(S.app.seller.phone) : ''}</p>` : '');
  function keyBox(prefix) {
    const L = S.app.licence || {};
    return `<div style="background:var(--soft);border-radius:12px;padding:14px;text-align:center"><small class="muted">${t('install_id')}</small>
      <div style="font:700 30px ui-monospace,Consolas,monospace;letter-spacing:3px" id="${prefix}Id">${esc(L.installId || '')}</div>
      <button type="button" id="${prefix}Copy">${t('copy')}</button></div>`;
  }
  function wireCopy(prefix) {
    const b = $('#' + prefix + 'Copy');
    if (b) b.onclick = async () => { try { await navigator.clipboard.writeText($('#' + prefix + 'Id').textContent); b.textContent = t('copied'); } catch (e) { const r = document.createRange(); r.selectNodeContents($('#' + prefix + 'Id')); getSelection().removeAllRanges(); getSelection().addRange(r); } };
  }
  function renderLicence() {
    const L = S.app.licence || {};
    if (L.reason === 'not_personalised') {
      $('#root').innerHTML = `<div class="center"><div class="card"><div class="brand-big">Face<span>Ledger</span></div><p>${t('not_personalised')}</p>${langSwitch()}</div></div>`;
      wireLang($('#root'));
      return;
    }
    $('#root').innerHTML = `<div class="center"><div class="card">
      <div class="brand-big">Face<span>Ledger</span></div>
      <h1>${t('lic_title')}</h1><p class="muted">${S.app.seller && S.app.seller.name ? t('lic_intro', { seller: esc(S.app.seller.name) }) : t('lic_intro_plain')}</p>
      ${sellerLine()}${keyBox('lic')}
      <form id="licForm"><label>${t('enter_key')}<textarea name="key" rows="4" placeholder="${t('key_ph')}" style="font-family:ui-monospace,Consolas,monospace"></textarea></label>
      <div class="err" id="licErr"></div><button class="primary big">${t('apply_key')}</button>
      <button type="button" class="ghost" id="licRestore">${t('restore_first')}</button></form>${langSwitch()}</div></div>`;
    wireLang($('#root')); wireCopy('lic');
    $('#licRestore').onclick = () => fl.call('backup.restore').catch((e) => { $('#licErr').textContent = e.message; });
    $('#licForm').onsubmit = async (e) => {
      e.preventDefault();
      try { await fl.call('licence.apply', { key: e.target.key.value }); await refreshState(); }
      catch (err) { $('#licErr').textContent = err.message; }
    };
  }
  function keyDialog() {
    openDialog({
      html: `<h2>${t('renew_key')}</h2>${sellerLine()}${keyBox('kd')}
        <label>${t('enter_key')}<textarea name="key" rows="4" placeholder="${t('key_ph')}" style="font-family:ui-monospace,Consolas,monospace"></textarea></label>${foot(t('apply_key'))}`,
      onOpen: () => wireCopy('kd'),
      async onSubmit(f) {
        const st = await call('licence.apply', { key: f.key.value }, { quiet: true });
        toast(t('key_ok', { date: fmtDate(st.validUntil, { day: 'numeric', month: 'long', year: 'numeric' }) }));
        await refreshState();
      },
    });
  }

  function renderSetup() {
    $('#root').innerHTML = `<div class="center"><div class="card">
      <div class="brand-big">Face<span>Ledger</span></div>
      <h1>${t('setup_title')}</h1><p class="muted">${t('setup_intro')}</p>
      <form id="setupForm">
        ${OFFLINE ? `<label>${t('shop_name_setup')}<input name="shop" autocomplete="off"></label>` : ''}
        <label>${t('your_name')}<input name="name" required autocomplete="off"></label>
        <div class="grid2"><label>${t('pin')}<input name="pin" type="password" inputmode="numeric" required pattern="\\d{4,8}"></label>
        <label>${t('pin_confirm')}<input name="pin2" type="password" inputmode="numeric" required></label></div>
        <div class="err" id="setupErr"></div>
        <button class="primary big">${t('create')}</button>
      </form>${langSwitch()}</div></div>`;
    wireLang($('#root'));
    $('#setupForm').onsubmit = async (e) => {
      e.preventDefault();
      const f = e.target;
      if (f.pin.value !== f.pin2.value) { $('#setupErr').textContent = t('pin_mismatch'); return; }
      try {
        await fl.call('auth.setupOwner', { name: f.name.value, pin: f.pin.value });
        if (f.shop && f.shop.value.trim()) await fl.call('svc.saveSettings', { key: 'shop', value: { name: f.shop.value.trim() } });
        await refreshState();
      }
      catch (err) { $('#setupErr').textContent = err.message; }
    };
  }

  function pinPad(onSubmit) {
    return {
      html: `<div class="pin-dots" id="pinDots"></div><input id="pinIn" type="password" inputmode="numeric" autocomplete="off" style="position:absolute;opacity:0;width:1px">
        <div class="pinpad">${[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => `<button type="button" data-k="${n}">${I18N.getLang() === 'bn' ? M.asciiToBnDigits(String(n)) : n}</button>`).join('')}
        <button type="button" data-k="del">⌫</button><button type="button" data-k="0">${I18N.getLang() === 'bn' ? '০' : '0'}</button><button type="button" class="primary" data-k="ok">✓</button></div>
        <div class="err" id="pinErr"></div>`,
      wire(root) {
        let pin = '';
        const dots = () => { $('#pinDots', root).textContent = '•'.repeat(pin.length); };
        const go = async () => { if (pin.length < 4) return; const p = pin; pin = ''; dots(); try { await onSubmit(p); } catch (e) { $('#pinErr', root).textContent = e.message; } };
        $$('[data-k]', root).forEach((b) => (b.onclick = () => {
          const k = b.dataset.k;
          if (k === 'del') pin = pin.slice(0, -1); else if (k === 'ok') return go(); else if (pin.length < 8) pin += k;
          $('#pinErr', root).textContent = ''; dots();
        }));
        const inp = $('#pinIn', root);
        const keyh = (e) => {
          if (!root.isConnected) return document.removeEventListener('keydown', keyh);
          if (/^\d$/.test(e.key) && pin.length < 8) { pin += e.key; dots(); }
          else if (e.key === 'Backspace') { pin = pin.slice(0, -1); dots(); }
          else if (e.key === 'Enter') go();
        };
        document.addEventListener('keydown', keyh);
        inp.focus();
      },
    };
  }

  async function renderLogin() {
    const staff = await fl.call('auth.staff').catch(() => []);
    let selected = staff.length === 1 ? staff[0].id : null;
    const draw = () => {
      const pad = pinPad(async (pin) => { await fl.call('auth.login', { staffId: selected, pin }); await refreshState(); });
      $('#root').innerHTML = `<div class="center"><div class="card">
        <div class="brand-big">Face<span>Ledger</span> <small class="muted" style="font-size:14px;font-weight:500">${esc((S.app.shop || {}).name || '')}</small></div>
        <h1>${t('login_title')}</h1>
        <div class="staff-tiles">${staff.map((s) => `<button type="button" data-id="${esc(s.id)}" class="${s.id === selected ? 'sel' : ''}"><span class="av">${esc(initials(s.name))}</span><b>${esc(s.name)}</b><small class="muted">${t('role_' + s.role)}</small></button>`).join('')}</div>
        ${selected ? `<div style="margin-top:16px"><b>${t('login_pin')}</b>${pad.html}</div>` : ''}
        ${langSwitch()}</div></div>`;
      $$('.staff-tiles [data-id]').forEach((b) => (b.onclick = () => { selected = b.dataset.id; draw(); }));
      wireLang($('#root'));
      if (selected) pad.wire($('#root .card'));
    };
    draw();
  }

  // ---------- main shell ----------
  function buildMain() {
    $('#root').innerHTML = `<div class="erp">
      <aside class="sidebar" id="sidebar">
        <div class="side-brand">Face<span>Ledger</span><div class="shopname" id="shopName"></div></div>
        <nav class="nav" id="nav"></nav>
        ${PHONE ? '' : '<div class="side-foot"><button class="pill" id="syncPill"><i></i><span></span></button></div>'}
      </aside>
      <div class="sidebar-scrim" id="scrim"></div>
      <div class="mainarea">
        <header class="topbar">
          <button class="menu-toggle" id="menuToggle" aria-label="Menu">☰</button>
          <div class="crumbs"><span id="crumbPage"></span></div>
          <div class="spacer"></div>
          ${PHONE ? '<button class="pill" id="syncPill"><i></i><span></span></button>' : ''}
          <div class="userbox" id="userBox"></div>
        </header>
        <div id="banners"></div>
        <div class="view" id="v-counter"></div>
        <div class="view hidden" id="v-customers"></div>
        <div class="view hidden" id="v-reports"></div>
        <div class="view hidden" id="v-settings"></div>
      </div>
    </div><div id="lockLayer"></div>`;
    $('#syncPill').onclick = () => { S.settingsTab = 'about'; S.settingsOpen = true; setTab('settings'); };
    $('#menuToggle').onclick = () => $('#sidebar').classList.toggle('open');
    $('#scrim').onclick = () => $('#sidebar').classList.remove('open');
    buildCounter(); updateTodayStrip();
    buildCustomers();
    updateChrome();
    setTab('counter');
    loadAll().then(startVision);
  }
  function teardownMain() {
    if (vision) { vision.stop(); const host = $('#camGrid'); if (host) vision.setCameras([], host); }
    S.current = null; S.detail = null; S.unknown = null;
    closeDialog();
  }

  function updateChrome() {
    const a = S.app;
    $('#shopName').textContent = (a.shop && a.shop.name) || '';
    const tabs = [['counter', 'nav_counter'], ['customers', 'nav_customers']];
    if (can('reports.view')) tabs.push(['reports', 'nav_reports']);
    tabs.push(['settings', 'nav_settings']);
    $('#nav').innerHTML = tabs.map(([k, l]) => `<button data-tab="${k}" class="${S.tab === k ? 'on' : ''}"><span class="ni">${NAV_ICONS[k] || ''}</span><span class="nl">${t(l)}</span></button>`).join('');
    $$('#nav [data-tab]').forEach((b) => (b.onclick = () => {
      if (b.dataset.tab === 'settings') S.settingsOpen = false; // phones: start from the list of settings
      if (b.dataset.tab === 'customers') S.custOpen = false; // phones: the Customers tab starts at the list
      setTab(b.dataset.tab); $('#sidebar').classList.remove('open');
    }));
    const cur = tabs.find((x) => x[0] === S.tab) || tabs[0];
    if ($('#crumbPage')) $('#crumbPage').textContent = t(cur[1]);
    $('#userBox').innerHTML = `<button class="helpbtn" id="helpBtn" title="${t('help')}">?</button>` + (WEB ? '<button id="installTop" class="hidden">⬇ ' + t('install_app') + '</button>' : '') + (PHONE ? `<button class="iconbtn" id="lockBtn" title="${t('lock')}" aria-label="${t('lock')}">${ICON.lock}</button><button class="iconbtn" id="logoutBtn" title="${t('logout')}" aria-label="${t('logout')}">${ICON.logout}</button>`
        : `<span>${esc(a.me.name)} · <small>${t('role_' + a.me.role)}</small></span><button id="lockBtn">${t('lock')}</button><button id="logoutBtn">${t('logout')}</button>`);
    $('#helpBtn').onclick = openHelp;
    $('#lockBtn').onclick = () => fl.call('auth.lock').then(refreshState);
    $('#logoutBtn').onclick = () => openDialog({
      html: `<h2>${t('logout_q')}</h2>${foot(t('logout'))}`,
      onSubmit: async () => { await fl.call('auth.logout'); await refreshState(); },
    });
    const it = $('#installTop');
    if (it) fl.call('app.canInstall').then((ok) => { it.classList.toggle('hidden', !ok); it.onclick = () => fl.call('app.install').then(updateChrome); }).catch(() => {});
    renderSyncPill(); renderBanners(); renderLock();
    if (OFFLINE) fl.call('backup.status').then((b) => { S.backup = b; renderBanners(); }).catch(() => {});
    if (NATIVE) fl.call('device.status').then((st) => { S.bgStatus = st; renderBanners(); }).catch(() => {});
    if (NATIVE && !window.__native && !S.updateTimer) {
      setTimeout(() => maybeCheckUpdate(false), 4000);                                // every time the app is opened
      S.updateTimer = setInterval(() => maybeCheckUpdate(false, true), 3600000);      // and every hour while it runs
    }
    if (OFFLINE && !window.__native) setTimeout(() => maybeSendStats(), 8000);
    if (vision && S.camKey !== camKey()) applyCameras();
    setupIdleLock();
  }
  function setTab(tab) {
    if (tab === 'reports' && !can('reports.view')) tab = 'counter';
    S.tab = tab;
    for (const v of ['counter', 'customers', 'reports', 'settings']) $('#v-' + v).classList.toggle('hidden', v !== tab);
    $$('#nav [data-tab]').forEach((b) => b.classList.toggle('on', b.dataset.tab === tab));
    const cp = $('#crumbPage'); if (cp) cp.textContent = t({ counter: 'nav_counter', customers: 'nav_customers', reports: 'nav_reports', settings: 'nav_settings' }[tab]);
    if (tab === 'reports') renderReports();
    if (tab === 'settings') renderSettings();
    if (tab === 'customers') { renderCustomerList(); renderDetail(); }
    if (PHONE) { const v = $('#v-' + tab); if (v) v.scrollTop = 0; backGuard(); }
  }

  // ---------- Android back button / browser back: close what is open instead of leaving the app ----------
  function phoneHasOpen() {
    return !!(($('#dlg') && $('#dlg').open) || S.tab !== 'counter');
  }
  function backGuard() {
    if (!PHONE || !phoneHasOpen()) return;
    try { if (!(history.state && history.state.flGuard)) history.pushState({ flGuard: 1 }, ''); } catch (e) { /* file:// in some browsers */ }
  }
  window.addEventListener('popstate', () => {
    if (!PHONE || !S.app || !$('#nav')) return;
    if ($('#lockLayer') && $('#lockLayer').innerHTML.trim()) return;
    const menuOpen = $('.menu.open');
    if ($('#dlg') && $('#dlg').open) closeDialog();
    else if (menuOpen) menuOpen.classList.remove('open');
    else if (S.tab === 'customers' && S.custOpen) { S.custOpen = false; renderDetail(); renderCustomerList(); }
    else if (S.tab === 'settings' && S.settingsOpen && matchMedia('(orientation: portrait)').matches) { S.settingsOpen = false; renderSettings(); }
    else if (S.tab !== 'counter') setTab('counter');
    backGuard();
  });

  function renderSyncPill() {
    const s = S.app.sync || { state: 'idle' };
    const el = $('#syncPill');
    if (!el) return;
    if (OFFLINE) {
      const L = S.app.licence || {};
      el.className = 'pill ' + (L.state === 'active' && L.daysLeft > 5 ? 'ok' : L.state === 'active' || L.state === 'grace' ? 'syncing' : 'error');
      const full = L.state === 'readonly' || L.state === 'grace' ? t('key_pill_expired') : (L.trial ? t('key_pill_trial', { n: L.daysLeft }) : t('key_pill', { n: L.daysLeft }));
      // phones: a short label so the page title keeps its room; the full text stays as the tooltip
      el.querySelector('span').textContent = PHONE && !(L.state === 'readonly' || L.state === 'grace') ? t(L.trial ? 'key_pill_trial_short' : 'key_pill_short', { n: L.daysLeft }) : full;
      el.title = full;
      return;
    }
    el.className = 'pill ' + s.state;
    const txt = s.state === 'ok' ? t('sync_ok', { ago: ago(s.lastOk) }) : s.state === 'syncing' ? t('sync_syncing') : s.state === 'offline' ? t('sync_offline', { n: s.pending || 0 })
      : s.state === 'revoked' ? t('sync_revoked') : s.state === 'error' ? t('sync_error') : s.lastOk ? t('sync_ok', { ago: ago(s.lastOk) }) : t('sync_idle');
    el.querySelector('span').textContent = txt;
    el.title = s.error || '';
  }
  // ---------- barcode with the phone camera (Android app) ----------
  const CAN_CAM_SCAN = NATIVE || PHONE;
  const camScanBtn = (id) => (CAN_CAM_SCAN ? `<button type="button" class="scanbtn" id="${id}" title="${t('scan_camera')}" aria-label="${t('scan_camera')}">${ICON.scan}<span>${t('scan_short')}</span></button>` : '');
  // Google's scanner screen in the Android app; on phones without Google Play services (or in a
  // phone browser) our own scanner on the camera picture.
  async function camScan() {
    window.__flScanning = true; // the app may go to the background for the scanner: don't start watching
    try {
      if (NATIVE) {
        try {
          const r = await fl.call('device.scanBarcode');
          if (r && r.cancelled) return null;
          if (r && r.code) return String(r.code).trim();
        } catch (e) { /* no Google scanner on this phone: use our own */ }
      }
      return await pageScan();
    } finally { setTimeout(() => { window.__flScanning = false; }, 1500); }
  }

  // Read a QR code / barcode out of a picture from the gallery. Resolves the text, '' when the picture
  // has no readable code, or null when nothing was picked.
  function scanFromPhoto() {
    return new Promise((resolve) => {
      const inp = document.createElement('input');
      inp.type = 'file'; inp.accept = 'image/*';
      inp.addEventListener('cancel', () => resolve(null));
      inp.onchange = async () => {
        const file = inp.files && inp.files[0]; if (!file) return resolve(null);
        const url = URL.createObjectURL(file);
        try { toast(t('reading_photo')); resolve(await decodeCodeInImage(await loadImage(url))); }
        catch (e) { resolve(''); }
        finally { URL.revokeObjectURL(url); }
      };
      window.__flScanPhotoInput = inp; // (tests hand a picture to this input)
      inp.click();
    });
  }
  async function decodeCodeInImage(img) {
    const W = img.naturalWidth || img.width, H = img.naturalHeight || img.height;
    if (!W || !H) return '';
    if ('BarcodeDetector' in window) {
      try {
        const r = await new window.BarcodeDetector().detect(img);
        if (r && r[0] && r[0].rawValue) return String(r[0].rawValue).trim();
      } catch (e) { /* fall through to our own reader */ }
    }
    const Z = window.ZXing; if (!Z) return '';
    const F = Z.BarcodeFormat, hints = new Map();
    hints.set(Z.DecodeHintType.POSSIBLE_FORMATS, [F.QR_CODE, F.DATA_MATRIX, F.EAN_13, F.EAN_8, F.UPC_A, F.UPC_E, F.CODE_128, F.CODE_39, F.CODE_93, F.ITF, F.CODABAR]);
    hints.set(Z.DecodeHintType.TRY_HARDER, true);
    const reader = new Z.MultiFormatReader(); reader.setHints(hints);
    const canvas = document.createElement('canvas'), ctx = canvas.getContext('2d', { willReadFrequently: true });
    // a sticker can be a small part of a big photo: try the whole picture at a few sizes, then its middle
    // and its four quarters enlarged
    const areas = [[0, 0, 1, 1], [0.2, 0.2, 0.6, 0.6], [0, 0, 0.6, 0.6], [0.4, 0, 0.6, 0.6], [0, 0.4, 0.6, 0.6], [0.4, 0.4, 0.6, 0.6]];
    for (const [ax, ay, aw, ah] of areas) {
      const sw = W * aw, sh = H * ah;
      for (const size of (aw === 1 ? [1600, 1000, 640] : [1400, 800])) {
        const k = Math.min(aw === 1 ? 1 : 3, size / Math.max(sw, sh));
        canvas.width = Math.max(1, Math.round(sw * k)); canvas.height = Math.max(1, Math.round(sh * k));
        ctx.drawImage(img, W * ax, H * ay, sw, sh, 0, 0, canvas.width, canvas.height);
        try {
          const res = reader.decode(new Z.BinaryBitmap(new Z.HybridBinarizer(new Z.HTMLCanvasElementLuminanceSource(canvas))));
          if (res && res.getText()) return String(res.getText()).trim();
        } catch (e) { /* not found at this size */ }
        reader.reset();
      }
    }
    return '';
  }

  async function pageScan() {
    const hasDetector = 'BarcodeDetector' in window, Z = window.ZXing;
    if (!hasDetector && !Z) { toast(t('scan_unavailable'), 'bad'); return null; }
    S.scanPause = true; applyCameras();
    const dlg = document.createElement('dialog');
    dlg.className = 'scan-dlg';
    dlg.innerHTML = `<div class="scan-box"><video playsinline muted></video><div class="scan-frame"></div></div>
      <p class="scan-hint">${t('scan_hint')}</p><div class="scan-foot"><button type="button" class="scan-cancel">${t('cancel')}</button></div>`;
    document.body.appendChild(dlg);
    dlg.showModal();
    const video = dlg.querySelector('video');
    let stream = null, reader = null, timer = null, done;
    const result = new Promise((r) => { done = r; });
    const finish = (code) => { if (done) { const d = done; done = null; d(code); } };
    dlg.querySelector('.scan-cancel').onclick = () => finish(null);
    dlg.addEventListener('cancel', (e) => { e.preventDefault(); finish(null); });
    try {
      const constraints = { video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false };
      stream = await navigator.mediaDevices.getUserMedia(constraints);
      video.srcObject = stream; await video.play();
      // read a picture from the camera ~5 times a second until a barcode is found
      let det = null, canvas = null, ctx = null;
      if (hasDetector) {
        let formats; try { formats = await window.BarcodeDetector.getSupportedFormats(); } catch (e) { formats = undefined; }
        det = new window.BarcodeDetector(formats && formats.length ? { formats } : undefined);
      } else {
        const F = Z.BarcodeFormat, hints = new Map();
        hints.set(Z.DecodeHintType.POSSIBLE_FORMATS, [F.EAN_13, F.EAN_8, F.UPC_A, F.UPC_E, F.CODE_128, F.CODE_39, F.CODE_93, F.ITF, F.CODABAR, F.QR_CODE, F.DATA_MATRIX]);
        hints.set(Z.DecodeHintType.TRY_HARDER, true);
        reader = new Z.MultiFormatReader(); reader.setHints(hints);
        canvas = document.createElement('canvas'); ctx = canvas.getContext('2d', { willReadFrequently: true });
      }
      const tick = async () => {
        if (!done) return;
        if (video.videoWidth) {
          try {
            if (det) {
              const r = await det.detect(video);
              if (r && r[0] && r[0].rawValue) return finish(String(r[0].rawValue).trim());
            } else {
              const k = Math.min(1, 1280 / video.videoWidth);
              canvas.width = Math.round(video.videoWidth * k); canvas.height = Math.round(video.videoHeight * k);
              ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
              const res = reader.decodeWithState(new Z.BinaryBitmap(new Z.HybridBinarizer(new Z.HTMLCanvasElementLuminanceSource(canvas))));
              if (res && res.getText()) return finish(String(res.getText()).trim());
            }
          } catch (e) { /* no barcode in this picture yet */ }
        }
        timer = setTimeout(tick, 200);
      };
      tick();
    } catch (e) {
      toast(t('scan_no_camera'), 'bad');
      finish(null);
    }
    const code = await result;
    clearTimeout(timer);
    if (stream) stream.getTracks().forEach((tr) => tr.stop());
    dlg.close(); dlg.remove();
    S.scanPause = false; applyCameras();
    if (code) { try { if (navigator.vibrate) navigator.vibrate(60); } catch (e) { /* no vibration */ } }
    return code;
  }

  // diagnostics: time spent drawing the screen (see vision.js trace)
  const traced = (name, fn) => function (...a) { const t0 = performance.now(); try { return fn.apply(this, a); } finally { if (window.__flTraceAdd) window.__flTraceAdd(name, t0); } };
  setTimeout(() => {
    renderDetail = traced('renderDetail', renderDetail); renderArrivals = traced('renderArrivals', renderArrivals); renderCustomerList = traced('renderCustomerList', renderCustomerList);
    renderBanners = traced('renderBanners', renderBanners); applyCameras = traced('applyCameras', applyCameras); onUnknown = traced('onUnknown', onUnknown); onRecognized = traced('onRecognized', onRecognized);
  }, 0);

  // ---------- one-time setup checklist ----------
  function setupTasks() {
    const out = [];
    if (OFFLINE && S.backup && can('backup.manage') && S.backup.auto && S.backup.auto.supported && S.backup.customers > 0) {
      out.push({ id: 'backup', done: !!S.backup.auto.folder, title: t('fin_backup'), sub: t(NATIVE ? 'auto_setup_banner_phone' : 'auto_setup_banner'), btn: t('fin_choose_folder') });
    }
    if (NATIVE && S.bgStatus && keepWatching() && can('cameras.manage')) {
      out.push({ id: 'background', done: !!(S.bgStatus.battery && S.bgStatus.notifications), title: t('fin_background'), sub: t('bg_banner'), btn: t('bg_setup') });
    }
    return out;
  }
  function setupSheet() {
    const draw = () => {
      const tasks = setupTasks(), left = tasks.filter((x) => !x.done).length;
      return `<h2>${t('fin_title')}</h2><p class="muted" style="margin-top:-4px">${left ? t(left === 1 ? 'fin_left_1' : 'fin_left', { n: left }) : t('fin_all_done')}</p>
        <div class="setup-list">${tasks.map((x) => `<div class="bg-row ${x.done ? 'ok' : ''}"><span class="bg-ic">${x.done ? '✓' : '!'}</span><div class="b"><b>${x.title}</b><small>${x.sub}</small></div>
          ${x.done ? `<span class="chip clear">${t('bg_ok')}</span>` : `<button type="button" class="primary" data-task="${x.id}">${x.btn}</button>`}</div>`).join('')}</div>
        <div class="dlg-foot">${left ? `<button type="button" id="setupLater">${t('fin_later')}</button>` : ''}<button type="button" data-close>${t('close')}</button></div>`;
    };
    openDialog({
      html: draw(),
      onOpen() {
        const wire = () => {
          const l = $('#setupLater');
          if (l) l.onclick = () => { try { localStorage.setItem('fl.setupSnooze', String(Date.now() + 3 * DAY)); } catch (e) { /* storage off */ } closeDialog(); renderBanners(); };
          $$('#dlg [data-close]').forEach((b) => (b.onclick = () => closeDialog()));
          $$('#dlg [data-task]').forEach((b) => (b.onclick = async () => {
            if (b.dataset.task === 'background') { closeDialog(); S.settingsTab = 'background'; S.settingsOpen = true; setTab('settings'); return; }
            try {
              await fl.call('backup.auto.choose'); await refreshBackup();
              if (S.backup.auto.folder) toast(t('auto_done', { folder: S.backup.auto.folder }));
            } catch (e) { if (e && e.name !== 'AbortError' && !/abort/i.test(e.message || '')) toast(e.message, 'bad'); }
            if (!setupTasks().some((x) => !x.done)) { closeDialog(); renderBanners(); return; } // all done
            const f = $('#dlg form') || $('#dlg'); if (f && $('#dlg').open) { f.innerHTML = draw(); wire(); }
          }));
        };
        wire();
      },
    });
  }

  function renderBanners() {
    const el = $('#banners');
    if (!el) return;
    const out = [];
    const L = S.app.licence || {};
    const renewBtn = OFFLINE ? ` <button data-renew>${t('renew_key')}</button>` : '';
    if (OFFLINE && L.reason === 'clock') out.push(['bad', t('lic_clock')]);
    else if (OFFLINE && L.state === 'readonly') out.push(['bad', t('lic_readonly_off') + renewBtn]);
    else if (OFFLINE && L.state === 'grace') out.push(['warn', t('lic_grace_off', { n: L.daysLeft }) + renewBtn]);
    else if (OFFLINE && L.state === 'active' && L.daysLeft <= 5) out.push(['warn', t('lic_expiring', { n: L.daysLeft, seller: esc(sellerName()) }) + renewBtn]);
    else if (L.reason === 'revoked') out.push(['bad', t('lic_revoked')]);
    else if (L.state === 'readonly') out.push(['bad', L.reason === 'suspended' ? t('lic_suspended') : L.reason === 'offline_too_long' ? t('lic_offline_soon') : t('lic_readonly')]);
    else if (L.state === 'grace') out.push(['warn', L.reason === 'offline_soon' ? t('lic_offline_soon') : t('lic_grace', { n: L.daysLeft })]);
    const skew = S.app.sync && S.app.sync.clockSkew;
    if (skew && Math.abs(skew) > 5 * 60000) out.push(['warn', t('clock_wrong', { n: Math.round(Math.abs(skew) / 60000) })]);
    if (OFFLINE && S.backup && can('backup.manage')) {
      const A = S.backup.auto || {};
      const lastAny = Math.max(S.backup.lastExport || 0, A.last || 0);
      if (A.folder && A.permission !== 'granted') out.push(['warn', `${t(NATIVE ? 'auto_paused_phone' : 'auto_paused')} <button data-auto-resume>${t('auto_resume')}</button>`]);
      else if (A.folder && A.error && Date.now() - (A.last || 0) > 2 * DAY) out.push(['bad', `${t('auto_failed', { err: esc(A.error) })} <button data-auto-setup>${t('auto_change')}</button>`]);
      // not set up yet: that is a setup task (the "Finish setup" line), not a banner
      else if (A.folder && S.backup.customers > 0 && Date.now() - lastAny > 7 * DAY) out.push(['warn', `${t('backup_reminder', { when: lastAny ? ago(lastAny) : t('never') })} <button data-backup-now>${t('backup_now')}</button>`]);
    }
    if (S.newUpdate) out.push(['info', `${t('update_title')} <button id="updNow">${t('update_now')}</button>`]);
    if (S.update) out.push(['info', `${t('update_ready', { v: S.update.version })} <button id="updBtn">${t('restart_update')}</button>`]);
    // one-time setup tasks: one small line, not a banner each (real problems above stay banners)
    const tasks = setupTasks(), left = tasks.filter((x) => !x.done).length;
    const nb = $('#nav [data-tab=settings]'); if (nb) nb.classList.toggle('dot', left > 0);
    let snoozed = 0; try { snoozed = +localStorage.getItem('fl.setupSnooze') || 0; } catch (e) { /* storage off */ }
    const strip = left && Date.now() > snoozed
      ? `<button type="button" class="setup-strip" id="setupOpen"><span class="ring">${digits(left)}</span><span class="tx">${t(left === 1 ? 'fin_left_1' : 'fin_left', { n: left })}</span><span class="chev">›</span></button>` : '';
    el.innerHTML = out.map(([k, h]) => `<div class="banner ${k}">${h}</div>`).join('') + strip;
    const so = $('#setupOpen'); if (so) so.onclick = setupSheet;
    const ub = $('#updBtn'); if (ub) ub.onclick = () => fl.call('app.installUpdate');
    const un = $('#updNow'); if (un) un.onclick = () => { const u = S.newUpdate; if (u && !($('#dlg') && $('#dlg').open)) updateDialog(u.rel, u.info, u.cur); };
    $$('[data-renew]', el).forEach((b) => (b.onclick = keyDialog));
    $$('[data-backup-now]', el).forEach((b) => (b.onclick = async () => { await call('backup.export'); S.backup = await fl.call('backup.status'); renderBanners(); }));
    $$('[data-auto-resume]', el).forEach((b) => (b.onclick = async () => { await call('backup.auto.resume'); await refreshBackup(); }));
    $$('[data-auto-setup]', el).forEach((b) => (b.onclick = async () => { try { await fl.call('backup.auto.choose'); await refreshBackup(); if (S.backup.auto.folder) toast(t('auto_done', { folder: S.backup.auto.folder })); } catch (e) { if (e && e.name !== 'AbortError' && !/abort/i.test(e.message || '')) toast(e.message, 'bad'); } }));
  }
  function renderLock() {
    const layer = $('#lockLayer');
    if (!layer) return;
    if (!S.app.locked) {
      if (layer.innerHTML) {
        layer.innerHTML = ''; if (vision && vision.ready) vision.start();
        // what could not be read behind the lock (products with their photos, settings) is read now
        if (!S.catalogOk || !S.settingsOk) Promise.all([S.catalogOk ? null : reloadProducts(), S.settingsOk ? null : reloadSettings()]).then(() => { if (S.current) renderDetail(); });
        setTimeout(callReturned, 400); // a "you called…" question that waited behind the lock
        if (S.pendingOpen) { const id = S.pendingOpen; S.pendingOpen = null; setTab('counter'); showCustomer(id, false, false); }
      }
      return;
    }
    if (layer.innerHTML) return;
    if (vision && !keepWatching()) vision.stop(); // the phone app keeps watching behind the lock
    const pad = pinPad(async (pin) => { await fl.call('auth.unlock', { pin }); await refreshState(); });
    const me = S.app.me;
    layer.innerHTML = `<div class="lockscreen"><div class="card">
      <div class="lock-head"><span class="av lock-av">${esc(initials(me.name))}</span><div><b>${esc(me.name)}</b><small>${t('role_' + me.role)} · ${t('locked_title')}</small></div></div>
      <div id="bioBox"></div>${pad.html}
      <div class="dlg-foot"><button type="button" id="switchUser">${t('switch_user')}</button></div></div></div>`;
    pad.wire(layer);
    $('#switchUser').onclick = () => fl.call('auth.logout').then(refreshState);
    lockSeq++;
    bioAuto();
  }

  // ---------- fingerprint unlock (phone app) ----------
  // The phone's own sheet asks for the finger; the app never draws a "touch here" picture, because it
  // cannot know where the sensor is. The PIN pad stays as it is: fingerprint is only a shortcut.
  const ICON_FP = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 10a2 2 0 0 0-2 2c0 1.02-.1 2.51-.26 4"/><path d="M14 13.12c0 2.38 0 6.38-1 8.88"/><path d="M17.29 21.02c.12-.6.43-2.3.5-3.02"/><path d="M2 12a10 10 0 0 1 18-6"/><path d="M2 16h.01"/><path d="M21.8 16c.2-2 .13-5.35 0-6"/><path d="M5 19.5C5.5 18 6 15 6 12a6 6 0 0 1 .34-2"/><path d="M8.65 22c.21-.66.45-1.32.57-2"/><path d="M9 6.8a6 6 0 0 1 9 5.2v2"/></svg>';
  const bioTexts = (title) => ({ title: t(title || 'bio_title'), subtitle: [(S.app.me && S.app.me.name) || '', (S.settings && S.settings.shop && S.settings.shop.name) || (S.app.shop && S.app.shop.name) || ''].filter(Boolean).join(' · '), negative: t('bio_use_pin') });
  let lockSeq = 0, bioAutoFor = 0, bioBusy = false;
  async function refreshBio() { try { S.bio = await fl.call('bio.status'); } catch (e) { S.bio = null; } return S.bio; }
  /** The fingerprint part of the lock card: the button, or why the PIN is needed, or nothing at all. */
  async function drawBioBox() {
    if (!$('#bioBox')) return null;
    const st = await refreshBio();
    const box = $('#bioBox');
    if (!box) return st;
    const mine = !!(st && st.supported && st.enabled && st.allowed);
    const failed = mine && st.reason === 'failed';
    const offer = mine && (st.usable || failed); // after a restart / 72 hours the PIN is simply asked: nothing is offered
    box.innerHTML = `${st && st.supported && st.changed ? `<div class="bio-msg">${t('bio_changed')}</div>` : ''}${failed ? `<div class="bio-msg">${t('bio_failed3')}</div>` : ''}
      ${offer ? `<button type="button" class="bio-btn" id="bioBtn" ${failed ? 'disabled' : ''}>${ICON_FP}<span>${t('bio_use')}</span></button><div class="bio-or"><span>${t('bio_or_pin')}</span></div>` : ''}`;
    const b = $('#bioBtn'); if (b && !failed) b.onclick = () => bioTry();
    return st;
  }
  async function bioTry() {
    if (bioBusy || !S.app.locked || document.hidden) return;
    bioBusy = true;
    try {
      const r = await fl.call('bio.unlock', bioTexts());
      if (r.result === 'ok') { await refreshState(); return; }
      if (r.result === 'background') bioAutoFor = 0; // the sheet was never shown: ask when the app is in front again
      await drawBioBox();
    } catch (e) { /* the PIN pad is still there */ } finally { bioBusy = false; }
  }
  /** Open the phone's fingerprint sheet by itself, once for each time the screen locks. */
  async function bioAuto() {
    if (!S.app || !S.app.locked || document.hidden) return;
    const st = await drawBioBox();
    if (!st || !st.usable || !S.app.locked || document.hidden || bioAutoFor === lockSeq) return;
    bioAutoFor = lockSeq;
    bioTry();
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden && S.app && S.app.locked && S.screen === 'main') bioAuto(); });

  /** Ask for a PIN in a small box. Resolves true when the signed-in user's PIN was right. */
  function askPin(title, check) {
    return new Promise((resolve) => {
      let ok = false;
      openDialog({
        html: `<h2>${title}</h2><label>${t('pin')}<input name="pin" type="password" inputmode="numeric" autocomplete="off" maxlength="8" required></label>${foot(t('continue_btn'))}`,
        onSubmit: async (f) => { await check(f.pin.value); ok = true; },
        onClose: () => resolve(ok),
      });
    });
  }
  /** "Ask again for sensitive actions": fingerprint, or the PIN of the user who is signed in. */
  async function sure() {
    let r;
    try { r = await fl.call('bio.confirm', bioTexts('bio_confirm_title')); } catch (e) { return true; } // not the phone app: nothing to ask
    if (r.result === 'ok') return true;
    if (r.result === 'cancel' || r.result === 'background' || r.result === 'busy') return false;
    return askPin(t('bio_confirm_title'), (pin) => fl.call('bio.checkPin', { pin }));
  }
  let idleTimer = null, lastActivity = Date.now();
  function setupIdleLock() {
    clearInterval(idleTimer);
    const min = Number(S.app.local.idleLockMin) || 0;
    if (!min) return;
    idleTimer = setInterval(() => { if (!S.app.locked && Date.now() - lastActivity > min * 60000 && !$('#dlg').open) fl.call('auth.lock').then(refreshState); }, 15000);
  }
  ['mousemove', 'keydown', 'mousedown', 'touchstart'].forEach((ev) => document.addEventListener(ev, () => { lastActivity = Date.now(); }, { passive: true }));

  // keyboard shortcuts for a mouse+keyboard counter (ignored while typing or in a dialog)
  document.addEventListener('keydown', (e) => {
    if (S.screen !== 'main' || e.ctrlKey || e.metaKey || e.altKey) return;
    const el = document.activeElement;
    const typing = el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable);
    if (($('#dlg') && $('#dlg').open) || typing || S.app.locked) return;
    if (e.key === '?') { e.preventDefault(); openHelp(); return; }
    if (e.key === '/' && S.tab === 'customers') { const q = $('#q'); if (q) { e.preventDefault(); q.focus(); } return; }
    if (!S.current || (S.tab !== 'counter' && S.tab !== 'customers')) return;
    const act = { s: 'sale', p: 'pay', r: 'sms', e: 'edit', f: 'face' }[e.key.toLowerCase()];
    if (!act) return;
    const btn = document.querySelector(`${S.tab === 'counter' ? '#detail-counter' : '#detail-customers'} [data-act=${act}]`);
    if (btn && !btn.disabled) { e.preventDefault(); btn.click(); }
  });

  async function refreshBackup() {
    if (!OFFLINE) return;
    try { S.backup = await fl.call('backup.status'); } catch (e) { return; }
    renderBanners();
    if (S.tab === 'settings' && S.settingsTab === 'backup' && !$('#dlg').open) renderSettings();
  }
  fl.on('auto-backup', () => refreshBackup());

  // ---------- data ----------
  async function loadAll() {
    await Promise.all([reloadCustomers(), reloadProducts(), reloadSettings()]);
  }
  async function reloadCustomers() {
    try {
      const list = await fl.call('svc.listCustomers');
      S.customers = list; S.byId = new Map(list.map((c) => [c.id, c]));
      renderArrivals(); renderCustomerList(); updateTodayStrip();
      // the backup reminder depends on how many customers there are: keep it current
      if (OFFLINE && S.backup && S.backup.customers !== list.length) fl.call('backup.status').then((b) => { S.backup = b; renderBanners(); }).catch(() => {});
    } catch (e) {}
  }
  async function reloadFaces() { if (vision) try { vision.setIndex(await fl.call('svc.faces')); } catch (e) {} }
  async function reloadProducts() {
    try { S.products = await fl.call('svc.products'); $('#productList').innerHTML = S.products.map((p) => `<option value="${esc(p.name)}">`).join(''); } catch (e) {}
    // S.catalogOk: the list was really read. After a cold start the app comes back locked, and a locked
    // app is refused the product list; it must be read again once the PIN (or fingerprint) is accepted.
    try { S.catalog = await fl.call('svc.listProducts'); S.catalogOk = true; } catch (e) { S.catalog = S.catalog || []; S.catalogOk = false; }
    try { S.stock = await fl.call('svc.stockLevels'); } catch (e) { S.stock = S.stock || {}; }
    if (S.tab === 'settings' && (S.settingsTab === 'products' || S.settingsTab === 'suppliers')) renderSettings();
  }
  async function reloadSettings() { try { S.settings = await fl.call('svc.getSettings'); S.settingsOk = true; } catch (e) { S.settingsOk = false; } }
  async function reloadDetail() {
    if (!S.current) { S.detail = null; renderDetail(); return; }
    if (!S.catalogOk && S.app && !S.app.locked) await reloadProducts(); // the product list (and which products have photos) before the page is drawn
    try { S.detail = await fl.call('svc.getCustomer', { id: S.current }); }
    catch (e) { S.current = null; S.detail = null; }
    renderDetail();
  }

  let pendingTables = new Set(), dataTimer = null;
  fl.on('data-changed', (tables) => {
    tables.forEach((x) => pendingTables.add(x));
    clearTimeout(dataTimer);
    dataTimer = setTimeout(async () => {
      const tb = pendingTables; pendingTables = new Set();
      if (S.screen !== 'main') return;
      const jobs = [];
      if (['customers', 'entries', 'visits', 'sms'].some((x) => tb.has(x))) jobs.push(reloadCustomers());
      if (tb.has('customers')) jobs.push(reloadFaces());
      if (tb.has('products') || tb.has('stock_moves')) jobs.push(reloadProducts());
      if (['suppliers', 'purchases'].some((x) => tb.has(x)) && S.tab === 'settings' && S.settingsTab === 'suppliers') jobs.push(Promise.resolve().then(renderSettings));
      if (tb.has('settings')) jobs.push(reloadSettings());
      await Promise.all(jobs);
      if (S.current && ['customers', 'entries', 'visits', 'sms'].some((x) => tb.has(x))) await reloadDetail();
      if (tb.has('staff') && S.tab === 'settings' && S.settingsTab === 'staff') renderSettings();
      if (S.tab === 'reports' && ['entries', 'expenses', 'customers'].some((x) => tb.has(x))) renderReports();
    }, 250);
  });
  fl.on('state', (st) => { const prevLang = S.app && S.app.local.lang; S.app = st; I18N.setLang(st.local.lang); applyTheme(); if (prevLang && prevLang !== st.local.lang && S.screen === 'main') { S.screen = ''; } route(); });
  fl.on('sync-status', (s) => { if (S.app) { S.app.sync = s; renderSyncPill(); renderBanners(); } });
  fl.on('update', (u) => { S.update = u; renderBanners(); });
  fl.on('bridges', () => { if (S.tab === 'settings' && S.settingsTab === 'cameras' && !$('#dlg').open && !document.activeElement.closest('.cam-cfg')) renderSettings(); });
  fl.on('install-available', () => { if (S.screen === 'main') updateChrome(); });
  setInterval(() => { if (S.screen === 'main') { renderSyncPill(); renderArrivals(); } }, 30000);

  // ---------- vision ----------
  const camKey = () => JSON.stringify(S.app.local.cameras || []);
  function startVision() {
    if (!vision) {
      vision = new Vision({
        settings: () => S.app.local.recognition,
        onLearn: (id, descriptor, kind) => { fl.call('svc.learnFace', { id, descriptor, kind }).catch(() => {}); },
        // moving to the phone engine: the classic engine recognised this customer for certain
        onMove: (id, descriptor) => { fl.call('svc.moveFace', { id, descriptor }).catch(() => {}); },
        labelFor: (id) => {
          const c = S.byId.get(id);
          if (!c) return null;
          return { name: c.name, due: c.due, label: c.name + (c.due > 0 && !amountsHidden() ? '  •  ' + fmt(c.due) : '') };
        },
        onFaceCount: (cam, n) => { S.faceCounts[cam] = n; },
        onRecognized,
        onUnknown,
        onFaceTap,
      });
      setVisionMsg(t('models_loading'));
      vision.init().then(async () => { setVisionMsg(''); await reloadFaces(); if (!S.app.locked || keepWatching()) vision.start(); })
        .catch((e) => { console.error(e); setVisionMsg(t('models_failed') + ': ' + e.message); });
    }
    applyCameras();
    if (vision.ready && (!S.app.locked || keepWatching())) { reloadFaces(); vision.start(); }
  }
  function applyCameras() {
    if (hdOnce()) return; // saved; the cameras restart with the new setting
    const host = $('#camGrid');
    if (!host || !vision) return;
    S.camKey = camKey();
    // while the barcode scanner uses the phone camera, the counter's own phone camera pauses
    const cams = (S.app.local.cameras || []).filter((c) => c.enabled && !(S.scanPause && c.kind === 'webcam'));
    vision.setCameras(cams, host);
    $('#camsEmpty').classList.toggle('hidden', cams.length > 0);
    // a camera switched off or removed while it was recording: its recording ends (and the app no
    // longer keeps running for it)
    const recIds = new Set(recCams().map((c) => c.id));
    for (const id of [...S.rec.keys()]) if (!recIds.has(id)) { S.rec.delete(id); fl.call('rec.stop', { id }).catch(() => {}); }
    for (const [id, r] of S.rec) vision.setRecording && vision.setRecording(id, r.since || 0);
    renderRecBar();
    syncRecState();
  }

  // ---------- recording (Android app, Wi-Fi cameras) ----------
  // S.rec: camera id -> { on, since, waiting }
  S.rec = new Map();
  const recCams = () => (NATIVE && S.app ? (S.app.local.cameras || []).filter((c) => c.enabled && c.kind === 'stream' && /^rtsp:/i.test(c.url || '')) : []);
  const clock = (ms) => { const s = Math.max(0, Math.floor(ms / 1000)); const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60; return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(x).padStart(2, '0'); };
  function renderRecBar() {
    // the app keeps running (and its cameras) while something is being recorded, see background.js
    const n = [...S.rec.values()].filter((r) => r.on || r.waiting).length;
    if ((window.__flRecording || 0) !== n) { window.__flRecording = n; window.dispatchEvent(new Event('fl-recording')); }
    const bar = $('#recBar');
    if (!bar) return;
    // one row per camera on screen: record (Wi-Fi cameras in the phone app) on the left, reload on the right
    const canRec = new Set(recCams().map((c) => c.id));
    const cams = S.app ? (S.app.local.cameras || []).filter((c) => c.enabled && !(S.scanPause && c.kind === 'webcam')) : [];
    bar.classList.toggle('hidden', !cams.length);
    bar.innerHTML = cams.map((c) => {
      const r = S.rec.get(c.id);
      const rec = !canRec.has(c.id) ? `<span class="rec-name">${esc(c.name)}</span>`
        : r && (r.on || r.waiting) ? `<button type="button" class="rec-btn on" data-rec="${esc(c.id)}"><span class="rec-dot"></span><b>${esc(c.name)}</b> <span class="rec-time">${r.waiting ? t('rec_waiting') : clock(Date.now() - r.since)}</span><span class="rec-stop">${t('rec_stop')}</span></button>`
          : `<button type="button" class="rec-btn" data-rec="${esc(c.id)}"><span class="rec-dot off"></span>${t('rec_record', { name: esc(c.name) })}</button>`;
      return `<div class="cam-row">${rec}<button type="button" class="cam-reload${S.reloading.has(c.id) ? ' busy' : ''}" data-reload="${esc(c.id)}" title="${t('cam_reload', { name: esc(c.name) })}" aria-label="${t('cam_reload', { name: esc(c.name) })}"><span>↻</span></button></div>`;
    }).join('');
    $$('[data-rec]', bar).forEach((b) => (b.onclick = () => toggleRec(b.dataset.rec)));
    $$('[data-reload]', bar).forEach((b) => (b.onclick = () => reloadCam(b.dataset.reload)));
  }
  /** Stuck or lost picture: close this camera and connect to it again. A recording goes on in a new file. */
  S.reloading = new Set();
  async function reloadCam(id) {
    if (!vision || S.reloading.has(id)) return;
    const c = (S.app.local.cameras || []).find((x) => x.id === id);
    if (!c) return;
    S.reloading.add(id); renderRecBar();
    const r = S.rec.get(id);
    const wasRec = !!(r && (r.on || r.waiting));
    try {
      if (wasRec) { await fl.call('rec.stop', { id }).catch(() => {}); S.rec.delete(id); if (vision.setRecording) vision.setRecording(id, 0); }
      await fl.call('camera.restart', { id }).catch(() => {}); // Wi-Fi cameras: a new connection to the camera
      vision.reloadCamera(id);
      toast(t('cam_reloading', { name: c.name }));
      if (wasRec) { await new Promise((ok) => setTimeout(ok, 800)); await toggleRec(id); }
    } catch (e) { toast(e.message || String(e), 'bad'); }
    setTimeout(() => { S.reloading.delete(id); renderRecBar(); }, 1500);
  }
  async function toggleRec(id) {
    const c = recCams().find((x) => x.id === id);
    if (!c) return;
    const r = S.rec.get(id);
    try {
      if (r && (r.on || r.waiting)) {
        await fl.call('rec.stop', { id });
        S.rec.delete(id); if (vision && vision.setRecording) vision.setRecording(id, 0);
        fl.call('svc.logRecording', { action: 'stopped', camera: c.name }).catch(() => {});
      } else {
        S.rec.set(id, { on: false, waiting: true, since: Date.now() });
        await fl.call('rec.start', { id, name: c.name });
        fl.call('svc.logRecording', { action: 'started', camera: c.name }).catch(() => {});
      }
    } catch (e) {
      S.rec.delete(id);
      const m = String(e.message || e);
      toast(/^[a-z_]+$/.test(m) ? t(m) : m);
    }
    renderRecBar();
  }
  if (window.fl && window.fl.on) window.fl.on('cam-recording', (id, d) => {
    const c = (S.app && S.app.local.cameras || []).find((x) => x.id === id);
    const name = c ? c.name : '';
    const was = S.rec.get(id);
    // a camera switched off (or removed) meanwhile: no recording for it
    if ((d.on || d.reason === 'rec_waiting') && !recCams().some((x) => x.id === id)) { S.rec.delete(id); fl.call('rec.stop', { id }).catch(() => {}); renderRecBar(); return; }
    if (d.on) {
      const since = was && was.on && was.since ? was.since : (d.since || (was && was.since) || Date.now());
      S.rec.set(id, { on: true, since });
      if (vision && vision.setRecording) vision.setRecording(id, since);
      if (!was || !was.on) toast(t('rec_started', { name, size: `${d.width}×${d.height} · ${d.fps} fps` }));
    } else if (d.reason === 'rec_waiting') {
      S.rec.set(id, { on: false, waiting: true, since: was ? was.since : Date.now() });
    } else {
      S.rec.delete(id);
      if (vision && vision.setRecording) vision.setRecording(id, 0);
      if (d.reason === 'rec_storage_full') alert(t('rec_storage_full', { name }));
      else if (d.reason && d.reason !== 'stopped') toast(`${name}: ${t(d.reason)}`);
      else if (d.ms) toast(t('rec_saved', { name, time: clock(d.ms) }));
    }
    renderRecBar();
  });
  // after the page was reloaded (an update, a restart of the screen), the phone may still be recording
  let recSynced = false;
  async function syncRecState() {
    if (recSynced || !NATIVE || !S.app) return;
    recSynced = true;
    try {
      const st = await fl.call('rec.state');
      for (const r of (st && st.list) || []) {
        S.rec.set(r.id, { on: !!r.on, waiting: !r.on, since: r.since || Date.now() });
        if (vision && vision.setRecording) vision.setRecording(r.id, r.since || Date.now());
      }
      renderRecBar();
    } catch (e) { /* not available */ }
  }
  setInterval(() => { if ([...S.rec.values()].some((r) => r.on)) $$('#recBar .rec-btn.on').forEach((b) => { const r = S.rec.get(b.dataset.rec); const tm = $('.rec-time', b); if (r && r.on && tm) tm.textContent = clock(Date.now() - r.since); }); }, 1000);

  // outline icons for empty states (the same on every phone, unlike emoji)
  const ICON_USER = '<svg viewBox="0 0 24 24" width="44" height="44" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4.5 20.5c.6-4 3.6-6 7.5-6s6.9 2 7.5 6"/></svg>';
  const ICON_SEARCH = '<svg viewBox="0 0 24 24" width="44" height="44" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.500 4.500"/></svg>';
  const ICON_DOOR = '<svg viewBox="0 0 24 24" width="44" height="44" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 21V4.500A1.500 1.500 0 0 1 7.500 3h9A1.500 1.500 0 0 1 18 4.500V21"/><path d="M3.500 21h17"/><path d="M14.500 12v.1"/></svg>';
  const ICON_FACE = '<svg viewBox="0 0 24 24" width="44" height="44" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 8V5.500A1.500 1.500 0 0 1 5.500 4H8"/><path d="M16 4h2.500A1.500 1.500 0 0 1 20 5.500V8"/><path d="M20 16v2.500a1.500 1.500 0 0 1-1.500 1.500H16"/><path d="M8 20H5.500A1.500 1.500 0 0 1 4 18.500V16"/><path d="M9 10v.1"/><path d="M15 10v.1"/><path d="M9 14.500c.8.9 1.800 1.300 3 1.300s2.200-.4 3-1.300"/></svg>';
  const fmtDateTime = (ts) => fmtDate(ts, { day: 'numeric', month: 'short', year: 'numeric' }) + ' ' + fmtTime(ts);
  async function setRecordings(body) {
    body.innerHTML = `<h2>${t('set_recordings')}</h2><p class="muted">${t('rec_loading')}</p>`;
    let res;
    try { res = await fl.call('rec.list'); } catch (e) { body.innerHTML = `<h2>${t('set_recordings')}</h2><p class="muted">${t('rec_not_supported')}</p>`; return; }
    const mb = (b) => (b >= 1e9 ? (b / 1e9).toFixed(1) + ' GB' : Math.max(0.1, b / 1e6).toFixed(1) + ' MB');
    const list = res.list || [];
    const camOf = (n) => n.replace(/^FaceLedger /, '').replace(/ \d{4}-\d\d-\d\d \d\d\.\d\d\.\d\d\.mp4$/, '');
    const canDel = can('cameras.manage');
    body.innerHTML = `<h2>${t('set_recordings')}</h2>
      <p class="muted" style="margin-top:-6px">${t('rec_intro')}</p>
      <p><b>${t('rec_space', { used: mb(res.used || 0), free: mb(res.free || 0) })}</b></p>
      ${list.length ? `<div class="rec-list">${list.map((r, i) => `<div class="rec-row" data-i="${i}">
          <div class="b"><b>${esc(camOf(r.name))}</b><small>${esc(fmtDateTime(r.at))} · ${clock(r.duration || 0)} · ${mb(r.size || 0)}</small></div>
          <button type="button" data-ract="open">${t('rec_play')}</button><button type="button" data-ract="share">${t('rec_share')}</button>
          ${canDel ? `<button type="button" class="danger" data-ract="del">${t('rec_delete')}</button>` : ''}</div>`).join('')}</div>`
        : `<p class="muted">${t('rec_none')}</p>`}`;
    $$('[data-ract]', body).forEach((b) => (b.onclick = async () => {
      const r = list[+b.closest('.rec-row').dataset.i];
      try {
        if (b.dataset.ract === 'open') await fl.call('rec.open', { uri: r.uri });
        else if (b.dataset.ract === 'share') await fl.call('rec.share', { uri: r.uri, name: r.name });
        else if (confirm(t('rec_delete_confirm', { name: camOf(r.name), when: fmtDateTime(r.at) }))) {
          await fl.call('rec.delete', { uri: r.uri });
          fl.call('svc.logRecording', { action: 'deleted', camera: camOf(r.name), file: r.name }).catch(() => {});
          toast(t('rec_deleted'));
          setRecordings(body);
        }
      } catch (e) { const m = String(e.message || e); toast(/^[a-z_]+$/.test(m) ? t(m) : m); }
    }));
  }
  function setVisionMsg(m) { const el = $('#visionMsg'); if (el) { el.textContent = m; el.classList.toggle('hidden', !m); } }

  async function onRecognized(id, cam, primary = true) {
    const c = S.byId.get(id);
    if (!c) return;
    // someone else in view at the same time: their visit is recorded and the owner alerted,
    // but the screen stays on the nearest customer
    if (!primary) { if (S.current === id) primary = true; }
    const now = Date.now();
    const last = S.lastVisitCall.get(id) || 0;
    // every few seconds while in view: the visit learns how long they stayed (walked past or came in)
    if (now - last > 3000) {
      S.lastVisitCall.set(id, now);
      try {
        const rs = S.app.local.recognition;
        const r = await fl.call('svc.recordVisit', { id, camera: cam.name, gapMinutes: rs.visitGapMin, role: camRole(cam), passSec: rs.passSec || 10 });
        if (r.visitId) S.lastVisit.set(id, { visitId: r.visitId, at: now });
        if (r.newVisit) {
          accCount('rec');
          const hi = highDueThreshold() > 0 && c.due >= highDueThreshold();
          const missed = c.due > 0 && r.promise && r.promise.status === 'missed';
          c.seen_since = r.seenSince; c.passed_since = r.passedSince; c.last_paid = r.lastPaid; // keep the list current
          if (document.hidden || S.app.locked) alertArrival(c, hi || missed || isAvoiding(c.due, r.passedSince), r);
          else if (missed) toast(`⚠ ${c.name} — ${t('promise_missed_seen', { date: fmtDay(r.promise.at) })}`);
          else if (c.due < 0 && !amountsHidden()) toast(`${c.name} — ${t('shop_owes')} ${fmt(-c.due)}`);
          chime(c.due > 0, hi || missed);
          greet(c);
          if (S.app.locked) return; // behind the lock: logged and alerted, nothing opened
          if (!primary) { toast(`${c.name} — ${c.due > 0 ? t('amount_due') + ' ' + fmt(c.due) : t('no_dues')}`); return; }
          if (S.tab !== 'counter') toast(`${c.name} — ${c.due > 0 ? t('amount_due') + ' ' + fmt(c.due) : t('no_dues')}`);
          if (!$('#dlg').open && now - (S.manualAt || 0) > 60000) { showCustomer(id, true, true); return; }
        }
      } catch (e) {}
    }
    if (S.app.locked || !primary) return;
    const manualHold = !S.live && S.current && now - (S.manualAt || 0) < 60000;
    if (!$('#dlg').open && S.current !== id && S.tab === 'counter' && !manualHold && (!S.live || now - (S.liveSince || 0) > 8000)) showCustomer(id, true, false);
    if (S.unknown) hideUnknown();
  }
  // "Avoiding payment": owes money and walked past the shop 3 times or more since they last paid.
  const AVOID_AFTER = 3;
  const isAvoiding = (due, passed) => due > 0 && (passed || 0) >= AVOID_AFTER;
  const daysAgo = (ts) => Math.max(0, Math.floor((Date.now() - ts) / 86400000));
  const seenLine = (seenSince, lastPaid, passed) => (!seenSince ? '' : (lastPaid
    ? t(seenSince === 1 ? 'seen_since_1' : 'seen_since', { n: seenSince, d: daysAgo(lastPaid) })
    : t(seenSince === 1 ? 'seen_never_paid_1' : 'seen_never_paid', { n: seenSince })) + (passed ? ' · ' + (passed >= seenSince ? t('passed_all') : t(passed === 1 ? 'passed_n_1' : 'passed_n', { n: passed })) : ''));
  const fmtDay = (ts) => fmtDate(ts, { day: 'numeric', month: 'short' });
  /** Door / street cameras count people walking past; a counter camera sees only people who came in. */
  const camRole = (cam) => cam.role || (cam.kind === 'webcam' ? 'counter' : 'door');
  const remindedLine = (ts) => (ts ? t('reminded_ago', { d: daysAgo(ts) === 0 ? t('today_word') : t('days_ago', { n: daysAgo(ts) }) }) : '');
  // how often the camera named someone, and how often the owner had to say "not this person" (per day, on this phone)
  const dayKey = (ts) => { const d = new Date(ts); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  function accCount(k) {
    try {
      const a = JSON.parse(localStorage.getItem('fl.accuracy') || '{}');
      const day = dayKey(Date.now());
      a[day] = a[day] || { rec: 0, corr: 0 }; a[day][k]++;
      for (const d of Object.keys(a).sort().slice(0, -60)) delete a[d];
      localStorage.setItem('fl.accuracy', JSON.stringify(a));
    } catch (e) {}
  }
  function accuracy(days) {
    let rec = 0, corr = 0;
    try {
      const a = JSON.parse(localStorage.getItem('fl.accuracy') || '{}');
      const from = dayKey(Date.now() - (days - 1) * 86400000);
      for (const [d, v] of Object.entries(a)) if (d >= from) { rec += v.rec || 0; corr += v.corr || 0; }
    } catch (e) {}
    return { rec, corr, pct: rec ? Math.max(0, Math.round(((rec - corr) / rec) * 1000) / 10) : null };
  }
  /** Phone app hidden or locked: tell the owner with a notification. */
  function alertArrival(c, urgent, r) {
    const bg = S.app.local.background || {};
    if (!fl.notify || bg.notify === 'off' || (bg.notify !== 'all' && !(c.due !== 0))) return;
    let seen = c.due > 0 && r ? seenLine(r.seenSince, r.lastPaid, r.passedSince) : '';
    if (c.due > 0 && r && r.promise && r.promise.status === 'missed') seen = t('promise_missed_seen', { date: fmtDay(r.promise.at) }) + (seen ? ' · ' + seen : '');
    const body = amountsHidden() ? t('notif_arrived') : c.due > 0 ? `${t('amount_due')} ${fmt(c.due)}${seen ? ' · ' + seen : ''}` : c.due < 0 ? `${t('shop_owes')} ${fmt(-c.due)}` : t('no_dues');
    fl.notify({ title: c.name, body: (urgent ? '⚠ ' : '') + body, customerId: c.id, urgent: !!urgent });
  }
  function onUnknown(info) {
    if ((document.hidden || S.app.locked) && fl.notify && (S.app.local.background || {}).newFaces !== false) {
      fl.notify({ title: t('notif_new_face'), body: t('notif_new_face_b'), customerId: '' });
    }
    if ($('#dlg').open || !can('customer.create')) return;
    S.unknown = info;
    const bar = $('#unkBar');
    $('#unkImg').src = info.photo;
    bar.classList.remove('hidden');
  }
  /** A tap on a face in the live picture: open that customer, or add this person as a new one. */
  function onFaceTap(info) {
    if (S.app.locked || $('#dlg').open) return;
    if (info.id) {
      if (!S.byId.has(info.id)) return;
      if (S.tab !== 'counter') setTab('counter');
      showCustomer(info.id, true, false).then(() => { const d = $('#detail-counter'); if (d && d.scrollIntoView) d.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); });
      return;
    }
    if (!can('customer.create')) { toast(t('face_tap_no_right')); return; }
    hideUnknown();
    registerDialog(info.descriptor ? info : null);
  }
  /** The line at the top of the counter: what was sold today and how much credit is out. A tap opens Reports. */
  async function updateTodayStrip() {
    const el = $('#todayStrip'); if (!el || S.todayBusy) return;
    S.todayBusy = true;
    try {
      const d0 = new Date(); d0.setHours(0, 0, 0, 0);
      const r = await fl.call('svc.report', { from: d0.getTime(), to: d0.getTime() + DAY });
      const m = (p) => (amountsHidden() ? '•••' : fmt(p));
      el.innerHTML = `<span><small>${t('today_sold')}</small><b>${m(r.totals.billed)}</b></span><span><small>${t('credit_owed')}</small><b class="plus">${m(r.outstanding)}</b></span><i>›</i>`;
      el.classList.remove('hidden');
      el.onclick = () => { S.rep.preset = 'today'; setTab('reports'); };
    } catch (e) { el.classList.add('hidden'); }
    finally { S.todayBusy = false; }
  }
  function hideUnknown() { S.unknown = null; const b = $('#unkBar'); if (b) b.classList.add('hidden'); }

  let actx = null;
  function chime(owes, urgent) {
    if (!S.app.local.recognition.sound) return;
    try {
      actx = actx || new AudioContext();
      const t0 = actx.currentTime;
      const notes = urgent ? [[622, 0], [466, 0.18], [622, 0.36]] : owes ? [[659, 0], [440, 0.2]] : [[880, 0], [1175, 0.15]];
      for (const [f, d] of notes) {
        const o = actx.createOscillator(), g = actx.createGain();
        o.frequency.value = f; g.gain.setValueAtTime(0.0001, t0 + d);
        g.gain.exponentialRampToValueAtTime(0.25, t0 + d + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t0 + d + 0.35);
        o.connect(g).connect(actx.destination); o.start(t0 + d); o.stop(t0 + d + 0.4);
      }
    } catch (e) {}
  }

  // Speak a short greeting when a known customer is recognised, if the shop turned it on.
  function greet(c) {
    const r = S.app.local.recognition;
    if (!r || !r.greet || !window.speechSynthesis) return;
    try {
      const bn = (S.lang || 'en') === 'bn';
      let text = (bn ? 'স্বাগতম, ' : 'Welcome, ') + c.name;
      if (c.due > 0 && r.greetDue) text += bn ? `। বাকি ${Math.round(c.due / 100)} টাকা।` : `. Due ${Math.round(c.due / 100)} taka.`;
      const u = new SpeechSynthesisUtterance(text);
      u.lang = bn ? 'bn-BD' : 'en-US'; u.rate = 0.95;
      const v = speechSynthesis.getVoices().find((x) => x.lang === u.lang) || speechSynthesis.getVoices().find((x) => x.lang.startsWith(bn ? 'bn' : 'en'));
      if (v) u.voice = v;
      speechSynthesis.cancel(); speechSynthesis.speak(u);
    } catch (e) {}
  }

  // ---------- counter ----------
  function buildCounter() {
    $('#v-counter').innerHTML = `<div class="counter-grid">
      <div class="counter-left">
        ${can('reports.view') ? `<button type="button" class="today-strip hidden" id="todayStrip"></button>` : ''}
        <div class="cams-wrap">
          <div class="cam-grid" id="camGrid" data-n="1"></div>
          <div class="rec-bar hidden" id="recBar"></div>
          <div class="cams-empty" id="camsEmpty"><b>${t('cam_off')}</b><span>${t(PHONE ? 'cam_off_hint_phone' : 'cam_off_hint')}</span>${can('cameras.manage') ? `<div class="row-btns">${PHONE ? `<button class="primary" id="usePhoneCam">${t('cam_use_phone')}</button>` : ''}<button id="goCams">${t(PHONE ? 'cam_add_wifi_short' : 'set_cameras')}</button>${NATIVE ? `<button id="qrPhotoCam" title="${t('cam_qr_photo')}">🖼 ${t('cam_qr_photo_short')}</button>` : ''}</div>` : ''}</div>
          <div class="vision-msg hidden" id="visionMsg"></div>
          <div class="unknown-bar hidden" id="unkBar"><img id="unkImg" alt=""><div class="t">${t('new_face')}</div>
            <button class="primary" id="unkReg">${t('register')}</button><button class="ghost" id="unkDis">${t('dismiss')}</button></div>
        </div>
        <section class="panel" style="display:flex;flex-direction:column;flex:1;min-height:0">
          <div class="panel-h"><h3>${t('arrivals')}</h3><span style="flex:1"></span><button class="ghost" id="hideAmtBtn" style="font-size:13px"></button></div>
          <div class="arrivals" id="arrivals"></div>
        </section>
      </div>
      <aside class="panel detail" id="detail-counter"></aside>
    </div>`;
    const gc = $('#goCams'); if (gc) gc.onclick = () => { S.settingsTab = 'cameras'; S.settingsOpen = true; setTab('settings'); };
    // Wi-Fi camera straight from a photo of its sticker: read it, find the camera, save it
    const qp = $('#qrPhotoCam');
    if (qp) qp.onclick = async () => {
      const cams = (S.app.local.cameras || []).slice();
      const cam = { id: crypto.randomUUID(), name: t('cam_wifi_name') + ' ' + (cams.length + 1), kind: 'stream', preset: 'imou', ip: '', user: 'admin', pass: '', res: 'auto', sub: cams.filter((x) => x.kind === 'stream' && x.sub === false).length >= MAX_HD, hdAuto: true, url: '', fps: 4, enabled: true, bridgeId: '' };
      const done = await stickerConnect(cam, true);
      if (!done && !cam.pass) return; // nothing was read
      cams.push({ ...cam, enabled: !!done });
      await saveLocal({ cameras: cams.slice(0, 8) }); applyCameras();
      if (done) renderDetail();
      else { S.settingsTab = 'cameras'; S.settingsOpen = true; setTab('settings'); } // read, not connected: finish it by hand
    };
    const pc = $('#usePhoneCam');
    if (pc) pc.onclick = async () => {
      const cams = (S.app.local.cameras || []).slice();
      cams.push({ id: crypto.randomUUID(), name: t('cam_phone_name'), kind: 'webcam', deviceId: '', facing: 'environment', enabled: true });
      await saveLocal({ cameras: cams }); applyCameras(); renderDetail();
    };
    $('#unkReg').onclick = () => { const u = S.unknown; hideUnknown(); registerDialog(u); };
    $('#unkDis').onclick = hideUnknown;
    wireHideAmtBtn();
    renderDetail();
  }
  function wireHideAmtBtn() {
    const b = $('#hideAmtBtn');
    if (!b) return;
    b.textContent = amountsHidden() ? '👁 ' + t('show_amounts') : t('hide_amounts_short');
    b.onclick = async () => { S.app.local = await fl.call('local.set', { hideAmounts: !amountsHidden() }); wireHideAmtBtn(); renderArrivals(); renderDetail(); renderCustomerList(); };
  }

  function renderArrivals() {
    const el = $('#arrivals');
    if (!el) return;
    const start = new Date(); start.setHours(0, 0, 0, 0);
    const list = S.customers.filter((c) => c.last_visit && c.last_visit >= start.getTime()).sort((a, b) => b.last_visit - a.last_visit).slice(0, 100);
    el.innerHTML = list.length ? list.map((c) => `<div class="arr" data-open="${esc(c.id)}"><small class="muted">${fmtTime(c.last_visit)}</small>${avatar(c)}<span class="n">${esc(c.name)}</span>
      <span class="chip ${c.due > 0 ? 'owes' : 'clear'}">${c.due > 0 ? fmtDue(c.due) : t('no_dues')}</span></div>`).join('') : `<div class="empty"><span class="ico">${ICON_DOOR}</span>${t('arrivals_empty')}</div>`;
  }

  async function showCustomer(id, live, flash) {
    if (S.current !== id) { S.revealDetail = false; S.custView = 'account'; }
    S.current = id; S.live = !!live; S.flash = !!flash;
    if (S.tab === 'customers' && !live) S.custOpen = true;
    if (live) S.liveSince = Date.now(); else S.manualAt = Date.now();
    await reloadDetail();
    S.flash = false;
    renderCustomerList();
    if (PHONE) { const v = $('#v-' + S.tab); if (v && !live) v.scrollTop = 0; backGuard(); }
    else if (!live && window.innerWidth <= 820) { const d = $(S.tab === 'customers' ? '#detail-customers' : '#detail-counter'); if (d) d.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
  }

  function renderDetail() {
    for (const el of [$('#detail-counter'), $('#detail-customers')]) if (el) { el.innerHTML = detailHtml(); loadProdPhotos(el); }
    const cur = !!(S.current && S.detail);
    const g1 = $('#v-counter .counter-grid'); if (g1) g1.classList.toggle('has-cur', cur);
    const g2 = $('#v-customers .split'); if (g2) g2.classList.toggle('has-cur', cur && (!PHONE || !!S.custOpen));
  }
  function counterIdleHtml() {
    const hasShop = !!(S.settings && S.settings.shop && S.settings.shop.name);
    const hasCam = (S.app.local.cameras || []).some((c) => c.enabled);
    const hasCust = S.customers.length > 0;
    if (!S.hideGettingStarted && (!hasShop || !hasCam || !hasCust)) {
      const step = (done, n, title, sub, goto) => `<div class="gs-step ${done ? 'done' : ''}"><div class="gs-num">${done ? '✓' : digits(n)}</div>
        <div class="b"><b>${title}</b><small>${sub}</small></div>${done ? `<span class="chip clear">${t('gs_done_lbl')}</span>` : goto ? `<button data-goto="${goto}">${t('gs_open')}</button>` : ''}</div>`;
      return `<div class="gs"><div style="text-align:center"><span class="ico">${ICON_FACE}</span><h2>${t('gs_title')}</h2><p class="sub">${t('gs_sub')}</p></div>
        ${step(hasShop, 1, t('gs_shop'), t('gs_shop_s'), can('settings.manage') ? 'shop' : '')}
        ${step(hasCam, 2, t('gs_camera'), t(PHONE ? 'gs_camera_s_phone' : 'gs_camera_s'), can('cameras.manage') ? 'cameras' : '')}
        ${step(hasCust, 3, t('gs_first'), t('gs_first_s'), '')}
        <div class="gs-hide"><button data-gs-dismiss>${t('gs_hide')}</button></div></div>`;
    }
    return `<div class="empty"><span class="ico">${ICON_FACE}</span><b>${t('waiting')}</b><br>${t('waiting_hint')}</div>`;
  }
  function openHelp() {
    const sec = (h, b) => `<h3>${t(h)}</h3><p>${t(b)}</p>`;
    openDialog({
      wide: true,
      html: `<h2>${t('help_title')}</h2><div class="help">
        ${sec('help_counter_h', 'help_counter_b')}
        ${sec('help_register_h', 'help_register_b')}
        ${sec('help_money_h', 'help_money_b')}
        ${sec('help_reminder_h', 'help_reminder_b')}
        ${sec('help_backup_h', 'help_backup_b')}
        ${window.fl.platform !== 'web' || window.innerWidth > 820 ? sec('help_keys_h', 'help_keys_b') : ''}
      </div><div class="dlg-foot"><button type="button" class="primary" data-close>${t('got_it')}</button></div>`,
    });
  }
  function detailHtml() {
    const d = S.detail;
    if (!d || !S.current) {
      if (S.tab === 'customers') return `<div class="empty"><span class="ico">${ICON_USER}</span>${t('select_customer')}</div>`;
      return counterIdleHtml();
    }
    const c = { ...d.customer, has_photo: d.customer.photo ? 1 : 0 };
    S.photos.set(c.id, { photo: d.customer.photo || '', v: c.updated_at });
    const due = d.due;
    const rows = d.entries.filter((e) => e.type !== 'void').map((e) => {
      let det, bill = '', paid = '', chg = 0;
      if (e.type === 'sale') { det = e.items.map((i) => `<span class="hitem">${prodPic(prodOf(i), i.name, 'sm')}${esc(i.name)} ×${esc(fmtNum(i.qty))}</span>`).join(', ') + (e.discount > 0 ? ` · ${t('discount')} ${fmt(e.discount, false)}` : ''); bill = fmt(e.total, false); paid = fmt(e.paid, false); chg = e.total - e.paid; }
      else if (e.type === 'payment') { det = t('tx_payment'); paid = fmt(e.amount, false); chg = -e.amount; }
      else if (e.type === 'return') { det = t('tx_return') + (e.refunded > 0 ? ` · ${t('refunded')} ${fmt(e.refunded, false)}` : ''); bill = fmt(e.amount, false); chg = -((e.amount || 0) - (e.refunded || 0)); }
      else { det = e.note === '#change-back' ? t('tx_change_back') : t('tx_adjust'); chg = e.amount; }
      const notes = [e.method ? t('m_' + e.method) : '', noteText(e.note), e.staff].filter(Boolean).join(' · ');
      if (notes) det += `<br><small class="muted">${esc(notes)}</small>`;
      if (e.voided) det += ` <small class="chip warn">${t('voided')}</small>`;
      const canEdit = e.type === 'sale' && !e.voided && can('entry.void');
      const acts = (e.type === 'sale' || e.type === 'payment' ? `<button class="x" data-act="print" data-id="${esc(e.id)}" title="${t('print')}">🖨</button>` : '')
        + (canEdit ? `<button class="x" data-act="editsale" data-id="${esc(e.id)}" title="${t('edit_sale')}">✎</button>` : '')
        + (!e.voided && can('entry.void') ? `<button class="x" data-act="void" data-id="${esc(e.id)}" title="${t('cancel_entry')}">✕</button>` : '');
      return `<tr class="${e.voided ? 'void' : ''}"><td style="white-space:nowrap">${fmtDate(e.created_at)}</td><td>${det}</td><td class="num" data-label="${t('col_bill')}">${bill}</td><td class="num" data-label="${t('col_paid')}">${paid}</td>
        <td class="num ${chg > 0 ? 'plus' : chg < 0 ? 'minus' : ''}">${chg > 0 ? '+' : chg < 0 ? '−' : ''}${fmt(Math.abs(chg), false)}</td><td class="acts" style="white-space:nowrap">${acts}</td></tr>`;
    }).join('');
    const ro = S.app.licence.state === 'readonly';
    const more = [
      can('entry.void') ? `<button data-act="return" ${ro ? 'disabled' : ''}>${t('return_refund')}</button>` : '',
      can('due.adjust') ? `<button data-act="adjust">${t('adjust_due')}</button>` : '',
      `<button data-act="stmt">${t('print_statement')}</button>`,
      can('face.remove') && d.customer.faces ? `<button data-act="rmface">${t('remove_face')}</button>` : '',
      can('customer.delete') ? `<button data-act="delete" style="color:var(--due)">${t('delete_customer')}</button>` : '',
    ].join('');
    const back = PHONE && S.tab === 'customers';
    return `<div class="cust">
      ${back ? `<button class="backbtn" data-act="back">${ICON.back}<span>${t('nav_customers')}</span></button>` : ''}
      <div class="cust-head">${avatar(c)}
        <div style="flex:1;min-width:0">
          ${S.live ? `<span class="badge-live">${t('recognised')}</span> <button class="notme" data-act="notme">${t('not_this_person')}</button>` : ''}
          <h2>${esc(c.name)}</h2>
          <div class="muted">${c.phone ? esc(c.phone) + ' · ' : ''}${visitsText(d.visits)} · ${t('last_seen', { ago: ago(d.lastVisit) })}</div>
          ${c.notes ? `<div class="muted"><small>${esc(c.notes)}</small></div>` : ''}
          ${c.tags ? `<div style="margin-top:4px">${tagChips(c.tags)}</div>` : ''}
          ${!d.customer.faces ? `<div class="noface">${t('no_face')}</div>` : ''}
          ${d.customer.faces && d.customer.consent_at ? `<div class="muted"><small>${t('consent_on', { date: fmtDate(d.customer.consent_at, { day: 'numeric', month: 'short', year: 'numeric' }) })}</small></div>` : ''}
        </div>
        ${back ? '' : `<button class="ghost closebtn" data-act="close" title="${t('close')}" aria-label="${t('close')}">✕</button>`}
      </div>
      ${highDueThreshold() > 0 && due >= highDueThreshold() ? `<div class="high-due-alert">${t('high_due_alert')}</div>` : ''}
      ${due > 0 && (d.seenSince || c.reminded_at) ? `<div class="seen-line ${isAvoiding(due, d.passedSince) ? 'avoid' : ''}">${isAvoiding(due, d.passedSince) ? `<b>${t('avoiding')}</b> · ` : ''}${seenLine(d.seenSince, d.lastPaid, d.passedSince)}${c.reminded_at ? `${d.seenSince ? ' · ' : ''}${remindedLine(c.reminded_at)}` : ''}</div>` : ''}
      ${c.no_answer_at && due > 0 && sameDay(c.no_answer_at, Date.now()) ? `<div class="dtags"><span class="dtag noans">${li(P_MISSED, 14)}${t('called_no_answer')}</span></div>` : ''}
      ${d.promise ? `<div class="promise-line ${d.promise.status}">${d.promise.status === 'missed' ? `<b>${t('promise_missed')}</b> · ` : ''}${t('promise_text', { amount: d.promise.amount ? amt(d.promise.amount) : t('promise_some'), date: fmtDay(d.promise.at) })}${d.promise.paid > 0 ? ' · ' + t('promise_paid_so_far', { amount: amt(d.promise.paid) }) : ''}${d.promise.note ? ` · <i>${esc(d.promise.note)}</i>` : ''}${can('payment.create') ? ` <button class="x" data-act="unpromise" title="${t('promise_clear')}">✕</button>` : ''}</div>` : ''}
      <div class="due-box ${due > 0 ? 'owes' : 'clear'} ${S.flash ? 'flash' : ''}" ${amountsHidden() ? `data-act="revealDue" title="${t('tap_to_show')}" style="cursor:pointer"` : ''}><span>${due > 0 ? t('amount_due') : due < 0 ? t('advance') : t('no_dues')}</span><strong>${fmtDue(Math.abs(due), S.revealDetail)}</strong></div>
      <div class="actions">
        ${can('sale.create') ? `<button class="primary big" data-act="sale" ${ro ? 'disabled' : ''}>${t('new_sale')}<kbd>S</kbd></button>` : ''}
        ${can('payment.create') ? `<button class="big" data-act="pay">${t('receive_payment')}<kbd>P</kbd></button>` : ''}
        ${can('payment.create') && due < 0 ? `<button data-act="changeback" class="primary">${t('change_give_back')}</button>` : ''}
        <div class="tiles">${can('payment.create') && due > 0 ? `<button data-act="promise">${t(d.promise ? 'promise_change' : 'act_promise')}</button>` : ''}
        ${can('sms.send') && due > 0 ? `<button data-act="sms" ${ro && !OFFLINE ? 'disabled' : ''}>${OFFLINE ? t('act_remind') : t('sms_reminder')}<kbd>R</kbd></button>` : ''}
        ${can('customer.face') ? `<button data-act="face" ${ro ? 'disabled' : ''}>${t('add_face')}<kbd>F</kbd></button>` : ''}
        ${can('customer.edit') ? `<button data-act="edit">${t('edit')}<kbd>E</kbd></button>` : ''}</div>
        <div class="menu"><button data-act="menu">${t('more')} ▾</button><div class="menu-list">${PHONE ? `<div class="menu-title">${esc(c.name)}</div>` : ''}${more}${PHONE ? `<button data-act="menuclose" class="menu-cancel">${t('cancel')}</button>` : ''}</div></div>
      </div>
      <div class="seg" role="tablist"><button data-act="view" data-view="account" class="${S.custView !== 'report' ? 'on' : ''}">${t('cv_account')}</button><button data-act="view" data-view="report" class="${S.custView === 'report' ? 'on' : ''}">${t('cv_report')}</button></div>
      ${S.custView === 'report' ? customerReportHtml(d) : `
      <div class="sec"><h4>${t('usually_buys')}</h4>${d.topItems.length ? `<div class="chips">${d.topItems.map((i) => `<button data-act="again" data-name="${esc(i.name)}" data-price="${i.price}">${prodPic(prodOf(i), i.name, 'sm')}${esc(i.name)} · ${esc(fmtNum(i.qty))}</button>`).join('')}</div>` : `<small class="muted">${t('no_purchases')}</small>`}</div>
      <div class="sec"><h4>${t('history')}</h4>${rows ? `<table class="hist"><thead><tr><th>${t('col_date')}</th><th>${t('col_details')}</th><th class="num">${t('col_bill')}</th><th class="num">${t('col_paid')}</th><th class="num">${t('col_change')}</th><th></th></tr></thead><tbody>${rows}</tbody></table>` : `<small class="muted">${t('no_tx')}</small>`}</div>
      ${d.sms.length ? `<div class="sec"><h4>${t('sms_history')}</h4><div class="sms-list">${d.sms.map((s) => `<div>${fmtDate(s.created_at)} — <b>${t('sms_status_' + s.status)}</b>${s.error ? ' · ' + esc(s.error) : ''}</div>`).join('')}</div></div>` : ''}`}
    </div>`;
  }

  // ---------- customer report: totals, charts, visits, items bought ----------
  function customerReportHtml(d) {
    const lang = I18N.getLang() === 'bn' ? 'bn-BD' : 'en-GB';
    const num = (n) => new Intl.NumberFormat(lang).format(n);
    const money = (p) => (amountsHidden() && !S.revealDetail ? '•••' : fmt(p));
    const live = d.entries.filter((e) => !e.voided && e.type !== 'void');
    const sales = live.filter((e) => e.type === 'sale');
    const paidOf = (e) => (e.type === 'sale' ? e.paid || 0 : e.type === 'payment' ? e.amount || 0 : e.type === 'return' ? -(e.refunded || 0) : 0);
    const boughtOf = (e) => (e.type === 'sale' ? e.total || 0 : e.type === 'return' ? -(e.amount || 0) : 0);
    const bought = live.reduce((s, e) => s + boughtOf(e), 0), paid = live.reduce((s, e) => s + paidOf(e), 0);
    const first = live.length ? Math.min(...live.map((e) => e.created_at)) : d.customer.created_at;
    const visits = d.visitLog || [];
    const tile = (v, l, cls = '') => `<div class="stat ${cls}"><b>${v}</b><span>${l}</span></div>`;

    // last 6 months: bought and paid
    const months = [];
    const now = new Date();
    for (let i = 5; i >= 0; i--) { const m = new Date(now.getFullYear(), now.getMonth() - i, 1); months.push({ y: m.getFullYear(), m: m.getMonth(), label: m.toLocaleDateString(lang, { month: 'short' }), bought: 0, paid: 0, visits: 0 }); }
    const slot = (ts) => { const x = new Date(ts); return months.find((q) => q.y === x.getFullYear() && q.m === x.getMonth()); };
    for (const e of live) { const q = slot(e.created_at); if (q) { q.bought += Math.max(0, boughtOf(e)); q.paid += Math.max(0, paidOf(e)); } }
    for (const v of visits) { const q = slot(v.at); if (q) q.visits++; }
    const maxMoney = Math.max(1, ...months.map((q) => Math.max(q.bought, q.paid)));
    const maxVis = Math.max(1, ...months.map((q) => q.visits));
    const pct = (v, max) => (v > 0 ? Math.max(3, Math.round((v / max) * 100)) : 0);
    const short = (p) => { const tk = p / 100; return tk >= 100000 ? num(Math.round(tk / 1000)) + 'k' : tk >= 10000 ? num(Math.round(tk / 100) / 10) + 'k' : num(Math.round(tk)); };
    const moneyChart = `<div class="bars">${months.map((q) => `<div class="bcol"><div class="bpair">
        <div class="bar b1" style="height:${pct(q.bought, maxMoney)}%" title="${money(q.bought)}"></div><div class="bar b2" style="height:${pct(q.paid, maxMoney)}%" title="${money(q.paid)}"></div></div>
        <small class="bval">${amountsHidden() && !S.revealDetail ? '' : (q.bought || q.paid ? short(q.bought) : '')}</small><small>${q.label}</small></div>`).join('')}</div>
      <div class="legend"><span><i class="b1"></i>${t('cr_bought')}</span><span><i class="b2"></i>${t('cr_paid')}</span></div>`;
    const visitChart = `<div class="bars low">${months.map((q) => `<div class="bcol"><div class="bpair"><div class="bar b3" style="height:${pct(q.visits, maxVis)}%"></div></div><small class="bval">${q.visits ? num(q.visits) : ''}</small><small>${q.label}</small></div>`).join('')}</div>`;

    // which days of the week and what time of day the camera sees them
    const wd = [0, 0, 0, 0, 0, 0, 0], tod = [0, 0, 0, 0];
    for (const v of visits) { const x = new Date(v.at); wd[x.getDay()]++; const h = x.getHours(); tod[h < 12 ? 0 : h < 16 ? 1 : h < 20 ? 2 : 3]++; }
    const order = [6, 0, 1, 2, 3, 4, 5]; // the week starts on Saturday
    const maxWd = Math.max(1, ...wd);
    const dayName = (i) => new Date(2024, 0, 7 + i).toLocaleDateString(lang, { weekday: 'short' });
    const weekChart = `<div class="bars low">${order.map((i) => `<div class="bcol"><div class="bpair"><div class="bar b3" style="height:${pct(wd[i], maxWd)}%"></div></div><small class="bval">${wd[i] ? num(wd[i]) : ''}</small><small>${dayName(i)}</small></div>`).join('')}</div>`;
    const todMax = Math.max(...tod), todTop = todMax ? t(['cr_morning', 'cr_noon', 'cr_evening', 'cr_night'][tod.indexOf(todMax)]) : '';
    const dayTop = Math.max(...wd) ? new Date(2024, 0, 7 + wd.indexOf(Math.max(...wd))).toLocaleDateString(lang, { weekday: 'long' }) : '';

    const items = d.allItems || d.topItems || [];
    const canDelVisits = can('customer.delete');
    return `
      <div class="cards crcards">
        ${tile(money(bought), t('cr_total_bought'))}${tile(money(paid), t('cr_total_paid'), 'ok')}
        ${tile(money(Math.abs(d.due)), d.due < 0 ? t('advance') : t('amount_due'), d.due > 0 ? 'due' : '')}${tile(num(d.visits), t('cr_visits'))}
        ${tile(sales.length ? money(Math.round(sales.reduce((s, e) => s + e.total, 0) / sales.length)) : '—', t('cr_avg_bill', { n: num(sales.length) }))}
        ${tile(fmtDate(first, { day: 'numeric', month: 'short', year: 'numeric' }), t('cr_since'))}
      </div>
      <div class="sec"><h4>${t('cr_money_h')}</h4>${live.length ? moneyChart : `<small class="muted">${t('no_purchases')}</small>`}</div>
      <div class="sec"><h4>${t('cr_visits_h')}</h4>${visits.length ? `${visitChart}
        <h5 class="crsub">${t('cr_weekdays')}</h5>${weekChart}
        <p class="muted crnote">${t('cr_usually', { day: dayTop, time: todTop })}</p>
        <h5 class="crsub">${t(S.allVisits ? 'cr_all_visits' : 'cr_recent_visits')} · ${num(visits.length)}</h5>
        <div class="crlist">${(S.allVisits ? visits : visits.slice(0, 12)).map((v) => `<div><span>${fmtDate(v.at, { weekday: 'short', day: 'numeric', month: 'short', year: new Date(v.at).getFullYear() !== new Date().getFullYear() ? 'numeric' : undefined, hour: 'numeric', minute: '2-digit' })}</span><span class="vr"><small class="muted">${esc(v.camera || '')}</small>${canDelVisits ? `<button class="x" data-act="delvisit" data-id="${esc(v.id)}" title="${t('delete')}" aria-label="${t('delete')}">✕</button>` : ''}</span></div>`).join('')}</div>
        <div class="row-btns crvbtns">${visits.length > 12 ? `<button data-act="allvisits">${S.allVisits ? t('cr_fewer_visits') : t('cr_show_all_visits', { n: num(visits.length) })}</button>` : ''}${canDelVisits ? `<button class="danger ghost" data-act="delvisits">${t('del_visit_history')}</button>` : ''}</div>`
        : `<small class="muted">${t('cr_no_visits')}</small>`}</div>
      <div class="sec"><h4>${t('cr_items_h')}</h4>${items.length ? `<div class="scroll"><table class="ledger critems"><thead><tr><th>${t('item')}</th><th class="num">${t('qty')}</th><th class="num">${t('cr_times')}</th><th class="num">${t('amount')}</th><th class="num">${t('cr_last')}</th></tr></thead>
        <tbody>${items.map((i) => `<tr><td>${prodImg(prodOf(i), 'sm')}${esc(i.name)}</td><td class="num">${esc(fmtNum(i.qty))}</td><td class="num">${num(i.times)}</td><td class="num">${amountsHidden() && !S.revealDetail ? '•••' : fmt(i.amount, false)}</td><td class="num" style="white-space:nowrap">${fmtDate(i.last, { day: 'numeric', month: 'short' })}</td></tr>`).join('')}</tbody></table></div>`
        : `<small class="muted">${t('no_purchases')}</small>`}</div>`;
  }

  // one listener for all customer actions
  document.addEventListener('click', (e) => {
    const goto = e.target.closest('[data-goto]');
    if (goto) { S.settingsTab = goto.dataset.goto; S.settingsOpen = true; setTab('settings'); return; }
    if (e.target.closest('[data-gs-dismiss]')) { S.hideGettingStarted = true; renderDetail(); return; }
    const open = e.target.closest('[data-open]');
    if (open) { if (S.tab === 'reports') setTab('customers'); showCustomer(open.dataset.open, false, false); return; }
    const menuOpen = $('.menu.open');
    const b = e.target.closest('[data-act]');
    if (menuOpen && (!b || b.dataset.act !== 'menu')) menuOpen.classList.remove('open');
    if (!b || !S.detail) return;
    const d = S.detail, c = d.customer;
    switch (b.dataset.act) {
      case 'menu': b.parentElement.classList.toggle('open'); break;
      case 'revealDue': S.revealDetail = true; renderDetail(); setTimeout(() => { S.revealDetail = false; if (S.current) renderDetail(); }, 6000); break;
      case 'back': S.custOpen = false; renderDetail(); renderCustomerList(); if (PHONE) { const v = $('#v-customers'); if (v) v.scrollTop = 0; } break;
      case 'close': S.current = null; S.detail = null; S.live = false; renderDetail(); renderCustomerList(); break;
      case 'sale': saleDialog(c); break;
      case 'view': S.custView = b.dataset.view; S.allVisits = false; renderDetail(); break;
      case 'allvisits': S.allVisits = !S.allVisits; renderDetail(); break;
      case 'delvisit':
        if (!confirm(t('del_visit_confirm'))) break;
        call('svc.deleteVisits', { visitId: b.dataset.id }).then(() => { toast(t('deleted')); showCustomer(c.id, false, false); reloadCustomers(); }).catch(() => {}); break;
      case 'delvisits':
        if (!confirm(t('del_visits_customer_confirm', { name: c.name, n: d.visits }))) break;
        call('svc.deleteVisits', { customerId: c.id }).then((r) => { toast(t('del_visits_done', { n: r.deleted })); showCustomer(c.id, false, false); reloadCustomers(); }).catch(() => {}); break;
      case 'again': saleDialog(c, [{ name: b.dataset.name, price: +b.dataset.price }]); break;
      case 'pay': paymentDialog(c, d.due); break;
      case 'sms': smsDialog(c); break;
      case 'promise': promiseDialog(c, d); break;
      case 'unpromise': if (confirm(t('promise_clear_confirm'))) call('svc.clearPromise', { id: c.id }).then(() => showCustomer(c.id, false, false)).catch(() => {}); break;
      case 'notme': notThisPersonDialog(c); break;
      case 'changeback': changeBackDialog(c, -d.due); break;
      case 'face': addFaceDialog(c); break;
      case 'edit': editDialog(c); break;
      case 'adjust': sure().then((ok) => { if (ok) adjustDialog(c); }); break;
      case 'return': returnDialog(c, d.due); break;
      case 'editsale': editSale(b.dataset.id); break;
      case 'stmt': statementDialog(c, d); break;
      case 'rmface': if (confirm(t('confirm_remove_face', { name: c.name }))) sure().then((ok) => { if (ok) call('svc.removeFace', { id: c.id }).then(() => toast(t('saved'))); }); break;
      case 'delete': if (confirm(t('confirm_delete', { name: c.name }))) sure().then((ok) => { if (ok) call('svc.deleteCustomer', { id: c.id }).then(() => { S.current = null; S.detail = null; renderDetail(); }); }); break;
      case 'void': voidDialog(b.dataset.id); break;
      case 'print': printEntry(b.dataset.id); break;
    }
  });

  // ---------- customers tab ----------
  function buildCustomers() {
    $('#v-customers').innerHTML = `<div class="split">
      <section class="panel list-col">
        <div class="tools ctools">
          <div class="ct-row"><input type="search" id="q" placeholder="${t('search')}">
            <label class="sortbtn" title="${t('sort_by')}" aria-label="${t('sort_by')}">${li('<path d="M3 6h18"/><path d="M7 12h10"/><path d="M10 18h4"/>', 22)}
              <select id="sort"><option value="due">${t('sort_due')}</option><option value="name">${t('sort_name')}</option><option value="recent">${t('sort_recent')}</option><option value="avoid">${t('sort_avoid')}</option></select></label></div>
          <div class="fchips" id="custChips"></div></div>
        <div class="ctiles" id="custSummary"></div>
        <div class="sortline"><span id="sortNow"></span><button type="button" class="linkish" id="todayBtn">${t('today_summary_link')}</button></div>
        <div class="list" id="custList"></div>
        ${can('customer.create') ? `<button type="button" id="addCust" class="primary fab">${li('<path d="M12 5v14"/><path d="M5 12h14"/>', 20)}<span>${t('add_customer_fab')}</span></button>` : ''}
      </section>
      <aside class="panel detail" id="detail-customers"></aside></div>`;
    $('#q').oninput = (e) => { S.q = e.target.value; renderCustomerList(); };
    $('#sort').value = S.sort || 'due';
    navHeight(); requestAnimationFrame(navHeight); setTimeout(navHeight, 400);
    $('#sort').onchange = (e) => { S.sort = e.target.value; renderCustomerList(); };
    // one chip at a time: All, With dues, Came today, Promised, each tag; "Held" opens the held bills
    $('#custChips').addEventListener('click', (e) => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.id === 'heldBtn') return heldDialog();
      S.cfilter = b.dataset.f || 'all'; renderCustomerList();
    });
    const ac = $('#addCust'); if (ac) ac.onclick = () => registerDialog(null, true);
    $('#todayBtn').onclick = () => daySummaryDialog();
    // the round button on a row: Call (or, in the "avoiding" list, the reminder screen). Never opens the customer.
    $('#custList').addEventListener('click', (e) => {
      const clr = e.target.closest('[data-clear]');
      if (clr) { e.stopPropagation(); S.cfilter = 'all'; S.q = ''; $('#q').value = ''; if (S.sort === 'avoid') { S.sort = 'due'; $('#sort').value = 'due'; } renderCustomerList(); return; }
      const add = e.target.closest('[data-addcust]');
      if (add) { e.stopPropagation(); registerDialog(null, true); return; }
      const b = e.target.closest('[data-remind1], [data-ccall]');
      if (!b) return;
      e.stopPropagation(); e.preventDefault();
      const c = S.byId.get(b.dataset.remind1 || b.dataset.ccall);
      if (!c) return;
      if (b.dataset.remind1) smsDialog(c); else callCustomer(c);
    }, true);
  }
  /** "Today", "Yesterday", "3 days ago", "Last week", "3 weeks ago", then the date. */
  function visitWhen(ts) {
    const d0 = new Date(); d0.setHours(0, 0, 0, 0);
    const v = new Date(ts); v.setHours(0, 0, 0, 0);
    const days = Math.round((d0.getTime() - v.getTime()) / DAY);
    if (days <= 0) return t('lv_today');
    if (days === 1) return t('lv_yesterday');
    if (days < 7) return t('lv_days', { n: days });
    if (days < 14) return t('lv_last_week');
    if (days < 28) return t('lv_weeks', { n: Math.floor(days / 7) });
    return fmtDay(ts);
  }
  const ICON_SCANOFF = '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 8V5a2 2 0 0 1 2-2h3"/><path d="M16 3h3a2 2 0 0 1 2 2v3"/><path d="M21 16v3a2 2 0 0 1-2 2h-3"/><path d="M8 21H5a2 2 0 0 1-2-2v-3"/><path d="M8 16l8-8"/></svg>';
  const tagName = (x) => (x === 'vip' ? t('tag_vip') : x === 'bad-debt' ? t('tag_bad') : x);
  function renderCustomerList() {
    const el = $('#custList');
    if (!el || S.tab !== 'customers') return;
    const q = S.q.trim().toLowerCase();
    const all = S.customers;
    const now = Date.now();
    const tagsOf = (c) => (c.tags || '').split(',').map((x) => x.trim()).filter(Boolean);
    const came = (c) => Math.max(c.last_visit || 0, c.last_tx || 0);
    // chips: the fixed ones, then every tag in use (VIP and Bad debt first)
    const tags = [...new Set(['vip', 'bad-debt', ...all.flatMap(tagsOf)])];
    let f = S.cfilter || 'all';
    if (f.indexOf('tag:') === 0 && !tags.includes(f.slice(4))) f = S.cfilter = 'all';
    const chips = [['all', t('f_all')], ['due', t('f_due')], ['today', t('f_today')], ['promised', t('f_promised')], ...tags.map((x) => ['tag:' + x, tagName(x)])];
    const held = heldBills().length;
    $('#custChips').innerHTML = chips.map(([k, l]) => `<button type="button" data-f="${esc(k)}" class="${f === k ? 'on' : ''}">${esc(l)}</button>`).join('')
      + `<button type="button" id="heldBtn" class="heldchip ${held ? '' : 'hidden'}">${t('held')} (<span id="heldN">${digits(held)}</span>)</button>`;
    const sameDayAs = (ts) => { const a = new Date(ts), b = new Date(now); return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate(); };
    const pass = (c) => (f === 'due' ? c.due > 0 : f === 'today' ? !!came(c) && sameDayAs(came(c)) : f === 'promised' ? c.due > 0 && c.promise_at > now : f.indexOf('tag:') === 0 ? tagsOf(c).includes(f.slice(4)) : true);
    let list = all.filter((c) => (!q || (c.name + ' ' + (c.phone || '')).toLowerCase().includes(q)) && pass(c));
    if (S.sort === 'avoid') list = list.filter((c) => c.due > 0 && (c.passed_since > 0 || (c.promise_at && c.promise_at < now)));
    const missedP = (c) => (c.promise_at && c.promise_at < now ? 1 : 0);
    list.sort(S.sort === 'avoid' ? (a, b) => missedP(b) - missedP(a) || b.passed_since - a.passed_since || (b.last_visit || 0) - (a.last_visit || 0) || b.due - a.due : S.sort === 'name' ? (a, b) => a.name.localeCompare(b.name) : S.sort === 'recent' ? (a, b) => (b.last_visit || 0) - (a.last_visit || 0) : (a, b) => b.due - a.due || a.name.localeCompare(b.name));
    // the tiles count what the chip and the search show
    const total = list.reduce((sum, c) => sum + Math.max(0, c.due), 0);
    $('#custSummary').innerHTML = `<div class="ctile"><span>${t('tile_customers')}</span><b>${fmtNum(list.length)}</b></div><div class="ctile"><span>${t('tile_owe')}</span><b>${fmtNum(list.filter((c) => c.due > 0).length)}</b></div><div class="ctile due"><span>${t('tile_total')}</span><b>${amountsHidden() ? '•••' : amt(total)}</b></div>`;
    $('#sortNow').innerHTML = `↓ <b>${t('sort_' + (S.sort || 'due'))}</b>`;
    const filtered = !!q || f !== 'all' || S.sort === 'avoid';
    const shown = list.slice(0, 300);
    const avoidMode = S.sort === 'avoid';
    el.innerHTML = shown.length ? shown.map((c) => {
      const avoiding = isAvoiding(c.due, c.passed_since) || avoidMode;
      const seen = avoiding ? seenLine(c.seen_since, c.last_paid, c.passed_since) : '';
      const line3 = seen ? `<div class="cl3">${seen}${c.reminded_at ? ' · ' + remindedLine(c.reminded_at) : ''}</div>` : '';
      const promise = c.due > 0 && c.promise_at ? (c.promise_at < now ? `<span class="dtag missed">${t('promise_missed')}</span>` : `<span class="dtag promise">${li(P_CAL, 14)}${t('promised_by', { date: fmtDay(c.promise_at) })}</span>`) : '';
      return `<div class="row crow ${c.id === S.current ? 'sel' : ''}" data-open="${esc(c.id)}"><span class="avwrap">${avatar(c)}${c.faces ? '' : `<span class="nofacebadge" role="img" title="${t('no_face_short')}" aria-label="${t('no_face_short')}">${ICON_SCANOFF}</span>`}</span>
      <div class="n"><div class="cn"><b>${esc(c.name)}</b>${tagsOf(c).map((x) => `<span class="ctag ${x === 'bad-debt' ? 'bad' : x === 'vip' ? 'vip' : ''}">${esc(tagName(x))}</span>`).join('')}</div>
        <div class="cl2">${came(c) ? t('last_visit', { when: visitWhen(came(c)) }) : t('no_visits')}</div>${line3}${promise ? `<div class="dtags">${promise}</div>` : ''}</div>
      <span class="chip ${c.due > 0 ? 'owes' : 'clear'}">${c.due > 0 ? fmtDue(c.due) : t('no_dues_list')}</span>
      ${avoidMode && can('sms.send') ? `<button type="button" class="ccall" data-remind1="${esc(c.id)}" title="${t('due_reminder')}" aria-label="${t('due_reminder')}">${li(P_MSG, 19)}</button>` : `<button type="button" class="ccall" data-ccall="${esc(c.id)}" title="${t('call_word')}" aria-label="${t('call_word')}">${li(P_PHONE, 19)}</button>`}</div>`;
    }).join('') + (list.length > 300 ? `<div class="empty">+${digits(list.length - 300)}</div>` : '')
      : !all.length ? `<div class="empty cempty"><span class="ico">${ICON_USER}</span><b>${t('no_customers_yet')}</b>${can('customer.create') ? `<button type="button" class="primary" data-addcust>${t('add_customer_fab')}</button>` : ''}</div>`
        : `<div class="empty cempty"><span class="ico">${ICON_SEARCH}</span><b>${avoidMode && !q && f === 'all' ? t('avoid_none') : t('no_customers_match')}</b>${filtered ? `<button type="button" class="linkish" data-clear>${t('clear_filter')}</button>` : ''}</div>`;
  }

  function updateHeldBadge() {
    const btn = $('#heldBtn'), n = $('#heldN');
    const count = heldBills().length;
    if (n) n.textContent = count;
    if (btn) btn.classList.toggle('hidden', count === 0);
  }
  function heldDialog() {
    const list = heldBills();
    openDialog({
      wide: true,
      html: `<h2>${t('held_bills')}</h2>${!list.length ? `<div class="empty">${t('no_held')}</div>` : `<table class="ledger"><tbody>${list.map((h) => {
        const gross = h.items.reduce((s, i) => s + Math.round(i.qty * i.price), 0);
        return `<tr><td><b>${esc(h.customer.name)}</b><br><small class="muted">${h.items.map((i) => esc(i.name)).slice(0, 4).join(', ')} · ${ago(h.at)}</small></td><td class="num">${fmt(Math.max(0, gross - (h.discount || 0)), false)}</td>
          <td class="rowact"><button data-resume="${esc(h.id)}" class="primary sm">${t('resume')}</button> <button data-drop="${esc(h.id)}" class="ghost sm">${t('discard')}</button></td></tr>`;
      }).join('')}</tbody></table>`}
      <div class="dlg-foot"><button type="button" data-close>${t('close')}</button></div>`,
      onOpen(f) {
        f.querySelectorAll('[data-resume]').forEach((b) => (b.onclick = () => {
          const h = heldBills().find((x) => x.id === b.dataset.resume); if (!h) return;
          setHeld(heldBills().filter((x) => x.id !== h.id));
          closeDialog();
          saleDialog(h.customer, h.items, { discount: h.discount, paid: h.paid, method: h.method, note: h.note });
        }));
        f.querySelectorAll('[data-drop]').forEach((b) => (b.onclick = () => { setHeld(heldBills().filter((x) => x.id !== b.dataset.drop)); if (!heldBills().length) closeDialog(); else heldDialog(); }));
      },
    });
  }

  // ---------- dialogs ----------
  const dlg = $('#dlg');
  let dlgForm = $('#dlgForm');
  let dlgClose = null;
  function openDialog({ html, onSubmit, onOpen, onClose, wide }) {
    if (dlg.open) closeDialog();
    dlg.className = wide ? 'wide' : '';
    // a fresh form each time, so listeners from an earlier dialog never leak into this one
    const f = document.createElement('form');
    f.id = 'dlgForm'; f.method = 'dialog'; f.noValidate = true;
    f.innerHTML = html;
    dlgForm.replaceWith(f);
    dlgForm = f;
    dlgClose = onClose;
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!onSubmit) return closeDialog();
      const btn = f.querySelector('.dlg-foot button.primary');
      if (btn) btn.disabled = true;
      try {
        const keep = (await onSubmit(f)) === false;
        if (!keep && dlgForm === f) closeDialog();
      } catch (err) {
        const el = $('.err', f);
        if (el) el.textContent = err.message; else toast(err.message, 'bad');
      } finally { if (btn) btn.disabled = false; }
    });
    dlg.showModal();
    if (PHONE) backGuard();
    $$('[data-close]', f).forEach((b) => (b.onclick = () => closeDialog()));
    if (onOpen) onOpen(f);
    const first = f.querySelector('[autofocus]') || f.querySelector('input:not([type=hidden]):not([type=checkbox]):not([readonly]),select,textarea');
    if (first) setTimeout(() => { if (!f.contains(document.activeElement)) first.focus(); }, 30);
  }
  function closeDialog() { if (dlg.open) dlg.close(); }
  dlg.addEventListener('close', () => { const c = dlgClose; dlgClose = null; if (c) c(); });
  const foot = (label = t('save')) => `<div class="err"></div><div class="dlg-foot"><button type="button" data-close>${t('cancel')}</button><button class="primary" type="submit">${label}</button></div>`;
  const fail = (msg) => { const e = new Error(msg); throw e; };

  // Parked / held bills: a device-only scratch list (localStorage), so a cashier can set a cart
  // aside to serve someone else and resume it later. Not synced — it is a transient counter aid.
  const HELD_KEY = 'fl.held';
  const heldBills = () => { try { return JSON.parse(localStorage.getItem(HELD_KEY) || '[]'); } catch (e) { return []; } };
  const setHeld = (list) => { try { localStorage.setItem(HELD_KEY, JSON.stringify(list.slice(0, 50))); } catch (e) {} if (typeof updateHeldBadge === 'function') updateHeldBadge(); };

  const loadImage = (url) => new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('load')); i.src = url; });
  // Let the user enroll a face from a still photo file; calls onResult({descriptor, photo}).
  // Face samples come from the phone engine (kind 'sface', with the classic code in .old when the
  // classic engine could read it) or from the classic engine: the service keeps both kinds.
  const faceFields = (list) => {
    const sf = list.filter((x) => x.kind === 'sface').map((x) => x.descriptor);
    const cl = list.map((x) => (x.kind === 'sface' ? x.old : x.descriptor)).filter((d) => Array.isArray(d) && d.length === 128);
    return { descriptors: cl.length ? cl : null, sface: sf.length ? sf : null };
  };
  function pickFacePhoto(onResult) {
    const inp = document.createElement('input');
    inp.type = 'file'; inp.accept = 'image/*';
    inp.onchange = async () => {
      const file = inp.files && inp.files[0]; if (!file) return;
      const url = URL.createObjectURL(file);
      try { toast(t('reading_photo')); const img = await loadImage(url); const r = await vision.describeImage(img); onResult(r); }
      catch (e) { toast(e && e.code === 'many_faces' ? t('photo_many_faces') : e && e.code === 'no_face' ? t('photo_no_face') : t('photo_failed'), 'bad'); }
      finally { URL.revokeObjectURL(url); }
    };
    inp.click();
  }

  function registerDialog(unknown, manual) {
    const hasCams = vision && vision.ready && vision.cameraCount > 0;
    const enrolling = hasCams && !manual;
    const samples = unknown ? [unknown] : [];
    let photo = unknown ? unknown.photo : '';
    let photoUsed = false;
    const others = [...S.customers].sort((a, b) => a.name.localeCompare(b.name));
    openDialog({
      html: `<h2>${t('reg_title')}</h2>
        ${enrolling ? `<div class="enroll"><img id="enPhoto" src="${esc(photo)}" alt="">
          <div style="flex:1"><b>${t('samples')}: <span id="enCount">${samples.length}</span>/5</b><div class="meter"><i id="enBar" style="width:${samples.length * 20}%"></i></div>
          <div class="hint" id="enHint"></div><small class="muted">${t('sample_hint')}</small></div></div>
          <label>${t('attach_to')}<select name="link"><option value="">${t('new_customer')}</option>${others.map((c) => `<option value="${esc(c.id)}">${esc(c.name)}${c.phone ? ' — ' + esc(c.phone) : ''}</option>`).join('')}</select></label>` : ''}
        <div id="newFields" style="display:flex;flex-direction:column;gap:12px">
          <div class="grid2"><label>${t('name')} *<input name="name" autocomplete="off"></label><label>${t('phone')}<input name="phone" inputmode="tel" autocomplete="off" placeholder="01XXXXXXXXX"></label></div>
          <label>${t('notes')}<input name="notes" autocomplete="off" placeholder="${t('notes_ph')}"></label>
          <label>${t('opening_due')}<input name="opening" inputmode="decimal" value="0"></label>
        </div>
        ${enrolling ? '' : `<div id="photoEnroll"><button type="button" class="ghost" id="fromPhoto">${t('enroll_from_photo')}</button><span id="photoOk" class="muted" style="margin-left:8px"></span></div>`}
        ${enrolling ? `<label class="check"><input type="checkbox" name="consent"> ${t('consent')}</label>` : `<label class="check" id="consentRow" style="display:none"><input type="checkbox" name="consent"> ${t('consent')}</label>`}
        ${foot()}`,
      onOpen(f) {
        if (!enrolling) {
          const fp = $('#fromPhoto');
          if (fp) fp.onclick = () => pickFacePhoto((r) => { samples.length = 0; samples.push(r); photo = r.photo; photoUsed = true; $('#photoOk').textContent = '✓ ' + t('face_captured'); $('#consentRow').style.display = ''; });
          return;
        }
        f.link.onchange = () => { $('#newFields').style.display = f.link.value ? 'none' : 'flex'; };
        vision.beginEnroll({
          max: 6 - samples.length,
          onSample: (s) => { samples.push(s); if (!photo) { photo = s.photo; $('#enPhoto').src = photo; } $('#enCount').textContent = Math.min(5, samples.length); $('#enBar').style.width = Math.min(100, samples.length * 20) + '%'; },
          onHint: (r) => { const h = $('#enHint'); if (h) h.textContent = r.length ? r.map((x) => (x === 'face_only_one' ? t('face_only_one', { name: '1' }) : t('q_' + x))).join(' · ') : ''; },
        });
      },
      onClose: () => { if (enrolling) vision.endEnroll(); },
      async onSubmit(f) {
        const link = enrolling ? f.link.value : '';
        if (enrolling && samples.length < (link ? 2 : 3)) fail(t('need_samples'));
        const biometric = enrolling || photoUsed;
        if (biometric && (!f.consent || !f.consent.checked)) fail(t('consent_needed'));
        if (link) {
          await call('svc.addFace', { id: link, ...faceFields(samples), photo, consent: true }, { quiet: true });
          toast(t('face_added'));
          showCustomer(link, false, true);
          return;
        }
        if (!f.name.value.trim()) fail(t('name_needed'));
        const opening = M.toPaisa(f.opening.value);
        if (Number.isNaN(opening) || opening < 0) fail(t('bad_number'));
        const r = await call('svc.createCustomer', { name: f.name.value, phone: f.phone.value, notes: f.notes.value, openingDue: opening, ...(biometric ? faceFields(samples) : {}), photo, consent: biometric && f.consent.checked }, { quiet: true });
        toast(t('registered', { name: f.name.value.trim() }));
        await reloadCustomers(); reloadFaces();
        showCustomer(r.id, false, true);
      },
    });
  }

  const waNumber = (phone) => { let d = String(phone || '').replace(/\D/g, ''); if (!d) return ''; if (d.startsWith('0')) d = '88' + d; else if (d.length === 10 && d.startsWith('1')) d = '880' + d; else if (!d.startsWith('88')) d = '88' + d; return d; };
  function downloadBlob(blob, name) { if (window.flSaveFile) return window.flSaveFile(blob, name); const u = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = u; a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 4000); }

  // Draw a shareable statement card to a PNG blob (works offline, no html2canvas).
  function statementImage(st, shop) {
    const W = 720, pad = 36, lh = 30; const rows = st.rows.slice(-16);
    const H = 300 + rows.length * lh + 120;
    const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
    const x = cv.getContext('2d');
    x.fillStyle = '#ffffff'; x.fillRect(0, 0, W, H);
    x.fillStyle = '#1f272e'; x.fillRect(0, 0, W, 8);
    let y = pad + 24;
    x.fillStyle = '#1f272e'; x.font = '700 30px system-ui,Arial'; x.fillText(String(shop.name || 'FaceLedger').slice(0, 34), pad, y);
    y += 30; x.fillStyle = '#6b7280'; x.font = '15px system-ui,Arial'; if (shop.phone) x.fillText(String(shop.phone), pad, y);
    y += 34; x.fillStyle = '#111827'; x.font = '600 20px system-ui,Arial'; x.fillText(`${t('statement')} · ${esc(st.customer.name)}`, pad, y);
    y += 24; x.fillStyle = '#6b7280'; x.font = '14px system-ui,Arial'; x.fillText(`${fmtDate(st.from)} – ${fmtDate(st.to - 1)}`, pad, y);
    y += 28; x.strokeStyle = '#e5e7eb'; x.beginPath(); x.moveTo(pad, y); x.lineTo(W - pad, y); x.stroke();
    y += 24; x.fillStyle = '#374151'; x.font = '14px system-ui,Arial';
    x.fillText(`${t('opening')}: ${fmtPlain(st.opening)}`, pad, y); y += lh;
    for (const e of rows) {
      const det = e.type === 'sale' ? (e.items || []).map((i) => i.name).slice(0, 2).join(', ') || t('tx_sale') : e.type === 'payment' ? t('tx_payment') : e.type === 'return' ? t('tx_return') : t('tx_adjust');
      const amt = e.type === 'sale' ? e.total : e.type === 'payment' ? -e.amount : dueDeltaUI(e);
      x.fillStyle = '#6b7280'; x.font = '13px system-ui,Arial'; x.fillText(fmtDate(e.created_at, { day: 'numeric', month: 'short' }), pad, y);
      x.fillStyle = '#111827'; x.fillText(String(det).slice(0, 40), pad + 90, y);
      x.fillStyle = amt < 0 ? '#047857' : '#111827'; x.textAlign = 'right'; x.fillText((amt < 0 ? '−' : '') + fmtPlain(Math.abs(amt)), W - pad, y); x.textAlign = 'left';
      y += lh;
    }
    y += 6; x.strokeStyle = '#e5e7eb'; x.beginPath(); x.moveTo(pad, y); x.lineTo(W - pad, y); x.stroke(); y += 30;
    x.fillStyle = '#111827'; x.font = '700 22px system-ui,Arial'; x.fillText(t('amount_due'), pad, y);
    x.textAlign = 'right'; x.fillStyle = st.closing > 0 ? '#b91c1c' : '#047857'; x.fillText(fmtPlain(st.closing), W - pad, y); x.textAlign = 'left';
    y += 34; x.fillStyle = '#9ca3af'; x.font = '12px system-ui,Arial'; x.fillText('FaceLedger', pad, y);
    return new Promise((res) => cv.toBlob((b) => res(b), 'image/png'));
  }
  const dueDeltaUI = (e) => e.type === 'sale' ? e.total - e.paid : e.type === 'payment' ? -e.amount : e.type === 'return' ? -((e.amount || 0) - (e.refunded || 0)) : (e.amount || 0);
  const fmtPlain = (p) => '৳' + (p / 100).toLocaleString('en-US', { minimumFractionDigits: p % 100 ? 2 : 0, maximumFractionDigits: 2 });

  function statementDialog(c, d) {
    const now = new Date(); const monthVal = (dt) => `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
    let st = null;
    openDialog({
      wide: true,
      html: `<h2>${t('monthly_statement')}</h2>
        <div class="grid2"><label>${t('month')}<input type="month" name="month" value="${monthVal(now)}" max="${monthVal(now)}"></label>
        <label>${t('phone')}<input name="phone" value="${esc(c.phone || '')}" inputmode="tel" placeholder="01XXXXXXXXX"></label></div>
        <div id="stPreview" class="st-preview"><div class="muted">${t('loading')}…</div></div>
        <div class="dlg-foot"><button type="button" data-close>${t('close')}</button><div>
          <button type="button" class="ghost" id="stPrint">${t('print')}</button>
          <button type="button" class="ghost" id="stImg">${t('save_image')}</button>
          <button type="button" class="primary" id="stWa">${t('send_whatsapp')}</button></div></div>`,
      onOpen(f) {
        const load = async () => {
          const [y, m] = f.month.value.split('-').map(Number);
          const from = new Date(y, m - 1, 1).getTime(), to = new Date(y, m, 1).getTime();
          try { st = await call('svc.customerStatement', { id: c.id, from, to }, { quiet: true }); } catch (e) { $('#stPreview').innerHTML = `<div class="err">${esc(e.message)}</div>`; return; }
          const line = (e) => { const amt = dueDeltaUI(e); const det = e.type === 'sale' ? (e.items || []).map((i) => `${i.name}×${fmtNum(i.qty)}`).join(', ') : e.type === 'payment' ? t('tx_payment') : e.type === 'return' ? t('tx_return') : (e.note || t('tx_adjust')); return `<tr><td>${fmtDate(e.created_at, { day: 'numeric', month: 'short' })}</td><td>${esc(det)}</td><td class="num ${amt < 0 ? 'plus' : ''}">${(amt < 0 ? '−' : '') + fmt(Math.abs(amt), false)}</td></tr>`; };
          $('#stPreview').innerHTML = `<div class="st-sum"><span>${t('opening')}: <b>${fmt(st.opening)}</b></span><span>${t('rep_billed')}: <b>${fmt(st.billed)}</b></span><span>${t('rep_collected')}: <b>${fmt(st.paid)}</b></span><span class="${st.closing > 0 ? 'owes' : ''}">${t('amount_due')}: <b>${fmt(st.closing)}</b></span></div>
            ${st.rows.length ? `<div class="scroll" style="max-height:220px"><table>${st.rows.map(line).join('')}</table></div>` : `<div class="empty">${t('no_tx_month')}</div>`}`;
        };
        f.month.onchange = load; load();
        $('#stPrint').onclick = () => { if (st) printHtml(Receipts.statement({ detail: d, shop: S.settings.shop, t, fmt, fmtDate }), 'A4'); };
        $('#stImg').onclick = async () => { if (!st) return; const blob = await statementImage(st, S.settings.shop || {}); downloadBlob(blob, `statement-${esc(c.name)}-${f.month.value}.png`); toast(t('image_saved')); };
        $('#stWa').onclick = async () => {
          if (!st) return;
          const num = waNumber(f.phone.value);
          const msg = `*${S.settings.shop && S.settings.shop.name ? S.settings.shop.name : 'FaceLedger'}*\n${t('statement')} — ${esc(c.name)}\n${f.month.value}\n\n${t('opening')}: ${fmtPlain(st.opening)}\n${t('rep_billed')}: ${fmtPlain(st.billed)}\n${t('rep_collected')}: ${fmtPlain(st.paid)}\n*${t('amount_due')}: ${fmtPlain(st.closing)}*`;
          const blob = await statementImage(st, S.settings.shop || {});
          const file = new File([blob], 'statement.png', { type: 'image/png' });
          if (navigator.canShare && navigator.canShare({ files: [file] })) {
            try { await navigator.share({ files: [file], text: msg }); return; } catch (e) { if (e && e.name === 'AbortError') return; }
          }
          downloadBlob(blob, `statement-${esc(c.name)}-${f.month.value}.png`);
          window.open(`https://wa.me/${num}?text=${encodeURIComponent(msg)}`, '_blank');
          toast(t('wa_image_hint'));
        };
      },
    });
  }

  function addFaceDialog(c) {
    const cams = !!(vision && vision.ready && vision.cameraCount);
    const samples = []; let photo = ''; let photoUsed = false;
    const refresh = () => { $('#enCount').textContent = Math.min(5, samples.length); $('#enBar').style.width = Math.min(100, samples.length * 20) + '%'; if (photo) $('#enPhoto').src = photo; };
    openDialog({
      html: `<h2>${t('add_face_title', { name: esc(c.name) })}</h2>
        <div class="enroll"><img id="enPhoto" alt=""><div style="flex:1"><b>${t('samples')}: <span id="enCount">0</span>/5</b><div class="meter"><i id="enBar"></i></div>
        <div class="hint" id="enHint">${cams ? '' : t('no_cam_use_photo')}</div><small class="muted">${t('face_only_one', { name: esc(c.name) })}</small></div></div>
        <div><button type="button" class="ghost" id="fromPhoto">${t('enroll_from_photo')}</button></div>
        ${c.consent_at ? '' : `<label class="check"><input type="checkbox" name="consent"> ${t('consent')}</label>`}
        <label class="check"><input type="checkbox" name="setPhoto" ${c.photo ? '' : 'checked'}> ${t('set_photo')}</label>${foot()}`,
      onOpen() {
        $('#fromPhoto').onclick = () => pickFacePhoto((r) => { samples.push(r); photo = r.photo; photoUsed = true; refresh(); });
        if (cams) vision.beginEnroll({
          max: 6,
          onSample: (s) => { samples.push(s); if (!photo) { photo = s.photo; } refresh(); },
          onHint: (r) => { const h = $('#enHint'); if (h) h.textContent = r.map((x) => (x === 'face_only_one' ? t('face_only_one', { name: c.name }) : t('q_' + x))).join(' · '); },
        });
      },
      onClose: () => { if (cams) vision.endEnroll(); },
      async onSubmit(f) {
        if (samples.length < (photoUsed ? 1 : 2)) fail(t('need_samples'));
        if (f.consent && !f.consent.checked) fail(t('consent_needed'));
        await call('svc.addFace', { id: c.id, ...faceFields(samples), photo, setPhoto: f.setPhoto.checked, consent: true }, { quiet: true });
        toast(t('face_added'));
      },
    });
  }

  const METHODS = ['cash', 'bkash', 'nagad', 'card', 'other'];
  const methodSelect = (sel = 'cash') => `<select name="method">${METHODS.map((m) => `<option value="${m}" ${m === sel ? 'selected' : ''}>${t('m_' + m)}</option>`).join('')}</select>`;

  // ---------- product search as you type (sale screen) ----------
  const normTxt = (x) => String(x || '').normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
  /** One letter wrong, missing or extra ("chps", "chipss"): still the same word. */
  function nearWord(a, b) {
    if (Math.abs(a.length - b.length) > 1) return false;
    let i = 0, j = 0, miss = 0;
    while (i < a.length && j < b.length) {
      if (a[i] === b[j]) { i++; j++; continue; }
      if (++miss > 1) return false;
      if (a.length > b.length) i++; else if (b.length > a.length) j++; else { i++; j++; }
    }
    return miss + (a.length - i) + (b.length - j) <= 1;
  }
  /**
   * Products matching what was typed, best first: the name starts with it, a word in the name starts
   * with it, the name contains it, every typed word is somewhere in the name / category / barcode,
   * and last a near miss (one letter off). Any part of the name is enough - no need to type it all.
   */
  function searchProducts(q, max = 8) {
    const s = normTxt(q);
    if (!s) return [];
    const toks = s.split(' ');
    const out = [];
    for (const p of S.catalog || []) {
      if (p.active === 0) continue;
      const name = normTxt(p.name), words = name.split(' '), cat = normTxt(p.category), code = String(p.barcode || '');
      let score = 0;
      if (name === s) score = 100;
      else if (name.startsWith(s)) score = 90;
      else if (words.some((w) => w.startsWith(s))) score = 80;
      else if (name.includes(s)) score = 70;
      else if (code && code.includes(s)) score = 65;
      else if (toks.every((k) => name.includes(k) || cat.includes(k) || (code && code.includes(k)))) score = toks.every((k) => words.some((w) => w.startsWith(k))) ? 60 : 50;
      else if (toks.every((k) => k.length >= 3 && words.some((w) => nearWord(k, w) || (k.length >= 4 && nearWord(k, w.slice(0, k.length)))))) score = 30;
      if (score) out.push({ p, score, name });
    }
    out.sort((a, b) => b.score - a.score || a.name.length - b.name.length || a.name.localeCompare(b.name));
    return out.slice(0, max).map((x) => x.p);
  }
  /** The typed part in bold, as search boxes do. */
  function markMatch(name, q) {
    const s = normTxt(q), low = String(name).toLowerCase();
    for (const k of [s, ...s.split(' ')].filter(Boolean)) {
      const i = low.indexOf(k);
      if (i >= 0) return esc(name.slice(0, i)) + '<b>' + esc(name.slice(i, i + k.length)) + '</b>' + esc(name.slice(i + k.length));
    }
    return esc(name);
  }
  const sugRow = (p, q) => `<button type="button" class="psug-row" data-id="${esc(p.id)}">${prodPic(p, p.name, 'qs')}<span class="psug-name"><span>${markMatch(p.name, q)}</span>${p.category ? `<small>${esc(p.category)}</small>` : ''}</span><span class="psug-price">${p.price != null ? fmt(p.price, false) : ''}${p.unit ? `<small>/${esc(p.unit)}</small>` : ''}</span></button>`;

  function saleDialog(c, prefill, preset) {
    const catOf = (name) => (S.catalog || []).find((x) => x.name.toLowerCase() === String(name).trim().toLowerCase());
    const priceOf = (name) => { const p = S.products.find((x) => x.name.toLowerCase() === String(name).trim().toLowerCase()); return p ? p.price : null; };
    const roundTo = Math.min(50000, Math.max(0, Number((S.settings.counter || {}).roundTo) || 0));
    const roundNet = (net) => (roundTo > 0 ? Math.round(net / roundTo) * roundTo : net);
    const row = (it = {}) => `<div class="it" data-pid="${esc(it.product_id || '')}"><input class="nm" placeholder="${t('item')}" autocomplete="off" value="${esc(it.name || '')}">
      <div class="qtc"><input class="qt" inputmode="decimal" value="${esc(it.qty || 1)}"><span class="un">${esc(it.unit || '')}</span></div><input class="pr" inputmode="decimal" placeholder="0" value="${it.price != null ? esc(M.toInputString(it.price)) : ''}">
      <span class="lt">—</span><button type="button" class="x rm" title="✕">✕</button></div>`;
    openDialog({
      wide: true,
      html: `<h2>${t('sale_title', { name: esc(c.name) })}</h2>
        <div class="qsbar"><input id="scan" placeholder="${t(CAN_CAM_SCAN ? 'scan_or_search_phone' : 'scan_or_search')}" autocomplete="off" inputmode="search">${camScanBtn('scanCam')}<button type="button" id="qsToggle" class="ghost">${t('pick_product')}</button></div>
        <div id="scanSug" class="psug hidden"></div>
        <div id="qsGrid" class="qsgrid hidden"></div>

        <div class="items"><div class="it ih"><span>${t('item')}</span><span>${t('qty')}</span><span>${t('unit_price')}</span><span class="lt">${t('total')}</span><span></span></div>
        <div id="rows">${(prefill && prefill.length ? prefill : [{}]).map(row).join('')}</div></div>
        <div><button type="button" id="addRow">${t('add_item')}</button></div>
        <div class="sumrow"><span>${t('items_total')}</span><b id="sGross">${fmt(0)}</b></div>
        <div class="grid2"><label>${t('discount')}<input name="discount" inputmode="decimal" placeholder="0" autocomplete="off"></label><label>${t('method')}${methodSelect()}</label></div>
        <div class="sumrow" id="roundRow" style="display:none"><span>${t('round_off')}</span><b id="sRound">${fmt(0)}</b></div>
        <div class="sumrow"><span><b>${t('total')}</b></span><b id="sTotal">${fmt(0)}</b></div>
        <label>${t('paid_now')}<input name="paid" inputmode="decimal"></label>
        <div class="paidbtns"><button type="button" id="pFull">${t('full')}</button><button type="button" id="pNone">${t('none')}</button></div>
        <div class="sumrow"><span id="sDueL">${t('added_to_due')}</span><b id="sDue" class="plus">${fmt(0)}</b></div>
        <div id="sExtra" class="extra-note hidden"></div>
        <div id="creditWarn" style="color:var(--warn);font-size:13.5px"></div>
        <label>${t('note')}<input name="note" autocomplete="off"></label>
        <label class="check"><input type="checkbox" name="print" ${S.app.local.printer.autoPrint ? 'checked' : ''}> ${t('print_receipt')}</label>
        <div class="err"></div><div class="dlg-foot"><button type="button" data-close>${t('cancel')}</button><div><button type="button" class="ghost" id="holdBill">${t('hold')}</button><button class="primary" type="submit">${t('save')}</button></div></div>`,
      onOpen(f) {
        let paidTouched = false;
        $('#holdBill').onclick = () => {
          const its = $$('#rows .it', f).map((r) => ({ name: r.querySelector('.nm').value.trim(), qty: M.toQty(r.querySelector('.qt').value), price: M.toPaisa(r.querySelector('.pr').value), productId: r.dataset.pid || undefined })).filter((i) => i.name && !Number.isNaN(i.qty) && !Number.isNaN(i.price));
          if (!its.length) { toast(t('need_item'), 'bad'); return; }
          const held = heldBills();
          held.unshift({ id: 'h' + Date.now(), customer: { id: c.id, name: c.name, phone: c.phone, credit_limit: c.credit_limit }, items: its, discount: M.toPaisa(f.discount.value) || 0, paid: M.toPaisa(f.paid.value) || 0, method: f.method.value, note: f.note.value, at: Date.now() });
          setHeld(held);
          closeDialog();
          toast(t('bill_held'));
        };
        const items = () => $$('#rows .it', f).map((r) => ({ name: r.querySelector('.nm').value.trim(), qty: M.toQty(r.querySelector('.qt').value), price: M.toPaisa(r.querySelector('.pr').value), el: r }));
        const setUnit = (r) => { const p = catOf(r.querySelector('.nm').value); r.querySelector('.un').textContent = p && p.unit ? p.unit : ''; if (p) r.dataset.pid = p.id; };
        const recalc = () => {
          let gross = 0;
          for (const it of items()) {
            const ok = it.name && !Number.isNaN(it.qty) && !Number.isNaN(it.price);
            const lt = ok ? M.lineTotal(it.qty, it.price) : 0;
            it.el.querySelector('.lt').textContent = ok ? fmt(lt, false) : '—';
            gross += lt;
          }
          const disc = Math.min(gross, M.toPaisa(f.discount.value) || 0);
          const net = Math.max(0, gross - disc);
          const total = roundNet(net);
          $('#roundRow').style.display = total !== net ? '' : 'none';
          $('#sRound').textContent = (total - net > 0 ? '+' : '') + fmt(total - net, false);
          if (!paidTouched) f.paid.value = total ? M.toInputString(total) : '';
          const paid = M.toPaisa(f.paid.value) || 0;
          $('#sGross').textContent = fmt(gross);
          $('#sTotal').textContent = fmt(total);
          $('#sDue').textContent = fmt(Math.max(0, total - paid));
          // more than the bill: clears an old due first; the rest is change to give later
          const extra = total > 0 && paid > total && can('payment.create') ? paid - total : 0;
          const old = Math.max(0, ((S.detail && S.detail.customer && S.detail.customer.id === c.id) ? S.detail.due : (S.byId.get(c.id) || {}).due) || 0), toOld = Math.min(extra, old), owe = extra - toOld;
          $('#sExtra').classList.toggle('hidden', !extra);
          if (extra) $('#sExtra').innerHTML = (toOld ? `<div>${t('extra_to_old_due', { amount: amt(toOld) })}</div>` : '') + (owe > 0 ? `<div class="owe">${t('extra_change_later', { amount: amt(owe) })}</div>` : '');
          const limit = c.credit_limit || 0;
          const curDue = (S.detail && S.detail.customer && S.detail.customer.id === c.id) ? S.detail.due : 0;
          const projected = curDue + Math.max(0, total - paid);
          $('#creditWarn').textContent = limit > 0 && projected > limit ? t('credit_warn', { due: fmt(projected), limit: fmt(limit) }) : '';
        };
        const wire = (r) => {
          const nm = r.querySelector('.nm'), pr = r.querySelector('.pr');
          nm.addEventListener('change', () => { const p = priceOf(nm.value); if (p != null && !pr.value) pr.value = M.toInputString(p); setUnit(r); recalc(); });
          pr.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); $('#addRow').click(); } });
          r.querySelector('.rm').onclick = () => { if ($$('#rows .it', f).length > 1) r.remove(); else { nm.value = ''; pr.value = ''; r.dataset.pid = ''; setUnit(r); } recalc(); };
        };
        $$('#rows .it', f).forEach(wire);
        // add a catalogue product as a line (or bump its qty if already on the bill)
        const addProduct = (p) => {
          const existing = $$('#rows .it', f).find((r) => r.dataset.pid === p.id && r.querySelector('.nm').value.trim().toLowerCase() === p.name.toLowerCase());
          if (existing) { const q = existing.querySelector('.qt'); q.value = String((M.toQty(q.value) || 0) + 1); }
          else {
            let r = $$('#rows .it', f).find((x) => !x.querySelector('.nm').value.trim());
            if (!r) { $('#rows').insertAdjacentHTML('beforeend', row()); r = $('#rows').lastElementChild; wire(r); }
            r.dataset.pid = p.id; r.querySelector('.nm').value = p.name; r.querySelector('.qt').value = '1';
            r.querySelector('.pr').value = p.price != null ? M.toInputString(p.price) : ''; setUnit(r);
          }
          recalc();
        };
        // quick-sell grid
        const grid = $('#qsGrid'), scan = $('#scan');
        const drawGrid = (q = '') => {
          const list = q ? searchProducts(q, 60) : (S.catalog || []).filter((p) => p.active !== 0);
          grid.innerHTML = list.length ? list.slice(0, 60).map((p) => `<button type="button" class="qsp${p.pv ? ' has-img' : ''}" data-id="${esc(p.id)}">${prodImg(p, 'qs')}${esc(p.name)}<small>${p.price != null ? fmt(p.price, false) : ''}${p.unit ? ' /' + esc(p.unit) : ''}</small></button>`).join('')
            : `<div class="muted" style="padding:8px">${t(q ? 'sug_none' : 'no_products_yet')}</div>`;
          loadProdPhotos(grid);
          grid.querySelectorAll('.qsp').forEach((b) => (b.onclick = () => { const p = (S.catalog || []).find((x) => x.id === b.dataset.id); if (p) { addProduct(p); scan.value = ''; drawGrid(); scan.focus(); } }));
        };
        // matching products as you type, with pictures: under the search box, and under the item being typed
        const sug = $('#scanSug');
        const rowSug = document.createElement('div'); rowSug.className = 'psug hidden';
        let sugFor = null; // the item row the lower list belongs to
        const hideSug = (el) => { el.classList.add('hidden'); el.innerHTML = ''; };
        const fillRow = (r, p) => {
          r.dataset.pid = p.id; r.querySelector('.nm').value = p.name;
          if (!M.toQty(r.querySelector('.qt').value)) r.querySelector('.qt').value = '1';
          r.querySelector('.pr').value = p.price != null ? M.toInputString(p.price) : ''; setUnit(r); recalc();
        };
        const drawSug = (el, q, withNew) => {
          const list = searchProducts(q);
          if (!normTxt(q)) { hideSug(el); return list; }
          el.innerHTML = list.map((p) => sugRow(p, q)).join('')
            + (!list.length ? `<div class="psug-none">${t('sug_none')}</div>` : '')
            + (withNew && !list.some((p) => normTxt(p.name) === normTxt(q)) ? `<button type="button" class="psug-row psug-new" data-new="1">＋ ${t('sug_add_as_item', { name: esc(q.trim()) })}</button>` : '');
          el.classList.remove('hidden');
          loadProdPhotos(el);
          return list;
        };
        // (a tap must not take the keyboard away from the box before it counts)
        for (const el of [sug, rowSug]) el.addEventListener('pointerdown', (e) => { if (e.target.closest('.psug-row')) e.preventDefault(); });
        sug.addEventListener('click', (e) => {
          const b = e.target.closest('.psug-row'); if (!b) return;
          if (b.dataset.new) {
            let r = $$('#rows .it', f).find((x) => !x.querySelector('.nm').value.trim());
            if (!r) { $('#rows').insertAdjacentHTML('beforeend', row()); r = $('#rows').lastElementChild; wire(r); }
            r.dataset.pid = ''; r.querySelector('.nm').value = scan.value.trim(); setUnit(r); recalc();
            scan.value = ''; hideSug(sug); r.querySelector('.pr').focus();
            return;
          }
          const p = (S.catalog || []).find((x) => x.id === b.dataset.id);
          if (p) { addProduct(p); scan.value = ''; hideSug(sug); scan.focus(); }
        });
        rowSug.addEventListener('click', (e) => {
          const b = e.target.closest('.psug-row'); if (!b || !sugFor) return;
          const p = (S.catalog || []).find((x) => x.id === b.dataset.id);
          if (p) { const r = sugFor; fillRow(r, p); hideSug(rowSug); r.querySelector('.qt').focus(); r.querySelector('.qt').select(); }
        });
        $('#rows').addEventListener('input', (e) => {
          if (!e.target.classList.contains('nm')) return;
          const r = e.target.closest('.it');
          sugFor = r; r.after(rowSug);
          if (drawSug(rowSug, e.target.value, false).length === 0) hideSug(rowSug);
        });
        $('#rows').addEventListener('focusout', (e) => { if (e.target.classList.contains('nm')) setTimeout(() => { if (document.activeElement !== e.target) hideSug(rowSug); }, 200); });
        $('#rows').addEventListener('keydown', (e) => {
          if (e.key !== 'Enter' || !e.target.classList.contains('nm')) return;
          e.preventDefault();
          const r = e.target.closest('.it'), top = searchProducts(e.target.value, 1)[0];
          if (top && !rowSug.classList.contains('hidden')) fillRow(r, top);
          hideSug(rowSug); r.querySelector('.qt').focus(); r.querySelector('.qt').select();
        });
        // "Products" shows the whole catalogue to tap from. Typing always shows the matching products with
        // their pictures under the box (whether or not the catalogue is open); clearing the box brings the
        // catalogue back if it was open.
        let gridOpen = false;
        $('#qsToggle').onclick = () => {
          gridOpen = grid.classList.contains('hidden');
          grid.classList.toggle('hidden', !gridOpen);
          $('#qsToggle').classList.toggle('on', gridOpen);
          if (gridOpen) { scan.value = ''; hideSug(sug); drawGrid(); } else drawSug(sug, scan.value, true);
        };
        scan.addEventListener('input', () => {
          if (scan.value.trim()) { grid.classList.add('hidden'); drawSug(sug, scan.value, true); }
          else { hideSug(sug); if (gridOpen) { grid.classList.remove('hidden'); drawGrid(); } }
        });
        // the product list may have changed since it was last read (another phone, a restore): read it again
        fl.call('svc.listProducts').then((list) => { S.catalog = list; if (scan.isConnected && scan.value.trim() && grid.classList.contains('hidden')) drawSug(sug, scan.value, true); }).catch(() => {});
        scan.addEventListener('focus', () => { if (grid.classList.contains('hidden') && scan.value.trim()) drawSug(sug, scan.value, true); });
        // a code from a handheld scanner (types it + Enter) or from the phone camera
        const bare = (x) => String(x || '').replace(/^0+/, '');
        const lookupCode = async (v) => {
          let p = (S.catalog || []).find((x) => x.barcode && (x.barcode === v || (bare(v) && bare(x.barcode) === bare(v))))
            || (S.catalog || []).find((x) => x.name.toLowerCase() === v.toLowerCase());
          if (!p) { try { p = await call('svc.findByBarcode', { code: v }, { quiet: true }); } catch (err) {} }
          if (p) { addProduct(p); scan.value = ''; hideNew(); if (!grid.classList.contains('hidden')) drawGrid(); scan.focus(); return; }
          // an unknown barcode: add the product right here (name + price once; next time it is found)
          const looksLikeCode = /^[0-9A-Za-z-]{4,}$/.test(v) && /\d/.test(v);
          if (can('product.manage') && looksLikeCode) showNew(v);
          else { scan.value = v; toast(t(can('product.manage') ? 'no_match_scan' : 'no_match_scan_staff')); scan.focus(); }
        };
        // the small "new product" form: only on the page while it is needed
        const showNew = (code) => {
          hideNew();
          grid.insertAdjacentHTML('afterend', `<div id="qsNew" class="qsnew" data-code="${esc(code)}">
            <div class="qsnew-h"><b>${t('new_code_title')}</b><span class="mono">${esc(code)}</span></div>
            <div class="grid2"><label>${t('product_name')}<input id="qsNewName" autocomplete="off"></label><label>${t('price')}<input id="qsNewPrice" inputmode="decimal" placeholder="0"></label></div>
            <div class="err" id="qsNewErr"></div>
            <div class="row-btns"><button type="button" class="ghost" id="qsNewNo">${t('not_now')}</button><button type="button" class="qs-save" id="qsNewSave">${t('save_and_add')}</button></div>
          </div>`);
          scan.value = '';
          $('#qsNewSave').onclick = saveNew;
          $('#qsNewNo').onclick = () => { hideNew(); scan.focus(); };
          for (const id of ['#qsNewName', '#qsNewPrice']) $(id).addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); if (id === '#qsNewName') $('#qsNewPrice').focus(); else saveNew(); } });
          $('#qsNewName').focus();
          $('#qsNew').scrollIntoView({ block: 'nearest' });
        };
        const hideNew = () => { const box = $('#qsNew'); if (box) box.remove(); };
        const saveNew = async () => {
          const box = $('#qsNew'), name = $('#qsNewName').value.trim(), pv = $('#qsNewPrice').value.trim();
          if (!name) { $('#qsNewErr').textContent = t('name_required'); $('#qsNewName').focus(); return; }
          const price = pv ? M.toPaisa(pv) : 0;
          if (Number.isNaN(price)) { $('#qsNewErr').textContent = t('bad_number'); $('#qsNewPrice').focus(); return; }
          try {
            await call('svc.saveProduct', { name, price, barcode: box.dataset.code });
            S.catalog = await fl.call('svc.listProducts');
            const p = S.catalog.find((x) => x.barcode === box.dataset.code);
            if (p) addProduct(p);
            hideNew(); toast(t('product_saved_added', { name })); scan.focus();
          } catch (e) { $('#qsNewErr').textContent = e.message || String(e); }
        };

        scan.addEventListener('keydown', (e) => {
          if (e.key !== 'Enter') return;
          e.preventDefault();
          const v = scan.value.trim(); if (!v) return;
          // a barcode or a full name: as before. Otherwise Enter takes the first product in the list.
          const exact = (S.catalog || []).some((x) => (x.barcode && (x.barcode === v || (bare(v) && bare(x.barcode) === bare(v)))) || x.name.toLowerCase() === v.toLowerCase());
          const top = exact || /^\d{6,}$/.test(v) ? null : searchProducts(v, 1)[0];
          if (top) { addProduct(top); scan.value = ''; hideSug(sug); if (!grid.classList.contains('hidden')) drawGrid(); return; }
          hideSug(sug); lookupCode(v);
        });
        const sc = $('#scanCam');
        if (sc) sc.onclick = async () => { const code = await camScan(); if (code) lookupCode(code); };
        f.addEventListener('input', (e) => { if (e.target.name === 'paid') paidTouched = true; if (e.target.classList && e.target.classList.contains('nm')) setUnit(e.target.closest('.it')); recalc(); });
        $('#addRow').onclick = () => { $('#rows').insertAdjacentHTML('beforeend', row()); const r = $('#rows').lastElementChild; wire(r); r.querySelector('.nm').focus(); };
        $('#pFull').onclick = () => { paidTouched = false; recalc(); };
        $('#pNone').onclick = () => { paidTouched = true; f.paid.value = '0'; recalc(); };
        if (preset) {
          if (preset.discount) f.discount.value = M.toInputString(preset.discount);
          if (preset.method) f.method.value = preset.method;
          if (preset.note) f.note.value = preset.note;
          if (preset.paid != null) { paidTouched = true; f.paid.value = M.toInputString(preset.paid); }
        }
        $$('#rows .it', f).forEach(setUnit);
        recalc();
        const firstEmpty = $$('#rows .nm', f).find((x) => !x.value) || $$('#rows .qt', f)[0];
        setTimeout(() => { if (!f.contains(document.activeElement)) firstEmpty.focus(); }, 40); // never steal focus from a field the user already started typing in
      },
      async onSubmit(f) {
        const its = $$('#rows .it', f).map((r) => ({ name: r.querySelector('.nm').value.trim(), qty: M.toQty(r.querySelector('.qt').value), price: M.toPaisa(r.querySelector('.pr').value), productId: r.dataset.pid || undefined })).filter((i) => i.name);
        if (!its.length) fail(t('need_item'));
        if (its.some((i) => Number.isNaN(i.qty) || Number.isNaN(i.price) || i.price < 0)) fail(t('bad_number'));
        const gross = M.sumItems(its);
        const discount = f.discount.value.trim() === '' ? 0 : M.toPaisa(f.discount.value);
        if (Number.isNaN(discount) || discount < 0) fail(t('bad_number'));
        const total = roundNet(Math.max(0, gross - Math.min(gross, discount)));
        const paid = f.paid.value.trim() === '' ? 0 : M.toPaisa(f.paid.value);
        if (Number.isNaN(paid) || paid < 0 || (paid > total && !can('payment.create'))) fail(t('bad_number'));
        const r = await call('svc.createSale', { customerId: c.id, items: its, paid, discount, note: f.note.value, method: f.method.value }, { quiet: true });
        toast(r.changeOwed > 0 ? t('sale_saved_change', { amount: fmt(r.changeOwed) }) : r.due > 0 ? t('sale_saved_due', { due: fmt(r.due) }) : t('sale_saved'));
        if (f.print.checked) printEntry(r.id);
      },
    });
  }

  function paymentDialog(c, due) {
    openDialog({
      html: `<h2>${t('pay_title', { name: esc(c.name) })}</h2>
        <div class="sumrow"><span>${t('current_due')}</span><b class="${due > 0 ? 'plus' : 'minus'}">${fmt(due)}</b></div>
        <div class="grid2"><label>${t('amount')}<input name="amount" inputmode="decimal" value="${due > 0 ? esc(M.toInputString(due)) : ''}" autofocus></label><label>${t('method')}${methodSelect()}</label></div>
        <label>${t('note')}<input name="note" autocomplete="off"></label>
        <label class="check"><input type="checkbox" name="print" ${S.app.local.printer.autoPrint ? 'checked' : ''}> ${t('print_receipt')}</label>${foot()}`,
      async onSubmit(f) {
        const amt = M.toPaisa(f.amount.value);
        if (!(amt > 0)) fail(t('amount_needed'));
        const r = await call('svc.createPayment', { customerId: c.id, amount: amt, note: f.note.value, method: f.method.value }, { quiet: true });
        toast(t('payment_saved', { amt: fmt(amt) }));
        if (f.print.checked) printEntry(r.id);
      },
    });
  }

  function adjustDialog(c) {
    openDialog({
      html: `<h2>${t('adj_title', { name: esc(c.name) })}</h2>
        <label>${t('adj_amount')}<input name="amount" inputmode="decimal" placeholder="+500 / -200"></label>
        <label>${t('reason')} *<input name="note" autocomplete="off"></label>${foot()}`,
      async onSubmit(f) {
        const raw = f.amount.value.replace('+', '').replace('−', '-');
        const amt = M.toPaisa(raw);
        if (!amt || Number.isNaN(amt)) fail(t('amount_needed'));
        if (!f.note.value.trim()) fail(t('reason_needed'));
        await call('svc.adjustDue', { customerId: c.id, amount: amt, note: f.note.value }, { quiet: true });
        toast(t('saved'));
      },
    });
  }

  function returnDialog(c, due) {
    openDialog({
      html: `<h2>${t('return_title', { name: esc(c.name) })}</h2>
        <div class="sumrow"><span>${t('current_due')}</span><b class="${due > 0 ? 'plus' : 'minus'}">${fmt(due)}</b></div>
        <div class="grid2"><label>${t('return_amount')}<input name="amount" inputmode="decimal" autofocus></label>
        <label>${t('return_cash')}<input name="refunded" inputmode="decimal" placeholder="0"></label></div>
        <small class="muted">${t('return_hint')}</small>
        <label>${t('note')}<input name="note" autocomplete="off"></label>${foot(t('save'))}`,
      async onSubmit(f) {
        const amount = M.toPaisa(f.amount.value);
        if (!(amount > 0)) fail(t('amount_needed'));
        const refunded = f.refunded.value.trim() === '' ? 0 : M.toPaisa(f.refunded.value);
        if (Number.isNaN(refunded) || refunded < 0 || refunded > amount) fail(t('bad_number'));
        await call('svc.createReturn', { customerId: c.id, amount, refunded, note: f.note.value }, { quiet: true });
        toast(t('saved'));
      },
    });
  }
  async function editSale(entryId) {
    let data;
    try { data = await fl.call('svc.getEntry', { id: entryId }); } catch (e) { toast(e.message, 'bad'); return; }
    const e = data.entry;
    if (!confirm(t('edit_sale_confirm'))) return;
    const cust = S.detail && S.detail.customer;
    if (!cust) return;
    await call('svc.voidEntry', { entryId, reason: t('edit_sale') }, { quiet: true });
    const prefill = (e.items || []).map((i) => ({ name: i.name, qty: i.qty, price: i.price }));
    saleDialog(cust, prefill, { discount: e.discount || 0, paid: e.paid || 0, method: e.method, note: e.note });
  }

  function expenseDialog() {
    openDialog({
      html: `<h2>${t('expense_title')}</h2>
        <div class="grid2"><label>${t('exp_amount')}<input name="amount" inputmode="decimal" autofocus></label>
        <label>${t('exp_category')}<input name="category" list="expCats" autocomplete="off" placeholder="${t('exp_cat_ph')}"></label></div>
        <datalist id="expCats">${['Transport', 'Rent', 'Electricity', 'Tea/Snacks', 'Salary', 'Supplies', 'Other'].map((x) => `<option value="${x}">`).join('')}</datalist>
        <label>${t('exp_note')}<input name="note" autocomplete="off"></label>${foot(t('save'))}`,
      async onSubmit(f) {
        const amount = M.toPaisa(f.amount.value);
        if (!(amount > 0)) fail(t('amount_needed'));
        await call('svc.addExpense', { amount, category: f.category.value, note: f.note.value }, { quiet: true });
        toast(t('expense_added'));
        renderReports();
      },
    });
  }

  function voidDialog(entryId) {
    openDialog({
      html: `<h2>${t('void_title')}</h2><p class="muted">${t('void_hint')}</p><label>${t('reason')} *<input name="reason" autocomplete="off"></label>${foot(t('cancel_entry'))}`,
      async onSubmit(f) {
        if (!f.reason.value.trim()) fail(t('reason_needed'));
        await call('svc.voidEntry', { entryId, reason: f.reason.value }, { quiet: true });
        toast(t('saved'));
      },
    });
  }

  function editDialog(c) {
    openDialog({
      html: `<h2>${t('edit_title')}</h2>
        <div class="grid2"><label>${t('name')} *<input name="name" value="${esc(c.name)}"></label><label>${t('phone')}<input name="phone" value="${esc(c.phone || '')}"></label></div>
        <label>${t('notes')}<input name="notes" value="${esc(c.notes || '')}"></label>
        <div class="grid2"><label>${t('credit_limit')}<input name="credit" inputmode="decimal" value="${c.credit_limit ? esc(M.toInputString(c.credit_limit)) : ''}" placeholder="0"></label>
        <label>${t('tags_label')}<input name="tags" value="${esc(c.tags || '')}" placeholder="${t('tags_ph')}" autocomplete="off"></label></div>
        <label class="check"><input type="checkbox" name="optout" ${c.sms_opt_out ? 'checked' : ''}> ${t('sms_opt_out')}</label>${foot()}`,
      async onSubmit(f) {
        if (!f.name.value.trim()) fail(t('name_needed'));
        await call('svc.updateCustomer', { id: c.id, name: f.name.value, phone: f.phone.value, notes: f.notes.value, smsOptOut: f.optout.checked, creditLimit: f.credit.value.trim() ? M.toPaisa(f.credit.value) : 0, tags: f.tags.value }, { quiet: true });
        toast(t('saved'));
      },
    });
  }

  const waLink = (phone, text) => { const n = FLPhone.normalizeBD(phone); return n ? `https://wa.me/${n}?text=${encodeURIComponent(text)}` : ''; };
  const smsLink = (phone, text) => { const n = FLPhone.normalizeBD(phone); return n ? `sms:+${n}?body=${encodeURIComponent(text)}` : ''; };
  // ---------- anonymous, de-identified usage stats (opt-out) ----------
  // Counts and trends only — never a customer name, phone, face, or per-customer row. Nothing is sent
  // unless this build carries an endpoint (window.FL_STATS). What the developer sees improves the app.
  const statsCfg = () => (window.FL_STATS && window.FL_STATS.url ? window.FL_STATS : null);
  function pushError(msg) {
    try {
      const scrub = String(msg || '').replace(/\+?\d[\d\s().-]{5,}\d/g, '####').replace(/\s+/g, ' ').slice(0, 200);
      const a = JSON.parse(localStorage.getItem('fl.errlog') || '[]');
      a.push({ at: Date.now(), m: scrub });
      localStorage.setItem('fl.errlog', JSON.stringify(a.slice(-20)));
    } catch (e) {}
  }
  window.addEventListener('error', (e) => pushError(e && e.message));
  window.addEventListener('unhandledrejection', (e) => pushError(e && e.reason && (e.reason.message || e.reason)));
  // one-time, plain-language notice before anything is ever sent
  function statsNotice() {
    if (!statsCfg() || localStorage.getItem('fl.statsNoticed') || S.app.local.statsOff) return;
    localStorage.setItem('fl.statsNoticed', '1');
    openDialog({
      html: `<h2>${t('stats_notice_title')}</h2><p>${t('stats_notice_body')}</p>
        <div class="dlg-foot"><button type="button" id="statsOff">${t('stats_turn_off')}</button><button type="button" class="primary" data-close>${t('ok')}</button></div>`,
      onOpen(f) { $('#statsOff', f).onclick = async () => { await saveLocal({ statsOff: true }); closeDialog(); toast(t('stats_off_done')); }; },
    });
  }
  async function maybeSendStats() {
    const cfg = statsCfg();
    if (!cfg || !OFFLINE) return;
    if (!localStorage.getItem('fl.statsNoticed')) { statsNotice(); return; } // tell them first, send from next time
    if (S.app.local.statsOff) return;
    const now = Date.now();
    if (now - (+(localStorage.getItem('fl.statsSent') || 0)) < 20 * 3600000) return;
    let s; try { s = await fl.call('svc.usageStats'); } catch (e) { return; }
    let errs = []; try { errs = JSON.parse(localStorage.getItem('fl.errlog') || '[]'); } catch (e) {}
    const payload = { t: 'faceledger-stats', v: 1, token: cfg.token || '', sentAt: now,
      version: window.FL_VERSION || '', build: myBuild(), platform: 'android',
      sdk: (S.bgStatus && S.bgStatus.sdk) || 0, lang: (S.app.local || {}).lang || '',
      cameras: ((S.app.local || {}).cameras || []).length, recognition: accuracy(30), errors: errs, ...s };
    try {
      await fetch(cfg.url, { method: 'POST', mode: 'no-cors', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(payload) });
      localStorage.setItem('fl.statsSent', String(now));
      localStorage.setItem('fl.errlog', '[]');
    } catch (e) {}
  }

  // ---------- in-app update (Android): check GitHub, download and install the newer APK ----------
  const UPDATE_REPO = 'IRSUP1/faceledger';
  const myBuild = () => { const m = /b(\d+)/i.exec(String(window.FL_VERSION || '')); return m ? parseInt(m[1], 10) : 0; };
  const fmtSize = (b) => (b >= 1e6 ? (b / 1e6).toFixed(1) + ' MB' : Math.max(1, Math.round(b / 1e3)) + ' KB');
  async function latestRelease() {
    // The newest published shop build. Read from the list (not ".../releases/latest"): other releases live
    // beside the shop app, and whichever of them is flagged "latest" must never hide or replace an update.
    const r = await fetch(`https://api.github.com/repos/${UPDATE_REPO}/releases?per_page=15`, { headers: { Accept: 'application/vnd.github+json' } });
    if (!r.ok) throw new Error('gh_' + r.status);
    const j = await r.json();
    let best = null;
    for (const x of (Array.isArray(j) ? j : [j])) {
      if (!x || x.draft || x.prerelease) continue;
      const m = /^build-0*(\d+)$/i.exec(x.tag_name || '');
      const apk = (x.assets || []).find((a) => /^FaceLedger-b\d+.*\.apk$/i.test(a.name || '') && !/keygen/i.test(a.name || '')); // never the seller's Key Generator
      if (!m || !apk) continue;
      const build = parseInt(m[1], 10);
      if (!best || build > best.build) best = { build, name: x.name || x.tag_name || '', notes: x.body || '', url: apk.browser_download_url, size: apk.size || 0 };
    }
    return best || { build: 0, name: '', notes: '', url: '', size: 0 };
  }
  /**
   * Looks for a newer version: quietly at every start and every hour, or when the owner asks.
   * A newer one is offered in a box once (per version, per run of the app); after "Later" it stays as
   * a line at the top with an Update button, so nobody is asked again every hour.
   */
  async function maybeCheckUpdate(manual, hourly) {
    if (!NATIVE) { if (manual) toast(t('update_only_android')); return; }
    const now = Date.now();
    // (a start within 5 minutes of the last check is not worth another request)
    if (!manual && !hourly && now - (+(localStorage.getItem('fl.updateCheck') || 0)) < 5 * 60000) return;
    let info, rel;
    try { info = await fl.call('update.info'); rel = await latestRelease(); }
    catch (e) { if (manual) toast(t('update_check_failed')); return; }
    localStorage.setItem('fl.updateCheck', String(now));
    const cur = (info && info.build) || myBuild();
    if (!rel.url || !rel.build || rel.build <= cur) { S.newUpdate = null; renderBanners(); if (manual) toast(t('update_none', { v: window.FL_VERSION || '' })); return; }
    S.newUpdate = { rel, info, cur };
    renderBanners();
    const busy = ($('#dlg') && $('#dlg').open) || S.app.locked;
    if (manual && busy) { toast(t('update_busy')); return; }
    if (manual || (!busy && S.updateAsked !== rel.build)) { S.updateAsked = rel.build; updateDialog(rel, info, cur); }
  }
  function updateDialog(rel, info, cur) {
    let onEvt = null;
    openDialog({
      html: `<h2>${t('update_title')}</h2>
        <div class="muted" style="margin:-4px 0 8px">${t('update_ready_line')}${rel.size ? ' · ' + fmtSize(rel.size) : ''}</div>
        <div id="upProg" class="hidden"><div class="upbar"><div id="upFill"></div></div><div id="upMsg" class="muted"></div></div>
        <div class="err"></div>
        <div class="dlg-foot"><button type="button" data-close>${t('later')}</button><button type="button" class="primary" id="upGo">${t('update_now')}</button></div>`,
      onClose() { if (onEvt) window.removeEventListener('fl-update', onEvt); },
      onOpen(f) {
        const prog = $('#upProg', f), fill = $('#upFill', f), msg = $('#upMsg', f), go = $('#upGo', f), err = $('.err', f);
        onEvt = (e) => {
          const d = e.detail || {};
          prog.classList.remove('hidden');
          if (d.state === 'downloading') { fill.style.width = (d.pct || 0) + '%'; msg.textContent = t('update_downloading', { pct: d.pct || 0 }); }
          else if (d.state === 'installing') { fill.style.width = '100%'; msg.textContent = t('update_installing'); }
          else if (d.state === 'confirm') { msg.textContent = t('update_confirm'); }
          else if (d.state === 'done') { msg.textContent = t('update_done'); }
          else if (d.state === 'cancelled') { prog.classList.add('hidden'); go.disabled = false; go.textContent = t('update_now'); }
          else if (d.state === 'failed') { prog.classList.add('hidden'); go.disabled = false; go.textContent = t('update_retry'); err.textContent = t('update_failed'); }
        };
        window.addEventListener('fl-update', onEvt);
        go.onclick = async () => {
          err.textContent = '';
          if (!info.canInstall) {
            try { await fl.call('update.allow'); } catch (e) {}
            err.textContent = t('update_allow_then_retry');
            info = await fl.call('update.info').catch(() => info);
            return;
          }
          go.disabled = true;
          try { await fl.call('update.install', { url: rel.url }); }
          catch (e) {
            const m = String(e.message || e);
            go.disabled = false;
            if (m.includes('need_permission')) { err.textContent = t('update_allow_then_retry'); info.canInstall = false; }
            else { err.textContent = t('update_failed'); go.textContent = t('update_retry'); }
          }
        };
      },
    });
  }

  // ---------- change the shop owes (the customer paid more than the bill) ----------
  function changeBackDialog(c, owed) {
    openDialog({
      html: `<h2>${t('change_title', { name: esc(c.name) })}</h2>
        <div class="sumrow"><span>${t('shop_owes')}</span><b class="minus">${fmt(owed)}</b></div>
        <label>${t('change_giving_now')}<input name="amount" inputmode="decimal" value="${esc(M.toInputString(owed))}"></label>
        <p class="muted">${t('change_help')}</p><div class="err"></div>
        <div class="dlg-foot"><button type="button" data-close>${t('cancel')}</button><button class="primary">${t('change_given')}</button></div>`,
      async onSubmit(f) {
        const amt = M.toPaisa(f.amount.value);
        if (!(amt > 0) || amt > owed) throw new Error(t('change_bad_amount', { amount: fmt(owed) }));
        const r = await call('svc.giveChange', { customerId: c.id, amount: amt });
        toast(r.left > 0 ? t('change_left', { amount: fmt(r.left) }) : t('change_done'));
        showCustomer(c.id, false, false); reloadCustomers();
      },
    });
  }

  // ---------- promise to pay ----------
  function promiseDialog(c, d) {
    const p = d.promise;
    const in3 = toDateInput(Date.now() + 3 * 86400000);
    openDialog({
      html: `<h2>${t('promise_title', { name: esc(c.name) })}</h2><p class="muted">${t('promise_help')}</p>
        <div class="grid2"><label>${t('promise_by')}<input type="date" name="at" required value="${p ? toDateInput(p.at) : in3}" min="${toDateInput(Date.now())}"></label>
        <label>${t('promise_amount')}<input name="amount" inputmode="decimal" value="${esc(M.toInputString(p ? p.amount || d.due : d.due))}"></label></div>
        <div class="chips">${[[1, 'promise_tomorrow'], [3, 'promise_3d'], [7, 'promise_week']].map(([n, k]) => `<button type="button" data-days="${n}">${t(k)}</button>`).join('')}</div>
        <label>${t('note')}<input name="note" maxlength="200" value="${esc(p ? p.note : '')}" placeholder="${t('promise_note_ph')}"></label>
        <div class="err"></div>
        <div class="dlg-foot"><button type="button" data-close>${t('cancel')}</button><button class="primary">${t('save')}</button></div>`,
      onOpen(f) { $$('[data-days]', f).forEach((b) => (b.onclick = () => { f.at.value = toDateInput(Date.now() + +b.dataset.days * 86400000); })); },
      async onSubmit(f) {
        const at = new Date(f.at.value + 'T12:00:00').getTime();
        if (!Number.isFinite(at)) throw new Error(t('promise_pick_date'));
        await call('svc.setPromise', { id: c.id, at, amount: M.toPaisa(f.amount.value || '0') || 0, note: f.note.value });
        toast(t('saved'));
        showCustomer(c.id, false, false); reloadCustomers();
      },
    });
  }

  // ---------- "not this person": the camera put the wrong name on someone ----------
  function notThisPersonDialog(c) {
    const info = vision && vision.forCorrection ? vision.forCorrection(c.id) : {};
    const lv = S.lastVisit.get(c.id);
    const visitId = lv && Date.now() - lv.at < 15 * 60000 ? lv.visitId : null;
    const list = (q) => S.customers.filter((x) => x.id !== c.id && (!q || (x.name + ' ' + (x.phone || '')).toLowerCase().includes(q))).slice(0, 30)
      .map((x) => `<button type="button" class="pick-row" data-right="${esc(x.id)}">${avatar(x)}<span><b>${esc(x.name)}</b><br><small class="muted">${esc(x.phone || '')}</small></span></button>`).join('') || `<div class="empty">${t('no_matches')}</div>`;
    const done = async (rightId) => {
      try {
        const r = await call('svc.correctRecognition', { wrongId: c.id, rightId: rightId || null, visitId, learned: info.learned, code: info.code, kind: info.kind });
        if (vision && vision.corrected) vision.corrected(c.id, info.code);
        accCount('corr');
        S.lastVisit.delete(c.id); S.lastVisitCall.delete(c.id);
        closeDialog();
        S.live = false;
        toast(rightId ? (r.taught ? t('corr_taught', { name: (S.byId.get(rightId) || {}).name || '' }) : t('corr_moved')) : t('corr_noted'));
        await reloadCustomers();
        if (rightId) showCustomer(rightId, false, false); else { S.current = null; S.detail = null; renderDetail(); }
      } catch (e) { toast(e.message, 'bad'); }
    };
    openDialog({
      html: `<h2>${t('corr_title', { name: esc(c.name) })}</h2><p class="muted">${t('corr_help')}</p>
        <input type="search" name="q" placeholder="${t('search')}" autocomplete="off">
        <div class="pick-list" id="corrList">${list('')}</div>
        <div class="actions"><button type="button" data-right="">${t('corr_someone_new')}</button><button type="button" data-right="" data-unknown="1">${t('corr_dont_know')}</button></div>
        <div class="dlg-foot"><button type="button" data-close>${t('cancel')}</button></div>`,
      onOpen(f) {
        f.q.oninput = () => { $('#corrList').innerHTML = list(f.q.value.trim().toLowerCase()); };
        f.addEventListener('click', (e) => { const b = e.target.closest('[data-right]'); if (b) done(b.dataset.right); });
      },
    });
  }

  // ---------- the day in one look ----------
  async function daySummaryDialog(back = 0) {
    const d0 = new Date(); d0.setHours(0, 0, 0, 0); d0.setDate(d0.getDate() - back);
    const sum = await call('svc.daySummary', { from: d0.getTime(), to: d0.getTime() + 86400000 });
    const row = (x, extra) => `<tr><td><button type="button" class="linkish" data-sumopen="${esc(x.id)}">${esc(x.name)}</button><br><small class="muted">${extra}</small></td><td class="num plus">${fmt(x.due)}</td>
      <td>${can('sms.send') ? `<button type="button" data-remind1d="${esc(x.id)}" title="${t('due_reminder')}">💬</button>` : ''}</td></tr>`;
    openDialog({
      wide: true,
      html: `<h2>${t(back ? 'summary_yesterday' : 'summary_today')}</h2>
        <div class="cards">${[[sum.passed.length, t('sum_passed')], [fmt(sum.passedDue), t('sum_passed_due')], [sum.came, t('sum_came')], [fmt(sum.received), t('sum_received')]].map(([v, l]) => `<div class="stat"><b>${v}</b><span>${l}</span></div>`).join('')}</div>
        ${sum.missed.length ? `<h4>${t('sum_missed')}</h4><table><tbody>${sum.missed.map((x) => row(x, t('promise_missed_on', { date: fmtDay(x.at) }))).join('')}</tbody></table>` : ''}
        <h4>${t('sum_passed_list')}</h4>${sum.passed.length ? `<table><tbody>${sum.passed.map((x) => row(x, t(x.passes === 1 ? 'passed_today_1' : 'passed_today', { n: x.passes }))).join('')}</tbody></table>` : `<p class="muted">${t('sum_none')}</p>`}
        <div class="dlg-foot"><button type="button" id="sumOther">${t(back ? 'summary_today' : 'summary_yesterday')}</button><button type="button" class="primary" data-close>${t('close')}</button></div>`,
      onOpen(f) {
        $('#sumOther').onclick = () => daySummaryDialog(back ? 0 : 1);
        f.addEventListener('click', (e) => {
          const o = e.target.closest("[data-sumopen]"); if (o) { closeDialog(); setTab("customers"); showCustomer(o.dataset.sumopen, false, false); return; }
          const b = e.target.closest('[data-remind1d]'); if (b) { const c = S.byId.get(b.dataset.remind1d); if (c) smsDialog(c); }
        });
      },
    });
  }
  // at the time the owner chose (default 21:00): a notification with the day's passers-by who owe money
  setInterval(async () => {
    try {
      const rs = S.app && S.app.local && S.app.local.recognition;
      if (!rs || rs.summaryAt === 'off' || !fl.notify) return;
      const [h, m] = String(rs.summaryAt || '21:00').split(':').map(Number);
      const at = new Date(Date.now()); at.setHours(h || 0, m || 0, 0, 0);
      const key = dayKey(Date.now());
      if (Date.now() < at.getTime() || Date.now() - at.getTime() > 3 * 3600000 || localStorage.getItem('fl.summaryDay') === key) return;
      const d0 = new Date(Date.now()); d0.setHours(0, 0, 0, 0);
      const sum = await fl.call('svc.daySummary', { from: d0.getTime(), to: d0.getTime() + 86400000 });
      localStorage.setItem('fl.summaryDay', key);
      if (!sum.passed.length && !sum.missed.length) return;
      const body = amountsHidden() ? t('notif_summary_hidden', { n: sum.passed.length }) : t('notif_summary', { n: sum.passed.length, amount: fmt(sum.passedDue), names: sum.passed.slice(0, 3).map((x) => x.name).join(', ') }) + (sum.missed.length ? ' · ' + t('notif_summary_missed', { n: sum.missed.length }) : '');
      fl.notify({ title: t('summary_today'), body, customerId: '' });
    } catch (e) {}
  }, 60000);

  // one handler for every WhatsApp / SMS reminder link: the phone app opens them through Android
  document.addEventListener('click', (e) => {
    const a = e.target.closest('a[data-remind]');
    if (!a) return;
    const url = a.getAttribute('href') || '';
    if (!url || url === '#') { e.preventDefault(); return; }
    if (NATIVE || OFFLINE) {
      e.preventDefault();
      fl.call('open.url', { url }).catch((er) => { const m = String(er.message || er); if (m.includes('no_app')) toast(t('no_app_for_link')); else try { window.open(url, '_blank', 'noopener'); } catch (x) {} });
    }
    fl.call('svc.logReminder', { id: a.dataset.remind, via: a.dataset.via }).then(() => { const c = S.byId.get(a.dataset.remind); if (c) c.reminded_at = Date.now(); a.classList.add('done'); }).catch(() => {});
  });
  // ---------- due reminders: call or message ----------
  const li = (d, size = 18) => `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const P_PHONE = '<path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z"/>';
  const P_MSG = '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>';
  const P_CAL = '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4"/><path d="M8 2v4"/><path d="M3 10h18"/>';
  const P_MISSED = '<path d="m22 2-6 6"/><path d="m16 2 6 6"/>' + P_PHONE;
  const P_CASH = '<rect x="2" y="6" width="20" height="12" rx="2"/><circle cx="12" cy="12" r="2"/><path d="M6 12h.01"/><path d="M18 12h.01"/>';
  // The official WhatsApp logo is put here by the build when its file is present (offline/assets/whatsapp-logo.svg
  // or .png, taken unchanged from WhatsApp's brand resources). Without the file the button shows the word only.
  const WA_LOGO = '__WA_LOGO_DATA__';
  const waLogo = () => (WA_LOGO && WA_LOGO.indexOf('data:') === 0 ? `<img class="wa-logo" src="${WA_LOGO}" alt="">` : '');
  const telLink = (phone) => { const n = FLPhone.normalizeBD(phone); return n ? `tel:+${n}` : ''; };
  const localNumber = (phone) => { const n = FLPhone.normalizeBD(phone); return n ? '0' + n.slice(3) : ''; };
  const validMobile = (v) => { const n = FLPhone.normalizeBD(v); return n && /^8801[3-9]\d{8}$/.test(n) ? n : ''; };
  const sameDay = (a, b) => { const x = new Date(a), y = new Date(b); return x.getFullYear() === y.getFullYear() && x.getMonth() === y.getMonth() && x.getDate() === y.getDate(); };
  /** The small tags under a customer's name: an open promise, or "called today, no answer". */
  function dueTags(c) {
    if (!c || !(c.due > 0)) return '';
    const out = [];
    if (c.promise_at) out.push(c.promise_at < Date.now() ? `<span class="dtag missed">${t('promise_missed')}</span>` : `<span class="dtag promise">${li(P_CAL, 14)}${t('promised_by', { date: fmtDay(c.promise_at) })}</span>`);
    if (c.no_answer_at && sameDay(c.no_answer_at, Date.now())) out.push(`<span class="dtag noans">${li(P_MISSED, 14)}${t('called_no_answer')}</span>`);
    return out.length ? `<div class="dtags">${out.join('')}</div>` : '';
  }

  const CALL_KEY = 'fl.lastCall', CALL_WINDOW = 30 * 60000;
  const lastCall = () => { try { return JSON.parse(localStorage.getItem(CALL_KEY) || 'null'); } catch (e) { return null; } };
  const setLastCall = (v) => { try { if (v) localStorage.setItem(CALL_KEY, JSON.stringify(v)); else localStorage.removeItem(CALL_KEY); } catch (e) { /* private mode */ } };
  /** Open the phone's dialer with the customer's number typed in. The app never places the call itself. */
  async function callCustomer(c) {
    const url = telLink(c.phone);
    if (!url) return reminderDialogOffline(c);
    setLastCall({ id: c.id, at: Date.now(), left: false });
    try { if (NATIVE || OFFLINE) await fl.call('open.url', { url }); else window.location.href = url; }
    catch (er) { setLastCall(null); toast(String(er.message || er).includes('no_app') ? t('no_app_for_link') : (er.message || String(er)), 'bad'); return; }
    fl.call('svc.logCall', { id: c.id, result: 'dialer' }).catch(() => {});
  }
  // back from the dialer: ask once what happened (the app cannot know whether the call connected)
  function callLeft() { const lc = lastCall(); if (lc && !lc.left) setLastCall({ ...lc, left: true }); }
  function callReturned() {
    const lc = lastCall();
    if (!lc || !lc.left) return;
    if (Date.now() - lc.at > CALL_WINDOW) return setLastCall(null);
    if (document.hidden || !S.app || !S.app.me || S.app.locked || S.screen !== 'main') return; // asked once the app is in front and unlocked
    const c = S.byId.get(lc.id);
    setLastCall(null); // once
    if (c) afterCallSheet(c);
  }
  document.addEventListener('visibilitychange', () => (document.hidden ? callLeft() : setTimeout(callReturned, 350)));
  // how tall the bottom tab bar is, so floating buttons sit just above it
  function navHeight() { const n = $('#nav'); if (n && PHONE) document.documentElement.style.setProperty('--navh', Math.max(0, Math.round(window.innerHeight - n.getBoundingClientRect().top)) + 'px'); }
  window.addEventListener('resize', navHeight);
  // the on-screen keyboard: floating buttons step aside while it is up
  if (window.visualViewport) {
    let tallest = window.visualViewport.height;
    window.visualViewport.addEventListener('resize', () => { const h = window.visualViewport.height; if (h > tallest) tallest = h; document.documentElement.classList.toggle('kb', h < tallest - 140); });
  }
  window.addEventListener('blur', callLeft);
  window.addEventListener('focus', () => setTimeout(callReturned, 350));

  function afterCallSheet(c) {
    closeDialog();
    const old = $('#callSheet'); if (old) old.remove();
    const wrap = document.createElement('div');
    wrap.id = 'callSheet'; wrap.className = 'sheet-back';
    document.body.appendChild(wrap);
    const close = () => wrap.remove();
    wrap.addEventListener('click', (e) => { if (e.target === wrap) close(); }); // a tap outside: nothing is saved
    const opt = (key, cls, icon, title, sub) => `<button type="button" class="call-opt" data-o="${key}"><span class="co-ic ${cls}">${li(icon, 20)}</span><span class="co-tx"><b>${title}</b><small>${sub}</small></span></button>`;
    let amtText = M.toInputString(c.due);
    const step1 = () => {
      wrap.innerHTML = `<div class="sheet"><h2>${t('called_title', { name: esc(c.name) })}</h2><p class="muted">${t('called_sub')}</p>
        ${opt('promised', 'amber', P_CAL, t('call_promised'), t('call_promised_sub'))}
        ${opt('no_answer', 'red', P_MISSED, t('call_no_answer'), t('call_no_answer_sub'))}
        ${opt('paying', 'green', P_CASH, t('call_paying'), t('call_paying_sub'))}
        <button type="button" class="sheet-skip" data-o="skip">${t('skip')}</button></div>`;
      $$('[data-o]', wrap).forEach((b) => (b.onclick = async () => {
        const o = b.dataset.o;
        if (o === 'skip') return close();
        if (o === 'promised') return step2();
        if (o === 'no_answer') {
          try { await fl.call('svc.logCall', { id: c.id, result: 'no_answer' }); c.no_answer_at = Date.now(); toast(t('call_noted')); } catch (e) { toast(e.message, 'bad'); }
          close(); afterCallRefresh(c); return;
        }
        fl.call('svc.logCall', { id: c.id, result: 'paying' }).catch(() => {});
        close(); paymentDialog(c, c.due);
      }));
    };
    const step2 = () => {
      const day = (n) => { const d = new Date(); d.setHours(12, 0, 0, 0); return d.getTime() + n * DAY; };
      let at = day(3), sel = '3';
      const draw = () => {
        const chip = (k, label) => `<button type="button" data-d="${k}" class="${sel === k ? 'on' : ''}">${label}</button>`;
        wrap.innerHTML = `<div class="sheet"><h2>${t('call_when')}</h2>
          <div class="call-chips">${chip('1', t('promise_tomorrow'))}${chip('3', t('promise_3d'))}${chip('7', t('promise_week'))}${chip('pick', t('promise_pick_date'))}</div>
          ${sel === 'pick' ? `<input type="date" id="callDate" value="${toDateInput(at)}" min="${toDateInput(Date.now())}">` : ''}
          <div class="call-date">${fmtDate(at, { weekday: 'long', day: 'numeric', month: 'long' })}</div>
          <label>${t('call_amount')}<input id="callAmt" inputmode="decimal" value="${esc(amtText)}"></label>
          <div class="err" id="callErr"></div>
          <div class="dlg-foot"><button type="button" id="callBack">${t('back_btn')}</button><button type="button" class="primary" id="callSave">${t('call_save')}</button></div></div>`;
        const keep = () => { amtText = $('#callAmt').value; };
        $$('[data-d]', wrap).forEach((b) => (b.onclick = () => { keep(); sel = b.dataset.d; if (sel !== 'pick') at = day(+sel); draw(); }));
        const di = $('#callDate'); if (di) di.onchange = () => { const v = new Date(di.value + 'T12:00:00').getTime(); if (Number.isFinite(v)) { keep(); at = v; draw(); } };
        $('#callBack').onclick = () => { keep(); step1(); };
        $('#callSave').onclick = async () => {
          try {
            // the same promise feature as "Promise" on the customer page
            await fl.call('svc.setPromise', { id: c.id, at, amount: M.toPaisa($('#callAmt').value || '0') || 0, note: '' });
            await fl.call('svc.logCall', { id: c.id, result: 'promised' }).catch(() => {});
            toast(t('saved')); close(); afterCallRefresh(c);
          } catch (e) { $('#callErr').textContent = e.message || String(e); }
        };
      };
      draw();
    };
    step1();
  }
  async function afterCallRefresh(c) {
    await reloadCustomers();
    if (S.tab === 'reports') renderReports();
    if (S.current === c.id) showCustomer(c.id, false, false);
  }

  /** "Remind": call the customer, or send the reminder by SMS / WhatsApp. Fixes a missing number on the spot. */
  async function reminderDialogOffline(c) {
    const lang0 = (S.settings && S.settings.sms.lang) || 'bn';
    let p = null;
    try { p = await fl.call('svc.smsPreview', { customerId: c.id, lang: lang0 }); } catch (e) { p = null; } // staff who may not send reminders can still call
    const has = !!validMobile(c.phone), off = has ? '' : ' off';
    openDialog({
      html: `<h2>${t('remind_title', { name: esc(c.name) })}</h2>
        <div class="rm-due"><span>${t('amount_due')}</span><b>${amt(c.due)}</b></div>
        ${has ? `<div class="rm-num"><span class="muted">${t('phone')}</span><b>${esc(localNumber(c.phone))}</b></div>`
    : `<div class="bio-msg">${t('rm_no_number')}</div>
           <label>${t('rm_add_number')}<input id="rmPhone" inputmode="tel" autocomplete="off" placeholder="01XXXXXXXXX" maxlength="20" value="${esc(c.phone || '')}"></label>
           <div class="err" id="rmErr"></div><button type="button" class="primary rm-save" id="rmSave">${t('rm_save_number')}</button>`}
        <button type="button" class="primary rm-call${off}" id="rmCall" ${has ? '' : 'disabled'}>${li(P_PHONE, 20)}<span>${t('call_big')}</span></button>
        <small class="muted rm-help">${t('call_help')}</small>
        ${p ? `<div class="bio-or"><span>${t('rm_or_message')}</span></div>
        <label>${t('lang')}<select name="lang"><option value="bn">বাংলা</option><option value="en">English</option></select></label>
        <label><textarea name="message" rows="4" maxlength="700">${esc(p.text)}</textarea></label>
        <div class="rm-two"><a class="btnlink${off}" id="smsGo" data-remind="${esc(c.id)}" data-via="sms">${li(P_MSG)}<span>${t('sms_word')}</span></a><a class="btnlink${off}" id="waGo" target="_blank" rel="noopener" data-remind="${esc(c.id)}" data-via="wa">${waLogo()}<span>WhatsApp</span></a></div>
        <small class="muted rm-help">${t('wa_needs_net')}</small>` : ''}
        <button type="button" class="rm-close" data-close>${t('close')}</button>`,
      onOpen(f) {
        if (p) {
          f.lang.value = lang0;
          const upd = () => { const w = has ? waLink(c.phone, f.message.value) : '', m = has ? smsLink(c.phone, f.message.value) : ''; $('#waGo').href = w || '#'; $('#smsGo').href = m || '#'; };
          f.message.oninput = upd; upd();
          f.lang.onchange = async () => { const q = await call('svc.smsPreview', { customerId: c.id, lang: f.lang.value }); f.message.value = q.text; upd(); };
        }
        $('#rmCall').onclick = () => { if (has) callCustomer(c); };
        const sv = $('#rmSave');
        if (sv) {
          const save = async () => {
            const n = validMobile($('#rmPhone').value.trim());
            if (!n) { $('#rmErr').textContent = t('rm_bad_number'); return; }
            try { await fl.call('svc.updateCustomer', { id: c.id, phone: '0' + n.slice(3) }); }
            catch (e) { $('#rmErr').textContent = e.message || String(e); return; }
            c.phone = '0' + n.slice(3);
            reloadCustomers();
            reminderDialogOffline(c); // the same screen, now with the number
          };
          sv.onclick = save;
          $('#rmPhone').onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); save(); } };
        }
      },
    });
  }
  async function smsDialog(c) {
    if (OFFLINE) return reminderDialogOffline(c);
    const lang0 = (S.settings && S.settings.sms.lang) || 'bn';
    const p = await call('svc.smsPreview', { customerId: c.id, lang: lang0 });
    openDialog({
      html: `<h2>${t('sms_title', { name: esc(c.name) })}</h2>
        ${!p.valid ? `<div class="banner bad">${t('sms_no_phone')}</div>` : ''}${p.optOut ? `<div class="banner bad">${t('sms_opted_out')}</div>` : ''}
        <div class="grid2"><label>${t('phone')}<input value="${esc(p.phone || '')}" readonly></label>
        <label>${t('lang')}<select name="lang"><option value="bn">বাংলা</option><option value="en">English</option></select></label></div>
        <label><textarea name="message" rows="4" maxlength="700">${esc(p.text)}</textarea></label>
        <small class="muted" id="smsInfo"></small>${foot(t('sms_send'))}`,
      onOpen(f) {
        f.lang.value = lang0;
        const info = () => { const s = FLPhone.smsParts(f.message.value); $('#smsInfo').textContent = t('sms_parts', { n: s.parts, len: s.length }); };
        f.message.oninput = info; info();
        f.lang.onchange = async () => { const q = await call('svc.smsPreview', { customerId: c.id, lang: f.lang.value }); f.message.value = q.text; info(); };
        if (!p.valid || p.optOut) $('.dlg-foot button.primary', f).disabled = true;
      },
      async onSubmit(f) {
        const r = await call('svc.sendSms', { customerId: c.id, message: f.message.value }, { quiet: true });
        toast(t('sms_queued'));
        if (r.warnRecent) toast(t('sms_recent'));
        fl.call('sync.now').catch(() => {});
      },
    });
  }

  // ---------- printing ----------
  async function printHtml(html, paper) {
    try { await fl.call('print.html', { html, paper }); } catch (e) { toast(e.message, 'bad'); }
  }
  async function printEntry(id) {
    try {
      const data = await fl.call('svc.getEntry', { id });
      const paper = S.app.local.printer.paper || '80mm';
      await printHtml(Receipts.receipt({ data, shop: S.settings.shop, paper, t, fmt, fmtDate, fmtNum, toWords: M.toWords }), paper);
    } catch (e) { toast(e.message, 'bad'); }
  }

  // ---------- reports ----------
  function rangeFor(preset) {
    const d0 = new Date(); d0.setHours(0, 0, 0, 0);
    const today = d0.getTime();
    switch (preset) {
      case 'yesterday': return [today - DAY, today];
      case '7d': return [today - 6 * DAY, today + DAY];
      case 'month': return [new Date(d0.getFullYear(), d0.getMonth(), 1).getTime(), today + DAY];
      case 'last_month': return [new Date(d0.getFullYear(), d0.getMonth() - 1, 1).getTime(), new Date(d0.getFullYear(), d0.getMonth(), 1).getTime()];
      case 'custom': return [S.rep.from, S.rep.to];
      default: return [today, today + DAY];
    }
  }
  const toDateInput = (ts) => { const d = new Date(ts); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  async function renderReports() {
    const el = $('#v-reports');
    if (!S.rep.from) { const [a, b] = rangeFor('today'); S.rep.from = a; S.rep.to = b; }
    const [from, to] = rangeFor(S.rep.preset);
    S.rep.from = from; S.rep.to = to;
    let rep, stock, anal;
    try { rep = await call('svc.report', { from, to }); } catch (e) { return; }
    try { stock = await call('svc.stockReport'); } catch (e) { stock = null; }
    try { anal = hasFeature('analytics') ? await call('svc.analytics', { from, to }) : null; } catch (e) { anal = null; }
    S.rep.data = rep;
    // pictures for the report: products (top items) and the customers named in it
    if (!S.catalog) { try { S.catalog = await fl.call('svc.listProducts'); } catch (e) {} }
    const needPh = [...new Set([...rep.debtors, ...((anal && anal.slow) || []), ...((anal && anal.best) || [])].map((x) => x.id))]
      .filter((id) => { const c = S.byId.get(id), ph = S.photos.get(id); return c && c.has_photo !== 0 && (!ph || ph.v !== c.updated_at); });
    if (needPh.length) { try { const res = await fl.call('svc.photos', { ids: needPh }); for (const [id, v] of Object.entries(res)) S.photos.set(id, v); } catch (e) {} }
    const T = rep.totals;
    const maxItem = Math.max(1, ...rep.items.map((i) => i.amount));
    const presets = ['today', 'yesterday', '7d', 'month', 'last_month', 'custom'];
    const none = `<div class="rep-none">${t('rep_nothing')}</div>`;
    el.innerHTML = `<div class="rep-tools"><div class="rep-periods" role="tablist">${presets.map((p) => `<button data-p="${p}" class="${S.rep.preset === p ? 'on' : ''}">${t('rep_' + p)}</button>`).join('')}</div>
        ${S.rep.preset === 'custom' ? `<div class="rep-custom"><input type="date" id="rFrom" value="${toDateInput(from)}"> – <input type="date" id="rTo" value="${toDateInput(to - DAY)}"></div>` : ''}
        <div class="rep-actions">${can('payment.create') ? `<button id="addExp">+ ${t('add_expense')}</button>` : ''}<button id="rCsv">${t('rep_export')}</button><button id="rPrint">${t('rep_print')}</button></div></div>
      <div class="hero2">
        <div class="stat hero"><span>${t('rep_billed')} · ${t('rep_' + S.rep.preset)}</span><b>${fmt(T.billed)}</b><small>${t('rep_sales_n', { n: fmtNum(T.sales) })}</small></div>
        <div class="stat hero bad"><span>${t('rep_outstanding')}</span><b>${fmt(rep.outstanding)}</b><small>${t('owing', { n: fmtNum(S.customers.filter((c) => c.due > 0).length) })}</small></div>
      </div>
      <div class="cards">
        <div class="stat good"><span>${t('rep_collected')}</span><b>${fmt(T.collected)}</b></div>
        <div class="stat bad"><span>${t('rep_credit')}</span><b>${fmt(T.credit)}</b></div>
        <div class="stat good"><span>${t('rep_payments')}</span><b>${fmt(T.payments)}</b></div>
        ${T.cogs > 0 && hasFeature('profit') ? `<div class="stat good"><span>${t('rep_profit')}</span><b>${fmt(T.profit)}</b><small>${T.costedRevenue ? digits(Math.round((T.profit / T.costedRevenue) * 100)) + '%' : ''}${T.uncostedRevenue > 0 ? `${T.costedRevenue ? ' · ' : ''}${t('rep_profit_note')}` : ''}</small></div>` : ''}
        <div class="stat"><span>${t('rep_visitors')}</span><b>${fmtNum(rep.visitors)}</b><small>${t('rep_new')}: ${fmtNum(rep.newCustomers)}</small></div>
      </div>
      ${T.voidedCount ? `<p class="muted"><small>${t('rep_voided', { n: T.voidedCount })}</small></p>` : ''}
      <div class="rep-grid">
        <section class="panel debtors"><div class="panel-h"><h3>${t('rep_debtors')}</h3><div class="debt-tools">${can('sms.send') ? `<input id="minDue" inputmode="decimal" placeholder="${t('min_due')}"><button id="smsAll">${t('rep_sms_all')}</button>` : ''}<button id="dCsv">CSV</button></div></div>
          <div class="scroll">${!rep.debtors.length ? `<div class="rep-none">${t('rep_no_debtors')}</div>` : ''}${rep.debtors.map((d) => `<div class="debt-row" data-open="${esc(d.id)}">${avatar(S.byId.get(d.id) || d, 'av sm')}
            <div class="dn"><b>${esc(d.name)}</b><small class="muted">${d.lastPayment ? t('last_paid', { ago: ago(d.lastPayment) }) : t('never_paid')}</small>${dueTags(S.byId.get(d.id))}</div>
            <strong class="plus">${fmt(d.due)}</strong>
            <div class="da">${can('payment.create') ? `<button type="button" class="dpay" data-rpay="${esc(d.id)}">${t('receive_payment')}</button>` : ''}<button type="button" class="dcall" data-rcall="${esc(d.id)}">${li(P_PHONE)}<span>${t('call_word')}</span></button><button type="button" class="dmsg" data-rsms="${esc(d.id)}">${li(P_MSG)}<span>${t('message_word')}</span></button></div></div>`).join('')}</div></section>
        ${rep.days.length > 1 ? `<section class="panel"><div class="panel-h"><h3>${t('rep_daily')}</h3></div><div class="scroll"><table><thead><tr><th>${t('day')}</th><th class="num">${t('rep_billed')}</th><th class="num">${t('rep_collected')}</th><th class="num">${t('rep_credit')}</th></tr></thead>
          <tbody>${rep.days.map((d) => `<tr><td>${fmtDate(new Date(d.day + 'T00:00:00').getTime(), { day: 'numeric', month: 'short', weekday: 'short' })}</td><td class="num">${fmt(d.billed, false)}</td><td class="num">${fmt(d.collected, false)}</td><td class="num">${fmt(d.credit, false)}</td></tr>`).join('')}</tbody></table></div></section>` : ''}
        <section class="panel"><div class="panel-h"><h3>${t('rep_items')}</h3></div><div class="scroll">${!rep.items.length ? none : ''}<table><tbody>${rep.items.map((i) => `<tr><td>${prodImg(prodOf(i), 'sm')}${esc(i.name)}<div class="bar"><i style="width:${(i.amount / maxItem) * 100}%"></i></div></td><td class="num">${fmtNum(i.qty)}${i.unit ? ' ' + esc(i.unit) : ''}</td><td class="num">${fmt(i.amount, false)}</td></tr>`).join('')}</tbody></table></div></section>
        ${T.cogs > 0 && hasFeature('profit') ? `<section class="panel"><div class="panel-h"><h3>${t('rep_profit_by_product')}</h3></div><div class="scroll"><table><thead><tr><th>${t('product')}</th><th class="num">${t('rep_sold')}</th><th class="num">${t('rep_revenue')}</th><th class="num">${t('rep_profit')}</th></tr></thead><tbody>${[...rep.items].filter((i) => i.cost > 0).sort((a, b) => b.profit - a.profit).slice(0, 20).map((i) => `<tr><td>${esc(i.name)}</td><td class="num">${fmtNum(i.qty)}${i.unit ? ' ' + esc(i.unit) : ''}</td><td class="num">${fmt(i.amount, false)}</td><td class="num ${i.profit < 0 ? 'minus' : 'plus'}">${fmt(i.profit, false)}</td></tr>`).join('')}</tbody></table></div></section>` : ''}
        ${stock && (stock.lowStock.length || stock.expiringSoon.length) ? `<section class="panel"><div class="panel-h"><h3>${t('stock_alerts')}</h3><small class="muted">${t('stock_value')}: ${amt(stock.stockValue, false)}</small></div><div class="scroll"><table><tbody>
          ${stock.lowStock.map((p) => `<tr data-prod="${esc(p.id)}" style="cursor:pointer"><td>${esc(p.name)} <span class="chip owes">${t('low')}</span></td><td class="num">${fmtNum(p.stock)}${p.unit ? ' ' + esc(p.unit) : ''}</td></tr>`).join('')}
          ${stock.expiringSoon.map((p) => `<tr data-prod="${esc(p.id)}" style="cursor:pointer"><td>${esc(p.name)} <span class="chip warn">${t('expiring')}</span></td><td class="num"><small class="muted">${fmtDate(p.expiry, { day: 'numeric', month: 'short' })}</small></td></tr>`).join('')}
        </tbody></table></div></section>` : ''}
        ${anal && anal.totalVisits ? (() => {
          const maxH = Math.max(1, ...anal.footfallHour), maxD = Math.max(1, ...anal.footfallDay);
          const days = [t('dow_sun'), t('dow_mon'), t('dow_tue'), t('dow_wed'), t('dow_thu'), t('dow_fri'), t('dow_sat')];
          const hourBars = anal.footfallHour.map((v, h) => `<div class="ffb" title="${h}:00 — ${v}"><i style="height:${Math.round((v / maxH) * 100)}%"></i><span>${h % 6 === 0 ? digits(h) : ''}</span></div>`).join('');
          const dayBars = anal.footfallDay.map((v, i) => `<div class="ffb" title="${days[i]} — ${v}"><i style="height:${Math.round((v / maxD) * 100)}%"></i><span>${days[i]}</span></div>`).join('');
          return `<section class="panel"><div class="panel-h"><h3>${t('footfall')}</h3><small class="muted">${t('total_visits')}: ${fmtNum(anal.totalVisits)}</small></div>
            <div class="ffwrap"><div class="ffttl">${t('by_hour')}</div><div class="ffchart">${hourBars}</div><div class="ffttl">${t('by_day')}</div><div class="ffchart">${dayBars}</div></div></section>`;
        })() : ''}
        ${anal && anal.best.length ? `<section class="panel"><div class="panel-h"><h3>${t('best_customers')}</h3></div><div class="scroll"><table><thead><tr><th>${t('customer')}</th><th class="num">${t('rep_visits')}</th><th class="num">${t('rep_spend')}</th></tr></thead><tbody>
          ${anal.best.map((c) => `<tr data-open="${esc(c.id)}" style="cursor:pointer"><td><div class="who">${avatar(S.byId.get(c.id) || c, 'av sm')}<span>${esc(c.name)}</span></div></td><td class="num">${fmtNum(c.visits)}</td><td class="num">${fmt(c.spend, false)}</td></tr>`).join('')}</tbody></table></div></section>` : ''}
        ${anal && anal.slow.length ? `<section class="panel"><div class="panel-h"><h3>${t('slow_payers')}</h3></div><div class="scroll"><table><thead><tr><th>${t('customer')}</th><th class="num">${t('days_since_pay')}</th><th class="num">${t('amount_due')}</th></tr></thead><tbody>
          ${anal.slow.map((c) => `<tr data-open="${esc(c.id)}" style="cursor:pointer"><td><div class="who">${avatar(S.byId.get(c.id) || c, 'av sm')}<span>${esc(c.name)}</span></div></td><td class="num ${c.days >= 60 ? 'minus' : ''}">${fmtNum(c.days)}</td><td class="num plus">${fmt(c.due, false)}</td></tr>`).join('')}</tbody></table></div></section>` : ''}
        <section class="panel"><div class="panel-h"><h3>${t('due_aging')}</h3></div><div class="scroll"><table><tbody>
          ${[['aging_0', 'd0', 'n0'], ['aging_30', 'd30', 'n30'], ['aging_60', 'd60', 'n60'], ['aging_90', 'd90', 'n90']].map(([lbl, dk, nk]) => `<tr><td>${t(lbl)} <small class="muted">(${fmtNum(rep.dueAging[nk])})</small></td><td class="num ${dk === 'd90' && rep.dueAging[dk] ? 'plus' : ''}">${fmt(rep.dueAging[dk], false)}</td></tr>`).join('')}
        </tbody></table></div></section>
        <section class="panel"><div class="panel-h"><h3>${t('rep_staff')}</h3></div><div class="scroll">${!rep.staff.length ? none : ''}<table class="${rep.staff.length ? '' : 'hidden'}"><thead><tr><th>${t('col_staff')}</th><th class="num">#</th><th class="num">${t('rep_billed')}</th><th class="num">${t('rep_collected')}</th></tr></thead>
          <tbody>${rep.staff.map((s) => `<tr><td><div class="who">${staffImg(s)}<span>${esc(s.name)}</span></div></td><td class="num">${fmtNum(s.sales)}</td><td class="num">${fmt(s.billed, false)}</td><td class="num">${fmt(s.collected, false)}</td></tr>`).join('')}</tbody></table></div></section>
        <section class="panel"><div class="panel-h"><h3>${t('cash_book')}</h3></div><div class="scroll"><table><tbody>
          <tr><td>${t('rep_from_sales')}</td><td class="num">${fmt(rep.cash.fromSales, false)}</td></tr>
          <tr><td>${t('rep_from_dues')}</td><td class="num">${fmt(rep.cash.fromDues, false)}</td></tr>
          <tr><td><b>${t('rep_cash_in')}</b></td><td class="num"><b>${fmt(rep.cash.in, false)}</b></td></tr>
          <tr><td>${t('rep_refunds')}</td><td class="num minus">− ${fmt(rep.cash.refunds, false)}</td></tr>
          ${rep.cash.changeBack > 0 ? `<tr><td>${t('tx_change_back')}</td><td class="num minus">− ${fmt(rep.cash.changeBack, false)}</td></tr>` : ''}
          <tr><td>${t('rep_expenses')}</td><td class="num minus">− ${fmt(rep.cash.expenses, false)}</td></tr>
          <tr><td><b>${t('rep_cash_net')}</b></td><td class="num"><b>${fmt(rep.cash.net, false)}</b></td></tr>
          ${T.discounts ? `<tr><td class="muted">${t('rep_discounts')}</td><td class="num muted">${fmt(T.discounts, false)}</td></tr>` : ''}
          ${T.returns ? `<tr><td class="muted">${t('rep_returns')}</td><td class="num muted">${fmt(T.returns, false)}</td></tr>` : ''}
          ${T.roundoff ? `<tr><td class="muted">${t('rep_roundoff')}</td><td class="num muted">${(T.roundoff > 0 ? '+' : '') + fmt(T.roundoff, false)}</td></tr>` : ''}
          ${T.cogs > 0 && hasFeature('profit') ? `<tr><td class="muted">${t('rep_cogs')}</td><td class="num muted">${fmt(T.cogs, false)}</td></tr><tr><td><b>${t('rep_profit')}</b></td><td class="num plus"><b>${fmt(T.profit, false)}</b></td></tr>` : ''}
        </tbody></table></div></section>
        <section class="panel"><div class="panel-h"><h3>${t('rep_expenses')}</h3></div><div class="scroll">${rep.expenses.length ? `<table><tbody>${rep.expenses.map((x) => `<tr><td>${esc(x.category || '—')}<br><small class="muted">${esc([x.note, x.staff].filter(Boolean).join(' · '))}</small></td><td><small class="muted">${fmtDate(x.at)}</small></td><td class="num">${fmt(x.amount, false)}</td>${can('entry.void') ? `<td><button class="x" data-delexp="${esc(x.id)}" title="${t('cancel_entry')}">✕</button></td>` : ''}</tr>`).join('')}</tbody></table>` : `<div class="empty"><span class="ico">🧾</span>${t('no_expenses')}</div>`}</div></section>
      </div>`;
    if (stock) $$('[data-prod]', el).forEach((r) => (r.onclick = () => { const p = stock.items.find((x) => x.id === r.dataset.prod); if (p && can('product.manage')) productDialog(p); }));
    const ae = $('#addExp'); if (ae) ae.onclick = expenseDialog;
    // one tap on a debtor's row: receive money, or send a reminder (without opening the customer first)
    $$('[data-rpay]', el).forEach((b) => (b.onclick = (e) => { e.stopPropagation(); const c = S.byId.get(b.dataset.rpay); if (c) paymentDialog(c, c.due); }));
    $$('[data-rsms]', el).forEach((b) => (b.onclick = (e) => { e.stopPropagation(); const c = S.byId.get(b.dataset.rsms); if (c) smsDialog(c); }));
    $$('[data-rcall]', el).forEach((b) => (b.onclick = (e) => { e.stopPropagation(); const c = S.byId.get(b.dataset.rcall); if (c) callCustomer(c); }));
    $$('[data-delexp]', el).forEach((b) => (b.onclick = async () => { if (confirm(t('exp_delete_confirm'))) { await call('svc.deleteExpense', { id: b.dataset.delexp }); renderReports(); } }));
    $$('[data-p]', el).forEach((b) => (b.onclick = () => { S.rep.preset = b.dataset.p; renderReports(); }));
    const rf = $('#rFrom'), rt = $('#rTo');
    if (rf) { const upd = () => { const a = new Date(rf.value + 'T00:00:00').getTime(), b = new Date(rt.value + 'T00:00:00').getTime() + DAY; if (b > a) { S.rep.from = a; S.rep.to = b; renderReports(); } }; rf.onchange = upd; rt.onchange = upd; }
    $('#rCsv').onclick = () => {
      const head = ['date', 'type', 'customer', 'bill', 'paid', 'amount', 'staff', 'cancelled', 'note'];
      const lines = rep.transactions.map((x) => [new Date(x.at).toISOString(), x.type, x.customer, x.total != null ? x.total / 100 : '', x.paid != null ? x.paid / 100 : '', x.amount != null ? x.amount / 100 : '', x.staff, x.voided ? 'yes' : '', x.note || '']);
      fl.call('file.saveText', { name: `faceledger-transactions-${toDateInput(from)}.csv`, content: toCsv([head, ...lines]), ext: 'csv' });
    };
    $('#dCsv').onclick = () => fl.call('file.saveText', { name: `faceledger-dues-${toDateInput(Date.now())}.csv`, content: toCsv([['name', 'phone', 'due'], ...rep.debtors.map((d) => [d.name, d.phone, d.due / 100])]), ext: 'csv' });
    $('#rPrint').onclick = () => printHtml(Receipts.report({ rep, shop: S.settings.shop, title: `${t('nav_reports')}: ${fmtDate(from, { day: 'numeric', month: 'short', year: 'numeric' })} – ${fmtDate(to - 1, { day: 'numeric', month: 'short', year: 'numeric' })}`, t, fmt, fmtNum }), 'A4');
    loadProdPhotos(el);
    const sa = $('#smsAll');
    if (sa && OFFLINE) sa.onclick = async () => {
      const min = M.toPaisa($('#minDue').value || '1') || 100;
      const targets = await call('svc.smsBulkTargets', { minDue: min });
      const rows = [];
      for (const x of targets.slice(0, 200)) { const p = await fl.call('svc.smsPreview', { customerId: x.id }); rows.push({ ...x, phone: p.phone, text: p.text }); }
      openDialog({ wide: true, html: `<h2>${t('reminders_list')}</h2><small class="muted">${t('reminder_offline')}</small><table><tbody>${rows.map((r) => `<tr><td>${esc(r.name)}<br><small class="muted">${esc(r.phone)}</small></td><td class="num plus">${fmt(r.due)}</td>
          <td style="white-space:nowrap"><a class="btnlink wa-btn" target="_blank" rel="noopener" data-remind="${esc(r.id)}" data-via="wa" href="${esc(waLink(r.phone, r.text))}">${waLogo()}<span>${t('wa_send')}</span></a> <a class="btnlink" data-remind="${esc(r.id)}" data-via="sms" href="${esc(smsLink(r.phone, r.text))}">${t('sms_app')}</a></td></tr>`).join('') || `<tr><td>${t('no_matches')}</td></tr>`}</tbody></table>
          <div class="dlg-foot"><button type="button" data-close>${t('close')}</button></div>` });
    };
    else if (sa) sa.onclick = async () => {
      const min = M.toPaisa($('#minDue').value || '1') || 100;
      const targets = await call('svc.smsBulkTargets', { minDue: min });
      if (!targets.length || !confirm(t('rep_bulk_confirm', { n: targets.length }))) return;
      let n = 0;
      for (const x of targets) {
        try { const p = await fl.call('svc.smsPreview', { customerId: x.id }); await fl.call('svc.sendSms', { customerId: x.id, message: p.text }); n++; } catch (e) { console.warn(e); }
      }
      toast(t('rep_bulk_done', { n }));
      fl.call('sync.now').catch(() => {});
    };
  }
  function toCsv(rows) { return rows.map((r) => r.map((v) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }).join(',')).join('\r\n'); }

  // ---------- settings ----------
  function settingsTabs() {
    const tabs = [['about', 'set_about', true], ['shop', 'set_shop', can('settings.manage')], ['products', 'set_products', can('product.manage') && hasFeature('inventory')], ['suppliers', 'set_suppliers', can('product.manage') && hasFeature('inventory')], ['cameras', 'set_cameras', can('cameras.manage')], ['recognition', 'set_recognition', can('cameras.manage')], ['privacy', 'set_privacy', true], ['background', 'set_background', NATIVE && can('cameras.manage')], ['recordings', 'set_recordings', NATIVE && can('cameras.manage')],
      ['staff', 'set_staff', can('staff.manage')], ['sms', 'set_sms', can('settings.manage')], ['printer', 'set_printer', can('cameras.manage')], ['backup', 'set_backup', can('backup.manage')], ['activity', 'set_activity', can('settings.manage')]];
    return tabs.filter((x) => x[2]);
  }
  // thin outline icons for the settings menu (drawn in the text colour)
  const sIcon = (d) => `<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const SET_ICON = {
    about: sIcon('<circle cx="12" cy="12" r="9"/><path d="M12 11v5"/><path d="M12 7.6v.1"/>'),
    shop: sIcon('<path d="M4 9.5 5.2 4h13.6L20 9.5"/><path d="M4 9.5a2.7 2.7 0 0 0 5.3 0 2.7 2.7 0 0 0 5.4 0 2.7 2.7 0 0 0 5.3 0"/><path d="M5.5 12v8h13v-8"/><path d="M10 20v-4.5h4V20"/>'),
    products: sIcon('<path d="M12 3 4 7v10l8 4 8-4V7z"/><path d="m4 7 8 4 8-4"/><path d="M12 11v10"/><path d="m8 5 8 4"/>'),
    suppliers: sIcon('<path d="M2.5 6h11v10h-11z"/><path d="M13.5 9.5h4l3.5 3.5v3h-7.5"/><circle cx="7" cy="17.5" r="1.9"/><circle cx="17" cy="17.5" r="1.9"/>'),
    cameras: sIcon('<path d="M3.5 8h3.2l1.6-2.5h7.4L17.3 8h3.2v11h-17z"/><circle cx="12" cy="13.2" r="3.4"/>'),
    recognition: sIcon('<path d="M4 8V5.5A1.5 1.5 0 0 1 5.5 4H8"/><path d="M16 4h2.5A1.5 1.5 0 0 1 20 5.5V8"/><path d="M20 16v2.5a1.5 1.5 0 0 1-1.5 1.5H16"/><path d="M8 20H5.5A1.5 1.5 0 0 1 4 18.5V16"/><path d="M9 10v.1"/><path d="M15 10v.1"/><path d="M9 14.5c.8.9 1.8 1.3 3 1.3s2.200-.4 3-1.300"/>'),
    privacy: sIcon('<path d="M12 3 5 5.8v5.7c0 4.300 2.900 7.500 7 9 4.100-1.500 7-4.700 7-9V5.800z"/><path d="m9.200 12 2 2 3.600-3.800"/>'),
    staff: sIcon('<circle cx="9" cy="8.5" r="3.2"/><path d="M3 19.5c.4-3.300 2.800-5.200 6-5.200s5.600 1.900 6 5.200"/><path d="M15.5 5.6a3.2 3.2 0 0 1 0 5.8"/><path d="M17.5 14.700c2 .7 3.200 2.300 3.500 4.800"/>'),
    sms: sIcon('<path d="M4 5h16v11.5H9.500L5 20v-3.500H4z"/><path d="M8 9.500h8"/><path d="M8 12.700h5"/>'),
    printer: sIcon('<path d="M7 8.500V4h10v4.500"/><path d="M4 8.500h16v8h-3"/><path d="M7 16.500H4"/><path d="M7 13.500h10V20H7z"/>'),
    backup: sIcon('<path d="M7 18.500a4.300 4.300 0 0 1-.6-8.500 5.800 5.800 0 0 1 11.200 1.300 3.700 3.700 0 0 1-.4 7.200"/><path d="M12 19.500v-7"/><path d="m9 15 3-3 3 3"/>'),
    activity: sIcon('<circle cx="12" cy="12" r="9"/><path d="M12 7v5.300l3.300 2"/>'),
    background: sIcon('<path d="M12 4v8"/><path d="M7.2 6.800a7 7 0 1 0 9.600 0"/>'),
    recordings: sIcon('<path d="M3.500 7h11v10h-11z"/><path d="m14.500 10.500 6-3v9l-6-3"/>'),
  };
  async function renderSettings() {
    const tabs = settingsTabs();
    if (NATIVE) await refreshBio();
    const bioPage = S.settingsTab === 'fingerprint' && S.bio && S.bio.supported;
    if (!bioPage && !tabs.find((x) => x[0] === S.settingsTab)) S.settingsTab = 'about';
    $('#v-settings').innerHTML = `<div class="settings ${S.settingsOpen ? 'open' : ''}"><nav class="panel snav">${tabs.map(([k, l]) => `<button data-st="${k}" class="${k === S.settingsTab ? 'on' : ''}"><span class="si">${SET_ICON[k] || SET_ICON.about}</span><span class="sl">${t(l)}</span></button>`).join('')}</nav><section class="panel sbody" id="sbody"></section></div>`;
    $$('[data-st]').forEach((b) => (b.onclick = () => { S.settingsTab = b.dataset.st; S.settingsOpen = true; renderSettings(); backGuard(); }));
    const body = $('#sbody');
    if (PHONE) {
      const bar = document.createElement('button');
      bar.className = 'backbtn sback';
      bar.innerHTML = `${ICON.back}<span>${t('nav_settings')}</span>`;
      bar.onclick = () => { S.settingsOpen = false; renderSettings(); };
      body.before(bar);
    }
    const fn = { about: setAbout, shop: setShop, products: setProducts, suppliers: setSuppliers, cameras: setCameras, background: setBackground, recordings: setRecordings, recognition: setRecognition, privacy: setPrivacy, fingerprint: setFingerprint, staff: setStaff, sms: setSms, printer: setPrinter, backup: setBackup, activity: setActivity }[S.settingsTab];
    try { await fn(body); } catch (e) { body.innerHTML = `<div class="err">${esc(e.message)}</div>`; }
  }
  // ---------- phone app: keep running in the background ----------
  async function setBackground(body) {
    const bg = { watch: true, notify: 'due', newFaces: true, ...(S.app.local.background || {}) };
    let st = null;
    try { st = await fl.call('device.status'); } catch (e) { /* not the Android app */ }
    const maker = (st && st.maker) || '';
    const makerName = /xiaomi|redmi|poco/.test(maker) ? 'Xiaomi' : /oppo|realme|oneplus/.test(maker) ? 'Oppo / Realme' : /vivo|iqoo/.test(maker) ? 'Vivo' : /samsung/.test(maker) ? 'Samsung'
      : /huawei|honor/.test(maker) ? 'Huawei / Honor' : /tecno|infinix|itel|transsion/.test(maker) ? 'Tecno / Infinix' : '';
    const row = (ok, title, sub, what) => `<div class="bg-row ${ok ? 'ok' : ''}"><span class="bg-ic">${ok ? '✓' : '!'}</span><div class="b"><b>${title}</b><small>${sub}</small></div>
      ${ok ? `<span class="chip clear">${t('bg_ok')}</span>` : `<button type="button" class="primary" data-bgopen="${what}">${t('bg_allow')}</button>`}</div>`;
    body.innerHTML = `<h2>${t('set_background')}</h2>
      <p class="muted" style="margin-top:-6px">${t('bg_intro')}</p>
      <div class="form">
        <label class="check"><input type="checkbox" id="bgWatch" ${bg.watch ? 'checked' : ''}> ${t('bg_watch')}</label>
        <label>${t('bg_notify')}<select id="bgNotify">
          <option value="due" ${bg.notify === 'due' ? 'selected' : ''}>${t('bg_notify_due')}</option>
          <option value="all" ${bg.notify === 'all' ? 'selected' : ''}>${t('bg_notify_all')}</option>
          <option value="off" ${bg.notify === 'off' ? 'selected' : ''}>${t('bg_notify_off')}</option></select></label>
        <label class="check"><input type="checkbox" id="bgNew" ${bg.newFaces ? 'checked' : ''}> ${t('bg_newfaces')}</label>
      </div>
      ${st ? `<h3 class="bg-h">${t('bg_android_h')} ${st.running ? `<span class="chip clear">${t('bg_running')}</span>` : ''}</h3>
        ${row(st.notifications, t('bg_r_notif'), t('bg_r_notif_s'), 'notifications')}
        ${row(st.battery, t('bg_r_battery'), t('bg_r_battery_s'), 'battery')}
        ${row(st.reopen, t('bg_r_reopen'), t('bg_r_reopen_s'), 'overlay')}
        <div class="bg-row"><span class="bg-ic">⚙</span><div class="b"><b>${t('bg_r_maker')}${makerName ? ' · ' + makerName : ''}</b><small>${t('bg_r_maker_s')}</small></div><button type="button" data-bgopen="autostart">${t('bg_open')}</button></div>
        <p class="muted" style="margin-top:10px"><small>${t('bg_note')}</small></p>` : ''}`;
    const save = async () => {
      await saveLocal({ background: { watch: $('#bgWatch').checked, notify: $('#bgNotify').value, newFaces: $('#bgNew').checked } });
      if (vision && vision.ready && keepWatching()) vision.start();
    };
    $('#bgWatch').onchange = save; $('#bgNotify').onchange = save; $('#bgNew').onchange = save;
    $$('[data-bgopen]', body).forEach((b) => (b.onclick = () => fl.call('device.openSettings', { what: b.dataset.bgopen }).catch(() => {})));
  }
  // coming back from Android's settings: show the new state
  document.addEventListener('visibilitychange', () => { if (!document.hidden && S.tab === 'settings' && S.settingsTab === 'background') renderSettings(); });

  // quiet: a save the app makes by itself (no "Saved" message the owner did not ask for)
  const saveLocal = async (patch, quiet) => { const t0 = performance.now(); S.app.local = await call('local.set', patch); if (window.__flTraceAdd) window.__flTraceAdd('saveLocal:' + Object.keys(patch).join(','), t0); if (!quiet) toast(t('saved')); };

  function setAbout(body) {
    const a = S.app, L = a.licence || {}, s = a.sync || {};
    if (OFFLINE) {
      const L = a.licence || {};
      body.innerHTML = `<h2>${t('set_about')}</h2>${keyBox('ab')}<br><div class="kv">
        <div>${t('key_valid_until')}</div><div><b>${L.validUntil ? fmtDate(L.validUntil, { day: 'numeric', month: 'long', year: 'numeric' }) : '—'}</b> ${L.daysLeft != null && L.state === 'active' ? '(' + t('lic_days', { n: L.daysLeft }) + ')' : ''}</div>
        ${L.tierName ? `<div>${t('about_plan')}</div><div><b>${t('plan_' + L.tierName)}</b>${L.trial ? ' · ' + t('trial') : ''}</div>` : ''}
        ${a.seller ? `<div>${t('seller_contact')}</div><div>${esc(a.seller.name || '')} ${esc(a.seller.phone || '')}</div>` : ''}
        <div>${t('about_version', { v: '' })}</div><div>${esc(a.version)}</div></div>
        <br><div class="actions"><button class="primary" id="abKey">${t('renew_key')}</button>${NATIVE ? `<button id="abUpd">${t('check_updates')}</button>` : ''}</div><p class="muted"><small>${t('licence_moved')}</small></p>
        <div class="grid2"><label>${t('lang')}<select id="langSel"><option value="bn">বাংলা</option><option value="en">English</option></select></label>
        <label>${t('theme')}<select id="themeSel"><option value="light">${t('theme_light')}</option><option value="dark">${t('theme_dark')}</option><option value="auto">${t('theme_auto')}</option></select></label></div>`;
      wireCopy('ab');
      $('#abKey').onclick = keyDialog;
      if ($('#abUpd')) $('#abUpd').onclick = () => maybeCheckUpdate(true);
      $('#langSel').value = a.local.lang;
      $('#langSel').onchange = async (e) => { await fl.call('local.set', { lang: e.target.value }); };
      $('#themeSel').value = a.local.theme || 'light';
      $('#themeSel').onchange = async (e) => { S.app.local = await fl.call('local.set', { theme: e.target.value }); applyTheme(); };
      return;
    }
    body.innerHTML = `<h2>${t('set_about')}</h2><div class="kv">
      <div>${t('about_shop')}</div><div><b>${esc((a.shop || {}).name || '')}</b> · ${esc((a.shop || {}).code || '')}</div>
      <div>${t('about_valid')}</div><div>${L.validUntil ? fmtDate(L.validUntil, { day: 'numeric', month: 'long', year: 'numeric' }) : '—'} ${L.daysLeft != null ? '(' + t('lic_days', { n: L.daysLeft }) + ')' : ''}</div>
      ${OFFLINE && L.tierName ? `<div>${t('about_plan')}</div><div><b>${t('plan_' + L.tierName)}</b>${L.trial ? ' · ' + t('trial') : ''}</div>` : ''}
      <div>${t('sync_now')}</div><div>${$('#syncPill') ? esc($('#syncPill').textContent) : ''} ${s.error ? `<br><small class="err">${esc(s.error)}</small>` : ''}</div>
      <div>${t('pending')}</div><div>${fmtNum(s.pending || 0)}</div>
      ${a.smsUsage ? `<div>SMS</div><div>${t('sms_usage', { used: a.smsUsage.used, quota: a.smsUsage.quota })}</div>` : ''}
      <div>${t('about_version', { v: '' })}</div><div>${esc(a.version)}</div>
      </div><br><div class="actions"><button class="primary" id="syncNow">${t('sync_now')}</button>${WEB ? '<button id="installApp" class="hidden">' + t('install_app') + '</button>' : `<button id="openLogs">${t('open_logs')}</button>`}</div>
      <br><div class="grid2"><label>${t('lang')}<select id="langSel"><option value="bn">বাংলা</option><option value="en">English</option></select></label>
      <label>${t('theme')}<select id="themeSel"><option value="light">${t('theme_light')}</option><option value="dark">${t('theme_dark')}</option><option value="auto">${t('theme_auto')}</option></select></label></div>`;
    $('#langSel').value = a.local.lang;
    $('#langSel').onchange = async (e) => { await fl.call('local.set', { lang: e.target.value }); };
    $('#themeSel').value = a.local.theme || 'light';
    $('#themeSel').onchange = async (e) => { S.app.local = await fl.call('local.set', { theme: e.target.value }); applyTheme(); };
    $('#syncNow').onclick = async () => { await call('sync.now'); S.app = await fl.call('app.state'); renderSettings(); };
    const ol = $('#openLogs'); if (ol) ol.onclick = () => fl.call('app.openLogs');
    const ia = $('#installApp');
    if (ia) fl.call('app.canInstall').then((ok) => { ia.classList.toggle('hidden', !ok); ia.onclick = () => fl.call('app.install').then(() => renderSettings()); });
  }

  function setShop(body) {
    const s = S.settings.shop;
    body.innerHTML = `<h2>${t('set_shop')}</h2><form class="form" id="shopForm">
      <label>${t('shop_name')}<input name="name" value="${esc(s.name)}"></label><label>${t('address')}<input name="address" value="${esc(s.address)}"></label>
      <label>${t('phone')}<input name="phone" value="${esc(s.phone)}"></label><label>${t('receipt_footer')}<input name="receiptFooter" value="${esc(s.receiptFooter)}"></label>
      <div><button class="primary">${t('save')}</button></div></form>`;
    $('#shopForm').onsubmit = async (e) => { e.preventDefault(); const f = e.target; S.settings = await call('svc.saveSettings', { key: 'shop', value: { name: f.name.value, address: f.address.value, phone: f.phone.value, receiptFooter: f.receiptFooter.value } }); toast(t('saved')); };
  }

  async function setProducts(body) {
    let list = [];
    try { list = await fl.call('svc.listProducts', { includeArchived: true }); } catch (e) { body.innerHTML = `<div class="err">${esc(e.message)}</div>`; return; }
    const margin = (p) => (p.price > 0 && p.cost > 0 ? Math.round(((p.price - p.cost) / p.price) * 100) : null);
    const groups = new Map();
    for (const p of list) { const k = p.category || t('uncategorised'); (groups.get(k) || groups.set(k, []).get(k)).push(p); }
    body.innerHTML = `<div class="prod-head"><h2>${t('set_products')}</h2><button class="primary" id="addProd">+ ${t('add_product')}</button></div>
      <p class="muted">${t('products_hint')}</p>
      ${!list.length ? `<div class="empty">${t('no_products_yet')}</div>` : [...groups.entries()].map(([cat, ps]) => `<section class="panel"><div class="panel-h"><h3>${esc(cat)}</h3></div>
        <div class="scroll"><table class="prodtbl"><thead><tr><th>${t('product')}</th><th class="num">${t('stock')}</th><th class="num">${t('cost')}</th><th class="num">${t('price')}</th><th class="num">${t('margin')}</th><th></th></tr></thead><tbody>
        ${ps.map((p) => { const stk = (S.stock && S.stock[p.id]) || 0; const low = p.reorder > 0 && stk * 1000 <= p.reorder; return `<tr class="${p.active === 0 ? 'archived' : ''}" data-id="${esc(p.id)}"><td>${prodImg(p)}<b>${esc(p.name)}</b>${p.unit ? ` <small class="muted">/${esc(p.unit)}</small>` : ''}${p.barcode ? `<br><small class="muted mono">${esc(p.barcode)}</small>` : ''}${p.active === 0 ? ` <span class="chip tag">${t('archived')}</span>` : ''}</td>
          <td class="num ${low ? 'low' : ''}">${fmtNum(stk)}${low ? ` <span class="chip owes">${t('low')}</span>` : ''}</td>
          <td class="num">${p.cost ? fmt(p.cost, false) : '—'}</td><td class="num">${p.price ? fmt(p.price, false) : '—'}</td><td class="num">${margin(p) != null ? digits(margin(p)) + '%' : '—'}</td>
          <td class="rowact"><button data-edit="${esc(p.id)}" class="ghost sm">${t('edit')}</button></td></tr>`; }).join('')}
        </tbody></table></div></section>`).join('')}`;
    $('#addProd').onclick = () => productDialog(null);
    loadProdPhotos(body);
    body.querySelectorAll('[data-edit]').forEach((b) => (b.onclick = () => productDialog(list.find((p) => p.id === b.dataset.edit))));
  }

  /** A staff member's picture (or their initial), small; a tap shows it big. */
  const staffImg = (s) => (s && s.photo ? `<img class="pimg sm round" src="${s.photo}" alt="">` : `<span class="av sm initial">${esc(String((s && s.name) || '?').trim().charAt(0).toUpperCase())}</span>`);
  // ---------- product pictures ----------
  S.prodPhotos = new Map(); // id -> { photo, v }
  const prodImg = (p, cls) => (p && p.pv ? `<img class="pimg ${cls || ''}" data-pphoto="${esc(p.id)}" data-pv="${p.pv}" alt="" ${S.prodPhotos.get(p.id) && S.prodPhotos.get(p.id).v === p.pv ? `src="${S.prodPhotos.get(p.id).photo}"` : ''}>` : '');
  /** The product a sold item belongs to (by its product, else by its name), for its picture. */
  // no photo (or a typed item that is not a product): a small square with the first letter, the photo's size
  const firstLetter = (name) => { const s = String(name || '').trim(); if (!s) return '?'; try { if (window.Intl && Intl.Segmenter) { for (const g of new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(s)) return g.segment.toUpperCase(); } } catch (e) { /* older WebView */ } return Array.from(s)[0].toUpperCase(); };
  const prodPic = (p, name, cls) => (p && p.pv ? prodImg(p, cls) : `<span class="pph ${cls || ''}" aria-hidden="true">${esc(firstLetter(name || (p && p.name)))}</span>`);
  const prodOf = (i) => { const l = S.catalog || []; return (i.product_id && l.find((p) => p.id === i.product_id)) || l.find((p) => p.name.toLowerCase() === String(i.name || '').trim().toLowerCase()) || null; };
  // a tap on a product, staff or customer picture shows it big (not in the pickers, where a tap chooses the row)
  document.addEventListener('click', (e) => {
    let im = e.target.closest && e.target.closest('img.pimg:not(.qs), .pphoto-box img, img.av');
    if (im && im.classList.contains('av') && im.closest('.pick-row')) im = null;
    if (!im || !im.getAttribute('src')) return;
    e.preventDefault(); e.stopPropagation();
    let z = $('#zoomDlg');
    if (!z) { z = document.createElement('dialog'); z.id = 'zoomDlg'; z.innerHTML = '<img alt=""><button type="button" aria-label="close">✕</button>'; document.body.appendChild(z); z.addEventListener('click', () => z.close()); }
    z.querySelector('img').src = im.src;
    z.querySelector('button').setAttribute('aria-label', t('close'));
    if (!z.open) z.showModal();
  }, true);
  /** Fill in the product pictures under root (fetched once, then kept). */
  async function loadProdPhotos(root) {
    const imgs = $$('img[data-pphoto]', root || document).filter((i) => !i.getAttribute('src'));
    const ids = [...new Set(imgs.map((i) => i.dataset.pphoto))];
    if (!ids.length) return;
    try {
      for (let i = 0; i < ids.length; i += 60) {
        const res = await fl.call('svc.productPhotos', { ids: ids.slice(i, i + 60) });
        for (const [id, v] of Object.entries(res)) S.prodPhotos.set(id, v);
        for (const im of imgs) { const v = S.prodPhotos.get(im.dataset.pphoto); if (v && !im.getAttribute('src')) im.src = v.photo; }
      }
    } catch (e) {}
  }
  /** A picked or taken picture, made smaller (640 px, JPEG): quick to save, still clear when shown big. */
  async function smallPicture(file) {
    const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }).catch(() => createImageBitmap(file));
    const sc = Math.min(1, 640 / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(bmp.width * sc)); c.height = Math.max(1, Math.round(bmp.height * sc));
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    if (bmp.close) bmp.close();
    let out = '';
    for (const q of [0.8, 0.65, 0.5, 0.35]) { out = c.toDataURL('image/jpeg', q); if (out.length <= 190000) break; }
    if (out.length > 190000) throw new Error(t('photo_too_big'));
    return out;
  }
  function productDialog(p) {
    const units = ['pcs', 'kg', 'g', 'litre', 'ml', 'dozen', 'box', 'packet', 'foot', 'metre'];
    const curStock = p ? (S.stock && S.stock[p.id]) || 0 : 0;
    const reorderQty = p && p.reorder ? p.reorder / 1000 : '';
    openDialog({
      html: `<h2>${p ? t('edit_product') : t('add_product')}</h2>
        <div class="pphoto"><div class="pphoto-box" id="ppBox"><span class="pphoto-none">${t('photo_none')}</span></div>
          <div class="pphoto-btns"><button type="button" id="ppCam">📷 ${t('photo_take')}</button><button type="button" id="ppGal">🖼 ${t('photo_gallery')}</button><button type="button" class="ghost hidden" id="ppDel">${t('photo_remove')}</button></div>
          <input type="file" id="ppCamIn" accept="image/*" capture="environment" hidden><input type="file" id="ppGalIn" accept="image/*" hidden></div>
        <label>${t('product_name')}<input name="name" value="${p ? esc(p.name) : ''}" autocomplete="off"></label>
        <div class="grid2"><label>${t('cost')}<input name="cost" inputmode="decimal" placeholder="0" value="${p && p.cost ? esc(M.toInputString(p.cost)) : ''}"></label>
        <label>${t('price')}<input name="price" inputmode="decimal" placeholder="0" value="${p && p.price ? esc(M.toInputString(p.price)) : ''}"></label></div>
        <div class="grid2"><label>${t('unit')}<input name="unit" list="unitList" value="${p ? esc(p.unit || '') : ''}" autocomplete="off"><datalist id="unitList">${units.map((u) => `<option value="${u}">`).join('')}</datalist></label>
        <label>${t('category')}<input name="category" value="${p ? esc(p.category || '') : ''}" autocomplete="off"></label></div>
        <div class="grid2"><label>${t('stock_on_hand')}<input name="stock" inputmode="decimal" value="${p ? esc(fmtNum(curStock)) : ''}" placeholder="0"></label>
        <label>${t('reorder_at')}<input name="reorder" inputmode="decimal" value="${esc(reorderQty)}" placeholder="0"></label></div>
        <div class="grid2"><label>${t('barcode')}<span class="paidrow"><input name="barcode" value="${p ? esc(p.barcode || '') : ''}" autocomplete="off" placeholder="${t('barcode_hint')}">${camScanBtn('barcodeCam')}</span></label>
        <label>${t('expiry_date')}<input name="expiry" type="date" value="${p && p.expiry ? toDateInput(p.expiry) : ''}"></label></div>
        ${p ? `<label class="check"><input type="checkbox" name="active" ${p.active !== 0 ? 'checked' : ''}> ${t('active_in_quicksell')}</label>` : ''}
        <div class="err"></div>
        <div class="dlg-foot">${p ? `<button type="button" class="danger ghost" id="delProd">${t('delete')}</button>` : '<span></span>'}<div><button type="button" class="ghost" data-close>${t('cancel')}</button><button class="primary">${t('save')}</button></div></div>`,
      onOpen(f) {
        // picture: undefined = unchanged, '' = removed, data URL = new
        f._photo = undefined;
        const show = (src) => { $('#ppBox').innerHTML = src ? `<img src="${src}" alt="">` : `<span class="pphoto-none">${t('photo_none')}</span>`; $('#ppDel').classList.toggle('hidden', !src); };
        if (p && p.pv) fl.call('svc.productPhotos', { ids: [p.id] }).then((r) => { if (r[p.id] && f._photo === undefined) show(r[p.id].photo); }).catch(() => {});
        const picked = async (inp) => {
          const file = inp.files && inp.files[0]; inp.value = '';
          if (!file) return;
          try { f._photo = await smallPicture(file); show(f._photo); } catch (e) { toast(e.message || t('photo_failed'), 'bad'); }
        };
        $('#ppCam').onclick = () => $('#ppCamIn').click();
        $('#ppGal').onclick = () => $('#ppGalIn').click();
        $('#ppCamIn').onchange = (e) => picked(e.target);
        $('#ppGalIn').onchange = (e) => picked(e.target);
        $('#ppDel').onclick = () => { f._photo = ''; show(''); };
        const bc = $('#barcodeCam');
        if (bc) bc.onclick = async (e) => { e.preventDefault(); const code = await camScan(); if (code) { f.barcode.value = code; f.barcode.dispatchEvent(new Event('input', { bubbles: true })); } };
        if (p) $('#delProd').onclick = async () => { if (!confirm(t('delete_product_confirm', { name: p.name }))) return; await call('svc.deleteProduct', { id: p.id }); closeDialog(); toast(t('deleted')); };
      },
      async onSubmit(f) {
        const name = f.name.value.trim();
        if (!name) fail(t('name_required'));
        const payload = { id: p ? p.id : undefined, name,
          price: f.price.value.trim() ? M.toPaisa(f.price.value) : 0, cost: f.cost.value.trim() ? M.toPaisa(f.cost.value) : 0,
          unit: f.unit.value.trim(), category: f.category.value.trim(), barcode: f.barcode.value.trim(),
          reorder: f.reorder.value.trim() ? M.toQty(f.reorder.value) : 0,
          expiry: f.expiry.value ? new Date(f.expiry.value + 'T00:00:00').getTime() : 0 };
        if (p) payload.active = f.active.checked;
        if (f._photo !== undefined) { payload.photo = f._photo; S.prodPhotos.delete(payload.id || ''); }
        const r = await call('svc.saveProduct', payload, { quiet: true });
        // apply any change to the on-hand count as a stock correction
        const want = f.stock.value.trim() ? M.toQty(f.stock.value) : 0;
        if (f.stock.value.trim() && want !== curStock) { try { await call('svc.adjustStock', { productId: r.id, qty: want, note: t('stock_edit') }, { quiet: true }); } catch (e) {} }
        toast(t('saved'));
      },
    });
  }

  async function setSuppliers(body) {
    let list = [];
    try { list = await fl.call('svc.listSuppliers'); } catch (e) { body.innerHTML = `<div class="err">${esc(e.message)}</div>`; return; }
    const active = list.filter((s) => s.active !== 0);
    body.innerHTML = `<div class="prod-head"><h2>${t('set_suppliers')}</h2><button class="primary" id="addSup">+ ${t('add_supplier')}</button></div>
      <p class="muted">${t('suppliers_hint')}</p>
      ${!active.length ? `<div class="empty">${t('no_suppliers_yet')}</div>` : `<section class="panel"><div class="scroll"><table class="prodtbl"><thead><tr><th>${t('supplier')}</th><th class="num">${t('you_owe')}</th><th></th></tr></thead><tbody>
        ${active.map((s) => `<tr data-sup="${esc(s.id)}" style="cursor:pointer"><td><b>${esc(s.name)}</b>${s.phone ? `<br><small class="muted">${esc(s.phone)}</small>` : ''}</td>
          <td class="num ${s.owed > 0 ? 'plus' : ''}">${s.owed ? fmt(s.owed) : '—'}</td><td class="rowact">›</td></tr>`).join('')}
        </tbody></table></div></section>`}`;
    $('#addSup').onclick = () => supplierDialog(null);
    body.querySelectorAll('[data-sup]').forEach((r) => (r.onclick = () => supplierLedger(r.dataset.sup)));
  }

  function supplierDialog(s) {
    openDialog({
      html: `<h2>${s ? t('edit_supplier') : t('add_supplier')}</h2>
        <label>${t('supplier_name')}<input name="name" value="${s ? esc(s.name) : ''}" autocomplete="off"></label>
        <label>${t('phone')}<input name="phone" value="${s ? esc(s.phone || '') : ''}" autocomplete="off"></label>
        <label>${t('notes')}<input name="notes" value="${s ? esc(s.notes || '') : ''}" autocomplete="off"></label>
        <div class="err"></div>
        <div class="dlg-foot">${s ? `<button type="button" class="danger ghost" id="delSup">${t('delete')}</button>` : '<span></span>'}<div><button type="button" class="ghost" data-close>${t('cancel')}</button><button class="primary">${t('save')}</button></div></div>`,
      onOpen() {
        if (s) $('#delSup').onclick = async () => { if (!confirm(t('delete_supplier_confirm', { name: s.name }))) return; await call('svc.deleteSupplier', { id: s.id }); closeDialog(); toast(t('deleted')); };
      },
      async onSubmit(f) {
        if (!f.name.value.trim()) fail(t('name_required'));
        await call('svc.saveSupplier', { id: s ? s.id : undefined, name: f.name.value.trim(), phone: f.phone.value.trim(), notes: f.notes.value.trim() }, { quiet: true });
        toast(t('saved'));
      },
    });
  }

  async function supplierLedger(id) {
    let d;
    try { d = await fl.call('svc.getSupplier', { id }); } catch (e) { toast(e.message, 'bad'); return; }
    const s = d.supplier;
    const typeLabel = { purchase: t('tx_purchase'), payment: t('tx_paid_supplier'), return: t('tx_return'), void: t('tx_void') };
    openDialog({
      wide: true,
      html: `<div class="sup-h"><h2>${esc(s.name)}</h2><button type="button" class="linkish" id="editSup">${t('edit')}</button></div>
        ${s.phone ? `<div class="muted">${esc(s.phone)}</div>` : ''}
        <div class="due-box ${d.owed > 0 ? 'owes' : 'clear'}"><span>${t('you_owe')}</span><strong>${fmt(Math.max(0, d.owed))}</strong></div>
        <div class="row-btns"><button type="button" class="primary" id="stockIn">+ ${t('stock_in')}</button><button type="button" id="paySup" ${d.owed > 0 ? '' : 'disabled'}>${t('pay_supplier')}</button></div>
        <div class="sec"><h4>${t('history')}</h4>${d.ledger.length ? `<table class="ledger"><tbody>${d.ledger.map((e) => { const voided = d.voided && d.voided.has && d.voided.has(e.id); const amt = e.type === 'purchase' ? e.total : e.amount; return `<tr class="${voided || e.type === 'void' ? 'voided' : ''}"><td>${fmtDate(e.created_at)}<br><small class="muted">${typeLabel[e.type] || e.type}${e.type === 'purchase' && e.items ? ' · ' + esc(e.items.map((i) => i.name).slice(0, 3).join(', ')) : ''}${e.note ? ' · ' + esc(e.note) : ''}</small></td><td class="num">${amt != null ? fmt(amt, false) : ''}</td></tr>`; }).join('')}</tbody></table>` : `<small class="muted">${t('no_history')}</small>`}</div>
        <div class="dlg-foot"><button type="button" data-close>${t('close')}</button></div>`,
      onOpen() {
        $('#editSup').onclick = () => { closeDialog(); supplierDialog(s); };
        $('#stockIn').onclick = () => { closeDialog(); purchaseDialog(s); };
        const pay = $('#paySup');
        if (pay) pay.onclick = () => { closeDialog(); paySupplierDialog(s, d.owed); };
      },
    });
  }

  function paySupplierDialog(s, owed) {
    openDialog({
      html: `<h2>${t('pay_supplier')}</h2><div class="muted">${esc(s.name)} · ${t('you_owe')} ${amt(Math.max(0, owed))}</div>
        <label>${t('amount')}<input name="amount" inputmode="decimal" value="${owed > 0 ? esc(M.toInputString(owed)) : ''}"></label>
        <label>${t('note')}<input name="note" autocomplete="off"></label>${foot(t('save'))}`,
      async onSubmit(f) {
        const amount = M.toPaisa(f.amount.value);
        if (!amount || amount <= 0) fail(t('bad_number'));
        await call('svc.paySupplier', { supplierId: s.id, amount, note: f.note.value }, { quiet: true });
        toast(t('saved'));
      },
    });
  }

  function purchaseDialog(s) {
    const row = (it = {}) => `<div class="it" data-pid="${esc(it.product_id || '')}"><input class="nm" list="productList" placeholder="${t('item')}" autocomplete="off" value="${esc(it.name || '')}">
      <input class="qt" inputmode="decimal" value="${esc(it.qty || 1)}"><input class="pr" inputmode="decimal" placeholder="0" value="${it.cost != null ? esc(M.toInputString(it.cost)) : ''}">
      <span class="lt">—</span><button type="button" class="x rm" title="✕">✕</button></div>`;
    const costOf = (name) => { const p = catForName(name); return p && p.cost ? p.cost : null; };
    const catForName = (name) => (S.catalog || []).find((x) => x.name.toLowerCase() === String(name).trim().toLowerCase());
    openDialog({
      wide: true,
      html: `<h2>${t('stock_in')} — ${esc(s.name)}</h2>
        <div class="items"><div class="it ih"><span>${t('item')}</span><span>${t('qty')}</span><span>${t('cost')}</span><span class="lt">${t('total')}</span><span></span></div>
        <div id="rows">${row()}</div></div>
        <div><button type="button" id="addRow">${t('add_item')}</button></div>
        <label>${t('expiry_date')} <small class="muted">(${t('optional')})</small><input name="expiry" type="date"></label>
        <div class="sumrow"><span><b>${t('total')}</b></span><b id="sTotal">${fmt(0)}</b></div>
        <label>${t('paid_now')}<input name="paid" inputmode="decimal"></label>
        <div class="paidbtns"><button type="button" id="pFull">${t('full')}</button><button type="button" id="pNone">${t('none')}</button></div>
        <div class="sumrow"><span>${t('added_to_owed')}</span><b id="sOwe" class="plus">${fmt(0)}</b></div>
        <label>${t('note')}<input name="note" autocomplete="off"></label>${foot(t('save'))}`,
      onOpen(f) {
        let paidTouched = false;
        const items = () => $$('#rows .it', f).map((r) => ({ name: r.querySelector('.nm').value.trim(), qty: M.toQty(r.querySelector('.qt').value), cost: M.toPaisa(r.querySelector('.pr').value), el: r }));
        const recalc = () => {
          let total = 0;
          for (const it of items()) { const ok = it.name && !Number.isNaN(it.qty) && !Number.isNaN(it.cost); const lt = ok ? M.lineTotal(it.qty, it.cost) : 0; it.el.querySelector('.lt').textContent = ok ? fmt(lt, false) : '—'; total += lt; }
          if (!paidTouched) f.paid.value = total ? M.toInputString(total) : '';
          const paid = M.toPaisa(f.paid.value) || 0;
          $('#sTotal').textContent = fmt(total);
          $('#sOwe').textContent = fmt(Math.max(0, total - paid));
        };
        const wire = (r) => {
          const nm = r.querySelector('.nm'), pr = r.querySelector('.pr');
          nm.addEventListener('change', () => { const p = catForName(nm.value); if (p) r.dataset.pid = p.id; const c = costOf(nm.value); if (c != null && !pr.value) pr.value = M.toInputString(c); recalc(); });
          pr.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); $('#addRow').click(); } });
          r.querySelector('.rm').onclick = () => { if ($$('#rows .it', f).length > 1) r.remove(); else { nm.value = ''; pr.value = ''; r.dataset.pid = ''; } recalc(); };
        };
        $$('#rows .it', f).forEach(wire);
        f.addEventListener('input', (e) => { if (e.target.name === 'paid') paidTouched = true; recalc(); });
        $('#addRow').onclick = () => { $('#rows').insertAdjacentHTML('beforeend', row()); const r = $('#rows').lastElementChild; wire(r); r.querySelector('.nm').focus(); };
        $('#pFull').onclick = () => { paidTouched = false; recalc(); };
        $('#pNone').onclick = () => { paidTouched = true; f.paid.value = '0'; recalc(); };
        recalc();
      },
      async onSubmit(f) {
        const expiry = f.expiry.value ? new Date(f.expiry.value + 'T00:00:00').getTime() : 0;
        const its = $$('#rows .it', f).map((r) => ({ name: r.querySelector('.nm').value.trim(), qty: M.toQty(r.querySelector('.qt').value), cost: M.toPaisa(r.querySelector('.pr').value), productId: r.dataset.pid || undefined, expiry: expiry || undefined })).filter((i) => i.name);
        if (!its.length) fail(t('need_item'));
        if (its.some((i) => Number.isNaN(i.qty) || Number.isNaN(i.cost) || i.cost < 0 || i.qty <= 0)) fail(t('bad_number'));
        const total = its.reduce((a, i) => a + M.lineTotal(i.qty, i.cost), 0);
        const paid = f.paid.value.trim() === '' ? 0 : M.toPaisa(f.paid.value);
        if (Number.isNaN(paid) || paid < 0 || paid > total) fail(t('bad_number'));
        await call('svc.createPurchase', { supplierId: s.id, items: its, paid, note: f.note.value }, { quiet: true });
        toast(t('stock_in_saved'));
      },
    });
  }

  // ---------- Wi-Fi / IP camera presets ----------
  // Most Wi-Fi cameras speak RTSP; phones running a webcam app serve MJPEG over HTTP. Each preset turns
  // "brand + IP + login" into the right address, so shopkeepers never have to type a stream URL.
  const camCred = (o) => (o.user || o.pass ? `${encodeURIComponent(o.user || '')}:${encodeURIComponent(o.pass || '')}@` : '');
  const CAM_PRESETS = {
    imou: { label: 'Imou / Dahua (camera or DVR)', user: 'admin', sub: true, dvr: true, url: (o) => `rtsp://${camCred(o)}${o.ip}:554/cam/realmonitor?channel=${o.channel || 1}&subtype=${o.sub ? 1 : 0}` },
    cpplus: { label: 'CP Plus (camera or DVR)', user: 'admin', sub: true, dvr: true, url: (o) => `rtsp://${camCred(o)}${o.ip}:554/cam/realmonitor?channel=${o.channel || 1}&subtype=${o.sub ? 1 : 0}` },
    hikvision: { label: 'Hikvision / Ezviz (camera or DVR)', user: 'admin', sub: true, dvr: true, url: (o) => `rtsp://${camCred(o)}${o.ip}:554/Streaming/Channels/${o.channel || 1}0${o.sub ? 2 : 1}` },
    tapo: { label: 'TP-Link Tapo', user: '', sub: true, url: (o) => `rtsp://${camCred(o)}${o.ip}:554/${o.sub ? 'stream2' : 'stream1'}` },
    reolink: { label: 'Reolink', user: 'admin', sub: true, url: (o) => `rtsp://${camCred(o)}${o.ip}:554/h264Preview_01_${o.sub ? 'sub' : 'main'}` },
    ipwebcam: { label: 'Phone: IP Webcam app', user: '', sub: false, url: (o) => `http://${camCred(o)}${o.ip}:8080/video` },
    droidcam: { label: 'Phone: DroidCam app', user: '', sub: false, noAuth: true, url: (o) => `http://${o.ip}:4747/video` },
    custom: { label: '', custom: true },
  };
  const camUrlFor = (c) => {
    const p = CAM_PRESETS[c.preset];
    if (!p || p.custom) return (c.url || '').trim();
    return c.ip ? p.url({ ...c, ip: String(c.ip).trim() }) : '';
  };
  window.FLCamPresets = { CAM_PRESETS, camUrlFor }; // used by the automated tests
  const isPhone = /Android|iPhone|iPad/i.test(navigator.userAgent);

  // A tiny fingerprint of what a camera sees (8x8 average hash): picks the right camera when several
  // on the Wi-Fi accept the same password.
  async function sceneHashOf(src) {
    try {
      let el = src;
      if (typeof src === 'string') { el = new Image(); el.src = src; await el.decode(); }
      const c = document.createElement('canvas'); c.width = 8; c.height = 8;
      const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(el, 0, 0, 8, 8);
      const d = g.getImageData(0, 0, 8, 8).data, v = [];
      for (let i = 0; i < 256; i += 4) v.push(d[i] * 3 + d[i + 1] * 6 + d[i + 2]);
      const avg = v.reduce((a, b) => a + b, 0) / 64;
      let hex = '';
      for (let i = 0; i < 64; i += 4) hex += ((v[i] > avg) << 3 | (v[i + 1] > avg) << 2 | (v[i + 2] > avg) << 1 | (v[i + 3] > avg)).toString(16);
      return hex;
    } catch (e) { return ''; }
  }
  const hashDistance = (a, b) => { let n = 0; for (let i = 0; i < 16; i++) { let x = parseInt(a[i], 16) ^ parseInt(b[i], 16); while (x) { n += x & 1; x >>= 1; } } return n; };

  // Draw the watch zone on a picture from the camera: only that part is checked for faces.
  async function zoneDialog(cam, onDone) {
    let img = '';
    const view = vision && vision.views && vision.views.get(cam.id);
    if (view && view.width) { const c = document.createElement('canvas'); c.width = view.width; c.height = view.height; c.getContext('2d').drawImage(view.display, 0, 0); img = c.toDataURL('image/jpeg', 0.8); }
    else if (cam.kind === 'stream' && cam.url) { try { toast(t('cam_testing')); img = await fl.call('camera.test', { url: cam.url, bridgeId: cam.bridgeId }); } catch (e) { toast(t('zone_no_picture'), 'bad'); return; } }
    else { toast(t('zone_no_picture'), 'bad'); return; }
    let z = cam.zone ? { ...cam.zone } : null;
    openDialog({
      wide: true,
      html: `<h2>${t('zone_title')}</h2><p class="muted" style="margin-top:-4px">${t('zone_hint')}</p>
        <div class="zone-pic" id="zonePic"><img src="${img}" draggable="false"><div class="zone-box hidden" id="zoneBox"></div></div>
        <div class="dlg-foot"><button type="button" id="zoneAll">${t('zone_all')}</button><button type="button" data-close>${t('cancel')}</button><button type="button" class="primary" id="zoneSave">${t('save')}</button></div>`,
      onOpen() {
        const pic = $('#zonePic'), box = $('#zoneBox');
        const show = () => {
          if (!z) { box.classList.add('hidden'); return; }
          box.classList.remove('hidden');
          Object.assign(box.style, { left: z.x * 100 + '%', top: z.y * 100 + '%', width: z.w * 100 + '%', height: z.h * 100 + '%' });
        };
        const at = (e) => { const r = pic.getBoundingClientRect(); return { x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) }; };
        let start = null;
        pic.addEventListener('pointerdown', (e) => { e.preventDefault(); pic.setPointerCapture(e.pointerId); start = at(e); z = { x: start.x, y: start.y, w: 0, h: 0 }; show(); });
        pic.addEventListener('pointermove', (e) => { if (!start) return; const p = at(e); z = { x: Math.min(start.x, p.x), y: Math.min(start.y, p.y), w: Math.abs(p.x - start.x), h: Math.abs(p.y - start.y) }; show(); });
        pic.addEventListener('pointerup', () => { start = null; if (z && (z.w < 0.05 || z.h < 0.05)) z = null; show(); });
        show();
        $('#zoneAll').onclick = () => { z = null; show(); };
        $('#zoneSave').onclick = async () => {
          cam.zone = z ? { x: +z.x.toFixed(4), y: +z.y.toFixed(4), w: +z.w.toFixed(4), h: +z.h.toFixed(4) } : null;
          // a camera that is already saved gets its zone straight away
          const saved = (S.app.local.cameras || []).map((c) => (c.id === cam.id ? { ...c, zone: cam.zone } : c));
          if (saved.some((c) => c.id === cam.id)) { await saveLocal({ cameras: saved }); applyCameras(); }
          closeDialog(); toast(t(cam.zone ? 'zone_saved' : 'zone_cleared')); onDone();
        };
      },
    });
  }

  // ---------- find a Wi-Fi camera again when its address changed (power cut, router restart) ----------
  const camDown = new Map(), refindAt = new Map();
  let refinding = false;
  if (window.fl && window.fl.on) window.fl.on('cam-status', (id, st, detail) => {
    if (st === 'live') { camDown.delete(id); setTimeout(() => rememberScene(id), window.__flSceneAfterMs || 20000); hdWorked(id); }
    else if (st === 'error') { if (!camDown.has(id)) camDown.set(id, Date.now()); hdFailed(id, detail); }
  });
  if (window.fl && window.fl.on) window.fl.on('cam-info', (id, info) => streamInfo(id, info));

  // ---------- phone app: full-quality picture (the camera's main stream) ----------
  // Sharper on screen and faces twice as big for recognition. Turned on once for up to two cameras
  // (a phone decodes only a few HD videos at once); a camera that cannot send it falls back to the
  // lighter stream by itself.
  const MAX_HD = 2;
  function hdOnce() {
    if (!NATIVE || !S.app || S.app.local.hdReviewed || !can('cameras.manage')) return false;
    const cams = (S.app.local.cameras || []).map((c) => ({ ...c }));
    let hd = 0;
    for (const c of cams) {
      const pr = CAM_PRESETS[c.preset];
      if (c.kind !== 'stream' || !pr || !pr.sub || c.enabled === false) continue;
      if (hd < MAX_HD) { if (c.sub !== false) { c.sub = false; c.url = pr.url(c); c.hdAuto = true; } hd++; }
    }
    saveLocal({ cameras: cams, hdReviewed: true }, true);
    return true;
  }
  function hdWorked(id) {
    const c = (S.app && S.app.local.cameras || []).find((x) => x.id === id);
    if (c && c.hdAuto && !c.hdOk && c.sub === false) saveLocal({ cameras: S.app.local.cameras.map((x) => (x.id === id ? { ...x, hdOk: true } : x)) }, true);
  }
  function hdFailed(id, detail) {
    const c = (S.app && S.app.local.cameras || []).find((x) => x.id === id);
    const pr = c && CAM_PRESETS[c.preset];
    if (!c || !pr || !pr.sub || c.sub !== false || !can('cameras.manage')) return;
    // this phone cannot play the full-quality video (too big for its video chip), or this camera has no
    // full-quality stream at that address: back to the lighter stream. Not for a camera that is off,
    // unreachable or has a wrong password: that is not about quality, and it comes back by itself.
    const tooBig = detail === 'cam_err_decoder';
    if (!tooBig && !(detail === 'cam_err_path' && c.hdAuto && !c.hdOk)) return;
    const back = { ...c, sub: true, hdAuto: false, mainBad: tooBig || c.mainBad }; back.url = pr.url(back);
    saveLocal({ cameras: S.app.local.cameras.map((x) => (x.id === id ? back : x)) }, true);
    toast(`${c.name}: ${t(tooBig ? 'cam_res_too_big' : 'cam_hd_fallback')}`);
  }

  // ---------- streaming resolution ----------
  // A camera sends two fixed picture sizes: its full-quality stream (often 2K or 4K) and a light one
  // (often 640x360). The owner picks the largest size wanted; the app uses the stream that fits.
  const RES_CHOICES = ['auto', '2160', '1440', '1080', '720', 'low'];
  const resOf = (c) => c.res || (c.sub === false || NATIVE ? 'auto' : 'low');
  /** true: use the light stream. hdBefore: cameras earlier in the list already on full quality (auto). */
  function subFor(c, hdBefore) {
    const r = resOf(c);
    if (r === 'low') return true;
    if (c.mainBad) return true; // this phone could not play the full-quality stream
    if (r === 'auto') return NATIVE ? hdBefore >= MAX_HD : c.sub !== false;
    const cap = +r, m = c.mainRes;
    if (m && m.h) return Math.min(m.w, m.h) > cap * 1.1; // known: full quality only if it is not bigger than wanted
    return cap < 1080; // not known yet: try full quality for 1080p and up (corrected when the camera answers)
  }
  const resText = (i) => (i && i.width ? `${i.width}×${i.height}` + (i.fps ? ` · ${Math.round(i.fps)} ${t('cam_res_fps')}` : '') : '');
  /** What the camera really sends: remember the size of each of its streams; switch stream if needed. */
  function streamInfo(id, info) {
    if (!S.camInfo) S.camInfo = new Map();
    S.camInfo.set(id, info);
    const live = document.querySelector(`.cam-cfg .cinfo[data-id="${CSS.escape(id)}"]`);
    if (live) live.textContent = t('cam_res_now', { v: resText(info) });
    if (!S.app || !can('cameras.manage') || !info || !info.width) return;
    const cams = S.app.local.cameras || [];
    const c = cams.find((x) => x.id === id);
    const pr = c && CAM_PRESETS[c.preset];
    if (!c || !pr || !pr.sub) return;
    const key = c.sub === false ? 'mainRes' : 'subRes';
    const was = c[key] || {};
    const now = { w: info.width, h: info.height, fps: Math.round(info.fps || 0) };
    const changed = was.w !== now.w || was.h !== now.h || Math.abs((was.fps || 0) - now.fps) > 3;
    if (!changed) return;
    const next = { ...c, [key]: now };
    const hdBefore = cams.slice(0, cams.indexOf(c)).filter((x) => x.kind === 'stream' && x.sub === false && resOf(x) === 'auto').length;
    const sub = subFor(next, hdBefore);
    if (sub !== (c.sub !== false)) { next.sub = sub; next.url = pr.url(next); }
    saveLocal({ cameras: cams.map((x) => (x.id === id ? next : x)) }, true);
  }
  async function rememberScene(id) {
    if (!S.app || !can('cameras.manage')) return;
    // a quiet moment only: saving settings redraws the screen
    const quiet = window.__flSceneAfterMs ? 0 : 15000;
    if (quiet && vision && Date.now() - (vision.lastFaceAt || 0) < quiet) { setTimeout(() => rememberScene(id), 30000); return; }
    const c = (S.app.local.cameras || []).find((x) => x.id === id);
    const v = vision && vision.views && vision.views.get(id);
    if (!c || c.sceneHash || c.kind !== 'stream' || !v || !v.width) return;
    const h = await sceneHashOf(v.display);
    if (h) await saveLocal({ cameras: (S.app.local.cameras || []).map((x) => (x.id === id ? { ...x, sceneHash: h } : x)) }, true);
  }
  async function refindLost() {
    if (refinding || !S.app || S.screen !== 'main' || !can('cameras.manage')) return;
    const after = window.__flRefindAfterMs || 60000;
    for (const [id, since] of camDown) {
      if (Date.now() - since < after || Date.now() - (refindAt.get(id) || 0) < (window.__flRefindAfterMs ? 0 : 5 * 60000)) continue;
      const cams = S.app.local.cameras || [], c = cams.find((x) => x.id === id);
      const pr = c && CAM_PRESETS[c.preset];
      if (!c || !c.enabled || c.kind !== 'stream' || !c.ip || !pr || pr.custom || c.bridgeId) continue;
      refindAt.set(id, Date.now()); refinding = true;
      try {
        const r = await fl.call('camera.scan');
        const used = new Set(cams.filter((x) => x.id !== id && x.ip).map((x) => x.ip));
        const port = c.preset === 'ipwebcam' ? 8080 : c.preset === 'droidcam' ? 4747 : 554;
        const cand = ((r && r.found) || []).filter((h) => h.ip !== c.ip && !used.has(h.ip) && h.ports.some((p) => p === port || (port === 554 && p === 8554))).slice(0, 10);
        const ok = (await Promise.all(cand.map((h) => { const url = camUrlFor({ ...c, ip: h.ip }); return fl.call('camera.test', { url }).then((img) => ({ ip: h.ip, url, img }), () => null); }))).filter(Boolean);
        if (ok.length) {
          let best = ok[0];
          if (ok.length > 1 && c.sceneHash) {
            let bestD = 99;
            for (const o of ok) { const h = await sceneHashOf(o.img); const d = h ? hashDistance(h, c.sceneHash) : 99; if (d < bestD) { bestD = d; best = o; } }
          }
          const h = await sceneHashOf(best.img);
          await saveLocal({ cameras: (S.app.local.cameras || []).map((x) => (x.id === id ? { ...x, ip: best.ip, url: best.url, sceneHash: h || x.sceneHash } : x)) });
          camDown.delete(id); applyCameras();
          toast(t('cam_refound', { name: c.name, ip: best.ip }));
        }
      } catch (e) { /* try again later */ } finally { refinding = false; }
      break;
    }
  }
  setInterval(refindLost, 10000);
  window.__flRefind = refindLost; // tests

  // What a camera's sticker QR tells us: brand, serial number and the code that is its password.
  //   Imou / Dahua: {SN:...,DT:IPC-...,SC:L2ABCDEF,NC:...}   (SC = safety code)
  //   Ezviz / Hikvision: lines with the serial (9 digits) and a 6-letter verification code
  function parseCameraSticker(text) {
    const s = String(text || '').trim();
    const sc = s.match(/(?:^|[{,;\s])SC:([A-Za-z0-9]{4,16})/), sn = s.match(/(?:^|[{,;\s])SN:([A-Za-z0-9]{6,32})/);
    if (sc || (sn && /DT:/.test(s))) return { preset: 'imou', user: 'admin', pass: sc ? sc[1] : '', sn: sn ? sn[1] : '' };
    const parts = s.split(/[\r\n]+/).map((x) => x.trim()).filter(Boolean);
    if (/ezviz|hikvision|hik-connect/i.test(s) || (parts.length >= 3 && parts.some((x) => /^\d{9}$/.test(x)))) {
      const code = parts.find((x) => /^[A-Z]{6}$/.test(x));
      const serial = parts.find((x) => /^\d{9}$/.test(x));
      if (code || serial) return { preset: 'hikvision', user: 'admin', pass: code || '', sn: serial || '' };
    }
    return null;
  }
  window.FLCamSticker = { parseCameraSticker };

  // Scan the sticker, then find the camera on this Wi-Fi by trying its code on each camera found.
  // Returns the test picture when connected, else null (what was learnt is still filled in).
  async function stickerConnect(cam, fromPhoto) {
    let code;
    if (fromPhoto) {
      code = await scanFromPhoto();
      if (code === '') toast(t('cam_qr_photo_none'), 'bad');
    } else code = await camScan();
    if (!code) return null;
    const info = parseCameraSticker(code);
    if (!info) { toast(t('cam_qr_unknown'), 'bad'); return null; }
    cam.preset = info.preset; cam.user = info.user;
    if (info.pass) cam.pass = info.pass;
    if (!cam.pass) { toast(t('cam_qr_nopass'), 'bad'); return null; }
    let result = null;
    await new Promise((resolve) => openDialog({
      html: `<h2>${t('cam_qr_title')}</h2><div id="qrSteps"><p>✓ ${t('cam_qr_read', { brand: esc(CAM_PRESETS[cam.preset].label) })}</p><p id="qrNow" class="muted">${t('cam_searching')}</p></div>
        <div class="dlg-foot"><button type="button" data-close>${t('close')}</button></div>`,
      async onOpen() {
        const say = (h) => { const el = $('#qrNow'); if (el) el.innerHTML = h; };
        try {
          const r = await fl.call('camera.scan');
          const found = ((r && r.found) || []).filter((h) => h.ports.some((p) => p === 554 || p === 8554));
          // cameras of the sticker's brand first
          found.sort((a, b) => (b.guess === cam.preset) - (a.guess === cam.preset));
          const tryList = found.slice(0, 8);
          if (!tryList.length) { say(t('cam_qr_none')); return resolve(); }
          say(t('cam_qr_trying', { n: tryList.length }));
          const attempt = async (h) => { const url = camUrlFor({ ...cam, ip: h.ip }); const img = await fl.call('camera.test', { url, bridgeId: cam.bridgeId }); return { ip: h.ip, url, img }; };
          const okd = await new Promise((res) => { let left = tryList.length; tryList.forEach((h) => attempt(h).then(res, () => { if (--left === 0) res(null); })); });
          if (okd) { cam.ip = okd.ip; cam.url = okd.url; result = okd.img; cam.sceneHash = (await sceneHashOf(okd.img)) || ''; closeDialog(); toast(t('cam_qr_done', { ip: okd.ip })); }
          else say(t('cam_qr_failed'));
        } catch (e) { say(esc(e.message || String(e))); }
        resolve();
      },
    }));
    return result;
  }

  // Scan the shop's Wi-Fi for cameras and fill in the chosen camera's IP (and brand, when the ports give it away).
  function scanDialog(cam, onPick) {
    openDialog({
      html: `<h2>${t('cam_find_title')}</h2><p class="muted">${t('cam_find_hint')}</p><div id="scanRes"><div class="muted">${t('cam_searching')}</div></div>
        <div class="dlg-foot"><button type="button" data-close>${t('close')}</button></div>`,
      async onOpen() {
        let r;
        try { r = await fl.call('camera.scan'); } catch (e) { const el = $('#scanRes'); if (el) el.innerHTML = `<div class="err">${esc(e.message || String(e))}</div>`; return; }
        const el = $('#scanRes'); if (!el) return;
        const found = (r && r.found) || [];
        const kind = { imou: 'Imou / Dahua', rtsp: t('cam_guess_rtsp'), hikvision: 'Hikvision / Ezviz', ipwebcam: t('cam_guess_ipwebcam'), droidcam: 'DroidCam', http: t('cam_guess_http') };
        el.innerHTML = found.length ? `<table class="ledger"><tbody>${found.map((h, i) => `<tr><td><b>${esc(h.ip)}</b><br><small class="muted">${esc(kind[h.guess] || '')} · ${t('cam_ports')} ${h.ports.map(Number).join(', ')}</small></td>
            <td class="rowact"><button type="button" class="primary sm" data-pick="${i}">${t('cam_use')}</button></td></tr>`).join('')}</tbody></table>`
          : `<div class="empty">${t('cam_none_found')}</div>`;
        $$('[data-pick]', el).forEach((b) => (b.onclick = () => {
          const h = found[+b.dataset.pick];
          cam.ip = h.ip;
          if (['imou', 'hikvision', 'ipwebcam', 'droidcam'].includes(h.guess)) cam.preset = h.guess;
          else if (!CAM_PRESETS[cam.preset] || CAM_PRESETS[cam.preset].custom) cam.preset = 'imou';
          if (!cam.user && CAM_PRESETS[cam.preset]) cam.user = CAM_PRESETS[cam.preset].user;
          cam.url = camUrlFor(cam);
          closeDialog();
          onPick();
        }));
      },
    });
  }

  async function setCameras(body) {
    let devices = [];
    try {
      // a short camera request makes device names visible
      const st = await navigator.mediaDevices.getUserMedia({ video: true }).catch(() => null);
      devices = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput');
      if (st) st.getTracks().forEach((x) => x.stop());
    } catch (e) {}
    let bridgeList = [];
    try { bridgeList = await fl.call('bridge.list'); } catch (e) {}
    let helper = null; // who reads Wi-Fi cameras here: the app itself (desktop, Android) or the PC Camera Helper
    try { helper = await fl.call('camera.helper'); } catch (e) {}
    const canScan = !!(helper && helper.available);
    const local = S.app.local;
    let cams = JSON.parse(JSON.stringify(local.cameras || []));
    const bridgeOpts = (sel) => `<option value="">${t('bridge_choose')}</option>` + bridgeList.map((b) => `<option value="${esc(b.id)}" ${b.id === sel ? 'selected' : ''}>${esc(b.name)} — ${b.online ? t('bridge_online') : t('bridge_offline')}</option>`).join('');
    const draw = () => {
      body.innerHTML = `<h2>${t('set_cameras')}</h2><div id="camList">${cams.map((c, i) => `<div class="cam-cfg" data-i="${i}">
          <div class="head"><input class="cname" value="${esc(c.name)}" placeholder="${t('cam_name')}"><label class="check" style="display:flex;gap:6px;white-space:nowrap"><input type="checkbox" class="cen" ${c.enabled ? 'checked' : ''}> ${t('cam_enabled')}</label><button type="button" class="danger crm">${t('cam_remove')}</button></div>
          ${c.kind === 'webcam' ? `<label class="${NATIVE ? 'hidden' : ''}">${t('cam_device')}<select class="cdev"><option value="">${t(isPhone ? 'cam_lens_auto' : 'printer_default')}</option>${devices.map((d, j) => `<option value="${esc(d.deviceId)}" ${d.deviceId === c.deviceId ? 'selected' : ''}>${esc(d.label || 'Camera ' + (j + 1))}</option>`).join('')}</select></label>
               ${isPhone ? `<label>${t('cam_lens')}<select class="cface"><option value="environment" ${c.facing !== 'user' ? 'selected' : ''}>${t('cam_lens_back')}</option><option value="user" ${c.facing === 'user' ? 'selected' : ''}>${t('cam_lens_front')}</option></select></label>${NATIVE ? '' : `<small class="muted">${t('cam_lens_hint')}</small>`}` : ''}`
            : (() => {
              const pk = CAM_PRESETS[c.preset] ? c.preset : 'custom', pr = CAM_PRESETS[pk];
              return `${ONLINE_WEB ? `<label>${t('bridge')}<select class="cbr">${bridgeOpts(c.bridgeId)}</select></label>` : ''}
               <label>${t('cam_brand')}<select class="cpreset">${Object.entries(CAM_PRESETS).map(([k, p]) => `<option value="${k}" ${k === pk ? 'selected' : ''}>${k === 'custom' ? t('cam_other') : esc(p.label)}</option>`).join('')}</select></label>
               ${pr.custom ? `<label>${t('cam_url')}<input class="curl" value="${esc(c.url || '')}" placeholder="rtsp://" autocomplete="off"></label><small class="muted">${t('cam_url_hint')}</small>`
                 : `<label>${t('cam_ip')}<div class="paidrow"><input class="cip" value="${esc(c.ip || '')}" placeholder="192.168.1.20" inputmode="decimal" autocomplete="off">${canScan ? `<button type="button" class="cscan">${t('cam_find')}</button>` : ''}</div></label>
                 ${canScan && CAN_CAM_SCAN ? `<button type="button" class="cqr">${ICON.scan}<span>${t('cam_qr')}</span></button>` : ''}
                 ${canScan ? `<button type="button" class="cqr cqrp"><span>🖼 ${t('cam_qr_photo')}</span></button>` : ''}
                 ${pr.noAuth ? '' : `<div class="grid2"><label>${t('cam_user')}<input class="cuser" value="${esc(c.user != null ? c.user : pr.user)}" autocomplete="off"></label><label>${t('cam_pass')}<input class="cpass" type="password" value="${esc(c.pass || '')}" autocomplete="new-password"></label></div>`}
                 ${pr.sub ? `<label>${t('cam_res')}<select class="cres">${RES_CHOICES.map((r) => `<option value="${r}" ${resOf(c) === r ? 'selected' : ''}>${t('cam_res_' + r)}</option>`).join('')}</select></label>
                   <small class="muted"><span class="cinfo" data-id="${esc(c.id)}">${S.camInfo && S.camInfo.get(c.id) ? t('cam_res_now', { v: resText(S.camInfo.get(c.id)) }) : ''}</span>
                   ${c.mainRes ? ' ' + t('cam_res_main', { v: resText({ width: c.mainRes.w, height: c.mainRes.h, fps: c.mainRes.fps }) }) : ''}${c.subRes ? ' ' + t('cam_res_sub', { v: resText({ width: c.subRes.w, height: c.subRes.h, fps: c.subRes.fps }) }) : ''}
                   ${c.mainBad ? ' ' + t('cam_res_too_big') + '.' : ''} ${t('cam_res_hint')}</small>` : ''}
                 ${pr.dvr ? `<div class="grid2 cdvr-row"><label>${t('cam_channel')}<input class="cch" type="number" min="1" max="64" inputmode="numeric" value="${c.channel || 1}"></label><div style="align-self:end"><button type="button" class="cnextch">${t('cam_next_channel')}</button></div></div><small class="muted">${t('cam_channel_hint')}</small>` : ''}
                 <small class="muted">${t('cam_help_' + pk)}</small>`}
               <div class="grid2"><label>${t('cam_fps')}<input class="cfps" type="number" min="1" max="10" value="${c.fps || 4}"></label><div style="align-self:end"><button type="button" class="ctest">${t('cam_test')}</button></div></div><div class="ctestres"></div>`;
            })()}
          <label>${t('cam_role')}<select class="crole"><option value="door" ${camRole(c) === 'door' ? 'selected' : ''}>${t('cam_role_door')}</option><option value="counter" ${camRole(c) === 'counter' ? 'selected' : ''}>${t('cam_role_counter')}</option></select><small class="muted" style="font-weight:400">${t('cam_role_hint')}</small></label>
          <div class="czone-row"><span>${c.zone ? `<b>${t('zone_on')}</b>` : t('zone_off')}</span><button type="button" class="czone">${t(c.zone ? 'zone_change' : 'zone_set')}</button></div>
        </div>`).join('')}</div>
        ${OFFLINE && helper && !helper.native && !helper.available ? `<div class="helper-box"><b>${t('helper_title')}</b><p class="muted" style="margin:4px 0 8px">${t('helper_body')}</p><button type="button" id="helperRecheck">${t('helper_check')}</button></div>` : ''}
        <div class="actions"><button id="addWeb">${t(isPhone ? 'cam_add_phone' : 'cam_add_webcam')}</button><button id="addStream">${t('cam_add_wifi')}</button><span style="flex:1"></span><button class="primary" id="camSave">${t('save')}</button></div>
        ${OFFLINE ? `<p class="muted" style="margin-top:14px">${t('cctv_offline_hint')}</p>` : `<h2 style="margin-top:26px">${t('bridges')}</h2>`}
        <div class="${OFFLINE ? 'hidden' : ''}">
        ${!WEB ? `<label class="check" style="display:flex;gap:8px;align-items:flex-start;margin-bottom:4px"><input type="checkbox" id="hostBridge" ${local.bridgeHost && local.bridgeHost.enabled ? 'checked' : ''}> <span>${t('bridge_host')}<br><small class="muted">${t('bridge_host_hint')}</small></span></label>` : ''}
        ${bridgeList.length ? `<table><tbody>${bridgeList.map((b) => `<tr><td><b>${esc(b.name)}</b><br><small class="muted">${esc(b.version || '')}</small></td><td><span class="chip ${b.online ? 'clear' : 'owes'}">${b.online ? t('bridge_online') : t('bridge_offline')}</span></td><td><button data-rmb="${esc(b.id)}" class="danger">${t('cam_remove')}</button></td></tr>`).join('')}</tbody></table>` : `<p class="muted">${t('bridge_none')}</p>`}
        <div class="actions" style="margin-top:10px"><button id="pairBridge">${t('bridge_pair')}</button></div></div>`;
      const read = () => $$('.cam-cfg', body).forEach((el) => {
        const c = cams[+el.dataset.i];
        c.name = $('.cname', el).value; c.enabled = $('.cen', el).checked;
        const ro = $('.crole', el); if (ro) c.role = ro.value;
        if (c.kind === 'webcam') { c.deviceId = $('.cdev', el).value; const f = $('.cface', el); if (f) c.facing = f.value; }
        else {
          const v = (sel) => { const x = $(sel, el); return x ? x.value : undefined; };
          c.preset = v('.cpreset') || 'custom';
          if (CAM_PRESETS[c.preset].custom) c.url = (v('.curl') || '').trim();
          else {
            c.ip = (v('.cip') || '').trim();
            if ($('.cuser', el)) { c.user = v('.cuser').trim(); c.pass = v('.cpass'); }
            const ch = $('.cch', el); if (ch) c.channel = Math.min(64, Math.max(1, Math.round(+ch.value || 1)));
            const rs = $('.cres', el);
            if (rs) {
              if (rs.value !== resOf(c)) { c.mainBad = false; c.hdAuto = rs.value === 'auto' && NATIVE; } // a new choice: try again
              c.res = rs.value;
              const i = cams.indexOf(c);
              c.sub = subFor(c, cams.slice(0, i).filter((x) => x.kind === 'stream' && x.sub === false && resOf(x) === 'auto').length);
            }
            c.url = camUrlFor(c);
          }
          c.fps = Math.max(1, Math.min(10, +v('.cfps') || 4));
          const br = $('.cbr', el); if (br) c.bridgeId = br.value;
        }
      });
      $$('.crm', body).forEach((b) => (b.onclick = () => { read(); cams.splice(+b.closest('.cam-cfg').dataset.i, 1); draw(); }));
      $$('.ctest', body).forEach((b) => (b.onclick = async () => {
        read();
        const el = b.closest('.cam-cfg'), res = $('.ctestres', el), c = cams[+el.dataset.i];
        if (ONLINE_WEB && !c.bridgeId) { res.innerHTML = `<small class="err">${t('bridge_needed')}</small>`; return; }
        res.innerHTML = `<small>${t('cam_testing')}</small>`;
        try { const img = await fl.call('camera.test', { url: c.url, bridgeId: c.bridgeId }); res.innerHTML = `<small class="minus">${t('cam_test_ok')}</small><br><img src="${img}">`; sceneHashOf(img).then((h) => { if (h) c.sceneHash = h; }); }
        catch (e) { const m = String(e.message || e); res.innerHTML = `<small class="err">${esc(/^[a-z_]+$/.test(m) ? t(m) : m)}</small>`; }
      }));
      $('#addWeb').onclick = () => { read(); cams.push({ id: crypto.randomUUID(), name: (isPhone ? t('cam_phone_name') : 'Camera') + ' ' + (cams.length + 1), kind: 'webcam', deviceId: isPhone ? '' : (devices[0] || {}).deviceId || '', facing: 'environment', enabled: true }); draw(); };
      $('#addStream').onclick = () => {
        read();
        const online = bridgeList.find((b) => b.online) || bridgeList[0];
        cams.push({ id: crypto.randomUUID(), name: t('cam_wifi_name') + ' ' + (cams.length + 1), kind: 'stream', preset: 'imou', ip: '', user: 'admin', pass: '', res: NATIVE ? 'auto' : 'low', sub: !NATIVE || cams.filter((x) => x.kind === 'stream' && x.sub === false).length >= MAX_HD, hdAuto: NATIVE, url: '', fps: 4, enabled: true, bridgeId: ONLINE_WEB && online ? online.id : '' });
        draw();
      };
      $$('.cpreset', body).forEach((sel) => (sel.onchange = () => {
        read();
        const c = cams[+sel.closest('.cam-cfg').dataset.i], p = CAM_PRESETS[sel.value];
        if (p && !p.custom && !c.user) c.user = p.user;
        if (p && !p.custom) c.url = camUrlFor(c);
        draw();
      }));
      $$('.cnextch', body).forEach((b) => (b.onclick = () => {
        read();
        const c = cams[+b.closest('.cam-cfg').dataset.i];
        if (cams.length >= 8) { toast(t('cam_max'), 'bad'); return; }
        const n = { ...c, id: crypto.randomUUID(), channel: (c.channel || 1) + 1, zone: null, sceneHash: '', mainRes: undefined, subRes: undefined, hdOk: false, mainBad: false };
        n.name = `${t('cam_wifi_name')} ${cams.length + 1} (${t('cam_channel')} ${n.channel})`;
        n.url = camUrlFor(n);
        cams.push(n); draw();
      }));
      $$('.czone', body).forEach((b) => (b.onclick = () => { read(); const c = cams[+b.closest('.cam-cfg').dataset.i]; zoneDialog(c, () => draw()); }));
      $$('.cqr', body).forEach((b) => (b.onclick = async () => {
        read();
        const el = b.closest('.cam-cfg'), c = cams[+el.dataset.i];
        const done = await stickerConnect(c, b.classList.contains('cqrp'));
        draw();
        if (done) { const res = $('.ctestres', $(`.cam-cfg[data-i="${cams.indexOf(c)}"]`)); if (res) res.innerHTML = `<small class="minus">${t('cam_test_ok')}</small><br><img src="${done}">`; }
      }));
      $$('.cscan', body).forEach((b) => (b.onclick = () => { read(); scanDialog(cams[+b.closest('.cam-cfg').dataset.i], () => draw()); }));
      const hr = $('#helperRecheck'); if (hr) hr.onclick = () => renderSettings();
      $('#camSave').onclick = async () => {
        read();
        if (ONLINE_WEB && cams.some((c) => c.kind === 'stream' && c.enabled && !c.bridgeId)) { toast(t('bridge_needed'), 'bad'); return; }
        const missing = cams.find((c) => c.kind === 'stream' && c.enabled && !c.url);
        if (missing) { toast(t('cam_need_ip', { name: missing.name }), 'bad'); return; }
        await saveLocal({ cameras: cams.slice(0, 8) }); applyCameras(); toast(t('saved'));
      };
      const hb = $('#hostBridge');
      if (hb) hb.onchange = async () => { await saveLocal({ bridgeHost: { enabled: hb.checked } }); setTimeout(() => renderSettings(), 2500); };
      $$('[data-rmb]', body).forEach((b) => (b.onclick = async () => {
        const br = bridgeList.find((x) => x.id === b.dataset.rmb);
        if (!confirm(t('bridge_remove_confirm', { name: br ? br.name : '' }))) return;
        await call('bridge.remove', { id: b.dataset.rmb });
        renderSettings();
      }));
      $('#pairBridge').onclick = async () => {
        const r = await call('bridge.pairCode');
        const pretty = r.code.slice(0, 4) + ' ' + r.code.slice(4);
        openDialog({ html: `<h2>${t('bridge_code_title')}</h2><p>${t('bridge_code_help')}</p><div style="font:700 40px ui-monospace,Consolas,monospace;letter-spacing:4px;text-align:center;background:var(--soft);border-radius:12px;padding:16px">${pretty}</div>
          <div class="dlg-foot"><button type="button" class="primary" data-close>${t('close')}</button></div>`, onClose: () => renderSettings() });
      };
    };
    draw();
  }

  function setRecognition(body) {
    const r = S.app.local.recognition;
    body.innerHTML = `<h2>${t('set_recognition')}</h2><form class="form" id="recForm">
      <label>${t('rec_threshold')}: <span id="thv"></span><input type="range" name="threshold" min="0.35" max="0.65" step="0.01" value="${r.threshold}">
        <div style="display:flex;justify-content:space-between"><small>${t('rec_strict')}</small><small>${t('rec_loose')}</small></div><small class="muted" style="font-weight:400">${t('rec_threshold_hint')}</small></label>
      <label>${t('rec_mode')}<select name="mode"><option value="fast">${t('rec_fast')}</option><option value="accurate">${t('rec_accurate')}</option></select></label>
      <label>${t('rec_visit_gap')}<input name="gap" type="number" min="1" max="1440" value="${r.visitGapMin}"></label>
      <label>${t('rec_pass_sec')}<input name="passSec" type="number" min="2" max="600" value="${r.passSec || 10}"><small class="muted" style="font-weight:400">${t('rec_pass_hint')}</small></label>
      <label>${t('rec_summary_at')}<input name="summaryAt" type="time" value="${esc(r.summaryAt === 'off' ? '' : r.summaryAt || '21:00')}"><small class="muted" style="font-weight:400">${t('rec_summary_hint')}</small></label>
      ${(() => { const w = accuracy(7), m = accuracy(30); return `<div class="acc-box"><b>${t('acc_title')}</b><div>${t('acc_line', { days: 7, rec: w.rec, corr: w.corr, pct: w.pct == null ? '—' : w.pct + '%' })}</div><div>${t('acc_line', { days: 30, rec: m.rec, corr: m.corr, pct: m.pct == null ? '—' : m.pct + '%' })}</div><small class="muted">${t('acc_hint')}</small></div>`; })()}
      <label class="check"><input type="checkbox" name="sound" ${r.sound ? 'checked' : ''}> ${t('rec_sound')}</label>
      <label class="check"><input type="checkbox" name="learn" ${r.learn !== false ? 'checked' : ''}> ${t('rec_learn')}<small class="muted" style="display:block;font-weight:400">${t('rec_learn_hint')}</small></label>
      <label class="check"><input type="checkbox" name="greet" ${r.greet ? 'checked' : ''}> ${t('rec_greet')}</label>
      <label class="check"><input type="checkbox" name="greetDue" ${r.greetDue !== false ? 'checked' : ''}> ${t('rec_greet_due')}</label>
      ${can('settings.manage') ? `<label>${t('high_due_setting')}<input name="highdue" inputmode="decimal" value="${highDueThreshold() ? esc(M.toInputString(highDueThreshold())) : ''}" placeholder="${t('high_due_off')}"></label>` : ''}
      ${can('settings.manage') ? `<label>${t('round_off_setting')}<select name="roundto">${[['0', t('round_off_none')], ['100', t('round_nearest', { n: '৳1' })], ['500', t('round_nearest', { n: '৳5' })], ['1000', t('round_nearest', { n: '৳10' })]].map(([v, l]) => `<option value="${v}" ${String((S.settings.counter || {}).roundTo || '0') === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>` : ''}
      ${can('settings.manage') && !(S.bio && S.bio.supported) ? `<label>${t('idle_lock')}<input name="idle" type="number" min="0" max="240" value="${S.app.local.idleLockMin || 0}"></label>` : ''}
      <div><button class="primary">${t('save')}</button></div></form>`;
    const f = $('#recForm');
    f.mode.value = r.mode;
    const thv = () => { $('#thv').textContent = digits((+f.threshold.value).toFixed(2)); };
    f.threshold.oninput = thv; thv();
    f.onsubmit = async (e) => {
      e.preventDefault();
      const patch = { recognition: { ...r, threshold: +f.threshold.value, mode: f.mode.value, visitGapMin: Math.max(1, +f.gap.value || 2), gapReviewed: true, passSec: Math.max(2, Math.min(600, +f.passSec.value || 10)), summaryAt: f.summaryAt.value || 'off', sound: f.sound.checked, learn: f.learn.checked, engine: f.engine ? f.engine.value : r.engine, greet: f.greet.checked, greetDue: f.greetDue.checked } };
      if (f.idle) patch.idleLockMin = Math.max(0, +f.idle.value || 0);
      if (f.highdue || f.roundto) {
        const value = {};
        if (f.highdue) value.highDue = String(String(f.highdue.value).trim() ? M.toPaisa(f.highdue.value) : 0);
        if (f.roundto) value.roundTo = String(f.roundto.value || '0');
        try { S.settings = await call('svc.saveSettings', { key: 'counter', value }, { quiet: true }); } catch (e) {}
      }
      await saveLocal(patch);
    };
  }

  /** Settings > Privacy & data > Fingerprint unlock (only on a phone with a fingerprint saved). */
  async function setFingerprint(body) {
    const st = S.bio || {}, me = S.app.me, owner = me.role === 'owner', canLock = can('settings.manage');
    const cur = Number(S.app.local.idleLockMin) || 0;
    const mins = [1, 2, 5, 10]; if (cur && !mins.includes(cur)) mins.push(cur);
    const sw = (id, on, dis) => `<label class="sw"><input type="checkbox" id="${id}" ${on ? 'checked' : ''} ${dis ? 'disabled' : ''}><i></i></label>`;
    const row = (icon, title, sub, ctl) => `<div class="bio-row"><span class="bi">${icon}</span><div class="bt"><b>${title}</b>${sub ? `<small>${sub}</small>` : ''}</div>${ctl}</div>`;
    const I = (d) => `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
    body.innerHTML = `<h2>${t('bio_page')}</h2><p class="muted" style="margin-top:-6px">${esc(me.name)} (${t('role_' + me.role)}) · ${t('bio_this_phone')}</p>
      ${st.changed ? `<div class="bio-msg">${t('bio_changed')}</div>` : ''}
      <div class="bio-rows">
        ${st.allowed ? row(ICON_FP, t('bio_unlock'), t('bio_unlock_sub'), sw('bioOn', st.enabled)) : ''}
        ${row(I('<path d="M12 3 5 5.8v5.7c0 4.3 2.9 7.5 7 9 4.1-1.5 7-4.700 7-9V5.800z"/><path d="M12 9v4"/><path d="M12 16v.1"/>'), t('bio_ask'), t('bio_ask_sub'), sw('bioAsk', st.ask))}
        ${row(I('<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>'), t('bio_autolock'), '', `<select id="bioLock" ${canLock ? '' : 'disabled'}>${mins.sort((a, b) => a - b).map((m) => `<option value="${m}" ${m === cur ? 'selected' : ''}>${t('bio_after_min', { n: m })}</option>`).join('')}<option value="0" ${cur ? '' : 'selected'}>${t('bio_never')}</option></select>`)}
        ${owner ? row(I('<circle cx="9" cy="8.5" r="3.2"/><path d="M3 19.500c.4-3.300 2.800-5.200 6-5.200s5.600 1.900 6 5.200"/><path d="M15.500 5.600a3.200 3.200 0 0 1 0 5.800"/><path d="M17.500 14.700c2 .7 3.200 2.300 3.500 4.800"/>'), t('bio_staff'), t('bio_staff_sub'), sw('bioStaff', st.allowStaff)) : ''}
      </div>
      <div class="bio-note"><b>${t('bio_note1')}</b><small>${t('bio_note1_sub')}</small></div>
      <div class="bio-note"><b>${t('bio_note2')}</b><small>${t('bio_note2_sub')}</small></div>`;
    const again = async () => { await refreshBio(); if (S.settingsTab === 'fingerprint') renderSettings(); };
    const on = $('#bioOn');
    if (on) on.onchange = async () => {
      if (!on.checked) { await call('bio.disable'); toast(t('bio_off_done')); return again(); }
      on.checked = false; // stays off until the PIN and one fingerprint check both pass
      let res = null;
      await askPin(t('bio_unlock'), async (pin) => { res = await fl.call('bio.enable', { pin, ...bioTexts() }); });
      if (res && res.result === 'ok') toast(t('bio_on_done'));
      else if (res && res.result !== 'cancel' && res.result !== 'usePin') toast(t('bio_on_failed'), 'bad');
      again();
    };
    $('#bioAsk').onchange = async (e) => {
      const want = e.target.checked;
      if (!want && !(await sure())) { e.target.checked = true; return; } // switching the extra check off is itself a sensitive action
      await call('bio.setAsk', { on: want }); again();
    };
    const lk = $('#bioLock'); if (lk && canLock) lk.onchange = async () => { await saveLocal({ idleLockMin: Math.max(0, +lk.value || 0) }); setupIdleLock(); toast(t('saved')); };
    const stf = $('#bioStaff'); if (stf) stf.onchange = async () => { await call('bio.allowStaff', { on: stf.checked }); await refreshState(); again(); };
  }
  async function setPrivacy(body) {
    const retention = (S.settings && S.settings.privacy && S.settings.privacy.faceRetentionMonths) || '12';
    const canManage = can('settings.manage');
    const months = [['0', t('retention_off')], ['6', t('months_n', { n: 6 })], ['12', t('months_n', { n: 12 })], ['24', t('months_n', { n: 24 })]];
    body.innerHTML = `<h2>${t('set_privacy')}</h2>
      ${S.bio && S.bio.supported ? `<button type="button" class="bio-link" id="bioOpen"><span class="bi">${ICON_FP}</span><span class="bl"><b>${t('bio_page')}</b><small>${t(S.bio.enabled ? 'bio_state_on' : 'bio_state_off')}</small></span><i>›</i></button>` : ''}
      <div class="form">
        <label class="check"><input type="checkbox" id="hideAmt" ${amountsHidden() ? 'checked' : ''}> ${t('hide_amounts')}</label>
        <small class="muted" style="margin-top:-6px">${t('hide_amounts_hint')}</small>
      </div>
      ${statsCfg() ? `<div class="form" style="margin-top:14px">
        <label class="check"><input type="checkbox" id="statsOn" ${S.app.local.statsOff ? '' : 'checked'}> ${t('stats_toggle')}</label>
        <small class="muted" style="margin-top:-6px">${t('stats_toggle_hint')}</small>
      </div>` : ''}
      ${can('customer.delete') ? `<h3 style="margin-top:22px">${t('visit_history_h')}</h3>
      <div class="form"><p class="muted" style="margin:0" id="visitCountTx">${t('visit_history_hint')}</p>
        <div><button type="button" class="danger ghost" id="delAllVisits">${t('del_all_visits')}</button></div></div>` : ''}
      <h3 style="margin-top:22px">${t('retention_title')}</h3>
      <div class="form">
        <label>${t('retention_label')}<select id="ret" ${canManage ? '' : 'disabled'}>${months.map(([v, l]) => `<option value="${v}" ${v === retention ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
        <small class="muted" style="margin-top:-6px">${t('retention_hint')}</small>
        ${canManage ? `<div><button id="purgeNow">${t('purge_now')}</button></div>` : ''}
      </div>
      ${OFFLINE ? '<div id="vaultBox"></div>' : ''}
      <p class="muted" style="margin-top:18px"><small>${t('privacy_law_note')}</small></p>`;
    if (OFFLINE) renderVault();
    const bo = $('#bioOpen'); if (bo) bo.onclick = () => { S.settingsTab = 'fingerprint'; S.settingsOpen = true; renderSettings(); backGuard(); };
    const dav = $('#delAllVisits');
    if (dav) {
      fl.call('svc.visitCount').then((n) => { const el = $('#visitCountTx'); if (el) el.textContent = t('visit_history_count', { n }); }).catch(() => {});
      dav.onclick = async () => {
        const n = await fl.call('svc.visitCount');
        if (!n) { toast(t('del_visits_none')); return; }
        if (!confirm(t('del_all_visits_confirm', { n }))) return;
        const r = await call('svc.deleteVisits', { all: true });
        toast(t('del_visits_done', { n: r.deleted })); reloadCustomers(); renderSettings();
      };
    }
    $('#hideAmt').onchange = async (e) => { await saveLocal({ hideAmounts: e.target.checked }); };
    if ($('#statsOn')) $('#statsOn').onchange = async (e) => { await saveLocal({ statsOff: !e.target.checked }); if (e.target.checked) { localStorage.setItem('fl.statsNoticed', '1'); } };
    const ret = $('#ret');
    if (ret && canManage) ret.onchange = async () => { S.settings = await call('svc.saveSettings', { key: 'privacy', value: { faceRetentionMonths: ret.value } }); toast(t('saved')); };
    const pn = $('#purgeNow');
    if (pn) pn.onclick = async () => { if (!(await sure())) return; const r = await call('privacy.purgeNow'); toast(r.purged ? t('purged_toast', { n: r.purged }) : t('purged_none')); reloadCustomers(); reloadDetail(); };
  }

  async function renderVault() {
    const box = $('#vaultBox'); if (!box) return;
    let st; try { st = await fl.call('vault.status'); } catch (e) { return; }
    const owner = can('settings.manage');
    box.innerHTML = `<h3 style="margin-top:22px">${t('device_protection')}</h3>
      <p class="muted" style="margin-top:-4px">${t('vault_hint')}</p>
      ${!st.supported ? `<p class="muted">${t('vault_unsupported')}</p>`
        : st.protected ? `<p class="minus">✓ ${t('vault_on')}</p>${owner ? `<div class="actions"><button id="vChange">${t('vault_change')}</button><button class="danger" id="vOff">${t('vault_off')}</button></div>` : ''}`
        : `<div class="actions">${owner ? `<button class="primary" id="vOn">${t('vault_turn_on')}</button>` : `<span class="muted">${t('owner_only')}</span>`}</div>`}`;
    const on = $('#vOn'); if (on) on.onclick = vaultEnableDialog;
    const ch = $('#vChange'); if (ch) ch.onclick = vaultChangeDialog;
    const off = $('#vOff'); if (off) off.onclick = vaultDisableDialog;
  }
  function vaultEnableDialog() {
    openDialog({
      html: `<h2>${t('vault_turn_on')}</h2><p class="muted">${t('vault_set_hint')}</p>
        <label>${t('set_passcode')}<input type="password" name="p1" autocomplete="new-password"></label>
        <label>${t('confirm_passcode')}<input type="password" name="p2" autocomplete="new-password"></label>${foot(t('vault_turn_on'))}`,
      async onSubmit(f) {
        if (f.p1.value.trim().length < 4) fail(t('passcode_short'));
        if (f.p1.value !== f.p2.value) fail(t('passcodes_differ'));
        const r = await call('vault.enable', { passcode: f.p1.value }, { quiet: true });
        showRecoveryCode(r.recoveryCode);
        renderVault();
      },
    });
  }
  function showRecoveryCode(code) {
    openDialog({
      html: `<h2>${t('recovery_code')}</h2><p>${t('recovery_code_hint')}</p>
        <div class="keybox" style="font-size:20px;letter-spacing:2px;text-align:center;user-select:all">${esc(code)}</div>
        <div class="actions" style="margin-top:10px"><button type="button" id="cpRec">${t('copy')}</button></div>
        <label class="check"><input type="checkbox" name="saved"> ${t('recovery_saved')}</label>${foot(t('done'))}`,
      onOpen() { $('#cpRec').onclick = () => { navigator.clipboard && navigator.clipboard.writeText(code); toast(t('copied')); }; },
      onSubmit(f) { if (!f.saved.checked) fail(t('recovery_confirm')); },
    });
  }
  function vaultChangeDialog() {
    openDialog({
      html: `<h2>${t('vault_change')}</h2>
        <label>${t('current_passcode')}<input type="password" name="cur" autocomplete="current-password"></label>
        <label>${t('new_passcode')}<input type="password" name="n1" autocomplete="new-password"></label>
        <label>${t('confirm_passcode')}<input type="password" name="n2" autocomplete="new-password"></label>${foot(t('save'))}`,
      async onSubmit(f) {
        if (f.n1.value.trim().length < 4) fail(t('passcode_short'));
        if (f.n1.value !== f.n2.value) fail(t('passcodes_differ'));
        await call('vault.changePasscode', { current: f.cur.value, next: f.n1.value }, { quiet: true });
        toast(t('saved'));
      },
    });
  }
  function vaultDisableDialog() {
    openDialog({
      html: `<h2>${t('vault_off')}</h2><p class="muted">${t('vault_off_hint')}</p>
        <label>${t('unlock_secret')}<input type="password" name="secret" autocomplete="current-password"></label>${foot(t('vault_off'))}`,
      async onSubmit(f) {
        await call('vault.disable', { secret: f.secret.value }, { quiet: true });
        toast(t('vault_off_done'));
        renderVault();
      },
    });
  }

  async function setStaff(body) {
    const list = await call('svc.listStaff');
    body.innerHTML = `<h2>${t('set_staff')}</h2><table><thead><tr><th>${t('staff_name')}</th><th>${t('role')}</th><th>${t('active')}</th><th></th></tr></thead><tbody>
      ${list.map((s) => `<tr><td><div class="who">${staffImg(s)}<span>${esc(s.name)}</span></div></td><td>${t('role_' + s.role)}</td><td>${s.active ? '✓' : '—'}</td><td><button data-sid="${esc(s.id)}">${t('edit')}</button></td></tr>`).join('')}</tbody></table><br>
      <button class="primary" id="addStaff">${t('staff_add')}</button>`;
    const dialog = (s) => openDialog({
      html: `<h2>${t('staff_title')}</h2>
        <div class="pphoto"><div class="pphoto-box" id="spBox"><span class="pphoto-none">${t('photo_none')}</span></div>
          <div class="pphoto-btns"><button type="button" id="spCam">📷 ${t('photo_take')}</button><button type="button" id="spGal">🖼 ${t('photo_gallery')}</button><button type="button" class="ghost hidden" id="spDel">${t('photo_remove')}</button></div>
          <input type="file" id="spCamIn" accept="image/*" capture="user" hidden><input type="file" id="spGalIn" accept="image/*" hidden></div>
        <label>${t('staff_name')}<input name="name" value="${esc(s ? s.name : '')}"></label>
        <label>${t('role')}<select name="role"><option value="cashier">${t('role_cashier')}</option><option value="manager">${t('role_manager')}</option><option value="owner">${t('role_owner')}</option></select></label>
        <label>${s ? t('new_pin') : t('pin')}<input name="pin" type="password" inputmode="numeric" autocomplete="new-password"></label>
        ${s ? `<label class="check"><input type="checkbox" name="active" ${s.active ? 'checked' : ''}> ${t('active')}</label>` : ''}${foot()}`,
      onOpen(f) {
        f.role.value = s ? s.role : 'cashier';
        f._photo = undefined; // undefined = unchanged, '' = removed, data URL = new
        const show = (src) => { $('#spBox').innerHTML = src ? `<img src="${src}" alt="">` : `<span class="pphoto-none">${t('photo_none')}</span>`; $('#spDel').classList.toggle('hidden', !src); };
        if (s && s.photo) show(s.photo);
        const picked = async (inp) => {
          const file = inp.files && inp.files[0]; inp.value = '';
          if (!file) return;
          try { f._photo = await smallPicture(file); show(f._photo); } catch (e) { toast(e.message || t('photo_failed'), 'bad'); }
        };
        $('#spCam').onclick = () => $('#spCamIn').click();
        $('#spGal').onclick = () => $('#spGalIn').click();
        $('#spCamIn').onchange = (e) => picked(e.target);
        $('#spGalIn').onchange = (e) => picked(e.target);
        $('#spDel').onclick = () => { f._photo = ''; show(''); };
      },
      async onSubmit(f) {
        if (!f.name.value.trim()) fail(t('name_needed'));
        await call('svc.saveStaff', { id: s && s.id, name: f.name.value, role: f.role.value, pin: f.pin.value || undefined, active: f.active ? f.active.checked : true, ...(f._photo !== undefined ? { photo: f._photo } : {}) }, { quiet: true });
        toast(t('saved')); renderSettings();
      },
    });
    $$('[data-sid]', body).forEach((b) => (b.onclick = () => dialog(list.find((x) => x.id === b.dataset.sid))));
    $('#addStaff').onclick = () => dialog(null);
  }

  function setSms(body) {
    const s = S.settings.sms, u = S.app.smsUsage;
    body.innerHTML = `<h2>${t('set_sms')}</h2><form class="form" id="smsForm">
      ${u ? `<div class="banner info">${t('sms_usage', { used: u.used, quota: u.quota })}</div>` : ''}
      <label>${t('sms_template_bn')}<textarea name="bn" rows="3">${esc(s.template_bn)}</textarea></label>
      <label>${t('sms_template_en')}<textarea name="en" rows="3">${esc(s.template_en)}</textarea></label>
      <small class="muted">${esc(t('sms_vars'))}</small>
      <label>${t('sms_default_lang')}<select name="lang"><option value="bn">বাংলা</option><option value="en">English</option></select></label>
      <div><button class="primary">${t('save')}</button></div></form>`;
    const f = $('#smsForm');
    f.lang.value = s.lang;
    f.onsubmit = async (e) => { e.preventDefault(); S.settings = await call('svc.saveSettings', { key: 'sms', value: { template_bn: f.bn.value, template_en: f.en.value, lang: f.lang.value } }); toast(t('saved')); };
  }

  async function setPrinter(body) {
    const p = S.app.local.printer;
    const printers = await fl.call('print.printers').catch(() => []);
    body.innerHTML = `<h2>${t('set_printer')}</h2><form class="form" id="prForm">
      <label class="${WEB ? 'hidden' : ''}">${t('printer')}<select name="dev"><option value="">${t('printer_default')}</option>${printers.map((x) => `<option value="${esc(x.name)}">${esc(x.name)}</option>`).join('')}</select></label>
      <label>${t('paper')}<select name="paper"><option value="80mm">80 mm</option><option value="58mm">58 mm</option><option value="A4">A4</option></select></label>
      <label class="check ${WEB ? 'hidden' : ''}"><input type="checkbox" name="silent" ${p.silent ? 'checked' : ''}> ${t('silent_print')}</label>
      <label class="check"><input type="checkbox" name="auto" ${p.autoPrint ? 'checked' : ''}> ${t('auto_print')}</label>
      <div><button class="primary">${t('save')}</button></div></form>`;
    const f = $('#prForm');
    f.dev.value = p.deviceName || ''; f.paper.value = p.paper || '80mm';
    f.onsubmit = async (e) => { e.preventDefault(); await saveLocal({ printer: { deviceName: f.dev.value, paper: f.paper.value, silent: f.silent.checked, autoPrint: f.auto.checked } }); };
  }

  async function setBackup(body) {
    const list = await call('backup.list');
    if (OFFLINE) S.backup = await fl.call('backup.status').catch(() => S.backup);
    const A = (OFFLINE && S.backup && S.backup.auto) || null;
    const autoHtml = !A ? '' : !A.supported ? `<p class="muted">${t('auto_unsupported')}</p>` : `<div class="cam-cfg"><b>${t('auto_backup')}</b>
      <p class="muted" style="margin:0">${t(NATIVE ? 'auto_backup_hint_phone' : 'auto_backup_hint')}</p>
      ${A.folder ? (A.permission === 'granted' ? `<p class="minus" style="margin:0">${t('auto_status', { folder: esc(A.folder), when: A.last ? fmtDate(A.last) : t('never') })}</p>` : `<p class="hint" style="margin:0">${t(NATIVE ? 'auto_paused_phone' : 'auto_paused')}</p>`) : ''}
      ${A.error ? `<p class="err" style="margin:0">${t('auto_failed', { err: esc(A.error) })}</p>` : ''}
      <div class="actions">${A.folder ? (A.permission === 'granted' ? `<button class="primary" id="aNow">${t('auto_now')}</button>` : `<button class="primary" id="aResume">${t('auto_resume')}</button>`) + `<button id="aChoose">${t('auto_change')}</button><button class="danger" id="aOff">${t('auto_off')}</button>` : `<button class="primary" id="aChoose">${t('auto_choose')}</button>`}</div></div>`;
    body.innerHTML = `<h2>${t('set_backup')}</h2><p>${OFFLINE ? t(NATIVE ? 'backup_offline_phone' : 'backup_offline') : WEB ? t('web_backup') : t('backup_auto')}</p>${OFFLINE && S.backup ? `<p><b>${t('last_backup', { when: S.backup.lastExport ? fmtDate(S.backup.lastExport) : t('never') })}</b></p>` : ''}
      ${autoHtml}
      <div class="actions"><button class="${A ? '' : 'primary'}" id="bExp">${t('backup_export')}</button><button id="bImp">${t('backup_restore_file')}</button></div><br>
      <table><tbody>${list.map((b) => `<tr><td>${esc(b.name)}</td><td class="num">${fmtNum(Math.round(b.size / 1024))} KB</td><td><button data-b="${esc(b.name)}">${t('backup_restore')}</button></td></tr>`).join('')}</tbody></table>
      ${can('reports.view') ? `<div class="cam-cfg" style="margin-top:16px"><b>${t('export_data')}</b><p class="muted" style="margin:0">${t('export_hint')}</p>
        <div class="actions"><button id="xJson">${t('export_json')}</button><button id="xCustCsv">${t('export_customers_csv')}</button><button id="xTxCsv">${t('export_tx_csv')}</button></div></div>` : ''}`;
    $('#bExp').onclick = async () => { const p = await call('backup.export'); if (p) toast(t('saved')); if (OFFLINE) { S.backup = await fl.call('backup.status'); renderSettings(); renderBanners(); } };
    $('#bImp').onclick = async () => { if (await sure()) call('backup.restore', {}); };
    const on = (id, fn) => { const b = $(id); if (b) b.onclick = fn; };
    on('#aChoose', async () => { try { await fl.call('backup.auto.choose'); await refreshBackup(); if (S.backup.auto.folder) toast(t('auto_done', { folder: S.backup.auto.folder })); } catch (e) { if (!/abort/i.test((e && (e.name + e.message)) || '')) toast(e.message, 'bad'); } });
    on('#aNow', async () => { await call('backup.auto.run'); await refreshBackup(); toast(t('auto_done', { folder: S.backup.auto.folder })); });
    on('#aResume', async () => { await call('backup.auto.resume'); await refreshBackup(); });
    on('#aOff', async () => { await call('backup.auto.off'); await refreshBackup(); });
    $$('[data-b]', body).forEach((b) => (b.onclick = async () => { if (confirm(t('backup_restore_confirm', { name: b.dataset.b })) && (await sure())) call('backup.restore', { name: b.dataset.b }); }));
    const today = toDateInput(Date.now());
    const saveText = (name, content, ext) => fl.call('file.saveText', { name, content, ext });
    on('#xJson', async () => { if (!(await sure())) return; const d = await call('svc.exportData'); await saveText(`faceledger-export-${today}.json`, JSON.stringify(d, null, 2), 'json'); toast(t('saved')); });
    on('#xCustCsv', async () => { if (!(await sure())) return; const d = await call('svc.exportData'); const rows = [['name', 'phone', 'due', 'credit_limit', 'tags', 'last_visit'], ...d.customers.map((c) => [c.name, c.phone, c.due / 100, c.credit_limit / 100, c.tags, c.last_visit ? toDateInput(c.last_visit) : ''])]; await saveText(`faceledger-customers-${today}.csv`, toCsv(rows), 'csv'); toast(t('saved')); });
    on('#xTxCsv', async () => { if (!(await sure())) return; const d = await call('svc.exportData'); const nm = Object.fromEntries(d.customers.map((c) => [c.id, c.name])); const rows = [['date', 'customer', 'type', 'bill', 'paid', 'note'], ...d.entries.map((e) => [toDateInput(e.at), nm[e.customer_id] || '', e.type, (e.total || e.amount || 0) / 100, (e.paid || 0) / 100, e.note])]; await saveText(`faceledger-transactions-${today}.csv`, toCsv(rows), 'csv'); toast(t('saved')); });
  }

  async function setActivity(body) {
    const rows = await call('svc.auditLog', { limit: 300 });
    // one readable block per entry: money as money, a customer's name instead of an id, long text wrapped
    const MONEY = new Set(['total', 'paid', 'amount', 'due', 'discount', 'roundoff', 'refunded', 'price', 'cost', 'extra', 'limit']);
    const detail = (raw) => {
      let o; try { o = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch (e) { return esc(String(raw || '')); }
      if (!o || typeof o !== 'object') return esc(String(raw || ''));
      return Object.entries(o).map(([k, v]) => {
        if (v == null || v === '') return '';
        if (/Id$/.test(k) || k === 'id') { const c = S.byId.get(v); return c ? esc(c.name) : ''; }
        if (MONEY.has(k) && typeof v === 'number') return `${esc(k)} ${amt(v)}`;
        if (typeof v === 'object') return '';
        return `${esc(k)} ${esc(typeof v === 'number' ? digits(v) : String(v).slice(0, 80))}`;
      }).filter(Boolean).join(' · ');
    };
    body.innerHTML = `<h2>${t('set_activity')}</h2><div class="actlog">${rows.length ? '' : `<div class="rep-none">${t('rep_nothing')}</div>`}
      ${rows.map((r) => `<div class="act"><div class="act-h"><b>${esc(String(r.action || '').replace(/[._]/g, ' '))}</b><small class="muted">${fmtDate(r.created_at)}</small></div><small class="muted">${esc(r.staff || '')}${r.detail ? ' · ' : ''}${detail(r.detail)}</small></div>`).join('')}</div>`;
  }

  // ---------- start ----------
  window.addEventListener('error', (e) => console.error('[ui]', e.error || e.message));
  refreshState().catch((e) => { document.body.innerHTML = '<pre>' + esc(e.stack || e.message) + '</pre>'; });
  window.__fl = { S, visitWhen, get vision() { return vision; }, showCustomer: (id) => showCustomer(id, false, false), recognized: (id, cam) => onRecognized(id, cam, true), maybeSendStats, statsNotice, maybeCheckUpdate }; // for diagnostics/tests
})();
