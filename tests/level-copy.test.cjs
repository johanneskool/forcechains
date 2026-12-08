/* U4: the line above the board must not say the same thing twice.
 *
 * Two rules, both pure functions of the level, the frozen stackRound and a
 * localStorage blob:
 *   - a level's prompt is rendered only when it carries a word the goal sentence
 *     and the interaction line do not (L1 used to say "drag discs onto the top"
 *     and then "drag discs from the rack"),
 *   - the interaction line is rendered on that level's first visit only.
 * The pixels are pinned by scripts/probe-level-copy.mjs; this file pins the copy
 * and the storage bounds without a browser.
 */
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const DIST = path.join(__dirname, '..', 'dist');
const UI_SRC = fs.readFileSync(path.join(DIST, 'puzzle-ui.js'), 'utf8');
const catalog = require('../dist/puzzles.js');
const VAULT = catalog.byId.vault;

// A localStorage that can be pre-filled with anything a hostile page could hold.
function storage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    map,
    api: {
      getItem: key => (map.has(key) ? map.get(key) : null),
      setItem: (key, value) => { map.set(key, String(value)); },
      removeItem: key => { map.delete(key); }
    }
  };
}

function load({ level = VAULT, round = { diameter: 1, start: 10, best: 10, removed: 0, collapsed: false }, store = storage(), width = 390 } = {}) {
  const el = { textContent: '', hidden: true };
  const ctx = vm.createContext({
    console, Math, Number, String, Boolean, Array, Object, JSON, Set, RegExp, Error,
    innerWidth: width, innerHeight: 844,
    document: { getElementById: id => (id === 'level-goal' ? el : null), createElement: () => ({}) },
    puzzleCatalog: catalog,
    stackGame: true,
    currentPuzzle: level,
    stackRound: round,
    localStorage: store.api
  });
  vm.runInContext(UI_SRC, ctx, { filename: 'puzzle-ui.js' });
  return { ctx, el, store };
}

test('L1 no longer repeats the dock verb, and keeps its hazard line', () => {
  const { ctx, el } = load();
  ctx.renderLevelGoal();
  assert.equal(el.textContent,
    'The middle of the floor is open \u2014 the heap bridges it. Bronze +0.6 discs. Drag discs from the rack.');
  assert.doesNotMatch(el.textContent, /dark unloaded/i, 'the L1 jargon is gone');
  assert.equal(el.hidden, false);
  // The stopped phrases never come back through the data file either.
  const puzzles = fs.readFileSync(path.join(DIST, 'puzzles.js'), 'utf8');
  assert.doesNotMatch(puzzles, /prompt:\s*'[^']*dark unloaded/i);
});

test('the interaction line is shown on a level first visit only', () => {
  const first = load();
  first.ctx.renderLevelGoal();
  assert.match(first.el.textContent, /Drag discs from the rack\./);
  assert.deepEqual(JSON.parse(first.store.map.get('force-chains-levels-visited')), ['vault']);

  // Same page state, another render (a Retry after a collapse) — the verb is
  // already known, so only the prompt and the tier remain.
  first.ctx.renderLevelGoal();
  assert.doesNotMatch(first.el.textContent, /Drag discs/);
  assert.equal(first.el.textContent, 'The middle of the floor is open \u2014 the heap bridges it. Bronze +0.6 discs.');

  // A fresh page with the stored visit: no verb on load either.
  const returning = load({ store: storage({ 'force-chains-levels-visited': JSON.stringify(['vault']) }) });
  returning.ctx.renderLevelGoal();
  assert.doesNotMatch(returning.el.textContent, /Drag discs/);
});

test('a pull level keeps its own verb on its first visit', () => {
  const hollow = catalog.byId.hollow;
  const { ctx, el } = load({ level: hollow });
  ctx.renderLevelGoal();
  assert.match(el.textContent, /Tap to pull discs\./);
  assert.equal(el.textContent.split('Tap to pull discs.').length - 1, 1, 'said once');
});

