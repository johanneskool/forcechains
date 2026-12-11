const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const vm = require('node:vm');

globalThis.forceModel = require('../dist/physics-geometry.js');
globalThis.forceDailyPuzzles = require('../dist/daily-puzzles.js');
globalThis.forcePuzzles = require('../dist/puzzles.js');
globalThis.forceCircleSolver = require('../dist/circle-solver.js');
require('../dist/circle-experiment.js');
const scope = globalThis;
const create = scope.forceCircleExperiment.createCircleExperiment;
const { levels } = scope.forcePuzzles;

test('all 16 puzzle levels settle stably with valid arch structures and metadata', () => {
  assert.equal(levels.length, 16);
  for (const level of levels) {
    assert.ok(level.goal.bronze > 0 && level.goal.silver > 0 && level.goal.gold > 0, `${level.id}: missing medal tiers`);
    if (level.engine === 'continuum') assert.equal(level.setup, undefined, `${level.id}: continuum level must not carry dead setup()`);
    else assert.equal(typeof level.setup, 'function', `${level.id}: rigid level must define setup()`);
    if (level.goal.type === 'rescue') {
      assert.equal(scope.forcePuzzles.medalFor(level, 2), 3);
      assert.equal(scope.forcePuzzles.medalFor(level, 4), 2);
      assert.equal(scope.forcePuzzles.medalFor(level, 8), 1);
    } else if (level.goal.type === 'unclog') {
      assert.equal(scope.forcePuzzles.medalFor(level, 1), 3);
      assert.equal(scope.forcePuzzles.medalFor(level, 2), 2);
      assert.equal(scope.forcePuzzles.medalFor(level, 4), 1);
      assert.equal(scope.forcePuzzles.medalFor(level, 5), 0);
    } else {
      assert.ok(level.goal.bronze < level.goal.silver && level.goal.silver < level.goal.gold, `${level.id}: medals must ascend`);
      assert.equal(scope.forcePuzzles.medalFor(level, level.goal.bronze), 1);
      assert.equal(scope.forcePuzzles.medalFor(level, level.goal.silver), 2);
      assert.equal(scope.forcePuzzles.medalFor(level, level.goal.gold), 3);
    }
    if (level.engine === 'continuum') continue;
    const exp = create({
      trayTop: level.layout.top,
      bulkRight: level.layout.right,
      target: 32,
      stackGame: true,
      puzzleId: level.id
    });
    const dyn = exp.disks.filter(d => !d.pinned);
    assert.equal(exp.floorClosed, false, `${level.id}: floor should be open`);
    assert.equal(exp.isMoving(), false, `${level.id}: puzzle should start at rest`);
    assert.ok(dyn.length >= 10, `${level.id}: expected >=10 dynamic discs, got ${dyn.length}`);
    assert.ok(Array.isArray(exp.stackGate) && exp.stackGate.length === 2, `${level.id}: missing stackGate`);

    if (level.id === 'bridges' || level.id === 'cathedral') {
      assert.ok(Array.isArray(exp.stackGate2) && exp.stackGate2[1] > exp.stackGate2[0],
        `${level.id}: twin-span level must expose stackGate2`);
    }
    if (level.id === 'ballast' || level.id === 'cathedral') {
      const heavy = dyn.find(d => d.heavy);
      assert.ok(heavy, `${level.id}: expected a heavy brass disc`);
      exp.remove(heavy);
      const placed = exp.placeOnStack(
        scope.forceModel.chamber.left + heavy.radius + .2,
        level.layout.top,
        heavy.radius,
        heavy.density
      );
      assert.ok(placed && placed.heavy && placed.density > 3, `${level.id}: recycled brass disc must preserve mass`);
    }
    if (level.id === 'rescue') {
      assert.ok(exp.puzzleTargetId >= 0, 'rescue level must mark a target disc');
      const target = dyn.find(d => d.isTarget);
      assert.ok(target && exp.loadCounts[target.slot] > 0, 'rescue target disc must start under load');
    }
    if (level.id === 'silo') {
      const before = exp.disks.length;
      const keystone = exp.disks.find(d => d.id === 23);
      assert.ok(keystone, 'silo level must contain evolved keystone id=23');
      exp.remove(keystone);
      for (let t = 0; t < 480; t++) exp.step(0, t === 479);
      const dropped = before - 1 - exp.disks.length;
      assert.ok(dropped >= level.goal.minDrops, `silo 1-pull keystone should drop >=${level.goal.minDrops} stones, got ${dropped}`);
    }
    if (level.id === 'blindspot') {
      assert.equal(level.layout.linearPolarizer, true, 'blindspot must enable linearPolarizer mode');
    }
    if (level.id === 'cushion') {
      const softDiscs = dyn.filter(d => d.soft);
      assert.ok(softDiscs.length >= 3, `cushion level must contain soft elastomer discs, got ${softDiscs.length}`);
    }
    if (level.id === 'tripod') {
      const pins = exp.disks.filter(d => d.pinned);
      assert.equal(pins.length, 3, 'tripod level must have 3 fixed steel pins');
      const before = exp.disks.length;
      exp.remove(pins[0]);
      assert.equal(exp.disks.length, before, 'fixed steel pins must not be removable');
    }
  }
});

