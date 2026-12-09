const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const DIST = path.join(ROOT, 'dist');
const rules = require(path.join(DIST, 'placement-rules.js'));

const bounds = { left: 0, right: 10, top: 0, floor: 10, radius: 0.5 };
const provider = (list) => ({
  count: list.length,
  x: i => list[i][0], y: i => list[i][1], r: i => list[i][2]
});

test('the shared predicate accepts free space and refuses what is occupied', () => {
  const discs = [[5, 5, 0.5]];
  assert.equal(rules.canPlaceAt(bounds, provider(discs), 2, 2, 0.5), true);
  assert.equal(rules.canPlaceAt(bounds, provider(discs), 5, 5, 0.5), false);
  // touching is allowed: a settled disc rests exactly against its neighbour
  assert.equal(rules.canPlaceAt(bounds, provider(discs), 6, 5, 0.5), true);
  // a hair of overlap inside the slop is allowed too
  assert.equal(rules.canPlaceAt(bounds, provider(discs), 5.99, 5, 0.5), true);
});

test('the shared predicate keeps a disc inside the chamber', () => {
  assert.equal(rules.canPlaceAt(bounds, provider([]), 0.4, 5, 0.5), false);   // through the left wall
  assert.equal(rules.canPlaceAt(bounds, provider([]), 5, 9.6, 0.5), false);   // through the floor
  assert.equal(rules.canPlaceAt(bounds, provider([]), 5, 0.4, 0.5), false);   // through the ceiling
  assert.equal(rules.canPlaceAt(bounds, provider([]), 5, 5, 0.5), true);
});

test('no second implementation of the predicate survives in the client', () => {
  // The bug this guards: the client carried its own copy of the bounds and overlap test,
  // the copies drifted, and the ghost promised spots the worker refused.
  const src = fs.readFileSync(path.join(DIST, 'physics-client.js'), 'utf8');
  assert.match(src, /forcePlacementRules\.canPlaceAt\(/, 'the client must call the shared predicate');
  assert.doesNotMatch(src, /x - radius < left/, 'the client must not test the walls itself');
  assert.doesNotMatch(src, /radius \+ d\.radius \+ \.01/, 'the client must not test overlaps itself');
});
