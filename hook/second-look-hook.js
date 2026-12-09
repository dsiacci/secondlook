#!/usr/bin/env node
'use strict';

// The Claude Code hook for Second look. Standalone: Node only, no dependency.
//
// Claude Code runs it on three events (see the README for the settings):
//   PermissionRequest   a permission prompt is about to appear
//   PostToolUse         a tool has run
//   PostToolUseFailure  a tool has run and failed
//
// What it sends to the app, on 127.0.0.1 only: the event, the tool name, the
// time, the tool's run time, and the first 8 hex characters of a SHA-256 of
// the Claude Code session id (to tell two sessions apart). Nothing else from
// the hook input leaves this script: no command, no file path, no diff, no
// prompt, no transcript path, no working directory.
//
// What it never does: decide. It prints no permission decision, so every
// prompt goes through Claude Code's normal flow and you answer it yourself.
// If the app is not running, slow or broken, the hook exits at once (or
// after a fraction of a second at most) and Claude Code carries on as if it
// were not there.

const crypto = require('crypto');
const http = require('http');

const DEFAULT_PORT = 47390;
const TIMEOUT_MS = 400;
const MAX_INPUT = 4 * 1024 * 1024;

const EVENTS = {
  PermissionRequest: 'request',
  PostToolUse: 'ran',
  PostToolUseFailure: 'failed',
};

/** Builds the only thing sent to the app from Claude Code's hook input. */
function toEvent(input, now = Date.now()) {
  if (!input || typeof input !== 'object') return null;
  const event = EVENTS[input.hook_event_name];
  if (!event) return null;
  const tool = typeof input.tool_name === 'string' && /^[A-Za-z0-9_.-]{1,80}$/.test(input.tool_name) ? input.tool_name : 'other';
  const session = crypto
    .createHash('sha256')
    .update(String(input.session_id || ''))
    .digest('hex')
    .slice(0, 8);
  const out = { event, tool, t: now, session };
  const d = Number(input.duration_ms);
  if (event !== 'request' && Number.isFinite(d) && d >= 0) out.durationMs = d;
  return out;
}

function port(env = process.env) {
  const p = Number(env.SECOND_LOOK_PORT);
  return Number.isInteger(p) && p > 1024 && p < 65536 ? p : DEFAULT_PORT;
}

/** Posts the event; resolves with the parsed reply, or null on any problem. */
function send(ev, { portNumber = port(), timeoutMs = TIMEOUT_MS } = {}) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => {
      if (!done) {
        done = true;
        resolve(v);
      }
    };
    const body = JSON.stringify(ev);
    const req = http.request(
      {
        host: '127.0.0.1',
        port: portNumber,
        path: '/event',
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(body),
          'X-Second-Look': '1',
        },
        timeout: timeoutMs,
      },
      (res) => {
        let text = '';
        res.setEncoding('utf8');
        res.on('data', (c) => {
          if (text.length < 4096) text += c;
        });
        res.on('end', () => {
          if (res.statusCode !== 200) return finish(null);
          try {
            finish(JSON.parse(text));
          } catch {
            finish(null);
          }
        });
        res.on('error', () => finish(null));
      },
    );
    req.on('timeout', () => {
      req.destroy();
      finish(null);
    });
    req.on('error', () => finish(null));
    setTimeout(() => {
      req.destroy();
      finish(null);
    }, timeoutMs + 50).unref();
    req.end(body);
  });
}

/**
 * What the hook prints for Claude Code. Only a message for you, shown in the
 * terminal, when the app offers a pause. Never a decision.
 */
function output(ev, reply) {
  if (!ev || ev.event !== 'request' || !reply || typeof reply.message !== 'string') return '';
  const message = reply.message.replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, 300).trim();
  return message ? JSON.stringify({ systemMessage: `Second look: ${message}` }) : '';
}

function readStdin() {
  return new Promise((resolve) => {
    let text = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (c) => {
      if (text.length < MAX_INPUT) text += c;
    });
    process.stdin.on('end', () => resolve(text));
    process.stdin.on('error', () => resolve(''));
  });
}

async function main() {
  try {
    const text = await readStdin();
    let input = null;
    try {
      input = JSON.parse(text);
    } catch {
      return;
    }
    const ev = toEvent(input);
    if (!ev) return;
    const out = output(ev, await send(ev));
    if (out) process.stdout.write(out + '\n');
  } catch {
    // never in the way: any failure ends silently with exit code 0
  }
}

if (require.main === module) {
  main().finally(() => process.exit(0));
}

module.exports = { toEvent, send, output, port, DEFAULT_PORT, TIMEOUT_MS };
