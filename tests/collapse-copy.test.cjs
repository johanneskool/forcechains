/* U3: a collapse plaque must carry two numbers — what broke and how far the
 * attempt was from the next tier — instead of re-stating the tier target.
 *
 * The copy is a pure function of (reason, level, context) plus the frozen
 * stackRound, so it is pinned here without a browser; scripts/probe-goal-copy.mjs
 * and scripts/probe-collapse-plaque.mjs prove the same strings on real pixels.
 */
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const DIST = path.join(__dirname, '..', 'dist');

function catalog() {
  return {
    medalFor(level, value) {
      const g = level.goal;
      const lower = g.type === 'unclog' || g.type === 'rescue';
      let tier = 0;
      for (let t = 1; t <= 3; t++) {
        const target = [null, g.bronze, g.silver, g.gold][t];
        if (target === undefined) continue;
        if (lower ? value <= target : value >= target) tier = t;
      }
      return tier;
    }
  };
}

function load(stackRound) {
  const ctx = vm.createContext({
    console, Math, Number, String, Boolean, Array, Object, JSON,
    innerWidth: 390, innerHeight: 844,
    document: { getElementById: () => null, createElement: () => ({}) },
    puzzleCatalog: catalog(),
    stackRound
  });
  vm.runInContext(fs.readFileSync(path.join(DIST, 'puzzle-ui.js'), 'utf8'), ctx, { filename: 'puzzle-ui.js' });
  return ctx;
}

const VAULT = { id: 'vault', goal: { type: 'height', bronze: .6, silver: .95, gold: 1.4 } };
// (10 - 9.8) / 1 = +0.2 discs of height, the owner's example.
const HEIGHT_ROUND = { diameter: 1, start: 10, best: 9.8, removed: 0, collapsed: true };

test('a collapse counts the failure and states the gap as numbers', () => {
  const ctx = load(HEIGHT_ROUND);
  const note = ctx.collapseNoteText('keystone', VAULT, { dropped: 3, limit: 3 });
  assert.equal(note, 'Collapsed: a keystone was pulled \u2014 3 discs fell (3 is the limit). You were +0.2 discs; bronze is +0.6 discs.');
  assert.doesNotMatch(note, /Bronze needs/, 'the old target-only sentence is gone');
  // Both numbers the item asks for: the failure and the distance to the tier.
  assert.match(note, /3 discs fell/);
  assert.match(note, /\+0\.2 discs/);
  assert.match(note, /bronze is \+0\.6 discs/);
});

test('the drop reason does not say "too many discs fell" and then count them', () => {
  const ctx = load(HEIGHT_ROUND);
  const note = ctx.collapseNoteText('drop', VAULT, { dropped: 4, limit: 3 });
  assert.equal(note, 'Collapsed: 4 discs fell (3 is the limit). You were +0.2 discs; bronze is +0.6 discs.');
  assert.doesNotMatch(note, /too many discs fell/);
});

test('without a measured count the note still names the cause and the gap', () => {
  const ctx = load(HEIGHT_ROUND);
  const note = ctx.collapseNoteText('impact', VAULT);
  assert.equal(note, 'Collapsed: the last disc hit too hard. You were +0.2 discs; bronze is +0.6 discs.');
});

test('continuum fractures name their own mechanism, not "the pile gave way"', () => {
  const arch = { id: 'roman_arch', goal: { type: 'span', bronze: 3.0, silver: 3.6, gold: 4.6 } };
  const ctx = load({ continuumScore: 2.4, removed: 0, collapsed: true });
  const note = ctx.collapseNoteText('arch_buckle', arch);
  assert.equal(note, 'Collapsed: the arch buckled. You were 2.4 span; bronze is 3 span.');
});

test('excavate and span levels keep their own units', () => {
  const lintel = { id: 'cracked_lintel', goal: { type: 'excavate', bronze: 4, silver: 5, gold: 6 } };
  const ctx = load({ continuumScore: 0, removed: 3, collapsed: true });
  assert.equal(ctx.collapseNoteText('bridge_lost', lintel),
    'Collapsed: the bridge gave way. You were 3 removed; bronze is 4 removed.');
});

test('once bronze is met the gap names the next unmet tier', () => {
  // (10 - 8.9) / 1 = +1.1 discs: past bronze (0.6) and silver (0.95), so the
  // next unmet tier is gold (1.4) and bronze must not be named as the target.
  const ctx = load({ diameter: 1, start: 10, best: 8.9, removed: 0, collapsed: true });
  const note = ctx.collapseNoteText('keystone', VAULT, { dropped: 3, limit: 3 });
  assert.match(note, /You were \+1\.1 discs; (silver|gold) is /);
  assert.doesNotMatch(note, /bronze is/, 'a met tier is not the target of the gap sentence');
});
