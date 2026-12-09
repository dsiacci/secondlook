'use strict';

// When Second look offers a pause. Both conditions must hold:
//   1. approvals are coming quickly, one after another (the rhythm), and
//   2. your signals are away from your calm minute (the camera).
// It offers; it never blocks, never answers a prompt for you, and a pause
// can always be skipped.

const { round } = require('./stats');

const RULE = { minStreak: 5, cooldownMs: 10 * 60 * 1000 };

/**
 * @param {object} p
 * @param {{count: number, medianMs: number|null}} p.streak
 * @param {{away: boolean, which: string[]}} p.away
 * @param {{pulse: number|null, breathing: number|null}} p.offsets
 * @param {boolean} p.baselineReady
 * @param {number|null} p.lastOfferAt time of the last offer, taken or skipped
 * @param {number} p.now
 * @returns {{offer: boolean, why: string|null}}
 */
function shouldOffer(p, opts = {}) {
  const minStreak = opts.minStreak ?? RULE.minStreak;
  const cooldownMs = opts.cooldownMs ?? RULE.cooldownMs;
  if (!p.baselineReady) return { offer: false, why: 'no calm minute yet' };
  if (p.lastOfferAt !== null && p.lastOfferAt !== undefined && p.now - p.lastOfferAt < cooldownMs) {
    return { offer: false, why: 'offered a pause recently' };
  }
  if (!p.streak || p.streak.count < minStreak) return { offer: false, why: 'approvals not in a fast run' };
  if (!p.away || !p.away.away) return { offer: false, why: 'signals near your calm minute' };
  return { offer: true, why: offerText(p) };
}

function where(x, unit) {
  const r = Math.abs(round(x));
  return `${r} ${unit} ${x >= 0 ? 'above' : 'below'}`;
}

/**
 * The sentence shown with the offer. It describes what happened and where
 * your signals are compared with your own calm minute; it never names a
 * state (no "tired", "stressed", "fatigue").
 */
function offerText(p) {
  const s = p.streak;
  const secs = s.medianMs !== null ? Math.max(1, round(s.medianMs / 1000)) : null;
  const parts = [];
  if (p.away.which.includes('pulse')) parts.push(`pulse is ${where(p.offsets.pulse, 'bpm')}`);
  if (p.away.which.includes('breathing')) parts.push(`breathing is ${where(p.offsets.breathing, 'breaths/min')}`);
  const pace = secs !== null ? `, about ${secs} s each` : '';
  return `${s.count} approvals in a row${pace}, while your ${parts.join(' and your ')} your calm minute.`;
}

module.exports = { shouldOffer, offerText, RULE };