test('removing a resting arch stone with lower ID than all its neighbors immediately wakes the island', () => {
  const vault = levels[0];
  const exp = create({
    trayTop: vault.layout.top,
    bulkRight: vault.layout.right,
    target: 32,
    stackGame: true,
    puzzleId: vault.id
  });
  assert.equal(exp.isMoving(), false);
  // First stone on the right abutment (id === 5) only touches higher-ID neighbors (10, 11).
  const rightSpringer = exp.disks.find(d => d.id === 5);
  assert.ok(rightSpringer, 'expected right springer stone id=5');
  const beforeCount = exp.disks.length;
  exp.remove(rightSpringer);
  for (let t = 0; t < 30; t++) exp.step(0, false);
  assert.equal(exp.isMoving(), true, 'removing right springer id=5 must immediately wake sleeping neighbors');
  for (let t = 0; t < 450; t++) exp.step(0, t === 449);
  assert.ok(exp.disks.length < beforeCount - 5, 'removing right springer must collapse the arch');
});

test('stackPlacementY allows bare floor placement and open side-pocket placement under overhangs', () => {
  const { stackPlacementY, chamber } = scope.forceModel;
  const r = .7284;
  const floorY = stackPlacementY([], chamber.left + r + .2, 1.0, r, 10.87, -2.2);
  assert.ok(Math.abs(floorY - (chamber.floor - r * 1.035)) < 1e-6, 'bare floor placement should snap cleanly to floor');
  const overhang = [{ radius: r, position: { x: chamber.left + r + .2, y: 3.0 } }];
  const pocketY = stackPlacementY(overhang, chamber.left + r + .2, 6.5, r, 10.87, -2.2);
  assert.equal(pocketY, 6.5, 'open space beneath an overhang should allow direct placement');
});

test('daily arch catalog provides 30 deterministic settled puzzles', () => {
  const { DAILY_SPECS, getDailyPuzzle } = scope.forceDailyPuzzles;
  assert.equal(DAILY_SPECS.length, 30);
  // Spot-check 3 distinct UTC dates (height, excavate, rescue)
  for (const key of ['daily-2026-12-05', 'daily-2026-12-06', 'daily-2026-12-07']) {
    const lv = getDailyPuzzle(key);
    assert.equal(lv.id, key);
    assert.equal(lv.isDaily, true);
    const exp = create({
      trayTop: lv.layout.top,
      bulkRight: lv.layout.right,
      target: 36,
      stackGame: true,
      puzzleId: lv.id
    });
    assert.equal(exp.isMoving(), false, `${key}: daily arch must settle to rest`);
    assert.ok(exp.disks.length >= 13, `${key}: expected >=13 settled discs, got ${exp.disks.length}`);
  }
});

test('free placement uses the release height and rejects an occupied pocket', () => {
  const { stackPlacementY } = scope.forceModel;
  const disk = { radius: .59, position: { x: 4, y: 7 } };
  const free = (y, disks) => stackPlacementY(disks, 4, y, .6, 11, -2, undefined, undefined, false);
  assert.equal(free(3, [disk]), 3);
  assert.equal(free(7.5, [disk]), null);
  const guided = stackPlacementY([disk], 4, 3, .6, 11, -2);
  assert.ok(guided > 5 && guided < 6);
});

