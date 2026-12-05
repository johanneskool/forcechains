const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { exposure, computePackedStress, renderPolarized, transmission, polarizers, stressToRetardation, michelLevyLUT, hertzFootprintSq } = require('../dist/optics.js');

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

test('2D Hertzian contact footprint widens with load, matches GPU shader, and reproduces Brazilian disc center stress', () => {
  const lightA2 = hertzFootprintSq(0, 2.5);
  const medA2 = hertzFootprintSq(0, 20);
  const heavyA2 = hertzFootprintSq(0, 120);
  assert.ok(lightA2 >= .0025 && lightA2 < medA2 && medA2 < heavyA2 && heavyA2 <= .055,
    'Hertzian footprint a^2 must grow monotonically with load and remain bounded');

  // Analytical Brazilian disc benchmark: opposite diametral loads F at (0,-1) and (0,+1)
  // Exact center deviatoric stress is q = sigma_xx - sigma_yy = 4*F/(pi*R), u = 0.
  const radius = 0.5, F = 10;
  const scale = -2 / (Math.PI * radius);
  const packed = Float32Array.of(
    0, -1, 0, F * scale,
    0,  1, 0, -F * scale
  );
  const size = 33; // odd size puts exact center pixel at (0,0)
  const stress = computePackedStress(size, packed, 0, 2);
  // Find center sample (row 16, col 16)
  let centerQ = 0, centerU = 0;
  let used = 0;
  for (let row = 0; row < size; row++) {
    const y = (row + .5) * 2 / size - 1;
    for (let col = 0; col < size; col++) {
      const x = (col + .5) * 2 / size - 1;
      if ((.98 - Math.hypot(x, y)) * size / 2 + .5 <= 0) continue;
      if (row === 16 && col === 16) { centerQ = stress[2 * used]; centerU = stress[2 * used + 1]; }
      used++;
    }
  }
  const exactCenterQ = (4 * F) / (Math.PI * radius);
  assert.ok(Math.abs(centerQ - exactCenterQ) / exactCenterQ < 0.03,
    `Brazilian disc center q=${centerQ.toFixed(3)} should match 4F/(pi*R)=${exactCenterQ.toFixed(3)} within 3%`);
  assert.ok(Math.abs(centerU) < 1e-5, 'Symmetric vertical compression should have zero shear u at center');

  // Verify GPU shader uses identical Hertzian coefficients
  const gpuSrc = fs.readFileSync(path.join(__dirname, '../dist/gpu-optics.js'), 'utf8');
  assert.match(gpuSrc, /clamp\(\.0025 \+ \.0005 \* length\(load\.zw\), \.0025, \.055\)/,
    'GPU Flamant shader must match CPU hertzFootprintSq constants');
});
