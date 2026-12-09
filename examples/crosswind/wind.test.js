'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { crosswind } = require('./wind');

test('wind straight down the runway: no crosswind', () => {
  assert.equal(crosswind(270, 270, 15), 0);
});

test('wind at 90 degrees: all crosswind', () => {
  assert.equal(crosswind(270, 360, 12), 12);
});

test('wind at 40 degrees', () => {
  assert.equal(crosswind(270, 310, 15), 10);
});
