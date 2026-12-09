'use strict';

// The page: consent, the calm minute, the companion beside your terminal,
// the pause, and the timeline. The session logic runs in the main process
// (src/core/session.js); this page shows it and sends it the signals.

const { PresageSource, SimulatedSource } = require('./signals');
const { drawTimeline, clock } = require('./chart');

const api = window.secondLook;
const $ = (id) => document.getElementById(id);
const CALM_MS = 60000;
const RING = 326.7;

const ui = {
  status: null,
  settings: null,
  source: null,
  kind: null,
  found: { pulse: false, breathing: false },
  calmTimer: null,
  shownOffer: null,
  pauseTimer: null,
  recent: [],
};

function show(id) {
  for (const s of document.querySelectorAll('.screen')) s.hidden = s.id !== id;
}

function li(text, cls) {
  const e = document.createElement('li');
  e.textContent = text;
  if (cls) e.className = cls;
  return e;
}

// ---- 1. consent ------------------------------------------------------------

async function init() {
  ui.status = await api.status();
  ui.settings = ui.status.settings;
  const st = ui.status;
  const checks = $('checks');
  checks.textContent = '';
  checks.appendChild(li(st.sdk.available ? 'Presage SDK loaded' : `Presage SDK not available here (${st.platform}): simulated signals only`, st.sdk.available ? 'ok' : 'warn'));
  checks.appendChild(
    li(
      st.key.found ? `Presage key found (${st.key.source})${st.key.warning ? `: ${st.key.warning}` : ''}` : 'No Presage key found: see "Your Presage key" in the README',
      st.key.found && !st.key.warning ? 'ok' : 'warn',
    ),
  );
  checks.appendChild(
    li(st.endpoint.listening ? `Listening for the Claude Code hook on 127.0.0.1:${st.endpoint.port}` : `Hook endpoint not started: ${st.endpoint.error}`, st.endpoint.listening ? 'ok' : 'warn'),
  );
  const cameraPossible = st.sdk.available && st.key.found && !st.simulate;
  const box = $('consent-camera');
  box.disabled = !cameraPossible;
  box.onchange = () => ($('start-camera').disabled = !(box.checked && cameraPossible));
  $('start-camera').onclick = () => start('camera');
  $('start-sim').onclick = () => start('simulated');
}

async function start(kind) {
  ui.kind = kind;
  await api.consent({ camera: kind === 'camera' });
  await api.newSession();
  for (const l of document.querySelectorAll('.live')) {
    l.classList.toggle('sim', kind !== 'camera');
    l.querySelector('.live-label').textContent = kind === 'camera' ? 'Camera on' : 'Simulated signals · no camera';
  }
  ui.found = { pulse: false, breathing: false };
  setFound('pulse', false);
  setFound('breathing', false);
  $('calm-go').disabled = true;
  $('calm-result').textContent = '';
  setRing(0, CALM_MS);
  $('preview-wrap').hidden = kind !== 'camera';
  show('calm');
  const handlers = {
    onSamples: onSamples,
    onStream: (stream) => ($('preview').srcObject = stream),
    onHint: (level, text) => {
      $('hint').className = `hint ${level}`;
      $('hint').textContent = text;
    },
    onStatus: () => {},
    onError: (message) => {
      $('hint').className = 'hint warn';
      $('hint').textContent = message;
    },
  };
  ui.source = kind === 'camera' ? new PresageSource(handlers) : new SimulatedSource(handlers);
  try {
    await ui.source.start();
  } catch (err) {
    handlers.onError(String((err && err.message) || err));
  }
}

const usable = (s) => s && Number.isFinite(s.value) && (s.stable || s.confidence >= 60);

function onSamples(samples) {
  api.samples(samples);
  for (const ch of ['pulse', 'breathing']) {
    if (!ui.found[ch] && (samples[ch] || []).some(usable)) {
      ui.found[ch] = true;
      setFound(ch, true);
    }
  }
  if (ui.found.pulse && !ui.calmTimer && $('calm-result').dataset.done !== '1') $('calm-go').disabled = false;
}

function setFound(ch, ok) {
  const e = $(`found-${ch}`);
  e.classList.toggle('ok', ok);
  e.querySelector('span').textContent = ok ? 'found' : ch === 'pulse' ? 'waiting' : 'waiting (about 30 s)';
}

