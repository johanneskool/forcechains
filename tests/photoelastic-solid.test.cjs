const assert = require('node:assert/strict');
const { test } = require('node:test');
const continuum = require('../dist/continuum-fem.js');
const { buildButton, buildDisc, paint, polarizedColour } = require('../dist/photoelastic-solid.js');

test('through-thickness transmission respects the polarizers and the order of the stressed layers', () => {
  for (const circular of [true, false]) {
    assert.ok(polarizedColour([], Math.PI / 2, circular).every(value => value < 1e-10));
    assert.ok(polarizedColour([], 0, circular).every(value => Math.abs(value - 1) < 1e-10));
  }
  const layer = (q, u) => ({ depth: .004, stress: [q, u] });
  const a = layer(12e6, 8e6), b = layer(-4e6, 13e6);
  assert.notDeepEqual(polarizedColour([a, b], 1, false), polarizedColour([b, a], 1, false));
});

test('the supported button deforms in depth and its internal stress follows the fingertip', () => {
  const button = buildButton(continuum, .55);
  const a = button.load(-.5, 0, 12), b = button.load(.5, 0, 12);
  const solid = button.solid;
  const frontCenter = (solid.layers * solid.count + 19) * 3 + 2;
  assert.ok(a.displacement[frontCenter] < 0);
  assert.notDeepEqual(a.stress, b.stress);
  assert.ok(button.load(0, 0, 0).displacement.every(value => value === 0));
  for (let i = 0; i < solid.count; i++) {
    if (Math.abs(solid.points[i][0]) > .99) {
      assert.deepEqual([...a.displacement.subarray(i * 3, i * 3 + 3)], [0, 0, 0]);
    }
  }
});

test('diametric disc loads flatten the loaded sides and produce fringes inside the mesh', () => {
  const specimen = buildDisc(continuum);
  const { solid } = specimen;
  const response = specimen.load(new Float32Array([-1, 0, -36, 0, 1, 0, 36, 0]), 0, 2);
  const front = solid.layers * solid.count;
  const right = solid.boundary[0], left = solid.boundary[8];
  assert.ok(response.displacement[(front + right) * 3] < 0);
  assert.ok(response.displacement[(front + left) * 3] > 0);
  const image = { width: 42, height: 42, data: new Uint8ClampedArray(42 * 42 * 4) };
  paint(image, solid, response, {
    angle: Math.PI / 2, circular: true, extentX: 1.065, extentY: 1.065, tint: [22, 38, 34]
  });
  assert.equal(image.data[3], 0);
  assert.ok(image.data.some((value, i) => i % 4 !== 3 && value > 60));
});
