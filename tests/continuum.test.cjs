const assert = require('node:assert/strict');
const { test } = require('node:test');
const {
  createDiscMesh, createNotchedBeamMesh, createBoxMesh, createTrapezoidMesh, createWedgeMesh, createContinuumWorld
} = require('../dist/continuum-fem.js');

test('unstressed FEM disc has zero deviatoric stress at rest', () => {
  const world = createContinuumWorld({ gravity: 0, youngs: 420 });
  const disc = world.addBody(createDiscMesh(0, 0, 1.0, 4, 20));
  world.computeElementStress();
  let maxStress = 0;
  for (let i = 0; i < world.triStress.length; i++) {
    maxStress = Math.max(maxStress, Math.abs(world.triStress[i]));
  }
  assert.ok(maxStress < 1e-6, `Rest mesh should have zero stress, got ${maxStress}`);
  assert.equal(disc.vCount, 1 + 4 * 20);
  assert.ok(world.triCount > 100);
});

test('Brazilian disc compression produces emergent center stress that scales monotonically with compression', () => {
  const world = createContinuumWorld({
    left: -2, right: 2, top: -2, floor: 1.2,
    gravity: 0, youngs: 450, poisson: 0.36, damping: 0.94, substeps: 14
  });
  const disc = world.addBody(createDiscMesh(0, 0.2, 1.0, 4, 24));

  // Light compression (disc top is at y = -0.8)
  world.setPlate(-0.74, true);
  for (let i = 0; i < 45; i++) world.step(1 / 60);
  const light = world.bodyCenterStress(disc);

  // Heavier compression
  world.setPlate(-0.56, true);
  for (let i = 0; i < 60; i++) world.step(1 / 60);
  const heavy = world.bodyCenterStress(disc);

  assert.ok(Number.isFinite(light.q) && Number.isFinite(heavy.q), 'Stresses must be finite');
  assert.ok(heavy.mag > light.mag * 1.5, `Heavier compression (${heavy.mag.toFixed(2)}) must exceed light (${light.mag.toFixed(2)})`);
  // Vertical compression produces sigma_yy < 0 and sigma_xx > 0 -> q = sigma_xx - sigma_yy > 0
  assert.ok(heavy.q > 5, `Brazilian disc center q should be strongly positive, got ${heavy.q.toFixed(2)}`);
  assert.ok(Math.abs(heavy.u) < heavy.q * 0.15, `Symmetric vertical load should have near-zero shear u=${heavy.u.toFixed(2)}`);
  assert.ok(world.plateForce > 1, `Top press should register positive clamping force, got ${world.plateForce.toFixed(2)}`);
});

test('notched beam concentrates deviatoric stress at the V-notch tip under 3-point bending', () => {
  const world = createContinuumWorld({
    left: -3, right: 3, top: -2, floor: 2,
    gravity: 0.5, youngs: 420, poisson: 0.36, damping: 0.95, substeps: 14
  });
  const beam = world.addBody(createNotchedBeamMesh(0, 0.2, 4.4, 1.15, 22, 6, 0.36));
  world.setSupports([
    { x: -1.85, y: 0.78, halfWidth: 0.32 },
    { x: 1.85, y: 0.78, halfWidth: 0.32 }
  ]);
  world.setIndenter({ x: 0, y: -0.35, radius: 0.28, active: true, force: 0 });
  for (let i = 0; i < 60; i++) world.step(1 / 60);

  const nv = beam.notchVertex;
  const notchStress = Math.hypot(world.nodeStress[nv * 2], world.nodeStress[nv * 2 + 1]);
  // Far-end corner node (top-left, index 0) should be nearly unstressed
  const endStress = Math.hypot(world.nodeStress[0], world.nodeStress[1]);
  assert.ok(notchStress > 10, `Notch tip should carry high bending stress, got ${notchStress.toFixed(2)}`);
  assert.ok(notchStress > endStress * 3, `Notch tip (${notchStress.toFixed(2)}) should far exceed free end (${endStress.toFixed(2)})`);
});

