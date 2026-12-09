'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { Session } = require('../src/core/session');
const { simulateSamples, seeded } = require('../src/core/simulate');

const MIN = 60000;

function ev(event, tool, t, extra = {}) {
  return { event, tool, t, session: 'abcd1234', durationMs: null, ...extra };
}

/** A calm minute at 68 bpm, then the pulse climbs to 80 after five minutes. */
function sessionWithSignals() {
  const s = new Session();
  const level = (t) => (t < 5 * MIN ? { pulse: 68, breathing: 14 } : { pulse: 80, breathing: 15 });
  s.addSamples(simulateSamples(0, 20 * MIN, level, seeded(7)));
  s.startCalm(0);
  s.endCalm(MIN);
  return s;
}

/** n approvals, each answered after `decisionMs`, one every `everyMs`, from t0. Returns the replies to the prompts. */
function approve(s, t0, n, decisionMs, everyMs) {
  const replies = [];
  for (let i = 0; i < n; i++) {
    const t = t0 + i * everyMs;
    replies.push(s.onHookEvent(ev('request', 'Bash', t)));
    s.onHookEvent(ev('ran', 'Bash', t + decisionMs + 300, { durationMs: 300 }));
  }
  return replies;
}

test('session: quick approvals near the calm minute: no offer', () => {
  const s = sessionWithSignals();
  const replies = approve(s, 2 * MIN, 8, 1500, 10000);
  assert.ok(replies.every((r) => !r.message));
});

test('session: slow approvals away from the calm minute: no offer', () => {
  const s = sessionWithSignals();
  const replies = approve(s, 6 * MIN, 8, 9000, 20000);
  assert.ok(replies.every((r) => !r.message));
});

test('session: quick approvals away from the calm minute: one offer, at the next prompt, then quiet', () => {
  const s = sessionWithSignals();
  const replies = approve(s, 6 * MIN, 10, 1500, 10000);
  const offered = replies.map((r, i) => (r.message ? i : -1)).filter((i) => i >= 0);
  assert.deepEqual(offered, [5]); // the 6th prompt, after five quick approvals
  assert.match(replies[5].message, /^5 approvals in a row, about 2 s each, while your pulse is 1\d bpm above your calm minute\./);
  assert.match(replies[5].message, /Take a minute, or reopen the last change, before your next yes\.$/);
});

test('session: a pause taken ends the run; the timeline has approvals, the pause and its outcome', () => {
  const s = sessionWithSignals();
  const replies = approve(s, 6 * MIN, 6, 1500, 10000);
  const offer = replies[5].offer;
  assert.ok(s.answer(offer.id, 'taken', 7 * MIN));
  assert.equal(s.answer(offer.id, 'skipped', 7 * MIN), null); // answered once
  assert.equal(s.state(7 * MIN + 1000).streak.count, 0);
  s.onHookEvent(ev('request', 'Write', 8 * MIN));
  s.end(20 * MIN);
  const rows = s.rows();
  assert.equal(rows.filter((r) => r.kind === 'approval').length, 6);
  const pause = rows.find((r) => r.kind === 'pause');
  assert.equal(pause.outcome, 'taken');
  assert.equal(pause.streak, 5);
  assert.deepEqual(rows.filter((r) => r.kind === 'not-run').map((r) => r.tool), ['Write']);
  const last = rows.filter((r) => r.kind === 'approval').pop();
  assert.equal(last.decisionMs, 1500);
  assert.ok(last.pulse > 9);
});

test('session: without a usable calm minute, no offer at all', () => {
  const s = new Session();
  s.startCalm(0);
  s.endCalm(MIN);
  const replies = approve(s, 2 * MIN, 10, 1000, 5000);
  assert.ok(replies.every((r) => !r.message));
});
