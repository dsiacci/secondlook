'use strict';

// Main process: one small window, the Presage SDK's IPC binding, the local
// endpoint for the Claude Code hook, and the session logic. The camera is
// refused until you have said yes on the consent screen.

const path = require('path');
const { app, BrowserWindow, ipcMain, session: electronSession, shell, Notification } = require('electron');
const { readKey } = require('./key');
const { SessionStore } = require('./sessions');
const { createEventServer } = require('./server');
const { Session, DEFAULTS } = require('../core/session');
const { DEFAULT_PORT, port: hookPort } = require('../../hook/second-look-hook');

const ROOT = path.resolve(__dirname, '..', '..');
const SIZES = { companion: [400, 640], wide: [1040, 720] };

// The SDK ships its native runtime for macOS (Apple Silicon), Linux and
// Windows. Elsewhere, or if it fails to load, the app still opens with
// simulated signals so the rest can be tried.
let bindSmartSpectraIpc = null;
let sdkError = null;
try {
  ({ bindSmartSpectraIpc } = require('@smartspectra/node-sdk/main'));
} catch (err) {
  sdkError = String((err && err.message) || err).split('\n')[0];
}

let win = null;
let store = null;
let consent = { camera: false };
let current = null; // the Session
let settings = { ...DEFAULTS, notify: true, ...settingsFromEnv(process.env) };

/**
 * The rule's numbers can be changed at start, e.g. to rehearse a demo:
 * SECOND_LOOK_MIN_STREAK, SECOND_LOOK_QUICK_SECONDS, SECOND_LOOK_PULSE_AWAY
 * (bpm), SECOND_LOOK_BREATHING_AWAY (breaths/min), SECOND_LOOK_COOLDOWN_MINUTES.
 */
function settingsFromEnv(env) {
  const out = {};
  const num = (name, lo, hi, scale = 1) => {
    const v = Number(env[name]);
    return env[name] !== undefined && Number.isFinite(v) && v >= lo && v <= hi ? v * scale : undefined;
  };
  const pairs = {
    minStreak: num('SECOND_LOOK_MIN_STREAK', 2, 30),
    quickMs: num('SECOND_LOOK_QUICK_SECONDS', 1, 30, 1000),
    pulseAway: num('SECOND_LOOK_PULSE_AWAY', 1, 40),
    breathingAway: num('SECOND_LOOK_BREATHING_AWAY', 1, 20),
    cooldownMs: num('SECOND_LOOK_COOLDOWN_MINUTES', 1, 60, 60000),
  };
  for (const [k, v] of Object.entries(pairs)) if (v !== undefined) out[k] = v;
  return out;
}
let lastHookAt = null;
let tick = null;
const endpoint = { port: hookPort(), listening: false, error: null };

function send(channel, payload) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}