// ---- 2. calm minute ----------------------------------------------------------

function setRing(elapsed, total) {
  $('calm-ring').style.strokeDashoffset = String(RING * (1 - Math.min(1, elapsed / total)));
  $('calm-left').textContent = String(Math.max(0, Math.ceil((total - elapsed) / 1000)));
}

$('calm-go').onclick = async () => {
  $('calm-go').disabled = true;
  $('calm-result').dataset.done = '';
  $('calm-result').textContent = 'Breathe as usual. Nothing to do.';
  const t0 = Date.now();
  await api.calmStart(t0);
  ui.calmTimer = setInterval(async () => {
    const elapsed = Date.now() - t0;
    setRing(elapsed, CALM_MS);
    if (elapsed < CALM_MS) return;
    clearInterval(ui.calmTimer);
    ui.calmTimer = null;
    const b = await api.calmEnd(Date.now());
    if (b && b.ready) {
      $('calm-result').dataset.done = '1';
      enterCompanion();
    } else {
      $('calm-result').textContent = 'Not enough steady signal in that minute. Check the framing and the light, then try again.';
      $('calm-go').textContent = 'Try the minute again';
      $('calm-go').disabled = false;
    }
  }, 500);
};

for (const b of document.querySelectorAll('[data-preview]')) {
  b.onclick = () => {
    for (const o of document.querySelectorAll('[data-preview]')) o.classList.toggle('on', o === b);
    $('preview-wrap').className = `preview ${b.dataset.preview}`;
  };
}

// ---- 3. companion --------------------------------------------------------------

function enterCompanion() {
  ui.recent = [];
  renderRecent();
  $('offer').hidden = true;
  $('pause').hidden = true;
  ui.shownOffer = null;
  const w = 100 / 2 / 2; // limits drawn at half of the half-track: the track spans twice the limit
  for (const id of ['m-pulse', 'm-breathing']) {
    const m = $(id);
    m.querySelector('.limit.l').style.left = `${50 - w}%`;
    m.querySelector('.limit.r').style.left = `${50 + w}%`;
  }
  show('companion');
}

api.onState((s) => {
  if ($('companion').hidden) return;
  renderLink(s);
  if (!s.state) return;
  renderRun(s.state.streak);
  renderMeter('m-pulse', s.state.offsets.pulse, ui.settings.pulseAway, 'bpm', s.state.away.which.includes('pulse'));
  renderMeter('m-breathing', s.state.offsets.breathing, ui.settings.breathingAway, '/min', s.state.away.which.includes('breathing'));
  const where = $('where');
  const known = s.state.offsets.pulse !== null || s.state.offsets.breathing !== null;
  where.className = `pill ${!known ? 'unknown' : s.state.away.away ? 'away' : 'near'}`;
  where.textContent = !known ? 'Signals not available right now' : s.state.away.away ? 'Away from your calm minute' : 'Near your calm minute';
  if (s.open.length && !ui.shownOffer && $('pause').hidden) showOffer(s.open[s.open.length - 1]);
});

function renderLink(s) {
  const link = $('link');
  if (!ui.status.endpoint.listening) {
    link.className = 'link err';
    link.textContent = `Hook endpoint not started: ${ui.status.endpoint.error}`;
  } else if (!s.lastHookAt) {
    link.className = 'link off';
    link.textContent = 'Claude Code: waiting for the hook (see the README)';
  } else {
    const ago = Math.round((s.now - s.lastHookAt) / 1000);
    link.className = 'link on';
    link.textContent = `Claude Code: last prompt or tool ${ago < 60 ? `${ago} s` : `${Math.round(ago / 60)} min`} ago`;
  }
}

function renderRun(run) {
  const dots = $('run-dots');
  const n = Math.max(ui.settings.minStreak, run.count);
  dots.textContent = '';
  for (let i = 0; i < n; i++) {
    const d = document.createElement('i');
    if (i < run.count) d.className = 'on';
    dots.appendChild(d);
  }
  dots.classList.toggle('fast', run.count >= ui.settings.minStreak);
  $('run-text').textContent = run.count
    ? `${run.count} quick ${run.count === 1 ? 'approval' : 'in a row'}${run.medianMs !== null ? ` · ~${(run.medianMs / 1000).toFixed(1)} s` : ''}`
    : 'No quick run right now';
}

