const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const vm = require('node:vm');
const { computeKeystones } = require('../dist/keystone.js');

function makeSynthetic(disksSpec, contactsSpec) {
  const maxLoads = 16;
  const n = disksSpec.length;
  const diskLoads = new Float32Array(n * maxLoads * 4);
  const loadCounts = new Uint8Array(n);
  const disks = disksSpec.map((d, slot) => {
    loadCounts[slot] = d.loads.length;
    for (let k = 0; k < d.loads.length; k++) {
      const [ux, uy, fx, fy] = d.loads[k];
      const o = (slot * maxLoads + k) * 4;
      diskLoads[o] = ux; diskLoads[o + 1] = uy; diskLoads[o + 2] = fx; diskLoads[o + 3] = fy;
    }
    const pos = { x: d.x, y: d.y };
    return { id: d.id, slot, radius: .5, position: pos, body: { getPosition: () => pos } };
  });
  const m = contactsSpec.length;
  const i = new Int32Array(m), j = new Int32Array(m);
  const x = new Float64Array(m), y = new Float64Array(m), compression = new Float64Array(m);
  contactsSpec.forEach((c, idx) => {
    [i[idx], j[idx], x[idx], y[idx], compression[idx]] = c;
  });
  return { disks, diskLoads, loadCounts, maxLoads, contacts: { size: m, columns: { i, j, x, y, compression } } };
}

test('Maxwell-Coulomb Keystone operator separates uniaxial zero-bypass bridges from redundant/unloaded discs', () => {
  // Disc 0: pure horizontal uniaxial bridge between 1 and 2 (no bypass!)
  // Disc 3: same horizontal thrust + vertical confinement + 1-hop bypass (4-5 touching)
  // Disc 6: unloaded disc
  const exp = makeSynthetic([
    { id: 0, x: 0, y: 0, loads: [[-1, 0, -10, 0], [1, 0, 10, 0]] },
    { id: 1, x: -1, y: 0, loads: [[1, 0, 10, 0]] },
    { id: 2, x: 1, y: 0, loads: [[-1, 0, -10, 0]] },
    { id: 3, x: 10, y: 0, loads: [[-1, 0, -10, 0], [1, 0, 10, 0], [0, -1, 0, -10], [0, 1, 0, 10]] },
    { id: 4, x: 9, y: 0, loads: [[1, 0, 10, 0]] },
    { id: 5, x: 11, y: 0, loads: [[-1, 0, -10, 0]] },
    { id: 6, x: 20, y: 0, loads: [] }
  ], [
    [0, 1, -.5, 0, 10], [0, 2, .5, 0, 10],
    [3, 4, 9.5, 0, 10], [3, 5, 10.5, 0, 10], [4, 5, 10, .2, 10] // direct bypass 4-5 around 3
  ]);
  const res = computeKeystones(exp);
  assert.ok(res.anisotropy[0] > .99, 'uniaxial bridge should have anisotropy ~1, got ' + res.anisotropy[0]);
  assert.ok(res.anisotropy[3] < .01, 'isotropic cage should have anisotropy ~0, got ' + res.anisotropy[3]);
  assert.equal(res.redundancy[0], 0, 'zero-bypass bridge should have R=0');
  assert.equal(res.redundancy[3], 1, 'bypassed disc should have R=1');
  assert.ok(Math.abs(res.axisX[0]) > .99 && Math.abs(res.axisY[0]) < .01, 'principal thrust eigenvector should be horizontal');
  assert.ok(res.criticality[0] > res.criticality[3] * 3, 'uniaxial zero-bypass keystone must score far higher than redundant disc');
  assert.equal(res.criticality[6], 0, 'unloaded disc must score 0');
});

test('Dr. Bibber central arch gate holds a suspended catenary arch and Keystone operator identifies its keystones', () => {
  const scope = vm.createContext({ forceModel: require('../dist/physics-geometry.js') });
  for (const name of ['circle-solver', 'circle-experiment']) {
    vm.runInContext(fs.readFileSync(require.resolve('../dist/' + name + '.js'), 'utf8'), scope);
  }
  const tray = scope.forceCircleExperiment.createCircleExperiment({
    trayTop: -11, bulkRight: 11.33, target: 200, bidisperse: true
  });
  tray.setPressure(100);
  for (let s = 0; s < Math.round(scope.forceModel.archPressSeconds / scope.forceModel.timeStep); s++) tray.step(0, false);
  const plateX = tray.piston.getPosition().x - scope.forceModel.pistonHalfWidth;
  const L = scope.forceModel.chamber.left;
  const maxR = Math.max(...tray.disks.map(d => d.radius));
  const halfGate = Math.min((plateX - L) * .34, 5.5 * maxR);
  const mid = (L + plateX) * .5;
  tray.releaseFloor(mid - halfGate, mid + halfGate);
  for (let s = 0; s < 720; s++) tray.step(0, s === 719);

  const held = tray.disks.length;
  const overGap = tray.disks.filter(d => {
    const x = d.body.getPosition().x;
    return x > mid - halfGate && x < mid + halfGate;
  }).length;
  const maxV = Math.max(0, ...tray.disks.map(d => Math.sqrt(d.body.getLinearVelocity().lengthSquared())));
  assert.ok(held >= 90, 'central arch gate should hold >=45% of 200-disc pile, held ' + held);
  assert.ok(overGap >= 25, 'arch should suspend >=25 discs directly over the open gap, got ' + overGap);
  assert.ok(maxV < .05, 'suspended catenary arch should settle to calm rest, got maxV=' + maxV);

  const ks = computeKeystones(tray);
  assert.ok(ks.criticalCount >= 3, 'suspended arch should have critical keystones, got ' + ks.criticalCount);
  assert.ok(ks.peakScore >= .65, 'peak keystone criticality should be strong, got ' + ks.peakScore);
});

test('Keystone operator uses physical force so large arch stones outrank tiny filler discs', () => {
  const scope = vm.createContext({ forceModel: require('../dist/physics-geometry.js') });
  for (const name of ['circle-solver', 'circle-experiment']) {
    vm.runInContext(fs.readFileSync(require.resolve('../dist/' + name + '.js'), 'utf8'), scope);
  }
  const { top, right, target, opening, smallRadius } = scope.forceModel.topArchLayout;
  const tray = scope.forceCircleExperiment.createCircleExperiment({
    trayTop: top, bulkRight: right, target, topPusher: true, topArch: true
  });
  for (let s = 0; s < Math.round(scope.forceModel.archPressSeconds / scope.forceModel.timeStep); s++) tray.step(0, false);
  tray.releaseFloor(...scope.forceModel.centeredOpening(right, opening));
  for (let s = 0; s < 480; s++) tray.step(0, s === 479);
  const ks = computeKeystones(tray);
  assert.ok(ks.peakSlot >= 0);
  assert.ok(tray.disks[ks.peakSlot].radius > smallRadius * 3,
    'peak keystone in mixed-size top arch should be a large masonry arch stone, got r=' + tray.disks[ks.peakSlot].radius);
});
