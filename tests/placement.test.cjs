const assert = require('node:assert/strict');
const { test } = require('node:test');

const root = '/var/lib/hermes/work/forcechains/repo';
globalThis.forceModel = require(root + '/dist/physics-geometry.js');
globalThis.forceDailyPuzzles = require(root + '/dist/daily-puzzles.js');
globalThis.forcePuzzles = require(root + '/dist/puzzles.js');
globalThis.forceCircleSolver = require(root + '/dist/circle-solver.js');
require(root + '/dist/circle-experiment.js');

const create = globalThis.forceCircleExperiment.createCircleExperiment;
const level = globalThis.forcePuzzles.levels.find(l => l.id === 'vault');

function freeSpot(exp, r) {
  const ch = globalThis.forceModel.chamber;
  for (let y = level.layout.top + r + .1; y < ch.floor - r; y += .3) {
    for (let x = ch.left + r + .05; x < level.layout.right - r; x += .3) {
      if (exp.canPlaceFree(x, y, r)) return { x, y };
    }
  }
  return null;
}

function build() {
  return create({
    trayTop: level.layout.top,
    bulkRight: level.layout.right,
    target: 32,
    stackGame: true,
    puzzleId: level.id
  });
}

test('free placement puts a disc where the hand is, not on the stack surface', () => {
  const exp = build();
  const before = exp.disks.length;
  const r = level.layout.radius;
  const spot = freeSpot(exp, r);
  assert.ok(spot, 'the level must leave somewhere free to drop a disc');
  const { x, y } = spot;

  const disk = exp.placeFree(x, y, r, 1);
  assert.ok(disk, 'placeFree should create the disc');
  assert.equal(exp.disks.length, before + 1);
  const p = disk.body.getPosition();
  assert.ok(Math.abs(p.y - y) < .05, `disc should start at the hand height, got ${p.y} for ${y}`);
});

test('free placement refuses a spot that is already occupied', () => {
  const exp = build();
  const filled = exp.disks.find(d => !d.hidden && !d.pinned);
  const p = filled.body.getPosition();
  assert.equal(exp.canPlaceFree(p.x, p.y, 0.5), false, 'cannot place inside another disc');
  assert.equal(exp.placeFree(p.x, p.y, 0.5, 1), null);
});

test('free placement refuses the walls and the ceiling', () => {
  const exp = build();
  const chamber = globalThis.forceModel.chamber;
  assert.equal(exp.canPlaceFree(chamber.left - .5, chamber.floor - 2, level.layout.radius), false, 'outside the left wall');
  assert.equal(exp.canPlaceFree(level.layout.right + .5, chamber.floor - 2, level.layout.radius), false, 'outside the right wall');
  assert.equal(exp.canPlaceFree(chamber.left + 3, level.layout.top - .5, level.layout.radius), false, 'above the tray top');
  assert.equal(exp.canPlaceFree(chamber.left + 3, chamber.floor + .1, level.layout.radius), false, 'below the floor');
});

test('a freely placed disc falls, stays in the chamber and does not end up inside another', () => {
  const exp = build();
  const r = level.layout.radius;
  const spot = freeSpot(exp, r);
  assert.ok(spot, 'the level must leave somewhere free to drop a disc');
  const disk = exp.placeFree(spot.x, spot.y, r, 1);
  assert.ok(disk);
  for (let t = 0; t < 600; t++) exp.step(0, t === 599);
  const p = disk.body.getPosition();
  const chamber = globalThis.forceModel.chamber;
  assert.ok(Number.isFinite(p.x) && Number.isFinite(p.y), 'the disc must not fly out of the simulation');
  assert.ok(p.x > chamber.left - .05 && p.x < level.layout.right + .05, `disc should stay between the walls, got ${p.x}`);
  for (const other of exp.disks) {
    if (other === disk || other.hidden) continue;
    const q = other.body.getPosition();
    const overlap = r + other.radius - Math.hypot(p.x - q.x, p.y - q.y);
    assert.ok(overlap < .2 * r, `free placement must not leave the disc buried in another (overlap ${overlap.toFixed(3)})`);
  }
});
