'use strict';
// The only bridge between the page and the system. The page can call named
// actions (all permission-checked in the main process) and listen to events.
const { contextBridge, ipcRenderer } = require('electron');

// Events the main process may push to the page. The renderer is shared with the web and
// offline editions, so it may subscribe to events this edition never emits (e.g. 'auto-backup');
// those are accepted as a harmless no-op rather than crashing the page.
const EVENTS = ['state', 'data-changed', 'sync-status', 'cam-frame', 'cam-status', 'update', 'bridges', 'install-available'];

contextBridge.exposeInMainWorld('fl', {
  platform: 'desktop',
  call: async (name, args) => {
    const r = await ipcRenderer.invoke(String(name), args);
    if (!r || !r.ok) {
      // Error objects lose custom fields when crossing the context bridge, so reject with a plain object
      throw { name: 'FaceLedgerError', message: (r && r.error) || 'Something went wrong', code: (r && r.code) || 'error' };
    }
    return r.data;
  },
  on: (event, cb) => {
    if (!EVENTS.includes(event)) return () => {}; // event not emitted in this edition; ignore safely
    const fn = (_e, ...args) => cb(...args);
    ipcRenderer.on(event, fn);
    return () => ipcRenderer.removeListener(event, fn);
  },
  ackFrame: (camId) => ipcRenderer.send('cam-ack', camId),
});
