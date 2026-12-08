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

test('a collapse past the top tier says the tiers were cleared, not that one is unmet (U9)', () => {
  // The Soft Wedge tips at 4.58 span and its gold is 3.5, so `tier` is 3 and
  // there is no next target: the old copy read "gold is 3.5 span" at a player
  // who had already passed it.
  const wedge = { id: 'wedge', goal: { type: 'span', bronze: 2, silver: 2.8, gold: 3.5 } };
  const ctx = load({ continuumScore: 4.58, removed: 0, collapsed: true });
  const note = ctx.collapseNoteText('cantilever_tip', wedge);
  assert.equal(note, 'Collapsed: the slab tipped off the edge. You were 4.58 span; every tier was already cleared.');
  assert.doesNotMatch(note, /(bronze|silver|gold) is /i, 'no tier is named as an unmet target');
  assert.doesNotMatch(note, /bronze|silver|gold/i, 'U1: a failure screen carries no reward vocabulary');
});

test('the cleared wording keeps each goal type\'s own unit', () => {
  // (10 - 8.5) / 1 = +1.5 discs, past the +1.4 gold.
  const ctx = load({ diameter: 1, start: 10, best: 8.5, removed: 0, collapsed: true });
  assert.equal(ctx.collapseNoteText('impact', VAULT),
    'Collapsed: the last disc hit too hard. You were +1.5 discs; every tier was already cleared.');
  // 6 removed is the gold target exactly: met, so still no tier to aim at.
  const lintel = { id: 'cracked_lintel', goal: { type: 'excavate', bronze: 4, silver: 5, gold: 6 } };
  const ctx2 = load({ continuumScore: 0, removed: 6, collapsed: true });
  assert.equal(ctx2.collapseNoteText('bridge_lost', lintel),
    'Collapsed: the bridge gave way. You were 6 removed; every tier was already cleared.');
});

test('one tier still open keeps the ordinary next-tier sentence', () => {
  // +1.1 discs is silver; the cleared wording must not swallow a live gap.
  const ctx = load({ diameter: 1, start: 10, best: 8.9, removed: 0, collapsed: true });
  const note = ctx.collapseNoteText('impact', VAULT);
  assert.equal(note, 'Collapsed: the last disc hit too hard. You were +1.1 discs; gold is +1.4 discs.');
});