test('multi-disc deformable pile settles stably without NaNs or runaway motion', () => {
  const world = createContinuumWorld({
    left: -1.18, right: 1.18, top: -2.0, floor: 1.5,
    gravity: 5.5, youngs: 360, poisson: 0.36, damping: 0.96, substeps: 12, friction: 0.45
  });
  const r = 0.55;
  world.addBody(createDiscMesh(-0.58, 1.5 - r, r, 3, 18));
  world.addBody(createDiscMesh(0.58, 1.5 - r, r, 3, 18));
  world.addBody(createDiscMesh(0.0, 1.5 - r * 2.75, r, 3, 18));
  world.setPlate(-0.35, true);
  for (let i = 0; i < 60; i++) world.step(1 / 60);

  for (let i = 0; i < world.nodeCount; i++) {
    assert.ok(Number.isFinite(world.x[i]) && Number.isFinite(world.y[i]), `Node ${i} became NaN`);
    assert.ok(world.y[i] <= 1.501 && world.x[i] >= -1.181 && world.x[i] <= 1.181, `Node ${i} escaped bounds`);
  }
  let maxStress = 0;
  for (let i = 0; i < world.triStress.length; i++) maxStress = Math.max(maxStress, Math.abs(world.triStress[i]));
  assert.ok(maxStress > 5 && maxStress < 5000, `Multi-disc stress should be physical and bounded, got ${maxStress.toFixed(2)}`);
  // Verify no triangle inverted (signed area > 0 for every triangle)
  for (let t = 0; t < world.triCount; t++) {
    const i0 = world.triIdx[t * 3], i1 = world.triIdx[t * 3 + 1], i2 = world.triIdx[t * 3 + 2];
    const area2 = (world.x[i1] - world.x[i0]) * (world.y[i2] - world.y[i0]) -
                  (world.x[i2] - world.x[i0]) * (world.y[i1] - world.y[i0]);
    assert.ok(area2 > 0, `Triangle ${t} inverted (area2=${area2.toFixed(6)})`);
  }
});

test('non-round masonry meshes (box, trapezoid, wedge), physical fracture split, and snapshot/restore work cleanly', () => {
  const world = createContinuumWorld({ left: 0, right: 12, top: 0, floor: 8, gravity: 9.8, youngs: 520 });
  const beam = world.addBody(createNotchedBeamMesh(6, 5, 8.0, 1.0, 20, 5, 0.35));
  const box = world.addBody(createBoxMesh(2, 3, 0.8, 0.6, 3, 2, { density: 6 }));
  const trap = world.addBody(createTrapezoidMesh(6, 2.5, 0.9, 0.6, 0.7, 0.15, 3, 2));
  const wedge = world.addBody(createWedgeMesh(9.5, 3, 0.9, 0.6, 3, 2));
  assert.ok(box.vCount > 0 && trap.vCount > 0 && wedge.vCount > 0);
  world.setSupports([{ x: 3.5, y: 5.52, halfWidth: 0.34 }, { x: 8.5, y: 5.52, halfWidth: 0.34 }]);
  for (let i = 0; i < 20; i++) world.step(1 / 60);

  const snap = world.snapshot();
  const prevNodes = world.nodeCount;
  assert.equal(world.fractureNotchedBeam(beam), true);
  assert.equal(beam.fractured, true);
  assert.equal(beam.boundaries.length, 2);
  assert.ok(world.nodeCount > prevNodes);
  for (let i = 0; i < 15; i++) world.step(1 / 60);
  for (let i = 0; i < world.nodeCount; i++) {
    assert.ok(Number.isFinite(world.x[i]) && Number.isFinite(world.y[i]), `Fractured node ${i} became NaN`);
  }

  world.restore(snap);
  assert.equal(beam.fractured, false);
  assert.equal(beam.boundaries.length, 1);
  assert.equal(world.nodeCount, prevNodes);
});