function renderMeter(id, off, limit, unit, away) {
  const m = $(id);
  m.classList.toggle('unknown', off === null);
  m.classList.toggle('away', Boolean(away));
  if (off === null) {
    m.querySelector('.val').textContent = '–';
    return;
  }
  const span = limit * 2;
  const pos = 50 + (Math.max(-span, Math.min(span, off)) / span) * 50;
  m.querySelector('.mark').style.left = `${pos}%`;
  const r = Math.round(off);
  m.querySelector('.val').textContent = `${r > 0 ? '+' : r < 0 ? '−' : '±'}${Math.abs(r)} ${unit}`;
}

api.onHook((h) => {
  if ($('companion').hidden) return;
  if (h.event === 'request') {
    ui.recent.unshift({ tool: h.tool, t: h.t, decisionMs: null });
  } else if (h.approval) {
    const open = ui.recent.find((r) => r.tool === h.approval.tool && r.decisionMs === null);
    if (open) open.decisionMs = h.approval.decisionMs;
    if (ui.source) ui.source.nudge({ type: 'approval', decisionMs: h.approval.decisionMs });
  }
  ui.recent = ui.recent.slice(0, 8);
  renderRecent();
  if (h.offer) showOffer(h.offer);
});

function renderRecent() {
  const ol = $('recent');
  ol.textContent = '';
  if (!ui.recent.length) {
    ol.appendChild(li('Nothing yet. Prompts from Claude Code show up here.'));
    return;
  }
  for (const r of ui.recent) {
    const e = document.createElement('li');
    const fast = r.decisionMs !== null && r.decisionMs < ui.settings.quickMs;
    e.className = r.decisionMs === null ? 'open' : fast ? 'fast' : '';
    const tool = document.createElement('span');
    tool.className = 'tool';
    tool.textContent = r.tool;
    const secs = document.createElement('span');
    secs.className = 'secs';
    secs.textContent = r.decisionMs === null ? 'waiting' : `${(r.decisionMs / 1000).toFixed(1)} s`;
    const at = document.createElement('span');
    at.textContent = clock(r.t);
    e.append(tool, secs, at);
    ol.appendChild(e);
  }
}

// ---- the offer and the pause ---------------------------------------------------

function showOffer(offer) {
  if (ui.shownOffer && ui.shownOffer.id === offer.id) return;
  ui.shownOffer = offer;
  $('offer-text').textContent = offer.text;
  $('offer').hidden = false;
}

$('offer-skip').onclick = async () => {
  if (ui.shownOffer) await api.answer(ui.shownOffer.id, 'skipped');
  $('offer').hidden = true;
  ui.shownOffer = null;
};

$('offer-take').onclick = async () => {
  if (ui.shownOffer) await api.answer(ui.shownOffer.id, 'taken');
  $('offer').hidden = true;
  ui.shownOffer = null;
  startPause();
};

function startPause() {
  $('pause').hidden = false;
  if (ui.source) ui.source.nudge({ type: 'pause-start' });
  const t0 = Date.now();
  const breath = $('breath');
  const word = $('breath-word');
  let phase = 'out';
  let next = 0;
  ui.pauseTimer = setInterval(() => {
    const el = Date.now() - t0;
    $('pause-left').textContent = `${Math.max(0, Math.ceil((60000 - el) / 1000))} s`;
    if (el >= next) {
      phase = phase === 'in' ? 'out' : 'in';
      breath.classList.toggle('out', phase === 'out');
      breath.style.transform = phase === 'in' ? 'scale(1)' : 'scale(0.55)';
      word.textContent = phase === 'in' ? 'In' : 'Out';
      next = el + (phase === 'in' ? 4000 : 6000);
    }
    if (el >= 60000) endPause();
  }, 200);
}

function endPause() {
  clearInterval(ui.pauseTimer);
  ui.pauseTimer = null;
  $('pause').hidden = true;
  if (ui.source) ui.source.nudge({ type: 'pause-end' });
}
$('pause-done').onclick = endPause;

$('on-top').onchange = (e) => api.onTop(e.target.checked);

// ---- stop, end, timeline ---------------------------------------------------------