test('hostile or oversized storage neither throws nor reaches the DOM', () => {
  // Nothing usable in the blob: the hint shows rather than throwing.
  for (const raw of ['[', '{"levels":', '"nope"', 'null', 'x'.repeat(5000), JSON.stringify({ levels: Array.from({ length: 200 }, () => '<b>x</b>') })]) {
    const { ctx, el } = load({ store: storage({ 'force-chains-levels-visited': raw }) });
    ctx.renderLevelGoal();
    assert.match(el.textContent, /Drag discs from the rack\./, `hint lost for ${raw.slice(0, 20)}`);
  }
  // A mixed list keeps only well-formed ids, caps the count, and then the visit
  // really is a return visit.
  const mixed = JSON.stringify([42, null, '<img src=x>', 'a'.repeat(80), ...Array.from({ length: 200 }, (_, i) => `lvl${i}`), 'vault']);
  const { ctx, el, store } = load({ store: storage({ 'force-chains-levels-visited': mixed }) });
  ctx.renderLevelGoal();
  assert.doesNotMatch(el.textContent, /Drag discs/, 'a valid stored visit counts');
  const saved = JSON.parse(store.map.get('force-chains-levels-visited'));
  assert.ok(saved.length <= 64, 'the stored list is capped');
  for (const id of saved) assert.match(id, /^[a-z0-9-]{1,24}$/, `bounded id: ${id}`);
});

test('a prompt that only restates the verb is dropped', () => {
  const restating = { id: 'vault', goal: { type: 'height', bronze: .6, silver: .95, gold: 1.4 }, prompt: 'Drag discs onto the pile.' };
  const { ctx, el } = load({ level: restating });
  assert.equal(ctx.promptAddsSomething(restating, true), false);
  ctx.renderLevelGoal();
  assert.equal(el.textContent, 'Bronze +0.6 discs. Drag discs from the rack.',
    'the restating prompt is not rendered; the goal and the once-only verb are');
  assert.equal(ctx.promptAddsSomething(VAULT, true), true);
});

test('every shipped level prompt still adds something', () => {
  const { ctx } = load();
  for (const level of catalog.levels) {
    for (const compact of [true, false]) {
      assert.equal(ctx.promptAddsSomething(level, compact), true,
        `${level.id} (compact=${compact}): prompt repeats the goal or the verb: ${JSON.stringify(level.prompt)}`);
    }
  }
});

test('L14 names the mechanism, and its failure line carries no tier names', () => {
  const roman = catalog.byId.roman;
  const round = { diameter: 1, start: 0, best: 0, removed: 0, collapsed: false };
  const { ctx, el } = load({ level: roman, round });
  ctx.renderLevelGoal();
  assert.equal(el.textContent,
    'The centering blocks carry the arch until the stones seat; load the crown once they are gone. Bronze 4 removed. Tap to pull discs.');
  // The failure line is the prompt alone; U1's rule is that it must not answer a
  // collapse with reward vocabulary, and U7 was the last prompt that could.
  round.collapsed = true;
  ctx.renderLevelGoal();
  assert.equal(el.textContent, 'The centering blocks carry the arch until the stones seat; load the crown once they are gone.');
  assert.doesNotMatch(el.textContent, /\b(bronze|silver|gold)\b/i);
});

