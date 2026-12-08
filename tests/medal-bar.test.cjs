/* U5: a win below gold must offer another attempt, and only one brass control.
 *
 * The owner's rule (8 dec 01:40): "After a win it offers Share / WR Ghost / Next
 * but not another attempt — re-playing for silver and gold is the actual loop."
 * The bar is built from DOM calls, so the rule is pinned here on the source that
 * builds it; scripts/probe-medal-bar.mjs proves the same thing on real pixels at
 * 390x844 and 360x640 (and that pressing Replay really restarts the round).
 *
 * These assertions are deliberately structural, not copy-by-copy: if someone
 * reorders the buttons without thinking, "Replay before Next" fails here.
 */
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');

const DIST = path.join(__dirname, '..', 'dist');
const UI = fs.readFileSync(path.join(DIST, 'puzzle-ui.js'), 'utf8');

function medalBranch() {
  const start = UI.indexOf("} else if (kind === 'medal') {");
  assert.ok(start > 0, 'showStackAction must still have a medal branch');
  const end = UI.indexOf('function renderLevelsTree()', start);
  assert.ok(end > start, 'the medal branch must still end before renderLevelsTree');
  return UI.slice(start, end);
}

test('a win below gold offers Replay, before Next', () => {
  const branch = medalBranch();
  assert.match(branch, /const canReplay = tier < 3/,
    'Replay must be gated on the tier, not shown at gold (nothing is left to earn)');
  assert.match(branch, /if \(canReplay\) items\.push\(makeBtn\('Replay', 'action-win', \(\) => reset\(\)\)\)/,
    'Replay must be mounted as the brass primary and really restart the round');

  const replayAt = branch.indexOf("makeBtn('Replay'");
  const shareAt = branch.indexOf('items.push(shareBtn)');
  const nextAt = branch.indexOf('items.push(makeBtn(nextLabel');
  assert.ok(replayAt > 0 && shareAt > 0 && nextAt > 0, 'all three actions must still be mounted');
  assert.ok(replayAt < nextAt, 'Replay must come before Next in the bar');
  assert.ok(replayAt < shareAt, 'the replay loop must come before Share, not after it');
});

test('only one control on the win bar carries the brass', () => {
  const branch = medalBranch();
  // Next drops to secondary exactly while Replay is on the bar; making it brass
  // unconditionally would put two primaries on a win screen (the U2 mistake,
  // one screen over).
  assert.match(branch, /items\.push\(makeBtn\(nextLabel, canReplay \? 'action-secondary' : 'action-win'/,
    'Next must yield the brass to Replay and take it back at gold');
  // One unconditional brass mount: `, 'action-win'` as the class argument. The
  // ternary for Next spells the same class after a colon, which is not a mount.
  const brassMounts = branch.match(/, 'action-win'/g) || [];
  assert.equal(brassMounts.length, 1, 'exactly one unconditional action-win mount may exist in the medal branch');
  assert.match(branch, /const canReplay/, 'the conditional Next class must be tied to the same flag');
});

test('Replay starts a new attempt instead of leaving the bar standing', () => {
  const branch = medalBranch();
  // reset() is the same path Retry uses on a collapse; it hides the bar through
  // resetStackRound -> showStackAction(null). A Replay that only cleared a flag
  // would leave a stale silver badge over a fresh board.
  const replayLine = (branch.match(/makeBtn\('Replay'[^\n]*/) || [''])[0];
  assert.match(replayLine, /reset\(\)/, 'Replay must call reset(), the same restart Retry uses');
  assert.doesNotMatch(replayLine, /showStackAction\('medal'\)/, 'Replay must not re-open the win bar');
});
