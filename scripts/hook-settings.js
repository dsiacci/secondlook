#!/usr/bin/env node
'use strict';

// Prints the Claude Code settings that connect the Second look hook, or
// writes them into a project's .claude/settings.local.json (merged with what
// is there, other hooks kept).
//
//   node scripts/hook-settings.js                 print the settings
//   node scripts/hook-settings.js --apply <dir>   add them to <dir>/.claude/settings.local.json
//   node scripts/hook-settings.js --remove <dir>  take them out again

const fs = require('fs');
const path = require('path');

const HOOK = path.resolve(__dirname, '..', 'hook', 'second-look-hook.js');
const EVENTS = ['PermissionRequest', 'PostToolUse', 'PostToolUseFailure'];

function command() {
  return `node ${JSON.stringify(HOOK)}`;
}

function entry() {
  return { hooks: [{ type: 'command', command: command(), timeout: 2 }] };
}

const ours = (group) => Array.isArray(group && group.hooks) && group.hooks.some((h) => typeof h.command === 'string' && h.command.includes('second-look-hook.js'));

function withHook(settings) {
  const s = settings && typeof settings === 'object' ? settings : {};
  s.hooks = s.hooks && typeof s.hooks === 'object' ? s.hooks : {};
  for (const ev of EVENTS) {
    const list = Array.isArray(s.hooks[ev]) ? s.hooks[ev].filter((g) => !ours(g)) : [];
    list.push(entry());
    s.hooks[ev] = list;
  }
  return s;
}

function withoutHook(settings) {
  const s = settings && typeof settings === 'object' ? settings : {};
  if (!s.hooks) return s;
  for (const ev of EVENTS) {
    if (!Array.isArray(s.hooks[ev])) continue;
    s.hooks[ev] = s.hooks[ev].filter((g) => !ours(g));
    if (!s.hooks[ev].length) delete s.hooks[ev];
  }
  if (!Object.keys(s.hooks).length) delete s.hooks;
  return s;
}

function main(argv) {
  const [flag, dir] = argv;
  if (!flag) {
    process.stdout.write(JSON.stringify(withHook({}), null, 2) + '\n');
    return;
  }
  if (!['--apply', '--remove'].includes(flag) || !dir) {
    process.stderr.write('Usage: hook-settings.js [--apply <project dir> | --remove <project dir>]\n');
    process.exit(1);
  }
  const file = path.join(path.resolve(dir), '.claude', 'settings.local.json');
  let current = {};
  try {
    current = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (err) {
    if (err.code !== 'ENOENT') {
      process.stderr.write(`Could not read ${file}: ${err.message}\n`);
      process.exit(1);
    }
  }
  const next = flag === '--apply' ? withHook(current) : withoutHook(current);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(next, null, 2) + '\n');
  process.stdout.write(`${flag === '--apply' ? 'Hook added to' : 'Hook removed from'} ${file}\n`);
}

if (require.main === module) main(process.argv.slice(2));

module.exports = { withHook, withoutHook, EVENTS };
