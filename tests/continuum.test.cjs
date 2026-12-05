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
