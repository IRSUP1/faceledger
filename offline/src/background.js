/*
 * Android app: keep watching the counter with the app in the background or the screen off.
 *
 *  - starts/stops the native watch service (permanent notification, CPU + Wi-Fi locks) whenever
 *    background watching is on, someone is signed in and at least one camera is enabled
 *  - tells the cameras to send fewer pictures while hidden (battery), normal again when shown
 *  - after Android restarted the app (reboot, swiped away), continues as the last user, locked
 *  - customer alerts as notifications; tapping one opens that customer
 * In a normal browser none of this exists and every function is a no-op.
 */
const tr = (k) => (window.I18N && window.I18N.t ? window.I18N.t(k) : k);

export function nativeDevice() {
  const cap = window.Capacitor;
  return cap && cap.isNativePlatform && cap.isNativePlatform() && cap.Plugins && cap.Plugins.FLDevice ? cap : null;
}

// The watch service asks "are you there?" once a minute (see FLWatchService); answering tells it the
// page is alive. No answer for several minutes while the app is hidden makes it load the page again.
if (typeof window !== 'undefined') {
  window.__flBeat = () => { const cap = nativeDevice(); if (cap) cap.nativePromise('FLDevice', 'watchBeat', {}).catch(() => {}); };
}

export function createBackground({ backend, emit }) {
  const cap = nativeDevice();
  let lastKey = '', pending = false;

  const settings = () => backend.localSettings();
  const signedIn = () => !!(backend.sess && backend.sess.staff);
  const cams = () => (settings().cameras || []).filter((c) => c.enabled);

  /** Should the app keep watching while hidden? */
  function watching() {
    if (!cap) return false;
    if (window.__flScanning) return false; // the barcode scanner has the camera for a moment
    const bg = settings().background || {};
    // a camera being recorded keeps the app running too, even with background watching off
    return (bg.watch !== false && signedIn() && cams().length > 0) || (window.__flRecording || 0) > 0;
  }

  // Android only lets the camera service start while the app is on screen: changes made while hidden
  // are applied when the app is shown again.
  function apply() {
    if (!cap) return;
    if (document.hidden) { pending = true; return; }
    pending = false;
    const on = watching();
    const camera = on && cams().some((c) => c.kind === 'webcam');
    const lang = (window.I18N && window.I18N.getLang && window.I18N.getLang()) || '';
    const key = [on, camera, lang].join('|');
    if (key === lastKey) return;
    lastKey = key;
    cap.nativePromise('FLDevice', 'keepRunning', {
      on, camera,
      title: tr('bg_notif_title'), text: tr('bg_notif_text'),
      resumeTitle: tr('bg_resume_title'), resumeText: tr('bg_resume_text'),
      chWatch: tr('bg_channel_watch'), chAlert: tr('bg_channel_alerts'),
    }).catch(() => { lastKey = ''; });
    if (on) askNotificationsOnce();
  }

  // Android 13+: notifications are off until the owner allows them; without them no alerts arrive.
  // Ask once, the first time background watching starts (the "Keep running" screen can ask again).
  async function askNotificationsOnce() {
    try {
      if (localStorage.getItem('fl.askedNotif')) return;
      const st = await status();
      if (!st || st.notifications || (st.sdk || 0) < 33) return;
      localStorage.setItem('fl.askedNotif', '1');
      await openSettings('notifications');
    } catch (e) { /* the screen can still ask */ }
  }

  function onVisibility() {
    if (!cap) return;
    const hidden = document.hidden;
    if (cap.Plugins.FLCamera) cap.nativePromise('FLCamera', 'setBackground', { on: hidden, fps: 3 }).catch(() => {});
    if (!hidden && pending) apply();
  }

  async function start() {
    if (!cap) return;
    window.addEventListener('fl-recording', apply); // recording started or stopped
    // reopened by Android after a restart: keep watching as the last user, behind the lock screen
    try { await backend.invoke('auth.resumeLast'); } catch (e) { /* nobody to resume */ }
    cap.addListener('FLDevice', 'open', (d) => { if (d && d.customerId) emit('open-customer', d.customerId); });
    document.addEventListener('visibilitychange', onVisibility);
    onVisibility();
    apply();
  }

  function notify(o) {
    if (!cap) return Promise.resolve(false);
    return cap.nativePromise('FLDevice', 'notify', o).then(() => true).catch(() => false);
  }
  const status = () => (cap ? cap.nativePromise('FLDevice', 'status', {}) : Promise.resolve(null));
  const openSettings = (what) => (cap ? cap.nativePromise('FLDevice', 'openSettings', { what }) : Promise.resolve(null));

  return { native: !!cap, start, apply, watching, notify, status, openSettings };
}
