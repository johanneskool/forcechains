const test = require('node:test');
const assert = require('node:assert/strict');

(async () => {
  const mod = await import('../functions/api/records.js');
  const vault = { type: 'height', min: 0.4, max: 4.5, minMoves: 1 };

  test('a score with an unknown duration is kept', () => {
    // Real clears send 0 or nothing when the client does not know when the round started;
    // those used to be discarded and the board kept the older, smaller score.
    assert.equal(mod.isPlausibleScore(vault, 3.84, 4, 0), true);
    assert.equal(mod.isPlausibleScore(vault, 3.84, 4, null), true);
    assert.equal(mod.isPlausibleScore(vault, 3.84, 4, undefined), true);
  });

  test('an impossibly fast clear is still rejected', () => {
    assert.equal(mod.isPlausibleScore(vault, 3.84, 4, 500), false);
    assert.equal(mod.isPlausibleScore(vault, 3.84, 4, 5000), true);
  });

  test('moves and bounds still apply', () => {
    assert.equal(mod.isPlausibleScore(vault, 3.84, 0, 5000), false);
    assert.equal(mod.isPlausibleScore(vault, 9.9, 4, 5000), false);
    assert.equal(mod.isPlausibleScore(vault, 0.1, 4, 5000), false);
  });
})();
