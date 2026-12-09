#!/usr/bin/env node
'use strict';

// Plays the part of Claude Code for trying Second look without it: sends the
// same events the hook sends (a prompt, then the tool running) to the app's
// local endpoint.
//
//   node scripts/fake-agent.js            a slow start, then a fast run of approvals
//   node scripts/fake-agent.js --fast 8   eight quick approvals
//
// The messages the app sends back (a pause offered) are printed as Claude
// Code would show them.

const { send, output } = require('../hook/second-look-hook');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const TOOLS = ['Bash', 'Edit', 'Bash', 'Write', 'Bash', 'Edit', 'Bash', 'Bash', 'Edit', 'Bash'];

async function approve(tool, decisionMs, runMs, session) {
  const reply = await send({ event: 'request', tool, t: Date.now(), session });
  const out = output({ event: 'request' }, reply);
  process.stdout.write(`${new Date().toLocaleTimeString()}  ${tool.padEnd(6)} prompt${reply === null ? '  (app not answering)' : ''}\n`);
  if (out) process.stdout.write(`    ${JSON.parse(out).systemMessage}\n`);
  await sleep(decisionMs);
  await sleep(runMs);
  await send({ event: 'ran', tool, t: Date.now(), session, durationMs: runMs });
  process.stdout.write(`    yes after ${(decisionMs / 1000).toFixed(1)} s\n`);
}

async function main(argv) {
  const session = 'fa4e0001';
  const fastIdx = argv.indexOf('--fast');
  if (fastIdx >= 0) {
    const n = Number(argv[fastIdx + 1]) || 8;
    for (let i = 0; i < n; i++) {
      await approve(TOOLS[i % TOOLS.length], 900 + Math.random() * 1600, 300, session);
      await sleep(2500 + Math.random() * 2000);
    }
    return;
  }
  for (let i = 0; i < 3; i++) {
    await approve(TOOLS[i], 7000 + Math.random() * 5000, 400, session);
    await sleep(8000);
  }
  for (let i = 0; i < 9; i++) {
    await approve(TOOLS[(i + 3) % TOOLS.length], 800 + Math.random() * 1500, 300, session);
    await sleep(2000 + Math.random() * 2500);
  }
}

main(process.argv.slice(2));
