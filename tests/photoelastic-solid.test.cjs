const assert = require('node:assert/strict');
const { test } = require('node:test');
const continuum = require('../dist/continuum-fem.js');
const { buildButton, buildCard, buildDial, buildDisc, paint, polarizedColour } = require('../dist/photoelastic-solid.js');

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

test('standalone 3D FEM builders (card, dial, presets) work without continuum-fem.js', () => {
  const poly = buildButton(null, .5, 'polycarbonate');
  const elas = buildButton(null, .5, 'elastomer');
  const pDisp = poly.load(0, 0, 10).displacement;
  const eDisp = elas.load(0, 0, 10).displacement;
  const pPeak = Math.max(...Array.from(pDisp, Math.abs));
  const ePeak = Math.max(...Array.from(eDisp, Math.abs));
  assert.ok(ePeak > pPeak * 2, 'elastomer should deform significantly more than polycarbonate under equal load');

  const card = buildCard(null, .75, 'polycarbonate');
  const cRes = card.load(.7, .5, .4, .3, 12);
  const cMaxDisp = Math.max(...Array.from(cRes.displacement, Math.abs));
  assert.ok(cMaxDisp > 1e-4 && cMaxDisp < .25, `card cantilever displacement must be bounded and physical, got ${cMaxDisp}`);
  assert.ok(cRes.stress.some(([q, u]) => Math.hypot(q, u) > 1e5));
  const cImg = { width: 120, height: 84, data: new Uint8ClampedArray(120 * 84 * 4) };
  paint(cImg, card.solid, cRes, {
    angle: Math.PI / 2, circular: true, extentX: 1.035, extentY: card.halfHeight * 1.035,
    tilt: card.material.tilt, tint: card.material.tint, light: true, gloss: card.material.gloss
  });
  let filled = 0;
  for (let i = 3; i < cImg.data.length; i += 4) if (cImg.data[i] > 0) filled++;
  assert.ok(filled > cImg.width * cImg.height * .6, `card peel must render visible cap pixels, got ${filled}`);

  const dial = buildDial(null, 'acrylic');
  const dRes = dial.load(.7, 0, 14, 0, 1);
  // Central hub node 0 remains fixed across all layers
  assert.deepEqual([...dRes.displacement.subarray(0, 3)], [0, 0, 0]);
  assert.ok(dRes.stress.some(([q, u]) => Math.hypot(q, u) > 1e5));

  // Bright-field (0°) exposure compensation keeps light UI ink above WCAG AA contrast (>= 4.5:1)
  const bfImg = { width: 96, height: 48, data: new Uint8ClampedArray(96 * 48 * 4) };
  const bfRes = poly.load(0, 0, 16);
  paint(bfImg, poly.solid, bfRes, {
    angle: 0, circular: true, extentX: 1.015, extentY: poly.halfHeight * 1.015,
    tilt: poly.material.tilt, tint: poly.material.tint, light: true, gloss: poly.material.gloss
  });
  let sumR = 0, sumG = 0, sumB = 0, count = 0;
  for (let i = 0; i < bfImg.data.length; i += 4) {
    if (bfImg.data[i + 3] < 200) continue;
    sumR += bfImg.data[i]; sumG += bfImg.data[i + 1]; sumB += bfImg.data[i + 2]; count++;
  }
  const srgb = v => { v /= 255; return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; };
  const yBg = .2126 * srgb(sumR / count) + .7152 * srgb(sumG / count) + .0722 * srgb(sumB / count);
  const yFg = .2126 * srgb(241) + .7152 * srgb(247) + .0722 * srgb(243);
  const wcag = (yFg + .05) / (yBg + .05);
  assert.ok(wcag >= 4.5, `bright-field button contrast must remain >= 4.5:1, got ${wcag.toFixed(2)}`);
});
