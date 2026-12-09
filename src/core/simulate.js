'use strict';

// Simulated signals, for trying the app without a camera and for the tests.
// They are labelled "simulated" everywhere they appear.

/**
 * Samples like the SDK's, one pulse and one breathing value per second.
 * @param {number} t0 start (ms)
 * @param {number} t1 end (ms)
 * @param {(t: number) => {pulse: number, breathing: number}} level the level at time t
 * @param {() => number} [rand] random source in [0, 1)
 */
function simulateSamples(t0, t1, level, rand = Math.random) {
  const pulse = [];
  const breathing = [];
  for (let t = t0; t <= t1; t += 1000) {
    const l = level(t);
    const jitter = () => (rand() - 0.5) * 2;
    pulse.push({ t, value: l.pulse + jitter(), confidence: 90, stable: true });
    breathing.push({ t, value: l.breathing + jitter() * 0.5, confidence: t - t0 >= 30000 ? 90 : 0, stable: t - t0 >= 30000 });
  }
  return { pulse, breathing };
}

/** A small seeded random source, so a simulated session can be replayed. */
function seeded(seed = 1) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 4294967296;
  };
}

module.exports = { simulateSamples, seeded };
