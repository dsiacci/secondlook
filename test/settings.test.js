'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { withHook, withoutHook, EVENTS } = require('../scripts/hook-settings');
const { readKey } = require('../src/main/key');

test('hook settings: added on the three events, other hooks kept, added once', () => {
  const other = { hooks: [{ type: 'command', command: 'echo other' }] };
  const s = withHook({ model: 'x', hooks: { PostToolUse: [other], Stop: [other] } });
  for (const ev of EVENTS) assert.equal(s.hooks[ev].filter((g) => g.hooks[0].command.includes('second-look-hook.js')).length, 1);
  assert.deepEqual(s.hooks.PostToolUse[0], other);
  assert.deepEqual(s.hooks.Stop, [other]);
  assert.equal(s.model, 'x');
  const twice = withHook(JSON.parse(JSON.stringify(s)));
  assert.equal(twice.hooks.PermissionRequest.length, 1);
  assert.equal(s.hooks.PermissionRequest[0].hooks[0].timeout, 2);
  const back = withoutHook(twice);
  assert.deepEqual(back.hooks, { PostToolUse: [other], Stop: [other] });
});

test('hook settings: --apply then --remove on a project folder', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sl-'));
  const script = path.join(__dirname, '..', 'scripts', 'hook-settings.js');
  execFileSync(process.execPath, [script, '--apply', dir]);
  const file = path.join(dir, '.claude', 'settings.local.json');
  assert.equal(Object.keys(JSON.parse(fs.readFileSync(file, 'utf8')).hooks).length, 3);
  execFileSync(process.execPath, [script, '--remove', dir]);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), {});
  fs.rmSync(dir, { recursive: true });
});

test('key: environment first, then the file, with a warning if others can read it', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'sl-home-'));
  assert.equal(readKey({ env: {}, home }).key, null);
  assert.equal(readKey({ env: { PRESAGE_API_KEY: ' k1 ' }, home }).key, 'k1');
  const dir = path.join(home, '.config', 'second-look');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'presage.key'), 'k2\n', { mode: 0o644 });
  const r = readKey({ env: {}, home, platform: 'linux' });
  assert.equal(r.key, 'k2');
  assert.match(r.warning, /chmod 600/);
  fs.rmSync(home, { recursive: true });
});
