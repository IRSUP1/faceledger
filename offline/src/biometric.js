// Fingerprint unlock (phone app only). A shortcut for the PIN: the native side (FLBioPlugin) owns the
// rules about when the PIN is required again; this file ties it to the signed-in user.
//
// - Works only for the user who is signed in on this phone; unlocking never changes who that is.
// - The owner may always use it. Other staff only while the owner allows it on this phone.
// - Nothing secret is kept here or in the page: the PIN is checked the usual way and never stored.

function nativeBio() {
  const cap = window.Capacitor;
  return cap && cap.isNativePlatform && cap.isNativePlatform() && cap.Plugins && cap.Plugins.FLBio ? cap : null;
}

export function createBiometric({ backend }) {
  const { sess, svc, db } = backend;
  const cap = () => nativeBio();
  const native = (method, args) => cap().nativePromise('FLBio', method, args || {});
  const OFF = { supported: false, enabled: false, usable: false, needPin: false, reason: '', changed: false, ask: false, allowed: false, allowStaff: false };

  const me = () => sess.staff;
  const allowStaff = () => !!backend.localSettings().bioAllowStaff;
  const allowedFor = (staff) => !!staff && (staff.role === 'owner' || allowStaff());
  const texts = (a) => ({ title: String((a && a.title) || 'Unlock FaceLedger').slice(0, 80), subtitle: String((a && a.subtitle) || '').slice(0, 120), negative: String((a && a.negative) || 'Use PIN').slice(0, 40) });

  async function status() {
    const u = me();
    if (!cap() || !u) return { ...OFF };
    let st;
    try { st = await native('status', { userId: u.id }); } catch (e) { return { ...OFF }; }
    const allowed = allowedFor(u);
    if (st.enabled && !allowed) { // the owner switched staff fingerprints off
      try { await native('disable', { userId: u.id }); } catch (e) { /* next time */ }
      st.enabled = false; st.needPin = false; st.reason = '';
    }
    return {
      supported: !!st.supported, enabled: !!st.enabled, needPin: !!st.needPin, reason: st.reason || '', changed: !!st.changed, ask: !!st.ask,
      allowed, allowStaff: allowStaff(), usable: !!(st.supported && st.enabled && allowed && !st.needPin),
    };
  }

  /** The right PIN was typed for the signed-in user: fingerprint may be used again. */
  function pinEntered() {
    const u = me();
    if (cap() && u) native('pinEntered', { userId: u.id }).catch(() => {});
  }

  function staffRow() {
    const u = me();
    const row = u ? db.getRow('staff', u.id) : null;
    if (!row) { const e = new Error('Please log in'); e.code = 'not_logged_in'; throw e; }
    return row;
  }

  async function disableFor(id, reason) {
    if (!cap() || !id) return;
    try {
      const r = await native('disable', { userId: id });
      if (r && r.wasEnabled) svc.audit('fingerprint.off', id, { reason });
    } catch (e) { /* not on this phone */ }
  }

  const handlers = {
    'bio.status': () => status(),

    /** Unlock the screen for the user who locked it. Never signs anyone else in. */
    'bio.unlock': async (a) => {
      const u = me();
      if (!u || !sess.locked) return { result: 'none' };
      const st = await status();
      if (!st.usable) return { result: st.changed ? 'invalidated' : 'pin', reason: st.reason };
      const r = await native('prompt', { userId: u.id, ...texts(a) });
      // the same user must still be the one behind the lock when the sheet closes
      if (r.result === 'ok' && sess.staff && sess.staff.id === u.id && sess.locked) {
        sess.unlockTrusted();
        svc.audit('unlock.fingerprint', u.id);
        backend.pushState();
      } else if (r.result === 'invalidated') svc.audit('fingerprint.off', u.id, { reason: 'fingerprints changed' });
      return r;
    },

    /** Turn it on for yourself: your own PIN, then one fingerprint check. */
    'bio.enable': async (a) => {
      sess.require('customer.view');
      const u = me();
      if (!cap() || !allowedFor(u)) { const e = new Error('Fingerprint is not allowed for this user on this phone'); e.code = 'forbidden'; throw e; }
      sess.checkPin(staffRow(), String((a && a.pin) || ''));
      await native('pinEntered', { userId: u.id });
      const r = await native('enable', { userId: u.id, ...texts(a) });
      if (r.result === 'ok') svc.audit('fingerprint.on', u.id);
      return r;
    },

    'bio.disable': async () => {
      sess.require('customer.view');
      await disableFor(me().id, 'turned off');
      return true;
    },

    /** "Ask again for sensitive actions": fingerprint if it can be used, otherwise the page asks for the PIN. */
    'bio.confirm': async (a) => {
      sess.require('customer.view');
      const st = await status();
      if (!st.ask) return { result: 'ok', skipped: true };
      if (!st.usable) return { result: 'pin' };
      return native('prompt', { userId: me().id, ...texts(a) });
    },

    /** Check the signed-in user's PIN without changing anything (wrong tries count the same as at the lock screen). */
    'bio.checkPin': async (a) => {
      sess.require('customer.view');
      sess.checkPin(staffRow(), String((a && a.pin) || ''));
      pinEntered();
      return true;
    },

    'bio.setAsk': async (a) => {
      sess.require('customer.view');
      if (cap()) await native('setAsk', { userId: me().id, on: !!(a && a.on) });
      return true;
    },

    /** Owner only: let other staff use their fingerprint on this phone. Off = theirs are turned off here. */
    'bio.allowStaff': async (a) => {
      const u = sess.require('customer.view');
      if (u.role !== 'owner') { const e = new Error('Only the owner can change this'); e.code = 'forbidden'; throw e; }
      const on = !!(a && a.on);
      await backend.handlers['local.set']({ bioAllowStaff: on });
      if (!on && cap()) {
        const owners = db.all("SELECT id FROM staff WHERE deleted = 0 AND role = 'owner'").map((r) => r.id);
        try {
          const r = await native('disableOthers', { keep: owners });
          for (const id of (r && r.disabled) || []) svc.audit('fingerprint.off', id, { reason: 'owner switched staff fingerprints off' });
        } catch (e) { /* nothing was on */ }
      }
      svc.audit('fingerprint.staff', u.id, { allowed: on });
      return true;
    },
  };

  /** Hook the PIN entry points and staff changes that must reset fingerprint. */
  function install() {
    Object.assign(backend.handlers, handlers);
    for (const name of ['auth.login', 'auth.unlock', 'auth.setupOwner']) {
      const orig = backend.handlers[name];
      backend.handlers[name] = async (a) => { const r = await orig(a); pinEntered(); return r; };
    }
    // a changed PIN, or a user who is switched off, loses fingerprint on this phone
    const save = backend.handlers['svc.saveStaff'];
    backend.handlers['svc.saveStaff'] = async (a) => {
      const r = await save(a);
      const id = (a && a.id) || (r && r.id);
      if (a && a.id && (a.pin || a.active === false || a.active === 0)) await disableFor(id, a.pin ? 'PIN changed' : 'user removed');
      return r;
    };
  }

  return { install, status };
}
