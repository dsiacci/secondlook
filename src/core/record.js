'use strict';

// What Second look accepts from the Claude Code hook, and what it keeps.
//
// The hook already strips everything but the event, the tool name, the time
// and a short hash of the session id. The app checks it again here, field by
// field, so that nothing else (no command, no file path, no diff, no prompt)
// can end up in memory or in a saved session, even from a hook that was
// changed or from another program writing to the local port.

const EVENTS = new Set(['request', 'ran', 'failed']);
const TOOL = /^[A-Za-z0-9_.-]{1,80}$/;
const SESSION = /^[0-9a-f]{8}$/;

/**
 * @param {unknown} raw parsed JSON body from the hook
 * @param {number} now receive time (ms), used when the hook's time is missing or off
 * @returns {{event: string, tool: string, t: number, session: string, durationMs: number|null}|null}
 */
function sanitizeEvent(raw, now = Date.now()) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const event = typeof raw.event === 'string' ? raw.event : '';
  if (!EVENTS.has(event)) return null;
  const tool = typeof raw.tool === 'string' && TOOL.test(raw.tool) ? raw.tool : 'other';
  const session = typeof raw.session === 'string' && SESSION.test(raw.session) ? raw.session : '00000000';
  // The hook's own clock is the right one for timing a decision, but a time
  // more than a minute away from ours is not trusted.
  let t = Number(raw.t);
  if (!Number.isFinite(t) || Math.abs(t - now) > 60000) t = now;
  let durationMs = Number(raw.durationMs);
  if (event === 'request' || !Number.isFinite(durationMs) || durationMs < 0 || durationMs > 24 * 3600 * 1000) durationMs = null;
  return { event, tool, t, session, durationMs };
}

const round1 = (x) => (Number.isFinite(x) ? Math.round(x * 10) / 10 : null);
const num = (x) => (Number.isFinite(x) ? x : null);

/**
 * A session as it can be saved on disk, when the person asks for it: only
 * named fields, numbers and tool names. Built field by field from what the
 * app holds, never by copying an object whole.
 */
function savedSession(s) {
  const base = s.baseline || {};
  const ref = (r) => (r && Number.isFinite(r.value) ? { value: round1(r.value) } : null);
  return {
    version: 1,
    startedAt: num(s.startedAt),
    endedAt: num(s.endedAt),
    baseline: { pulse: ref(base.pulse), breathing: ref(base.breathing) },
    rows: (s.rows || []).map((r) => ({
      kind: ['approval', 'not-run', 'pause'].includes(r.kind) ? r.kind : 'approval',
      tool: typeof r.tool === 'string' && TOOL.test(r.tool) ? r.tool : null,
      t: num(r.t),
      decisionMs: num(r.decisionMs),
      exact: r.exact === true,
      streak: num(r.streak),
      pulse: round1(r.pulse),
      breathing: round1(r.breathing),
      outcome: ['taken', 'skipped', 'open'].includes(r.outcome) ? r.outcome : null,
    })),
  };
}

module.exports = { sanitizeEvent, savedSession, TOOL };
