'use strict';

// The local endpoint the Claude Code hook talks to. It listens on 127.0.0.1
// only, accepts one route (POST /event) with a small JSON body, and refuses
// anything a web page could send: a browser always adds an Origin header to
// a cross-site POST, and cannot add the custom X-Second-Look header without
// a preflight this server never answers.

const http = require('http');
const { sanitizeEvent } = require('../core/record');

const MAX_BODY = 4096;

/**
 * @param {(event: object) => ({message?: string}|null|undefined)} onEvent
 *   called with each sanitized event; may return a message for the hook
 * @returns {{listen: (port: number) => Promise<number>, close: () => Promise<void>, server: http.Server}}
 */
function createEventServer(onEvent) {
  const server = http.createServer((req, res) => {
    const reply = (status, obj) => {
      const body = JSON.stringify(obj);
      res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(body);
    };
    if (req.method !== 'POST' || req.url !== '/event') return reply(404, {});
    if (req.headers.origin !== undefined || req.headers['x-second-look'] !== '1') return reply(403, {});
    if (!/^application\/json\b/.test(req.headers['content-type'] || '')) return reply(415, {});
    let size = 0;
    const chunks = [];
    let aborted = false;
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) {
        aborted = true;
        reply(413, {});
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => {
      if (aborted) return;
      let raw;
      try {
        raw = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      } catch {
        return reply(400, {});
      }
      const ev = sanitizeEvent(raw, Date.now());
      if (!ev) return reply(400, {});
      let out = null;
      try {
        out = onEvent(ev);
      } catch {
        out = null;
      }
      reply(200, out && typeof out.message === 'string' ? { message: out.message } : {});
    });
  });
  server.keepAliveTimeout = 1000;
  return {
    server,
    listen: (port) =>
      new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, '127.0.0.1', () => resolve(server.address().port));
      }),
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}

module.exports = { createEventServer, MAX_BODY };
