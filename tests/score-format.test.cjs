const assert = require('node:assert/strict');
const { test } = require('node:test');

globalThis.forceModel = require('../dist/physics-geometry.js');
globalThis.forceDailyPuzzles = require('../dist/daily-puzzles.js');
globalThis.forcePuzzles = require('../dist/puzzles.js');

const { scoreText } = globalThis.forcePuzzles;

test('a tier of 0.95 does not print as the same number as a 0.9 attempt', () => {
  assert.equal(scoreText(0.95), '0.95');
  assert.equal(scoreText(0.9), '0.9');
  assert.notEqual(scoreText(0.95), scoreText(0.9), 'silver must not read as already met');
});

test('clean values keep their short form', () => {
  assert.equal(scoreText(0.6), '0.6');
  assert.equal(scoreText(1.4), '1.4');
  assert.equal(scoreText(2), '2');
  assert.equal(scoreText(1.3333), '1.33');
});

test('every height tier of every level is distinguishable at the shown precision', () => {
  for (const level of globalThis.forcePuzzles.levels) {
    if (level.goal.type !== 'height') continue;
    const shown = [level.goal.bronze, level.goal.silver, level.goal.gold].map(scoreText);
    assert.equal(new Set(shown).size, 3, `${level.id}: tiers collide when printed (${shown.join(', ')})`);
  }
});