test('the Levels popover carries the full ladder for every level, masonry included', () => {
  // U8: U1 moved the triple into the popover, but app.js answered the four
  // masonry ids with prose, so L12-L16 showed no silver/gold target anywhere.
  const { ctx } = load();
  const sawUnit = new Set();
  for (const level of catalog.levels) {
    const tag = ctx.puzzleGoalTag(level);
    const g = level.goal;
    if (g.type === 'rescue') {
      // U10: its bronze is the gold disc, and the word "Bronze" must still be
      // on the row so a player scanning for their first target can find it.
      assert.equal(tag, 'Bronze: free the gold disc · Silver ≤4 · Gold ≤2 pulls',
        `${level.id}: bronze target is unlabelled: ${JSON.stringify(tag)}`);
    } else {
      assert.match(tag, /Bronze/i, `${level.id}: no bronze target in ${JSON.stringify(tag)}`);
    }
    assert.match(tag, /Silver/i, `${level.id}: no silver target in ${JSON.stringify(tag)}`);
    assert.match(tag, /Gold/i, `${level.id}: no gold target in ${JSON.stringify(tag)}`);
    for (const tier of ['bronze', 'silver', 'gold']) {
      // The rescue level's bronze is a sentinel (99) — its bronze target is "free
      // the amber disc", which the tag says in words.
      if (level.goal.type === 'rescue' && tier === 'bronze') continue;
      assert.ok(tag.includes(String(g[tier])), `${level.id}: ${tier} target ${g[tier]} missing from ${JSON.stringify(tag)}`);
    }
    sawUnit.add(tag.slice(tag.lastIndexOf(' ') + 1));
  }
  // The masonry levels are the regression: span in metres, height in discs.
  assert.equal(ctx.puzzleGoalTag(catalog.byId.lintel), 'Bronze 3 \u00b7 Silver 3.6 \u00b7 Gold 4.6 span');
  assert.equal(ctx.puzzleGoalTag(catalog.byId.wedge), 'Bronze 2 \u00b7 Silver 2.8 \u00b7 Gold 3.5 span');
  assert.equal(ctx.puzzleGoalTag(catalog.byId.cushion), 'Bronze +0.6 · Silver +1.3 · Gold +2 discs');
  // U10: the rescue label is the only bronze that is words. Silo shares the
  // pulls unit but its bronze is a real number and silver/gold demand fewer
  // pulls (harder), so that ladder must not be bent into rescue's shape.
  assert.equal(ctx.puzzleGoalTag(catalog.byId.silo), 'Bronze 4 · Silver 2 · Gold 1 pulls');
  // The Roman Arch's score is removed blocks *plus* seated crown loads and only
  // four blocks exist, so "5 removed" / "6 removed" would name supports that are
  // not on the board.
  const roman = ctx.puzzleGoalTag(catalog.byId.roman);
  assert.equal(roman, 'Bronze 4 \u00b7 Silver 5 \u00b7 Gold 6 \u2014 4 supports out, then a load per tier');
  assert.doesNotMatch(roman, /\bremoved\b/, `L14 may not claim a fifth support: ${JSON.stringify(roman)}`);
  assert.ok(sawUnit.size > 1, 'the ladder is not one hard-coded sentence for every level');
  // One formatter only: the app must not carry its own copy of the ladder.
  const app = fs.readFileSync(path.join(DIST, 'app.js'), 'utf8');
  assert.doesNotMatch(app, /function\s+puzzleGoalTag\s*\(/, 'app.js carries a second ladder formatter');
});

test('the ladder never comes back onto the play line', () => {
  // U8's "without putting a tier back on the play line": the popover above is the
  // only place all three names may appear, so each masonry level in play still
  // names exactly one tier.
  const tier = /\b(bronze|silver|gold)\b/gi;
  for (const id of ['lintel', 'roman', 'wedge', 'cushion']) {
    const level = catalog.byId[id];
    const round = { diameter: 1, start: 0, best: 0, removed: 0, collapsed: false, continuumScore: 0 };
    const { ctx, el } = load({ level, round });
    ctx.renderLevelGoal();
    const names = el.textContent.match(tier) || [];
    assert.ok(names.length <= 1, `${id}: play line names ${names.length} tiers: ${JSON.stringify(el.textContent)}`);
    assert.match(el.textContent, /Bronze/i, `${id}: play line lost its next tier`);
  }
});

test('no shipped prompt speaks a tier name', () => {
  // U1 moved the ladder into goalSentence() and the Levels popover; the prompts
  // are now the only copy that could put "Silver · Gold" next to a failure. The
  // rescue level's "gold disc" is the amber target on the board, not a medal, so
  // that one phrase is stripped before the check.
  const tier = /\b(bronze|silver|gold)\b/i;
  const strip = text => String(text || '').replace(/\bgold disc\b/gi, '');
  for (const level of catalog.levels) {
    assert.doesNotMatch(strip(level.prompt), tier, `${level.id}: ${JSON.stringify(level.prompt)}`);
  }
  const daily = require('../dist/daily-puzzles.js');
  for (const spec of daily.DAILY_SPECS) {
    assert.doesNotMatch(strip(spec.prompt), tier, `${spec.title}: ${JSON.stringify(spec.prompt)}`);
  }
});

test('the rescue target is called one thing on every surface', () => {
  // Two Hacker News commenters got stuck on this level using two different words
  // for the same disc, because the title, the prompt, the row tag and the play
  // line each invented their own. One name, pinned here so a rename cannot drift.
  const { ctx } = load();
  const rescue = catalog.byId.rescue;
  const surfaces = {
    title: rescue.title,
    prompt: rescue.prompt,
    rowTag: ctx.puzzleGoalTag(rescue),
    playLine: ctx.goalSentence(rescue, false),
    playLineCompact: ctx.goalSentence(rescue, true)
  };
  for (const [name, text] of Object.entries(surfaces)) {
    assert.match(text, /gold/i, `${name} does not name the gold disc: ${JSON.stringify(text)}`);
    assert.doesNotMatch(text, /amber|keystone/i, `${name} uses a second name for it: ${JSON.stringify(text)}`);
  }
  assert.equal(surfaces.title, 'Free the Gold Disc');
});
