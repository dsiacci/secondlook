'use strict';

// Saved sessions: only when you ask, only on this computer, deleted with one
// button. What is written is built by savedSession() (src/core/record.js):
// numbers, tool names and outcomes. No image, no video, nothing from your
// Claude Code session but tool names and times.

const fs = require('fs');
const path = require('path');
const { savedSession } = require('../core/record');

const NAME = /^session-[\w-]+\.json$/;

class SessionStore {
  constructor(dir) {
    this.dir = dir;
  }

  save(session) {
    fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    const clean = savedSession(session);
    const name = `session-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
    fs.writeFileSync(path.join(this.dir, name), JSON.stringify(clean, null, 1), { mode: 0o600 });
    return { name };
  }

  list() {
    let names = [];
    try {
      names = fs.readdirSync(this.dir).filter((n) => NAME.test(n)).sort();
    } catch {
      return [];
    }
    const out = [];
    for (const n of names) {
      try {
        out.push(JSON.parse(fs.readFileSync(path.join(this.dir, n), 'utf8')));
      } catch {
        // a damaged file is skipped, not fatal
      }
    }
    return out;
  }

  /** Deletes every saved session. Returns how many files went. */
  deleteAll() {
    let n = 0;
    try {
      for (const name of fs.readdirSync(this.dir)) {
        if (NAME.test(name)) {
          fs.rmSync(path.join(this.dir, name));
          n++;
        }
      }
    } catch {
      return 0;
    }
    return n;
  }
}

module.exports = { SessionStore };