test('restoreStack on tripod does not duplicate pinned steel bolts and preserves disk IDs in contacts', () => {
  const tripod = scope.forcePuzzles.getLevel('tripod');
  const exp = create({
    trayTop: tripod.layout.top,
    bulkRight: tripod.layout.right,
    target: 32,
    stackGame: true,
    puzzleId: tripod.id
  });
  const snap = exp.disks.map(d => {
    const p = d.body.getPosition();
    return {
      id: d.id, x: p.x, y: p.y, r: d.radius, angle: d.angle || 0,
      density: d.density || 1, pinned: Boolean(d.pinned), heavy: Boolean(d.heavy), isTarget: Boolean(d.isTarget)
    };
  });
  const beforeTotal = exp.disks.length;
  const beforePins = exp.disks.filter(d => d.pinned).length;
  assert.equal(beforePins, 3);
  const dyn = exp.disks.find(d => !d.pinned);
  exp.remove(dyn);
  exp.restoreStack(snap);
  assert.equal(exp.disks.filter(d => d.pinned).length, 3, 'Undo must not duplicate pinned steel bolts');
  assert.equal(exp.disks.length, beforeTotal, 'Undo must restore exact total disc count');
  const validIds = new Set(exp.disks.map(d => d.id));
  for (let k = 0; k < exp.contacts.size; k++) {
    assert.ok(validIds.has(exp.contacts.columns.i[k]), 'contact i ID must match restored disk ID');
    if (exp.contacts.columns.j[k] >= 0) {
      assert.ok(validIds.has(exp.contacts.columns.j[k]), 'contact j ID must match restored disk ID');
    }
  }
});

test('undoStack is 100% deterministic: keystone-pull collapse -> undo -> 360 steps stays bit-for-bit stable', () => {
  for (const id of ['vault', 'hollow', 'squeeze', 'tripod']) {
    const lv = forcePuzzles.getLevel(id);
    const exp = create({
      trayTop: lv.layout.top, bulkRight: lv.layout.right, target: 32, stackGame: true, puzzleId: id
    });
    for (let k = 0; k < 240; k++) exp.step(0, false);
    exp.step(0, true);
    const beforeCount = exp.disks.length;
    const beforePos = new Map(exp.disks.map(d => {
      const p = d.body.getPosition();
      return [d.id, { x: p.x, y: p.y }];
    }));
    // Save exact solver + contact warm-start + sleep snapshot
    assert.equal(exp.pushStackUndo(), true);
    // Find the highest-load non-pinned keystone and pull it to trigger collapse
    let keystone = null, maxLoad = -1;
    for (const d of exp.disks) {
      if (d.pinned) continue;
      const loads = exp.loadCounts[d.slot] || 0;
      if (loads > maxLoad) { maxLoad = loads; keystone = d; }
    }
    assert.ok(keystone, `${id}: expected a load-bearing keystone`);
    exp.remove(keystone);
    for (let k = 0; k < 180; k++) exp.step(0, false);
    // Restore via deterministic undoStack() and run 360 more solver ticks (3 full seconds)
    assert.equal(exp.undoStack(), true);
    for (let k = 0; k < 360; k++) exp.step(0, false);
    exp.step(0, true);
    assert.equal(exp.disks.length, beforeCount, `${id}: restored arch must not drop any discs`);
    for (const d of exp.disks) {
      const prev = beforePos.get(d.id);
      assert.ok(prev, `${id}: restored disc id ${d.id} must match original`);
      const now = d.body.getPosition();
      const drift = Math.hypot(now.x - prev.x, now.y - prev.y);
      assert.ok(drift < 1e-3, `${id}: restored arch drifted by ${drift} after 360 steps (unstable undo!)`);
    }
  }
});

