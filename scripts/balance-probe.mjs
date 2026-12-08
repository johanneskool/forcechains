#!/usr/bin/env node
/* Judge a level change with numbers instead of an opinion.
 *
 * Builds each level exactly the way the client does (same engine entry point,
 * same options object, including realisticDisks for compliant levels), then runs
 * one fixed strategy and reports the score in the game's own unit —
 * (startTop - top) / (2 * radius), the same formula puzzle-ui.js uses.
 *
 *   node scripts/balance-probe.mjs            # all placeable levels
 *   node scripts/balance-probe.mjs cushion    # one level
 *   node scripts/balance-probe.mjs --moves=4  # build four discs deep
 *
 * The strategy is deliberately simple (best single drop, then best single drop
 * again), so the numbers compare layouts against each other. They are not an
 * estimate of human skill, and a level scoring low here is not proof of
 * anything until someone plays it.
 */
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
globalThis.forceModel = require(path.join(root, 'dist/physics-geometry.js'));
globalThis.forceDailyPuzzles = require(path.join(root, 'dist/daily-puzzles.js'));
globalThis.forcePuzzles = require(path.join(root, 'dist/puzzles.js'));
globalThis.forceCircleSolver = require(path.join(root, 'dist/circle-solver.js'));
require(path.join(root, 'dist/circle-experiment.js'));

const create = globalThis.forceCircleExperiment.createCircleExperiment;
const { levels } = globalThis.forcePuzzles;
const PLACEABLE = ['vault', 'overhang', 'bridges', 'boulders', 'ballast', 'tripod', 'cushion', 'cathedral'];

const args = process.argv.slice(2);
const moveArg = args.find(a => a.startsWith('--moves='));
const moves = moveArg ? Math.max(1, Number(moveArg.split('=')[1]) || 2) : 2;
const wants = args.filter(a => !a.startsWith('--'));

function build(level) {
  return create({
    trayTop: level.layout.top,
    bulkRight: level.layout.right,
    target: 32,
    stackGame: true,
    puzzleId: level.id,
    realisticDisks: Boolean(level.layout.compliant)
  });
}
const top = exp => {
  let y = Infinity;
  for (const d of exp.disks) {
    if (d.hidden || d.pinned) continue;
    y = Math.min(y, d.body.getPosition().y - d.radius);
  }
  return y;
};
const settle = (exp, frames = 300) => {
  for (let t = 0; t < frames; t++) exp.step(0, t === frames - 1);
};
const score = (level, startY, exp) => Math.max(0, (startY - top(exp)) / (2 * level.layout.radius));

// The shipped placement rule: over the heap the disc seats on the surface,
// anywhere else it lands where the hand is.
function overPile(exp, x, y, r) {
  let minX = Infinity, maxX = -Infinity, topY = Infinity;
  for (const d of exp.disks) {
    if (d.hidden || d.pinned) continue;
    const p = d.body.getPosition();
    minX = Math.min(minX, p.x - d.radius);
    maxX = Math.max(maxX, p.x + d.radius);
    topY = Math.min(topY, p.y - d.radius);
  }
  if (!Number.isFinite(minX)) return false;
  return x > minX - r * .2 && x < maxX + r * .2 && y < topY + r * .6;
}
// The shipped default: release where the hand is, so the disc falls and gains
// momentum. The seat assist (?seat=1) is the thing being compared against.
const place = (exp, x, y, r) => exp.canPlaceFree(x, y, r)
  ? exp.placeFree(x, y, r, 1)
  : exp.placeOnStack(x, y, r, 1);

function probe(level) {
  const exp = build(level);
  const startY = top(exp);
  const r = level.layout.radius;
  const ch = globalThis.forceModel.chamber;
  const history = [];
  for (let move = 0; move < moves; move++) {
    let best = { gain: -Infinity, x: null, y: null };
    for (let y = level.layout.top + r + .2; y < ch.floor - r; y += .6) {
      for (let x = ch.left + r + .05; x < level.layout.right - r; x += .4) {
        if (!overPile(exp, x, y, r) && !exp.canPlaceFree(x, y, r)) continue;
        exp.pushStackUndo();
        const before = top(exp);
        const placed = place(exp, x, y, r);
        if (placed) {
          settle(exp, 240);
          const gain = before - top(exp);
          if (gain > best.gain) best = { gain, x, y };
        }
        exp.undoStack();
      }
    }
    if (best.x === null) break;
    place(exp, best.x, best.y, r);
    settle(exp, 360);
    history.push(+score(level, startY, exp).toFixed(2));
  }
  return {
    level: level.id,
    discs: exp.disks.filter(d => !d.hidden).length,
    score: history.length ? history[history.length - 1] : 0,
    perMove: history,
    bronze: level.goal.bronze,
    silver: level.goal.silver,
    gold: level.goal.gold,
    movingAtEnd: exp.isMoving()
  };
}

const ids = wants.length ? wants : PLACEABLE;
const rows = ids.map(id => {
  const level = levels.find(l => l.id === id);
  if (!level) throw new Error(`no level ${id}`);
  return probe(level);
});
console.log(JSON.stringify(rows, null, 1));
