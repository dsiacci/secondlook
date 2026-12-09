'use strict';

// One work session: the calm minute, the signals, the approvals reported by
// the hook, the pauses offered, and the timeline drawn afterwards. Pure
// logic, no Electron, so it can be tested with simulated signals and events.

const { SignalStore } = require('./metrics');
const { calmBaseline, offsets, awayFrom, AWAY } = require('./baseline');
const { ApprovalTracker, streak, STREAK } = require('./rhythm');
const { shouldOffer, RULE } = require('./pause');

const DEFAULTS = {
  quickMs: STREAK.quickMs,
  gapMs: STREAK.gapMs,
  minStreak: RULE.minStreak,
  cooldownMs: RULE.cooldownMs,
  pulseAway: AWAY.pulse,
  breathingAway: AWAY.breathing,
};

class Session {
  constructor(settings = {}) {
    this.settings = { ...DEFAULTS, ...settings };
    this.store = new SignalStore();
    this.tracker = new ApprovalTracker();
    this.baseline = null;
    this.calm = null; // {t0, t1}
    this.offers = []; // {id, t, text, streak, pulse, breathing, outcome: 'open'|'taken'|'skipped', answeredAt}
    this.lastPauseAt = null; // a pause taken ends the current run of approvals
    this.startedAt = null;
    this.endedAt = null;
  }

  addPayload(decoded) {
    return this.store.add(decoded);
  }

  addSamples(samples) {
    return this.store.addSamples(samples);
  }

  startCalm(t) {
    this.calm = { t0: t, t1: null };
    this.baseline = null;
  }

  /** Ends the calm minute and sets the reference; returns it (ready: false if the signals were not good enough). */
  endCalm(t) {
    if (!this.calm) this.calm = { t0: t - 60000, t1: null };
    this.calm.t1 = t;
    this.baseline = calmBaseline(this.store.series, this.calm.t0, t);
    if (this.startedAt === null) this.startedAt = t;
    return this.baseline;
  }

  limits() {
    return { pulse: this.settings.pulseAway, breathing: this.settings.breathingAway };
  }

  /** Where things stand at time `now`: offsets, away or not, the current run of approvals. */
  state(now) {
    const off = offsets(this.store.series, this.baseline, now);
    const away = awayFrom(off, this.limits());
    const run = streak(this.tracker.approvals, now, {
      quickMs: this.settings.quickMs,
      gapMs: this.settings.gapMs,
      since: this.lastPauseAt ?? -Infinity,
    });
    return { offsets: off, away, streak: run, baselineReady: Boolean(this.baseline && this.baseline.ready) };
  }

  /**
   * One sanitized event from the hook. When a prompt appears and the rule
   * holds, a pause is offered: the returned message goes back to the hook,
   * and `offer` to the window.
   * @returns {{message?: string, offer?: object, approval?: object}}
   */
  onHookEvent(ev) {
    const r = this.tracker.add(ev);
    if (r.kind === 'approval') return { approval: r.approval };
    if (r.kind !== 'request') return {};
    const now = ev.t;
    const st = this.state(now);
    const last = this.offers.length ? this.offers[this.offers.length - 1].t : null;
    const decision = shouldOffer({ ...st, lastOfferAt: last, now }, this.settings);
    if (!decision.offer) return {};
    const offer = {
      id: this.offers.length + 1,
      t: now,
      text: decision.why,
      streak: st.streak.count,
      pulse: st.offsets.pulse,
      breathing: st.offsets.breathing,
      outcome: 'open',
      answeredAt: null,
    };
    this.offers.push(offer);
    return { message: `${offer.text} Take a minute, or reopen the last change, before your next yes.`, offer };
  }

  /** The person's answer to an offer: 'taken' (a pause) or 'skipped'. */
  answer(id, outcome, t) {
    const o = this.offers.find((x) => x.id === id);
    if (!o || o.outcome !== 'open' || !['taken', 'skipped'].includes(outcome)) return null;
    o.outcome = outcome;
    o.answeredAt = t;
    if (outcome === 'taken') this.lastPauseAt = t;
    return o;
  }

  end(t) {
    this.endedAt = t;
    this.tracker.close();
  }

  /** The timeline: every approval with its decision time and the signals at that moment, the prompts not run, the pauses. */
  rows() {
    const rows = [];
    const sorted = [...this.tracker.approvals].sort((a, b) => a.t - b.t);
    for (const a of sorted) {
      const st = this.stateAt(a.t, sorted);
      rows.push({
        kind: 'approval',
        tool: a.tool,
        t: a.t,
        decisionMs: a.decisionMs,
        exact: a.exact,
        streak: st.streak,
        pulse: st.pulse,
        breathing: st.breathing,
      });
    }
    for (const n of this.tracker.notRun) rows.push({ kind: 'not-run', tool: n.tool, t: n.t });
    for (const o of this.offers) {
      rows.push({ kind: 'pause', t: o.t, streak: o.streak, pulse: o.pulse, breathing: o.breathing, outcome: o.outcome });
    }
    return rows.sort((a, b) => a.t - b.t);
  }

  stateAt(t, sorted) {
    const off = offsets(this.store.series, this.baseline, t);
    const pausesBefore = this.offers.filter((o) => o.outcome === 'taken' && o.answeredAt !== null && o.answeredAt <= t);
    const since = pausesBefore.length ? pausesBefore[pausesBefore.length - 1].answeredAt : -Infinity;
    const run = streak(
      sorted.filter((a) => a.t <= t),
      t,
      { quickMs: this.settings.quickMs, gapMs: this.settings.gapMs, since },
    );
    return { pulse: off.pulse, breathing: off.breathing, streak: run.count };
  }
}

module.exports = { Session, DEFAULTS };