async function stopSource() {
  clearInterval(ui.calmTimer);
  ui.calmTimer = null;
  if (ui.pauseTimer) endPause();
  const src = ui.source;
  ui.source = null;
  if (src) await src.stop();
  $('preview').srcObject = null;
}

for (const b of document.querySelectorAll('[data-stop]')) {
  b.onclick = async () => {
    await stopSource();
    await api.stopAll();
    $('consent-camera').checked = false;
    $('start-camera').disabled = true;
    $('calm-go').textContent = 'Start the minute';
    $('calm-result').dataset.done = '';
    show('consent');
  };
}

$('end').onclick = async () => {
  await stopSource();
  const tl = await api.end();
  await api.consent({ camera: false });
  await api.layout('wide');
  show('timeline');
  renderTimeline(tl);
};

function fmt(off, unit) {
  if (off === null || off === undefined) return '–';
  const r = Math.round(off);
  return `${r > 0 ? '+' : r < 0 ? '−' : '±'}${Math.abs(r)} ${unit}`;
}

function renderTimeline(tl) {
  $('tl-sim').hidden = ui.kind === 'camera';
  $('tl-note').textContent = '';
  const approvals = tl.rows.filter((r) => r.kind === 'approval');
  const pauses = tl.rows.filter((r) => r.kind === 'pause');
  const fast = approvals.filter((r) => r.streak >= ui.settings.minStreak).length;
  const ms = approvals.map((r) => r.decisionMs).sort((a, b) => a - b);
  const median = ms.length ? ms[ms.length >> 1] : null;
  const mins = Math.max(1, Math.round(((tl.endedAt || Date.now()) - (tl.startedAt || Date.now())) / 60000));
  const sum = $('tl-summary');
  sum.textContent = '';
  const b = (t) => {
    const e = document.createElement('b');
    e.textContent = t;
    return e;
  };
  sum.append(
    b(String(approvals.length)),
    ` approvals in ${mins} min`,
    median !== null ? ', a median of ' : '',
    median !== null ? b(`${(median / 1000).toFixed(1)} s`) : '',
    median !== null ? ' to say yes' : '',
    '; ',
    b(String(fast)),
    ` in fast runs; `,
    b(String(pauses.length)),
    ` ${pauses.length === 1 ? 'pause' : 'pauses'} offered, `,
    b(String(pauses.filter((p) => p.outcome === 'taken').length)),
    ' taken.',
  );
  drawTimeline($('tl-chart'), tl, ui.settings);
  const body = $('tl-rows');
  body.textContent = '';
  for (const r of tl.rows) {
    const tr = document.createElement('tr');
    tr.className = `row-${r.kind}`;
    const cells =
      r.kind === 'approval'
        ? [clock(r.t), r.tool, `${r.exact ? '' : '≤ '}${(r.decisionMs / 1000).toFixed(1)} s`, String(r.streak), fmt(r.pulse, 'bpm'), fmt(r.breathing, '/min')]
        : r.kind === 'not-run'
          ? [clock(r.t), r.tool, 'not run', '', '', '']
          : [clock(r.t), `pause offered · ${r.outcome === 'taken' ? 'taken' : r.outcome === 'skipped' ? 'skipped' : 'no answer'}`, '', String(r.streak), fmt(r.pulse, 'bpm'), fmt(r.breathing, '/min')];
    cells.forEach((c, i) => {
      const td = document.createElement('td');
      td.textContent = c;
      if (r.kind === 'approval' && i === 3 && r.streak >= ui.settings.minStreak) td.className = 'fast';
      tr.appendChild(td);
    });
    body.appendChild(tr);
  }
}

$('tl-save').onclick = async () => {
  const r = await api.sessions.save();
  $('tl-note').textContent = r ? 'Saved on this computer: numbers, tool names and outcomes only.' : 'Nothing to save.';
};
$('tl-delete').onclick = async () => {
  const n = await api.sessions.deleteAll();
  $('tl-note').textContent = `${n} saved ${n === 1 ? 'session' : 'sessions'} deleted.`;
};
$('tl-new').onclick = async () => {
  await api.layout('companion');
  $('consent-camera').checked = false;
  $('start-camera').disabled = true;
  $('calm-go').textContent = 'Start the minute';
  $('calm-result').dataset.done = '';
  show('consent');
};

init();
