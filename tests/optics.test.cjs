const assert = require('node:assert/strict');
const { test } = require('node:test');
const { exposure, computePackedStress, renderPolarized, transmission, polarizers, stressToRetardation, michelLevyLUT } = require('../dist/optics.js');

test('Michel–Lévy spectrum has crossed extinction, parallel transmission and first-order color', () => {
  assert.equal(michelLevyLUT.length, 512 * 4);
  const parallel = polarizers(0, 0), crossed = polarizers(0, Math.PI / 2);
  assert.ok(transmission(0, 0, 1, crossed) < 1e-20);
  assert.equal(transmission(0, 0, 1, parallel), 1);
  const stress = Float32Array.of(0, 545 / stressToRetardation);
  const colors = [0, 1, 2].map(channel => transmission(stress[0], stress[1], channel, crossed));
  assert.ok(Math.max(...colors) - Math.min(...colors) > .15);
  const pixels = new Uint8ClampedArray(4);
  renderPolarized(pixels, 1, stress, crossed);
  for (let channel = 0; channel < 3; channel++) {
    assert.ok(Math.abs(pixels[channel] - Math.round(255 * Math.sqrt(colors[channel]))) <= 1);
  }
});

test('direct packed loads reproduce the exposure API', () => {
  const size = 32, radius = .31;
  const force = { nx: .6, ny: .8, fx: -8.2, fy: 2.9 };
  const scale = -2 / (Math.PI * radius);
  const packed = Float32Array.of(force.nx, force.ny, force.fx * scale, force.fy * scale);
  const stress = computePackedStress(size, packed, 0, 1);
  const filters = polarizers(.38, 1.6);
  const optics = new Uint8ClampedArray(size * size * 4);
  const reference = new Uint8ClampedArray(optics.length);
  renderPolarized(optics, size, stress, filters);
  exposure(reference, size, radius, [force], filters);
  assert.deepEqual(optics, reference);
});

test('circular polariscope removes orientation-dependent dark isoclinics across stress angles', () => {
  const darkCirc = polarizers(.38, .38 + Math.PI / 2, true);
  const brightCirc = polarizers(.38, .38, true);
  const mag = 350 / stressToRetardation;
  // At 350 nm (first-order bright straw/white), all channels transmit strongly at every stress orientation.
  const a = transmission(mag, 0, 0, darkCirc);
  const b = transmission(0, mag, 0, darkCirc);
  const c = transmission(mag * Math.SQRT1_2, mag * Math.SQRT1_2, 0, darkCirc);
  assert.ok(Math.abs(a - b) < 1e-12 && Math.abs(b - c) < 1e-12, 'circular dark-field should be isotropic across stress angle');
  assert.ok(a > .5, 'circular dark-field should transmit strong first-order color at every angle');
  assert.ok(Math.abs(a + transmission(mag, 0, 0, brightCirc) - 1) < 1e-9, 'bright and dark circular fields are complementary');
});