function createWindow() {
  const [width, height] = SIZES.companion;
  win = new BrowserWindow({
    width,
    height,
    minWidth: 360,
    minHeight: 520,
    backgroundColor: '#0f1214',
    title: 'Second look',
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    webPreferences: {
      preload: path.join(ROOT, 'dist', 'preload.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });
  if (bindSmartSpectraIpc) bindSmartSpectraIpc(win);
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.loadFile(path.join(ROOT, 'src', 'renderer', 'index.html'));
  if (process.env.SECOND_LOOK_DEVTOOLS === '1') win.webContents.openDevTools({ mode: 'detach' });
  win.on('closed', () => {
    win = null;
  });
}

// ---- the hook's endpoint ---------------------------------------------------

/** One event from the hook. The hook gets no answer back: the offer is for the window. */
function onHookEvent(ev) {
  lastHookAt = Date.now();
  if (!current) {
    send('sl:hook', { event: ev.event, tool: ev.tool, t: ev.t });
    return;
  }
  const r = current.onHookEvent(ev);
  send('sl:hook', {
    event: ev.event,
    tool: ev.tool,
    t: ev.t,
    approval: r.approval || null,
    offer: r.offer ? publicOffer(r.offer) : null,
  });
  if (r.offer) announce(r.offer);
}

function publicOffer(o) {
  return { id: o.id, t: o.t, text: o.text, streak: o.streak, pulse: o.pulse, breathing: o.breathing };
}

/** Brings the offer to your eyes, which are on the terminal: the window comes forward without taking focus, and a notification. */
function announce(offer) {
  if (win && !win.isDestroyed()) {
    if (win.isMinimized()) win.restore();
    win.showInactive();
    if (process.platform === 'darwin') app.dock && app.dock.bounce('informational');
    else win.flashFrame(true);
  }
  if (settings.notify && Notification.isSupported()) {
    new Notification({ title: 'Second look', body: `${offer.text} Take a minute?`, silent: true }).show();
  }
}

async function startEndpoint() {
  const srv = createEventServer(onHookEvent);
  try {
    endpoint.port = await srv.listen(endpoint.port);
    endpoint.listening = true;
  } catch (err) {
    endpoint.error = err && err.code === 'EADDRINUSE' ? `Port ${endpoint.port} is already in use.` : 'The local endpoint could not start.';
  }
  return srv;
}

// ---- IPC for the page --------------------------------------------------------

ipcMain.handle('sl:status', () => {
  const k = readKey();
  return {
    platform: `${process.platform}-${process.arch}`,
    sdk: { available: Boolean(bindSmartSpectraIpc), error: sdkError },
    key: { found: Boolean(k.key), source: k.source, warning: k.warning },
    endpoint: { ...endpoint, defaultPort: DEFAULT_PORT },
    hookPath: path.join(ROOT, 'hook', 'second-look-hook.js'),
    simulate: process.env.SECOND_LOOK_SIMULATE === '1',
    settings,
    version: app.getVersion(),
  };
});

// The key goes to the page only when a measurement starts, for the SDK's
// configure message; it is never stored or logged by Second look.
ipcMain.handle('sl:presage-key', () => readKey().key);

ipcMain.handle('sl:consent', (_e, c) => {
  consent = { camera: Boolean(c && c.camera) };
  return consent;
});

ipcMain.handle('sl:settings', (_e, s) => {
  const n = (x, lo, hi, d) => (Number.isFinite(Number(x)) ? Math.min(hi, Math.max(lo, Number(x))) : d);
  const src = s || {};
  settings = {
    quickMs: n(src.quickMs, 1000, 30000, settings.quickMs),
    gapMs: n(src.gapMs, 30000, 600000, settings.gapMs),
    minStreak: Math.round(n(src.minStreak, 2, 30, settings.minStreak)),
    cooldownMs: n(src.cooldownMs, 60000, 3600000, settings.cooldownMs),
    pulseAway: n(src.pulseAway, 2, 40, settings.pulseAway),
    breathingAway: n(src.breathingAway, 1, 20, settings.breathingAway),
    notify: src.notify === undefined ? settings.notify : Boolean(src.notify),
  };
  if (current) Object.assign(current.settings, settings);
  return settings;
});

ipcMain.handle('sl:session-new', () => {
  current = new Session(settings);
  return true;
});

const finiteSamples = (list) =>
  (Array.isArray(list) ? list : []).slice(0, 2000).map((x) => ({
    t: Number(x && x.t),
    value: Number(x && x.value),
    confidence: Number((x && x.confidence) || 0),
    stable: Boolean(x && x.stable),
  }));

ipcMain.on('sl:samples', (_e, s) => {
  if (current && s) current.addSamples({ pulse: finiteSamples(s.pulse), breathing: finiteSamples(s.breathing) });
});

ipcMain.handle('sl:calm-start', (_e, t) => {
  if (!current) current = new Session(settings);
  current.startCalm(Number(t) || Date.now());
  return true;
});

ipcMain.handle('sl:calm-end', (_e, t) => (current ? current.endCalm(Number(t) || Date.now()) : null));

ipcMain.handle('sl:answer', (_e, id, outcome) => {
  if (!current) return null;
  const o = current.answer(Number(id), outcome, Date.now());
  if (win && !win.isDestroyed()) win.flashFrame(false);
  return o ? publicOffer(o) : null;
});

ipcMain.handle('sl:end', () => {
  if (!current) return null;
  current.end(Date.now());
  return timelineOf(current);
});

function timelineOf(s) {
  return {
    startedAt: s.startedAt,
    endedAt: s.endedAt,
    baseline: s.baseline ? { pulse: s.baseline.pulse, breathing: s.baseline.breathing } : null,
    rows: s.rows(),
    series: { pulse: s.store.series.pulse.map((x) => ({ t: x.t, value: x.value })), breathing: s.store.series.breathing.map((x) => ({ t: x.t, value: x.value })) },
  };
}

ipcMain.handle('sl:layout', (_e, name) => {
  const size = SIZES[name];
  if (win && size) win.setSize(size[0], size[1], true);
  return Boolean(size);
});

ipcMain.handle('sl:on-top', (_e, on) => {
  if (win) win.setAlwaysOnTop(Boolean(on), 'floating');
  return Boolean(on);
});

ipcMain.handle('sl:sessions-save', () => (current ? store.save({ ...timelineOf(current) }) : null));
ipcMain.handle('sl:sessions-list', () => store.list());
ipcMain.handle('sl:sessions-delete-all', () => store.deleteAll());

// Stop everything: the page stops the camera itself; here the session is
// dropped, with its signals.
ipcMain.handle('sl:stop-all', () => {
  consent = { camera: false };
  current = null;
  return true;
});

function startTick() {
  tick = setInterval(() => {
    const now = Date.now();
    const st = current ? current.state(now) : null;
    send('sl:state', {
      now,
      lastHookAt,
      state: st,
      approvals: current ? current.tracker.approvals.length : 0,
      open: current ? current.offers.filter((o) => o.outcome === 'open').map(publicOffer) : [],
    });
  }, 1000);
}

function mediaAllowed(details, url) {
  if (!url.startsWith('file://')) return false;
  const types = (details && details.mediaTypes) || [];
  return types.length > 0 && types.every((t) => t === 'video' && consent.camera);
}

app.whenReady().then(async () => {
  store = new SessionStore(path.join(app.getPath('userData'), 'sessions'));
  electronSession.defaultSession.setPermissionRequestHandler((wc, permission, callback, details) => {
    const url = (details && details.requestingUrl) || (wc && wc.getURL()) || '';
    callback(permission === 'media' && mediaAllowed(details, url));
  });
  electronSession.defaultSession.setPermissionCheckHandler((wc, permission, origin, details) => {
    if (permission !== 'media') return false;
    const url = (details && details.requestingUrl) || origin || '';
    return url.startsWith('file://') && consent.camera;
  });
  await startEndpoint();
  createWindow();
  startTick();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => app.quit());
app.on('before-quit', () => clearInterval(tick));
