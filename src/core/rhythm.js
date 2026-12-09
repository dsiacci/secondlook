'use strict';

// The rhythm of your approvals: how long each "yes" took, and how many came
// in a row. This is the most solid signal Second look has; the camera only
// adds to it.
//
// Claude Code tells the hook when a permission prompt appears
// (PermissionRequest) and when a tool has run (PostToolUse, or
// PostToolUseFailure if it ran and failed). It does not report a manual "no".
// So a prompt followed by its tool running is an approval, and a prompt whose
// tool never runs is shown as "not run" (declined, or interrupted).

const NOT_RUN_AFTER_MS = 10 * 60 * 1000;

class ApprovalTracker {
  constructor(opts = {}) {
    this.notRunAfterMs = opts.notRunAfterMs ?? NOT_RUN_AFTER_MS;
    this.pending = []; // {session, tool, t}
    this.approvals = []; // {tool, requestedAt, t, decisionMs, exact}
    this.notRun = []; // {tool, t}
  }

  /**
   * Adds one sanitized event from the hook.
   * @returns {{kind: 'request'|'approval'|'ignored', approval?: object}}
   */
  add(e, now = e.t) {
    this.expire(now);
    if (e.event === 'request') {
      this.pending.push({ session: e.session, tool: e.tool, t: e.t });
      return { kind: 'request' };
    }
    // A tool that ran: it answers the oldest open prompt for the same tool in
    // the same Claude Code session. Tools that ran without a prompt (already
    // allowed) match nothing and are not counted.
    const started = e.durationMs !== null ? e.t - e.durationMs : e.t;
    const i = this.pending.findIndex((p) => p.session === e.session && p.tool === e.tool && p.t <= e.t);
    if (i < 0) return { kind: 'ignored' };
    const p = this.pending.splice(i, 1)[0];
    // Without the tool's duration, the time of the "yes" is only known to be
    // before the end of the run: the decision time is then an upper bound.
    const t = Math.max(p.t, Math.min(started, e.t));
    const approval = { tool: p.tool, requestedAt: p.t, t, decisionMs: t - p.t, exact: e.durationMs !== null };
    this.approvals.push(approval);
    return { kind: 'approval', approval };
  }

  /** Prompts left open too long are counted as "not run". */
  expire(now) {
    const keep = [];
    for (const p of this.pending) {
      if (now - p.t > this.notRunAfterMs) this.notRun.push({ tool: p.tool, t: p.t });
      else keep.push(p);
    }
    this.pending = keep;
  }

  /** Closes the session: every prompt still open is "not run". */
  close() {
    for (const p of this.pending) this.notRun.push({ tool: p.tool, t: p.t });
    this.pending = [];
  }
}

const STREAK = { quickMs: 5000, gapMs: 2 * 60 * 1000 };

/**
 * The run of quick approvals that ends with the latest one. A slow approval,
 * a gap longer than `gapMs`, or a pause (`since`) ends a run.
 * @returns {{count: number, startedAt: number|null, medianMs: number|null}}
 */
function streak(approvals, now, opts = {}) {
  const quickMs = opts.quickMs ?? STREAK.quickMs;
  const gapMs = opts.gapMs ?? STREAK.gapMs;
  const since = opts.since ?? -Infinity;
  const sorted = approvals.filter((a) => a.t > since).sort((a, b) => a.t - b.t);
  const run = [];
  let next = now;
  for (let i = sorted.length - 1; i >= 0; i--) {
    const a = sorted[i];
    if (next - a.t > gapMs || a.decisionMs >= quickMs) break;
    run.push(a);
    next = a.requestedAt;
  }
  if (!run.length) return { count: 0, startedAt: null, medianMs: null };
  const ms = run.map((a) => a.decisionMs).sort((x, y) => x - y);
  const mid = ms.length >> 1;
  return {
    count: run.length,
    startedAt: run[run.length - 1].requestedAt,
    medianMs: ms.length % 2 ? ms[mid] : (ms[mid - 1] + ms[mid]) / 2,
  };
}

module.exports = { ApprovalTracker, streak, STREAK, NOT_RUN_AFTER_MS };
