'use strict';

// The bridge with Claude Code: the hook, the local server, and what they let through.

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const path = require('path');
const { spawn } = require('child_process');
const { toEvent, output } = require('../hook/second-look-hook');
const { createEventServer } = require('../src/main/server');
const { sanitizeEvent, savedSession } = require('../src/core/record');

const HOOK = path.join(__dirname, '..', 'hook', 'second-look-hook.js');
const SECRET = 'rm -rf ./secret-project && cat ~/.ssh/id_ed25519';

const permissionInput = {
  session_id: 'b1f2c3d4-session',
  transcript_path: '/home/someone/.claude/projects/x/transcript.jsonl',
  cwd: '/home/someone/secret-project',
  permission_mode: 'default',
  hook_event_name: 'PermissionRequest',
  tool_name: 'Bash',
  tool_input: { command: SECRET, description: 'clean up' },
};

/** Runs the real hook script with Claude Code's input on stdin. */
function runHook(input, port) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    const child = spawn(process.execPath, [HOOK], { env: { ...process.env, SECOND_LOOK_PORT: String(port) } });
    let stdout = '';
    child.stdout.on('data', (c) => (stdout += c));
    child.on('close', (code) => resolve({ code, stdout, ms: Date.now() - t0 }));
    child.stdin.end(typeof input === 'string' ? input : JSON.stringify(input));
  });
}

/** A port nothing listens on. */
async function freePort() {
  const s = http.createServer();
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  const { port } = s.address();
  await new Promise((r) => s.close(r));
  return port;
}

test('hook: only event, tool, time, duration and a session hash are sent', () => {
  const ev = toEvent(permissionInput, 1234);
  assert.deepEqual(Object.keys(ev).sort(), ['event', 'session', 't', 'tool']);
  assert.equal(ev.event, 'request');
  assert.equal(ev.tool, 'Bash');
  assert.match(ev.session, /^[0-9a-f]{8}$/);
  const text = JSON.stringify(ev);
  for (const leak of ['secret', 'ssh', 'rm -rf', 'transcript', 'someone', 'session_id', 'b1f2c3d4']) {
    assert.ok(!text.includes(leak), `leaked: ${leak}`);
  }
  const ran = toEvent({ ...permissionInput, hook_event_name: 'PostToolUse', tool_response: { stdout: SECRET }, duration_ms: 120 }, 5);
  assert.deepEqual(Object.keys(ran).sort(), ['durationMs', 'event', 'session', 't', 'tool']);
  assert.equal(toEvent({ ...permissionInput, hook_event_name: 'UserPromptSubmit', prompt: SECRET }), null);
  assert.equal(toEvent({ ...permissionInput, tool_name: '../../etc' }).tool, 'other');
});

test('hook: never prints a decision, only a message when a pause is offered', () => {
  const ev = { event: 'request' };
  assert.equal(output(ev, {}), '');
  assert.equal(output(ev, null), '');
  assert.equal(output({ event: 'ran' }, { message: 'x' }), '');
  const out = JSON.parse(output(ev, { message: 'Take a minute.\u001b[31m' }));
  assert.deepEqual(Object.keys(out), ['systemMessage']);
  assert.equal(out.systemMessage, 'Second look: Take a minute. [31m');
});

test('hook: app not running: exits 0 at once, prints nothing', async () => {
  const r = await runHook(permissionInput, await freePort());
  assert.equal(r.code, 0);
  assert.equal(r.stdout, '');
  assert.ok(r.ms < 1500, `took ${r.ms} ms`);
});

test('hook: app that never answers: gives up within the timeout, prints nothing', async () => {
  const hang = http.createServer(() => {});
  await new Promise((r) => hang.listen(0, '127.0.0.1', r));
  const r = await runHook(permissionInput, hang.address().port);
  hang.closeAllConnections();
  await new Promise((res) => hang.close(res));
  assert.equal(r.code, 0);
  assert.equal(r.stdout, '');
  assert.ok(r.ms < 1500, `took ${r.ms} ms`);
});

