'use strict';

// Bundled by esbuild into dist/preload.js (the window runs sandboxed, so the
// preload must be a single file). It carries the Presage SDK's own bridge for
// the camera frames, and a small `secondLook` API for the rest.

require('@smartspectra/node-sdk/preload');

const { contextBridge, ipcRenderer } = require('electron');

const listen = (channel) => (fn) => {
  const h = (_e, payload) => fn(payload);
  ipcRenderer.on(channel, h);
  return () => ipcRenderer.removeListener(channel, h);
};

contextBridge.exposeInMainWorld('secondLook', {
  status: () => ipcRenderer.invoke('sl:status'),
  presageKey: () => ipcRenderer.invoke('sl:presage-key'),
  consent: (c) => ipcRenderer.invoke('sl:consent', c),
  settings: (s) => ipcRenderer.invoke('sl:settings', s),
  newSession: () => ipcRenderer.invoke('sl:session-new'),
  samples: (s) => ipcRenderer.send('sl:samples', s),
  calmStart: (t) => ipcRenderer.invoke('sl:calm-start', t),
  calmEnd: (t) => ipcRenderer.invoke('sl:calm-end', t),
  answer: (id, outcome) => ipcRenderer.invoke('sl:answer', id, outcome),
  end: () => ipcRenderer.invoke('sl:end'),
  layout: (name) => ipcRenderer.invoke('sl:layout', name),
  onTop: (on) => ipcRenderer.invoke('sl:on-top', on),
  stopAll: () => ipcRenderer.invoke('sl:stop-all'),
  sessions: {
    save: () => ipcRenderer.invoke('sl:sessions-save'),
    list: () => ipcRenderer.invoke('sl:sessions-list'),
    deleteAll: () => ipcRenderer.invoke('sl:sessions-delete-all'),
  },
  onHook: listen('sl:hook'),
  onState: listen('sl:state'),
});