test('Cracked Lintel Roark dual-envelope: outer brass counterweights cut V-notch tension by >=35%', () => {
  const runCase = (withCw) => {
    const cx = 5.77, beamY = 5.55, beamW = 8.4, beamH = 1.02, supY = beamY + beamH * 0.5 + 0.03;
    const w = createContinuumWorld({
      left: 0.67, right: 10.87, top: 0.2, floor: 7.75,
      gravity: 11.0, youngs: 520, poisson: 0.34, density: 1.0, damping: 0.93, substeps: 14, friction: 0.6
    });
    const beam = w.addBody(createNotchedBeamMesh(cx, beamY, beamW, beamH, 22, 5, 0.36));
    w.addBody(createBoxMesh(cx, beamY - beamH * 0.5 - 0.36, 0.92, 0.68, 3, 2, { density: 7.5, matId: 2 }));
    if (withCw) {
      w.addBody(createBoxMesh(cx - 3.65, beamY - beamH * 0.5 - 0.34, 0.82, 0.64, 3, 2, { density: 8.5, matId: 2 }));
      w.addBody(createBoxMesh(cx + 3.65, beamY - beamH * 0.5 - 0.34, 0.82, 0.64, 3, 2, { density: 8.5, matId: 2 }));
    }
    w.setSupports([{ x: cx - 2.4, y: supY, halfWidth: 0.34 }, { x: cx + 2.4, y: supY, halfWidth: 0.34 }]);
    for (let f = 0; f < 90; f++) w.step(1 / 60);
    return w.nodePrincipal[beam.notchVertex * 2];
  };
  const bareTens = runCase(false);
  const cwTens = runCase(true);
  assert.ok(bareTens > 10, `Bare lintel at wide span should have high notch tension, got ${bareTens.toFixed(2)}`);
  assert.ok(cwTens < bareTens * 0.65, `Counterweights must reduce notch tension >=35% (bare=${bareTens.toFixed(2)}, cw=${cwTens.toFixed(2)})`);
});

