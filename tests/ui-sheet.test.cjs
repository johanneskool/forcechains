const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createSheet, SHEET_PRESETS, standaloneTransmission } = require('../dist/ui-sheet.js');

test('grabbing the sheet moves nearby pigment coordinates, develops strain + normals, and keeps the frame fixed', () => {
  const size = 17;
  const sheet = createSheet(1.2, 'polycarbonate');
  const q = new Float32Array(size * size), shear = new Float32Array(size * size);
  const nx = new Float32Array(size * size), ny = new Float32Array(size * size);
  const near = 8 * size + 8, far = 2 * size + 2;
  sheet.grip(.5, .5);
  sheet.pull(.09, -.06);
  for (let step = 0; step < 100; step++) sheet.step();
  assert.ok(sheet.x[near] > .025);
  assert.ok(sheet.y[near] < -.015);
  assert.ok(Math.abs(sheet.x[far]) < sheet.x[near] / 5);
  sheet.strain(q, shear, nx, ny);
  assert.ok(q.some(v => Math.abs(v) > .05));
  assert.ok(shear.some(v => Math.abs(v) > .05));
  assert.ok(nx.some(v => Math.abs(v) > .02));
  assert.ok(ny.some(v => Math.abs(v) > .02));
  for (let i = 0; i < size; i++) {
    for (const edge of [i, i * size, i * size + size - 1, size * (size - 1) + i]) {
      assert.equal(sheet.x[edge], 0);
      assert.equal(sheet.y[edge], 0);
    }
  }
  sheet.release();
  for (let step = 0; step < 240; step++) sheet.step();
  assert.ok(sheet.x.every(v => Math.abs(v) < .0003));
  assert.ok(sheet.y.every(v => Math.abs(v) < .0003));
});

test('coupled assembly impulses travel through the membrane and relax cleanly', () => {
  const sheet = createSheet(.8, 'elastomer');
  assert.ok(SHEET_PRESETS.elastomer.maxPull > SHEET_PRESETS.polycarbonate.maxPull);
  sheet.impulse(.5, .15, 0, .06);
  let peak = 0;
  for (let step = 0; step < 30; step++) peak = Math.max(peak, sheet.step());
  assert.ok(peak > .01);
  for (let step = 0; step < 280; step++) sheet.step();
  assert.ok(sheet.y.every(v => Math.abs(v) < .0004));
});

test('the sheet follows a change of pull direction without a discontinuous jump', () => {
  const sheet = createSheet(.65, 'acrylic');
  sheet.grip(.5, .5);
  sheet.pull(.08, 0);
  for (let step = 0; step < 90; step++) sheet.step();
  const center = 8 * 17 + 8, right = sheet.x[center];
  sheet.pull(-.08, 0);
  sheet.step();
  assert.ok(sheet.x[center] > 0 && sheet.x[center] < right);
  for (let step = 0; step < 90; step++) sheet.step();
  assert.ok(sheet.x[center] < -.025);
});

test('standaloneTransmission is continuous at zero strain and obeys dark-field extinction at 90°', () => {
  for (const circular of [true, false]) {
    // Dark-field (90°): unstressed must be 0, continuous with tiny strain
    const darkZero = standaloneTransmission(0, 0, 1, Math.PI / 2, circular);
    const darkTiny = standaloneTransmission(1e-6, 0, 1, Math.PI / 2, circular);
    assert.ok(darkZero < 1e-10, `expected dark-field extinction at p=0 (circular=${circular}), got ${darkZero}`);
    assert.ok(Math.abs(darkZero - darkTiny) < 1e-6, `discontinuity at p=0 in dark-field (circular=${circular})`);
    // Bright-field (0°): unstressed must be 1, continuous with tiny strain
    const brightZero = standaloneTransmission(0, 0, 1, 0, circular);
    const brightTiny = standaloneTransmission(1e-6, 0, 1, 0, circular);
    assert.ok(Math.abs(brightZero - 1) < 1e-10, `expected bright-field transmission 1 at p=0 (circular=${circular}), got ${brightZero}`);
    assert.ok(Math.abs(brightZero - brightTiny) < 1e-6, `discontinuity at p=0 in bright-field (circular=${circular})`);
  }
});
