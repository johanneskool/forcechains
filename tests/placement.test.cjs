const assert = require('node:assert/strict');
const { test } = require('node:test');

globalThis.forceModel = require('../dist/physics-geometry.js');
globalThis.forceDailyPuzzles = require('../dist/daily-puzzles.js');
globalThis.forcePuzzles = require('../dist/puzzles.js');
globalThis.forceCircleSolver = require('../dist/circle-solver.js');
require('../dist/circle-experiment.js');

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

// The seat-on-the-heap assist is positional, and its predicate used to be the
// pile's bounding box: on a wall-to-wall level that is the whole chamber, so
// every drop seated and free placement never happened. These pin the intent.
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');

function loadOverPile() {
  const src = fs.readFileSync(path.join(__dirname, '..', 'dist', 'puzzle-ui.js'), 'utf8');
  const ctx = vm.createContext({
    console, Math, Set, Map, JSON, Number, String, Boolean, Array, Object, URL,
    Float32Array, Float64Array, Int32Array, Uint8Array, performance, setTimeout, clearTimeout,
    innerWidth: 390, innerHeight: 844, devicePixelRatio: 1
  });
  vm.runInContext(src, ctx);
  return ctx.overPileAt;
}

const disc = (x, y, radius) => ({ radius, hidden: false, pinned: false, body: { getPosition: () => ({ x, y }) } });

test('a drop just above a disc seats on it', () => {
  const overPileAt = loadOverPile();
  const disks = [disc(5, 5, .7)];
  assert.equal(overPileAt(disks, 5, 5 - .7 - .2, .7), true, 'release a fifth of a radius above the surface');
});

test('a drop well above the pile does not seat — that is a free drop', () => {
  const overPileAt = loadOverPile();
  const disks = [disc(5, 5, .7)];
  assert.equal(overPileAt(disks, 5, 5 - .7 - 3, .7), false, 'three radii up is deliberate free placement');
});

test('a drop over a gap with nothing under it does not seat', () => {
  const overPileAt = loadOverPile();
  const disks = [disc(2, 5, .7), disc(9, 5, .7)];
  assert.equal(overPileAt(disks, 5.5, 3.0, .7), false, 'no disc under the hand at all');
});

test('a wall-to-wall pile does not turn the whole chamber into "over the pile"', () => {
  const overPileAt = loadOverPile();
  const disks = [];
  for (let x = 0.8; x <= 10.8; x += 1.4) disks.push(disc(x, 5, .7));
  assert.equal(overPileAt(disks, 5.2, 5 - .7 - .1, .7), true, 'on the surface still seats');
  assert.equal(overPileAt(disks, 5.2, 1.5, .7), false, 'high above a wide pile is free');
});

test('a disc released high falls and gains speed before it lands', () => {
  const exp = build();
  const r = level.layout.radius;
  const ch = globalThis.forceModel.chamber;
  const x = ch.left + 4;
  const y = level.layout.top + r + .3;        // near the top of the chamber
  const disk = exp.placeFree(x, y, r, 1);
  assert.ok(disk, 'the chamber has room at the top');
  const speed = () => {
    const v = disk.body.getLinearVelocity();
    return Math.hypot(v.x, v.y);
  };
  exp.step(0, false);
  const early = speed();
  for (let t = 0; t < 24; t++) exp.step(0, false);
  const later = speed();
  assert.ok(later > early, `falling should accelerate: ${early.toFixed(2)} -> ${later.toFixed(2)}`);
  assert.ok(later > 0.5, `a drop from the ceiling should arrive with real speed, got ${later.toFixed(2)}`);
});

test('a snug gap one disc wide accepts a release that is slightly off-centre', () => {
  const exp = build();
  const chamber = globalThis.forceModel.chamber;
  const r = level.layout.radius;
  const floorY = chamber.floor - r - .05;
  for (const d of [...exp.disks]) exp.remove(d);
  const leftX = chamber.left + 2;
  const gapX = leftX + 2 * r + .03;          // a slot exactly one disc wide
  exp.placeFree(leftX, floorY, r, 1);
  exp.placeFree(leftX + 4 * r + .06, floorY, r, 1);
  assert.equal(exp.canPlaceFree(gapX, floorY, r), true, 'the slot itself must be legal');
  const offX = gapX + r * .18;
  assert.equal(exp.canPlaceFree(offX, floorY, r), false, 'this exact spot overlaps a neighbour');
  const spot = exp.resolvePlacement(offX, floorY, r, r * .35);
  assert.ok(spot, 'the press should slide into the slot');
  const disk = exp.placeFree(offX, floorY, r, 1, r * .35);
  assert.ok(disk, 'a graced release must place');
  assert.ok(Math.abs(disk.body.getPosition().x - gapX) < r * .25, 'and land in the slot, not beside it');
});

test('open space is never snapped: a free release stays exactly where it was let go', () => {
  const exp = build();
  const chamber = globalThis.forceModel.chamber;
  const r = level.layout.radius;
  const x = chamber.left + 3.3, y = level.layout.top + r + 1;
  assert.equal(exp.canPlaceFree(x, y, r), true);
  const disk = exp.placeFree(x, y, r, 1, r * .35);
  assert.ok(disk);
  const p = disk.body.getPosition();
  assert.ok(Math.abs(p.x - x) < 1e-6 && Math.abs(p.y - y) < 1e-6, 'no grace may move a legal drop');
});

test('a disc can be put back exactly where it was resting', () => {
  const exp = build();
  // settle first: a disc that is still moving is not resting against anything
  for (let t = 0; t < 400; t++) exp.step(0, t === 399);
  const resting = exp.disks.filter(d => !d.hidden && !d.pinned);
  let checked = 0;
  for (const disk of resting.slice(0, 6)) {
    const p = disk.body.getPosition();
    const { x, y } = { x: p.x, y: p.y };
    const r = disk.radius;
    exp.remove(disk);
    assert.equal(exp.canPlaceFree(x, y, r), true,
      `resting spot (${x.toFixed(2)}, ${y.toFixed(2)}) must accept the same disc back`);
    const back = exp.placeFree(x, y, r, disk.density || 1);
    assert.ok(back, 'the disc must go back');
    checked++;
  }
  assert.ok(checked >= 3, 'this test must actually exercise several discs');
});

test('the bottom-left corner accepts a disc that touches both surfaces', () => {
  const exp = build();
  const chamber = globalThis.forceModel.chamber;
  const r = level.layout.radius;
  for (const d of [...exp.disks]) exp.remove(d);
  const x = chamber.left + r;          // touching the wall
  const y = chamber.floor - r;         // resting on the floor
  assert.equal(exp.canPlaceFree(x, y, r), true, 'wall and floor contact is legal, not an overlap');
  const disk = exp.placeFree(x, y, r, 1);
  assert.ok(disk);
});
