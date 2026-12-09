'use strict';

// The calm minute at the start of a session gives your own reference for
// this session, and nothing else. It is never compared with a norm, and an
// offset from it says "you are not where you started", not "something is
// wrong".

const { median, mad } = require('./stats');

/** A rate sample Second look trusts: the SDK marks it stable, or its confidence is high enough. */
function usable(s, minConfidence = 60) {
  return Boolean(s && Number.isFinite(s.value) && (s.stable || s.confidence >= minConfidence));
}

function summary(samples) {
  const values = samples.map((s) => s.value);
  if (!values.length) return null;
  return { value: median(values), spread: mad(values), n: values.length };
}

/**
 * The reference for the session, from the samples of the calm minute.
 * @param {{pulse: object[], breathing: object[]}} series
 * @param {number} t0 start of the calm minute (ms)
 * @param {number} t1 end of the calm minute (ms)
 */
function calmBaseline(series, t0, t1, opts = {}) {
  const minConfidence = opts.minConfidence ?? 60;
  const minPulse = opts.minPulseSamples ?? 5;
  const minBreathing = opts.minBreathingSamples ?? 3;
  const inside = (s) => s.t >= t0 && s.t <= t1 && usable(s, minConfidence);
  const pulse = summary((series.pulse || []).filter(inside));
  const breathing = summary((series.breathing || []).filter(inside));
  const p = pulse && pulse.n >= minPulse ? pulse : null;
  const b = breathing && breathing.n >= minBreathing ? breathing : null;
  return { t0, t1, pulse: p, breathing: b, ready: Boolean(p || b) };
}

// The SDK averages the pulse over about 12 seconds and the breathing rate
// over about 30 seconds; the current value is the median of what it gave
// over a window of the same length.
const WINDOWS = { pulse: 15000, breathing: 30000 };

/**
 * Where the signals are now, as offsets from the calm minute.
 * @returns {{pulse: number|null, breathing: number|null}} offsets (bpm, breaths/min), null when unknown
 */
function offsets(series, baseline, now, opts = {}) {
  const minConfidence = opts.minConfidence ?? 60;
  const out = { pulse: null, breathing: null };
  if (!baseline) return out;
  for (const ch of ['pulse', 'breathing']) {
    const ref = baseline[ch];
    if (!ref) continue;
    const recent = (series[ch] || []).filter((s) => s.t > now - WINDOWS[ch] && s.t <= now && usable(s, minConfidence));
    if (recent.length < 2) continue;
    out[ch] = median(recent.map((s) => s.value)) - ref.value;
  }
  return out;
}

/** Default distances from the calm minute that count as "away" (either direction). */
const AWAY = { pulse: 8, breathing: 4 };

/**
 * Whether the signals are away from the calm minute, and which ones.
 * @returns {{away: boolean, which: string[]}}
 */
function awayFrom(off, limits = AWAY) {
  const which = [];
  if (off.pulse !== null && Math.abs(off.pulse) >= limits.pulse) which.push('pulse');
  if (off.breathing !== null && Math.abs(off.breathing) >= limits.breathing) which.push('breathing');
  return { away: which.length > 0, which };
}

module.exports = { usable, calmBaseline, offsets, awayFrom, AWAY, WINDOWS };