test('continuum puzzle sessions expose removed/score/onProgress/captureSilhouette parity (roman, wedge, lintel)', () => {
  globalThis.forceContinuum = require('../dist/continuum-fem.js');
  const { createContinuumPuzzleSession } = require('../dist/continuum-puzzles.js');
  const puzzles = require('../dist/puzzles.js');

  const progressLog = [];
  let stableResult = null;
  const roman = createContinuumPuzzleSession(puzzles.getLevel('roman'), {
    onProgress: (rem, sc) => progressLog.push([rem, sc]),
    onStableSpan: (sc, info) => { stableResult = { sc, info }; }
  });
  assert.equal(roman.removed, 0);
  assert.equal(roman.score, 0);
  assert.equal(roman.bestScore, 0);
  assert.equal(roman.captureSilhouette().length, 9);

  const scafs = roman.world.bodies.filter(b => b.tag && b.tag.startsWith('scaf'));
  assert.equal(scafs.length, 4);
  for (const b of scafs) {
    const c = roman.world.bodyCenter(b);
    assert.equal(roman.onPointerDown(c, 'mouse'), true);
    roman.onPointerUp();
  }
  assert.equal(roman.removed, 4);
  assert.equal(roman.score, 4);
  assert.deepEqual(progressLog.slice(0, 4), [[1, 1], [2, 2], [3, 3], [4, 4]]);
  for (let i = 0; i < 45; i++) roman.step();
  assert.equal(roman.fractured, false);
  assert.equal(roman.bestScore, 4);
  assert.ok(stableResult && stableResult.sc === 4 && stableResult.info.silhouette.length === 9);

  assert.equal(roman.undo(), true);
  assert.equal(roman.removed, 3);
  assert.equal(roman.bestScore, 0);
  assert.deepEqual(progressLog[progressLog.length - 1], [3, 3]);

  // Roman arch_buckle collapse -> undo() restores fractured=false, score, removed, bestScore
  let fractureReason = '';
  const romanCollapse = createContinuumPuzzleSession(puzzles.getLevel('roman'), {
    onFracture: info => { fractureReason = info.reason; }
  });
  for (const b of romanCollapse.world.bodies.filter(b => b.tag && b.tag.startsWith('scaf'))) {
    assert.equal(romanCollapse.onPointerDown(romanCollapse.world.bodyCenter(b), 'mouse'), true);
    romanCollapse.onPointerUp();
  }
  for (let i = 0; i < 45; i++) romanCollapse.step();
  assert.equal(romanCollapse.bestScore, 4);
  const load0 = romanCollapse.world.bodies.find(b => b.tag === 'load0');
  assert.equal(romanCollapse.onPointerDown(romanCollapse.world.bodyCenter(load0), 'mouse'), true);
  romanCollapse.onPointerMove({ x: 5.77, y: 4.6 });
  romanCollapse.onPointerUp();
  for (let i = 0; i < 240 && !romanCollapse.fractured; i++) romanCollapse.step();
  assert.equal(romanCollapse.fractured, true);
  assert.equal(fractureReason, 'arch_buckle');
  assert.equal(romanCollapse.undo(), true);
  for (let i = 0; i < 45; i++) romanCollapse.step();
  assert.equal(romanCollapse.fractured, false);
  assert.equal(romanCollapse.removed, 4);
  assert.equal(romanCollapse.score, 4);
  assert.equal(romanCollapse.bestScore, 4);

  // Soft Wedge opens cleanly inside left bound (< bronze 2.0) and exposes bestScore
  const wedge = createContinuumPuzzleSession(puzzles.getLevel('wedge'));
  assert.equal(wedge.captureSilhouette().length, 3);
  assert.ok(Number.isFinite(wedge.score) && wedge.score < 2.0, `wedge must open < bronze (2.0), got ${wedge.score}`);
  assert.equal(wedge.bestScore, 0);
  const slab = wedge.world.bodies.find(b => b.tag === 'slab');
  assert.ok(slab);
  for (let i = slab.vStart; i < slab.vStart + slab.vCount; i++) {
    assert.ok(wedge.world.x[i] >= 0.67, `wedge slab node ${i} escaped left bound: ${wedge.world.x[i]}`);
  }
  const slabC = wedge.world.bodyCenter(slab);
  assert.equal(wedge.onPointerDown(slabC, 'mouse'), true);
  wedge.onPointerMove({ x: slabC.x + 1.2, y: slabC.y });
  wedge.onPointerUp();
  for (let i = 0; i < 45; i++) wedge.step();
  assert.ok(wedge.bestScore >= 2.0, `dragged wedge should stabilize >= 2.0, got ${wedge.bestScore}`);
  assert.equal(wedge.undo(), true);
  assert.equal(wedge.bestScore, 0);
  assert.ok(wedge.score < 2.0);

  const lintel = createContinuumPuzzleSession(puzzles.getLevel('lintel'));
  assert.equal(lintel.captureSilhouette().length, 4);
  assert.ok(Number.isFinite(lintel.score) && lintel.score > 2.0);
  assert.equal(lintel.bestScore, lintel.bestSpan);
  const sup0 = lintel.supports[0];
  assert.equal(lintel.onPointerDown({ x: sup0.x, y: sup0.y + 0.2 }, 'mouse'), true);
  lintel.onPointerMove({ x: sup0.x - 0.3, y: sup0.y + 0.2 });
  lintel.onPointerUp();
  for (let i = 0; i < 45; i++) lintel.step();
  assert.ok(lintel.bestScore > 0 && lintel.bestScore === lintel.bestSpan);
});