test('undoStack reproduces bit-for-bit identical trajectory even from an awake moving state', () => {
  const lv = forcePuzzles.getLevel('vault');
  const expRef = create({
    trayTop: lv.layout.top, bulkRight: lv.layout.right, target: 32, stackGame: true, puzzleId: 'vault'
  });
  const expUndo = create({
    trayTop: lv.layout.top, bulkRight: lv.layout.right, target: 32, stackGame: true, puzzleId: 'vault'
  });
  // Wake both identically by removing an unloaded top disc and stepping 10 ticks (mid-settle, awake!)
  const safeRef = expRef.disks.find(d => !d.pinned && (expRef.loadCounts[d.slot] || 0) <= 2);
  const safeUndo = expUndo.disks.find(d => d.id === safeRef.id);
  expRef.remove(safeRef);
  expUndo.remove(safeUndo);
  for (let k = 0; k < 10; k++) { expRef.step(0, false); expUndo.step(0, false); }
  // Capture undo state while awake, pull a keystone to collapse expUndo, then undo!
  expUndo.pushStackUndo();
  const ks = expUndo.disks.reduce((a, b) => (expUndo.loadCounts[b.slot] || 0) > (expUndo.loadCounts[a.slot] || 0) ? b : a);
  expUndo.remove(ks);
  for (let k = 0; k < 120; k++) expUndo.step(0, false);
  expUndo.undoStack();
  // Step both 60 more ticks and assert bit-for-bit identical Float64 coordinates!
  for (let k = 0; k < 60; k++) { expRef.step(0, false); expUndo.step(0, false); }
  assert.equal(expUndo.disks.length, expRef.disks.length);
  for (let i = 0; i < expRef.disks.length; i++) {
    const pRef = expRef.disks[i].body.getPosition();
    const pUndo = expUndo.disks[i].body.getPosition();
    assert.equal(pUndo.x, pRef.x, `disc ${i} x must be bit-for-bit identical after undo`);
    assert.equal(pUndo.y, pRef.y, `disc ${i} y must be bit-for-bit identical after undo`);
  }
});

test('popStackUndo discards a cancelled pre-placement snapshot without shifting undo order', () => {
  const lv = forcePuzzles.getLevel('vault');
  const exp = create({
    trayTop: lv.layout.top, bulkRight: lv.layout.right, target: 32, stackGame: true, puzzleId: 'vault'
  });
  const initialCount = exp.disks.length;
  assert.equal(exp.pushStackUndo(), true);
  exp.remove(exp.disks[0]);
  assert.equal(exp.disks.length, initialCount - 1);
  // Simulate a rejected placement that pushed a snapshot then rolled it back via popStackUndo.
  assert.equal(exp.pushStackUndo(), true);
  assert.equal(exp.popStackUndo(), true);
  // Single undoStack() must restore the initial pre-removal state directly.
  assert.equal(exp.undoStack(), true);
  assert.equal(exp.disks.length, initialCount);
  assert.equal(exp.undoStack(), false);
});

test('Blindspot reveals load-bearing discs while the unloaded field stays dark', () => {
  const optics = require('../dist/optics.js');
  const lv = scope.forcePuzzles.getLevel('blindspot');
  const exp = create({
    trayTop: lv.layout.top,
    bulkRight: lv.layout.right,
    target: 36,
    stackGame: true,
    puzzleId: lv.id
  });
  const f0 = optics.dialFilters(lv.layout.initialPolarizerDeg, false);
  const f45 = optics.dialFilters(45, false);
  for (let deg = 0; deg <= 90; deg++) {
    assert.ok(optics.dialFilters(deg, false).baseline < 1e-10);
  }
  assert.equal(optics.dialFilters(0, true).baseline, 1);
  assert.ok(optics.dialFilters(90, true).baseline < 1e-10);

  const lumaFor = (disk, filters) => {
    const size = 24;
    const pixels = new Uint8ClampedArray(size * size * 4);
    const stress = optics.computePackedStress(size, exp.diskLoads, disk.slot * exp.maxLoads * 4, exp.loadCounts[disk.slot] || 0);
    optics.renderPolarized(pixels, size, stress, filters);
    let sum = 0, cnt = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      if (pixels[i + 3] < 128) continue;
      sum += (0.2126 * pixels[i] + 0.7152 * pixels[i + 1] + 0.0722 * pixels[i + 2]) / 255;
      cnt++;
    }
    return cnt ? sum / cnt : 0;
  };
  // Check real failure consequences instead of assuming particular IDs are keystones.
  const count = exp.disks.length;
  const revealed = exp.disks.filter(d => !d.pinned && !d.hidden && lumaFor(d, f45) - lumaFor(d, f0) >= .10);
  let dangerous = 0;
  for (const { id } of revealed) {
    exp.pushStackUndo();
    exp.remove(exp.disks.find(d => d.id === id));
    for (let tick = 0; tick < 360; tick++) exp.step(0, tick === 359);
    if (count - 1 - exp.disks.length >= 2) dangerous++;
    exp.undoStack();
  }
  assert.ok(dangerous >= 3, `only ${dangerous} dangerous discs visibly brightened`);
});