test('hook: garbage on stdin: exits 0, prints nothing', async () => {
  const r = await runHook('not json', await freePort());
  assert.equal(r.code, 0);
  assert.equal(r.stdout, '');
});

test('hook and server end to end: what reaches the app, and the offer coming back', async () => {
  const seen = [];
  const srv = createEventServer((e) => {
    seen.push(e);
    return e.event === 'request' ? { message: 'Six approvals in a row.' } : {};
  });
  const port = await srv.listen(0);
  const r = await runHook(permissionInput, port);
  await srv.close();
  assert.equal(r.code, 0);
  assert.deepEqual(JSON.parse(r.stdout), { systemMessage: 'Second look: Six approvals in a row.' });
  assert.equal(seen.length, 1);
  assert.deepEqual(Object.keys(seen[0]).sort(), ['durationMs', 'event', 'session', 't', 'tool']);
  assert.ok(!JSON.stringify(seen).includes('secret'));
});

function post(port, body, headers = {}) {
  return new Promise((resolve, reject) => {
    const data = typeof body === 'string' ? body : JSON.stringify(body);
    const req = http.request(
      { host: '127.0.0.1', port, path: '/event', method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Second-Look': '1', ...headers } },
      (res) => {
        let t = '';
        res.on('data', (c) => (t += c));
        res.on('end', () => resolve({ status: res.statusCode, body: t }));
      },
    );
    req.on('error', reject);
    req.end(data);
  });
}

test('server: refuses what a web page could send, and oversized bodies', async () => {
  const seen = [];
  const srv = createEventServer((e) => seen.push(e));
  const port = await srv.listen(0);
  assert.equal(srv.server.address().address, '127.0.0.1');
  const good = { event: 'request', tool: 'Bash', t: Date.now(), session: 'abcd1234' };
  assert.equal((await post(port, good)).status, 200);
  assert.equal((await post(port, good, { Origin: 'https://example.com' })).status, 403);
  assert.equal((await post(port, good, { 'X-Second-Look': '' })).status, 403);
  assert.equal((await post(port, good, { 'Content-Type': 'text/plain' })).status, 415);
  assert.equal((await post(port, 'x'.repeat(5000))).status, 413);
  assert.equal((await post(port, { event: 'delete-everything' })).status, 400);
  await srv.close();
  assert.equal(seen.length, 1);
});

test('record: extra fields from the hook never get in', () => {
  const e = sanitizeEvent({ event: 'ran', tool: 'Bash', t: 1000, session: 'abcd1234', durationMs: 5, command: SECRET, tool_input: { command: SECRET } }, 1000);
  assert.deepEqual(e, { event: 'ran', tool: 'Bash', t: 1000, session: 'abcd1234', durationMs: 5 });
  assert.equal(sanitizeEvent({ event: 'ran', tool: SECRET, t: 1000, session: 'x' }, 1000).tool, 'other');
  assert.equal(sanitizeEvent({ event: 'request', t: 0 }, 999999).t, 999999);
  assert.equal(sanitizeEvent([], 0), null);
});

test('record: a saved session keeps only numbers, tool names and outcomes', () => {
  const saved = savedSession({
    startedAt: 1,
    endedAt: 2,
    baseline: { pulse: { value: 68.24, spread: 1, n: 50 }, breathing: null, raw: [1, 2, 3] },
    rows: [
      { kind: 'approval', tool: 'Bash', t: 10, decisionMs: 900, exact: true, streak: 3, pulse: 9.44, breathing: null, command: SECRET },
      { kind: 'pause', t: 20, streak: 6, pulse: 9, breathing: 1, outcome: 'taken', text: SECRET },
    ],
    transcript: SECRET,
  });
  const text = JSON.stringify(saved);
  assert.ok(!text.includes('secret') && !text.includes('ssh'));
  assert.equal(saved.baseline.pulse.value, 68.2);
  assert.equal(saved.rows[0].pulse, 9.4);
  assert.equal(saved.rows[1].outcome, 'taken');
});