test('continuum PuzzleSession contract, XPBD-safe speed accumulator, and unified keyboard controls', () => {
  globalThis.forceContinuum = require('../dist/continuum-fem.js');
  const { createContinuumPuzzleSession } = require('../dist/continuum-puzzles.js');
  const puzzles = require('../dist/puzzles.js');

  for (const id of ['lintel', 'roman', 'wedge']) {
    const s = createContinuumPuzzleSession(puzzles.getLevel(id));
    assert.equal(s.engine, 'continuum', `${id}: engine`);
    for (const fn of ['step', 'setSpeed', 'isSettled', 'undo', 'canUndo', 'pointerDown', 'pointerMove', 'pointerUp', 'pointerLeave', 'keyDown', 'captureSilhouette', 'drawOverlay', 'dispose']) {
      assert.equal(typeof s[fn], 'function', `${id}: missing ${fn}()`);
    }
    assert.equal(typeof s.undoCount, 'number');
    assert.equal(typeof s.moveCount, 'number');
    assert.equal(typeof s.score, 'number');
    assert.equal(typeof s.bestScore, 'number');
    assert.equal(typeof s.fractureLimit, 'number');
    assert.equal(typeof s.opticalGain, 'number');
  }

  // Speed accumulator stability: 4 * 0.25x == 1 * 1.0x == 1 * step(), and 1 * 2.0x == 2 * step()
  const aSlow = createContinuumPuzzleSession(puzzles.getLevel('lintel'));
  const aRef = createContinuumPuzzleSession(puzzles.getLevel('lintel'));
  for (let i = 0; i < 4; i++) aSlow.step(1 / 60, 0.25);
  aRef.step(1 / 60, 1.0);
  for (let i = 0; i < aRef.world.nodeCount; i++) {
    assert.ok(Number.isFinite(aSlow.world.x[i]) && Number.isFinite(aSlow.world.y[i]));
    assert.ok(Math.abs(aSlow.world.x[i] - aRef.world.x[i]) < 1e-12);
    assert.ok(Math.abs(aSlow.world.y[i] - aRef.world.y[i]) < 1e-12);
  }
  const aFast = createContinuumPuzzleSession(puzzles.getLevel('lintel'));
  const aTwo = createContinuumPuzzleSession(puzzles.getLevel('lintel'));
  aFast.step(1 / 60, 2.0);
  aTwo.step();
  aTwo.step();
  for (let i = 0; i < aTwo.world.nodeCount; i++) {
    assert.ok(Math.abs(aFast.world.x[i] - aTwo.world.x[i]) < 1e-12);
    assert.ok(Math.abs(aFast.world.y[i] - aTwo.world.y[i]) < 1e-12);
  }

  // Keyboard controls: lintel (widen sup0 -> score increases -> undo restores)
  const kLintel = createContinuumPuzzleSession(puzzles.getLevel('lintel'));
  const initSpan = kLintel.score;
  assert.equal(kLintel.keyDown({ key: 'ArrowRight' }), true);
  assert.equal(kLintel.keyDown({ key: 'Enter' }), true);
  assert.equal(kLintel.keyDown({ key: 'ArrowLeft' }), true);
  assert.equal(kLintel.keyDown({ key: 'Enter' }), true);
  assert.ok(kLintel.score > initSpan, `lintel keyboard widen should increase score (${initSpan} -> ${kLintel.score})`);
  assert.equal(kLintel.moveCount, 1);
  assert.equal(kLintel.canUndo(), true);
  assert.equal(kLintel.undo(), true);
  assert.equal(kLintel.score, initSpan);

  // Keyboard controls: roman (remove scaf0 -> removed === 1, undoCount === 1)
  const kRoman = createContinuumPuzzleSession(puzzles.getLevel('roman'));
  assert.equal(kRoman.keyDown({ key: 'ArrowRight' }), true);
  assert.equal(kRoman.keyDown({ key: 'Enter' }), true);
  assert.equal(kRoman.removed, 1);
  assert.equal(kRoman.undoCount, 1);
  assert.equal(kRoman.undo(), true);
  assert.equal(kRoman.removed, 0);

  // Keyboard controls: wedge (grab slab -> nudge right x 2 -> score increases -> undo restores)
  const kWedge = createContinuumPuzzleSession(puzzles.getLevel('wedge'));
  const initOh = kWedge.score;
  assert.equal(kWedge.keyDown({ key: 'ArrowRight' }), true);
  assert.equal(kWedge.keyDown({ key: 'Enter' }), true);
  assert.equal(kWedge.keyDown({ key: 'ArrowRight' }), true);
  assert.equal(kWedge.keyDown({ key: 'ArrowRight' }), true);
  assert.equal(kWedge.keyDown({ key: 'Enter' }), true);
  assert.ok(kWedge.score > initOh, `wedge keyboard nudge should increase score (${initOh} -> ${kWedge.score})`);
  assert.equal(kWedge.undo(), true);
  assert.equal(kWedge.score, initOh);
});
