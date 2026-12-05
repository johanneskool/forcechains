const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createDiscMesh, createNotchedBeamMesh, createContinuumWorld } = require('../dist/continuum-fem.js');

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
