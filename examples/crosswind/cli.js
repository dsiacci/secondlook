#!/usr/bin/env node
'use strict';

const { crosswind } = require('./wind');

const [heading, direction, speed] = process.argv.slice(2).map(Number);
if ([heading, direction, speed].some((x) => !Number.isFinite(x))) {
  console.error('Usage: node cli.js <runway heading> <wind direction> <wind speed>');
  process.exit(1);
}
console.log(`Crosswind: ${crosswind(heading, direction, speed)} kt`);
