'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { calmBaseline, offsets, awayFrom } = require('../src/core/baseline');
const { ApprovalTracker, streak } = require('../src/core/rhythm');
const { shouldOffer, offerText } = require('../src/core/pause');
const { SignalStore, readPayload } = require('../src/core/metrics');
const { simulateSamples, seeded } = require('../src/core/simulate');

const flat = (pulse, breathing) => () => ({ pulse, breathing });

test('metrics: microsecond timestamps, duplicates dropped', () => {
  const store = new SignalStore();
  const p = { cardio: { pulseRate: [{ timestamp: 1000000, value: 70, confidence: 90 }] }, breathing: {} };
  store.add(p);
  store.add(p);
  assert.equal(store.series.pulse.length, 1);
  assert.equal(store.series.pulse[0].t, 1000);
  assert.deepEqual(readPayload(null), { pulse: [], breathing: [] });
});

test('baseline: median of the calm minute, low-confidence samples ignored', () => {
  const s = simulateSamples(0, 60000, flat(68, 14), seeded(3));
  const b = calmBaseline(s, 0, 60000);
  assert.ok(b.ready);
  assert.ok(Math.abs(b.pulse.value - 68) < 1);
  assert.ok(Math.abs(b.breathing.value - 14) < 1);
  // breathing samples of the first 30 s have no confidence
  assert.ok(b.breathing.n <= 31);
});

test('baseline: not ready without enough usable samples', () => {
  const b = calmBaseline({ pulse: [{ t: 1, value: 70, confidence: 10 }], breathing: [] }, 0, 60000);
  assert.equal(b.ready, false);
});

test('offsets and away: either direction, per signal limits', () => {
  const calm = simulateSamples(0, 60000, flat(68, 14), seeded(4));
  const b = calmBaseline(calm, 0, 60000);
  const later = simulateSamples(60000, 200000, (t) => (t > 150000 ? { pulse: 79, breathing: 14 } : { pulse: 69, breathing: 14 }), seeded(5));
  const series = { pulse: [...calm.pulse, ...later.pulse], breathing: [...calm.breathing, ...later.breathing] };
  const near = offsets(series, b, 120000);
  assert.equal(awayFrom(near).away, false);
  const far = offsets(series, b, 200000);
  assert.ok(far.pulse > 9);
  assert.deepEqual(awayFrom(far).which, ['pulse']);
  assert.deepEqual(awayFrom({ pulse: -9, breathing: null }).which, ['pulse']);
  assert.deepEqual(awayFrom({ pulse: null, breathing: 5 }).which, ['breathing']);
  assert.deepEqual(offsets(series, null, 200000), { pulse: null, breathing: null });
});

function ev(event, tool, t, extra = {}) {
  return { event, tool, t, session: 'abcd1234', durationMs: null, ...extra };
}

test('rhythm: a prompt then its tool running is an approval, timed to the start of the run', () => {
  const tr = new ApprovalTracker();
  tr.add(ev('request', 'Bash', 1000));
  const r = tr.add(ev('ran', 'Bash', 5000, { durationMs: 2500 }));
  assert.equal(r.kind, 'approval');
  assert.equal(r.approval.decisionMs, 1500);
  assert.equal(r.approval.exact, true);
});

test('rhythm: without a duration the decision time is an upper bound', () => {
  const tr = new ApprovalTracker();
  tr.add(ev('request', 'Edit', 1000));
  const r = tr.add(ev('ran', 'Edit', 3000));
  assert.equal(r.approval.decisionMs, 2000);
  assert.equal(r.approval.exact, false);
});

test('rhythm: tools that ran without a prompt are not counted; other sessions do not match', () => {
  const tr = new ApprovalTracker();
  assert.equal(tr.add(ev('ran', 'Read', 1000)).kind, 'ignored');
  tr.add(ev('request', 'Bash', 2000));
  assert.equal(tr.add(ev('ran', 'Bash', 3000, { session: 'ffff0000' })).kind, 'ignored');
  assert.equal(tr.add(ev('failed', 'Bash', 4000)).kind, 'approval');
});

test('rhythm: a prompt whose tool never runs becomes "not run"', () => {
  const tr = new ApprovalTracker({ notRunAfterMs: 60000 });
  tr.add(ev('request', 'Bash', 0));
  tr.add(ev('request', 'Write', 120000));
  assert.deepEqual(tr.notRun, [{ tool: 'Bash', t: 0 }]);
  tr.close();
  assert.equal(tr.notRun.length, 2);
});

function approvals(list) {
  return list.map(([req, t]) => ({ tool: 'Bash', requestedAt: req, t, decisionMs: t - req, exact: true }));
}

test('streak: quick approvals in a row; a slow one, a long gap or a pause ends the run', () => {
  const a = approvals([
    [0, 10000], // slow
    [20000, 22000],
    [30000, 31000],
    [40000, 43000],
  ]);
  assert.equal(streak(a, 45000).count, 3);
  assert.equal(streak(a, 45000).medianMs, 2000);
  assert.equal(streak(a, 45000 + 3 * 60000).count, 0);
  assert.equal(streak(a, 45000, { since: 31500 }).count, 1);
  const gap = approvals([
    [0, 1000],
    [200000, 201000],
  ]);
  assert.equal(streak(gap, 202000).count, 1);
});

test('pause: offered only with a fast run AND signals away AND a calm minute, then not again for a while', () => {
  const base = {
    streak: { count: 6, medianMs: 1800 },
    away: { away: true, which: ['pulse'] },
    offsets: { pulse: 9.4, breathing: 1 },
    baselineReady: true,
    lastOfferAt: null,
    now: 1000000,
  };
  assert.equal(shouldOffer(base).offer, true);
  assert.equal(shouldOffer({ ...base, baselineReady: false }).offer, false);
  assert.equal(shouldOffer({ ...base, streak: { count: 4, medianMs: 1000 } }).offer, false);
  assert.equal(shouldOffer({ ...base, away: { away: false, which: [] } }).offer, false);
  assert.equal(shouldOffer({ ...base, lastOfferAt: base.now - 60000 }).offer, false);
  assert.equal(shouldOffer({ ...base, lastOfferAt: base.now - 11 * 60000 }).offer, true);
});

test('pause: the sentence describes, never names a state', () => {
  const text = offerText({
    streak: { count: 6, medianMs: 1800 },
    away: { away: true, which: ['pulse', 'breathing'] },
    offsets: { pulse: 9.4, breathing: -4.2 },
  });
  assert.equal(text, '6 approvals in a row, about 2 s each, while your pulse is 9 bpm above and your breathing is 4 breaths/min below your calm minute.');
  assert.doesNotMatch(text, /fatigue|tired|stress|health|normal/i);
});
