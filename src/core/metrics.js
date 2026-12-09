'use strict';

// Reads the decoded SmartSpectra metrics payload into plain time series.
// Adapted from Readback (https://github.com/dsiacci/readback, Apache-2.0,
// same author), keeping only the two signals Second look uses.
//
// Every 'metrics' event from the SDK carries arrays of recent samples. A
// sample can show up again in the next packet, so the store keeps one series
// per signal and only appends samples newer than the last one it holds.
// Times are milliseconds since the Unix epoch, the same clock as Date.now(),
// so they line up with the approvals the hook reports.

/** Converts an SDK timestamp (microseconds since the epoch) to milliseconds. */
function toMs(ts) {
  if (ts === null || ts === undefined) return NaN;
  if (typeof ts === 'number') return ts / 1000;
  if (typeof ts === 'bigint') return Number(ts) / 1000;
  if (typeof ts.toNumber === 'function') return ts.toNumber() / 1000; // protobufjs Long
  return Number(ts) / 1000;
}

function list(x) {
  return Array.isArray(x) ? x : [];
}

/**
 * Pulls pulse rate and breathing rate out of one decoded payload. Missing
 * fields give empty arrays: breathing has no confidence before its 30-second
 * window fills.
 */
function readPayload(m) {
  const cardio = (m && m.cardio) || {};
  const breathing = (m && m.breathing) || {};
  const sample = (s) => ({
    t: toMs(s.timestamp),
    value: Number(s.value),
    confidence: Number(s.confidence || 0),
    stable: Boolean(s.stable),
  });
  return {
    pulse: list(cardio.pulseRate).map(sample),
    breathing: list(breathing.rate).map(sample),
  };
}

const CHANNELS = ['pulse', 'breathing'];

class SignalStore {
  /** @param {{maxAgeMs?: number}} [opts] samples older than this are dropped */
  constructor(opts = {}) {
    this.maxAgeMs = opts.maxAgeMs ?? 4 * 60 * 60 * 1000;
    this.series = { pulse: [], breathing: [] };
  }

  /** Adds a decoded payload; returns the samples that were new. */
  add(decoded) {
    return this.addSamples(readPayload(decoded));
  }

  /** Adds samples already read ({pulse: [...], breathing: [...]}). */
  addSamples(fresh) {
    const added = {};
    for (const ch of CHANNELS) {
      const s = this.series[ch];
      let last = s.length ? s[s.length - 1].t : -Infinity;
      added[ch] = [];
      const incoming = list(fresh[ch])
        .filter((x) => Number.isFinite(x.t) && Number.isFinite(x.value))
        .sort((a, b) => a.t - b.t);
      for (const x of incoming) {
        if (x.t > last) {
          s.push(x);
          added[ch].push(x);
          last = x.t;
        }
      }
      this._trim(ch);
    }
    return added;
  }

  _trim(ch) {
    const s = this.series[ch];
    if (!s.length) return;
    const cutoff = s[s.length - 1].t - this.maxAgeMs;
    let i = 0;
    while (i < s.length && s[i].t < cutoff) i++;
    if (i) s.splice(0, i);
  }

  /** Samples with t0 <= t <= t1. */
  window(ch, t0, t1) {
    return this.series[ch].filter((x) => x.t >= t0 && x.t <= t1);
  }

  latest(ch) {
    const s = this.series[ch];
    return s.length ? s[s.length - 1] : null;
  }

  clear() {
    for (const ch of CHANNELS) this.series[ch] = [];
  }
}

module.exports = { toMs, readPayload, SignalStore, CHANNELS };
