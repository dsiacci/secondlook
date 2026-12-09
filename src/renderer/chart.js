'use strict';

// The session timeline, drawn as SVG with DOM calls (no HTML strings).
// Three lanes share the time axis: approvals (height = time to say yes, on
// a log scale), pulse offset from the calm minute, breathing offset.

const NS = 'http://www.w3.org/2000/svg';

function el(name, attrs = {}, text) {
  const e = document.createElementNS(NS, name);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  if (text !== undefined) e.textContent = text;
  return e;
}

function clock(t) {
  const d = new Date(t);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/**
 * @param {HTMLElement} host
 * @param {{startedAt: number, endedAt: number, rows: object[], series: object, baseline: object}} tl
 * @param {{minStreak: number, pulseAway: number, breathingAway: number}} settings
 */
function drawTimeline(host, tl, settings) {
  host.textContent = '';
  const W = 1000;
  const H = 300;
  const left = 56;
  const right = 12;
  const lanes = { a: [10, 130], p: [150, 220], b: [232, 280] };
  const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: 'none', role: 'img', 'aria-label': 'Session timeline' });
  host.appendChild(svg);

  const t0 = tl.startedAt ?? (tl.rows[0] && tl.rows[0].t) ?? Date.now();
  const t1 = Math.max(tl.endedAt ?? Date.now(), t0 + 60000);
  const x = (t) => left + ((t - t0) / (t1 - t0)) * (W - left - right);

  // time axis
  const step = niceStep(t1 - t0);
  for (let t = Math.ceil(t0 / step) * step; t <= t1; t += step) {
    svg.appendChild(el('line', { x1: x(t), x2: x(t), y1: 6, y2: H - 14, stroke: '#1e2529', 'stroke-width': 1 }));
    svg.appendChild(el('text', { x: x(t), y: H - 2, 'text-anchor': 'middle' }, clock(t)));
  }

  // lane 1: approvals, log scale from 0.3 s to 60 s
  const [a0, a1] = lanes.a;
  const lo = Math.log(300);
  const hi = Math.log(60000);
  const ya = (ms) => a1 - ((Math.log(Math.min(60000, Math.max(300, ms))) - lo) / (hi - lo)) * (a1 - a0);
  for (const s of [1000, 5000, 30000]) {
    svg.appendChild(el('line', { x1: left, x2: W - right, y1: ya(s), y2: ya(s), stroke: '#20272b', 'stroke-dasharray': '2 4' }));
    svg.appendChild(el('text', { x: left - 6, y: ya(s) + 3, 'text-anchor': 'end' }, `${s / 1000} s`));
  }
  svg.appendChild(el('text', { x: left + 4, y: a0 + 8 }, 'time to say yes'));

  for (const r of tl.rows) {
    if (r.kind === 'pause') {
      svg.appendChild(el('rect', { x: x(r.t) - 1, y: 6, width: 2, height: H - 20, fill: '#e0a35a', opacity: r.outcome === 'taken' ? 0.9 : 0.4 }));
      svg.appendChild(el('text', { x: x(r.t) + 4, y: 16, fill: '#e0a35a' }, r.outcome === 'taken' ? 'pause taken' : r.outcome === 'skipped' ? 'pause skipped' : 'pause offered'));
    }
  }
  for (const r of tl.rows) {
    if (r.kind === 'approval') {
      const fast = r.streak >= settings.minStreak;
      svg.appendChild(el('circle', { cx: x(r.t), cy: ya(r.decisionMs), r: 3.5, fill: fast ? '#e0a35a' : '#7fb89a', opacity: r.exact ? 1 : 0.6 }));
    } else if (r.kind === 'not-run') {
      svg.appendChild(el('circle', { cx: x(r.t), cy: a1, r: 3, fill: 'none', stroke: '#8a959d' }));
    }
  }

  // lanes 2 and 3: offsets from the calm minute
  const lane = (series, ref, limit, [y0, y1], color, label) => {
    svg.appendChild(el('text', { x: left + 4, y: y0 + 4 }, `${label}, from your calm minute`));
    const mid = (y0 + y1) / 2;
    const span = Math.max(limit * 2, 1);
    const y = (off) => mid - (Math.max(-span, Math.min(span, off)) / span) * ((y1 - y0) / 2);
    svg.appendChild(el('line', { x1: left, x2: W - right, y1: mid, y2: mid, stroke: '#2b3439' }));
    for (const s of [-1, 1]) svg.appendChild(el('line', { x1: left, x2: W - right, y1: y(s * limit), y2: y(s * limit), stroke: '#4b3a26', 'stroke-dasharray': '3 3' }));
    svg.appendChild(el('text', { x: left - 6, y: y(limit) + 3, 'text-anchor': 'end' }, `+${limit}`));
    if (!ref || !series || !series.length) return;
    const pts = smooth(series.filter((s) => s.t >= t0 && s.t <= t1), 5).map((s) => `${x(s.t).toFixed(1)},${y(s.value - ref.value).toFixed(1)}`);
    if (pts.length > 1) svg.appendChild(el('polyline', { points: pts.join(' '), fill: 'none', stroke: color, 'stroke-width': 1.5 }));
  };
  const base = tl.baseline || {};
  lane(tl.series && tl.series.pulse, base.pulse, settings.pulseAway, lanes.p, '#e07a6b', 'pulse');
  lane(tl.series && tl.series.breathing, base.breathing, settings.breathingAway, lanes.b, '#6fa8dc', 'breathing');
}

/** A moving median, enough to draw a calm line from one-second samples. */
function smooth(series, k) {
  const out = [];
  for (let i = 0; i < series.length; i += 2) {
    const w = series.slice(Math.max(0, i - k), i + k + 1).map((s) => s.value).sort((a, b) => a - b);
    out.push({ t: series[i].t, value: w[w.length >> 1] });
  }
  return out;
}

function niceStep(ms) {
  const steps = [60000, 2 * 60000, 5 * 60000, 10 * 60000, 15 * 60000, 30 * 60000, 3600000];
  return steps.find((s) => ms / s <= 10) || 3600000;
}

module.exports = { drawTimeline, clock };
