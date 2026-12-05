const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const vm = require('node:vm');

globalThis.forceModel = require('../dist/physics-geometry.js');
globalThis.forceCircleSolver = require('../dist/circle-solver.js');
require('../dist/circle-experiment.js');
const scope = globalThis;
const create = scope.forceCircleExperiment.createCircleExperiment;
const { chamber } = scope.forceModel;
const step = (tray, count) => { for (let n = 0; n < count; n++) tray.step(0, n + 1 === count); };

test('default tray opens half full in portrait and landscape with configurable counts', () => {
  for (const [trayTop, bulkRight, target] of [[-13.5, 11.33, 800], [-.8, 18.2, 1000], [-13, 11.33, 24]]) {
    const tray = create({ trayTop, bulkRight, target });
    const depth = chamber.floor - trayTop;
    const top = Math.min(...tray.disks.map(d => d.body.getPosition().y - d.radius));
    assert.equal(tray.disks.length, target);
    assert.ok((chamber.floor - top) / depth > .36 && (chamber.floor - top) / depth < .57);
    assert.ok(tray.piston.getPosition().x > bulkRight - 2);
    const dropped = tray.drop((chamber.left + bulkRight) / 2, top - 1.2);
    assert.ok(dropped);
    assert.ok(Math.abs(dropped.body.getPosition().y - Math.max(trayTop + dropped.radius * 1.2, top - 1.2)) < .5);
  }
});

function createStackGame() {
  const { top, right, target } = scope.forceModel.stackLayout;
  return create({ target, trayTop: top, bulkRight: right, stackGame: true });
}

test('the wide stack has a settled arch over more than half of the fixed chamber', () => {
  const tray = createStackGame();
  const face = tray.piston.getPosition().x - scope.forceModel.pistonHalfWidth;
  const [left, right] = tray.stackGate;
  assert.equal(tray.floorClosed, false);
  assert.equal(tray.isMoving(), false);
  assert.ok(right - left > (face - chamber.left) / 2);
  const supported = tray.disks.filter(disk => {
    const { x } = disk.body.getPosition();
    return x > left && x < right;
  });
  assert.ok(supported.length >= 8);
  const initialCount = tray.disks.length;
  const keystone = supported.reduce((lowest, disk) => disk.body.getPosition().y > lowest.body.getPosition().y ? disk : lowest);
  tray.remove(keystone);
  step(tray, 450);
  assert.ok(tray.disks.length < initialCount - 5);
  assert.equal(tray.piston.getPosition().x, face + scope.forceModel.pistonHalfWidth);
});

test('the top arch compresses downward, holds over the open floor, and can collapse', () => {
  const { top, right, target, opening } = scope.forceModel.topArchLayout;
  const [leftGate, rightGate] = scope.forceModel.centeredOpening(right, opening);
  for (const timeStep of [1 / 120, 1 / 60]) {
    const tray = create({ target, trayTop: top, bulkRight: right, topPusher: true, topArch: true, timeStep });
    const startingPlate = tray.piston.getPosition().y;
    step(tray, Math.round(scope.forceModel.archPressSeconds / timeStep));
    assert.equal(tray.disks.length, target);
    assert.ok(tray.piston.getPosition().y > startingPlate + 1);
    assert.ok(tray.plateLoad > 1);
    tray.releaseFloor(leftGate, rightGate);
    for (let n = 0, limit = Math.round(8 / timeStep); n < limit; n++) {
      tray.step(0, false);
      if (n >= Math.round(1.5 / timeStep) && !tray.isMoving()) break;
    }
    const suspended = tray.disks.filter(disk => {
      const { x } = disk.body.getPosition();
      return x > leftGate && x < rightGate;
    });
    assert.ok(rightGate - leftGate > (right - chamber.left) / 2);
    assert.ok(tray.disks.length >= 240);
    assert.ok(suspended.length >= 120);
    assert.equal(tray.isMoving(), false);
    const count = tray.disks.length;
    const supports = suspended.filter(disk => disk.radius > scope.forceModel.topArchLayout.smallRadius * 3);
    const support = supports.reduce((lowest, disk) => disk.body.getPosition().y > lowest.body.getPosition().y ? disk : lowest);
    tray.remove(support);
    for (let n = 0, limit = Math.round(7 / timeStep); n < limit && tray.disks.length >= count - 100; n++) {
      tray.step(0, false);
    }
    assert.ok(tray.disks.length < count - 100);
  }
});

test('a recycled stack disc keeps its size and can settle above the starting height', () => {
  const tray = createStackGame();
  const top = disk => disk.body.getPosition().y - disk.radius;
  const startingHeight = Math.min(...tray.disks.map(top));
  const startingCount = tray.disks.length;
  const taken = tray.disks.find(disk => {
    const { x, y } = disk.body.getPosition();
    return x > 3 && x < 4 && y < 5.5;
  });
  tray.removeMany([taken]);
  step(tray, 80);
  assert.equal(tray.placeOnStack(1.6, 8, taken.radius), null);
  const face = tray.piston.getPosition().x - scope.forceModel.pistonHalfWidth;
  const previewY = scope.forceModel.stackPlacementY(
    tray.disks, 1.6, scope.forceModel.stackLayout.top, taken.radius, face, scope.forceModel.stackLayout.top
  );
  assert.ok(Number.isFinite(previewY) && previewY < startingHeight + taken.radius);
  const placed = tray.placeOnStack(1.6, scope.forceModel.stackLayout.top, taken.radius);
  assert.ok(placed);
  assert.ok(Math.abs(placed.body.getPosition().y - previewY) < 1e-9);
  assert.equal(placed.radius, taken.radius);
  assert.equal(placed.body.getLinearVelocity().lengthSquared(), 0);
  assert.ok(top(placed) < startingHeight);
  step(tray, 600);
  assert.equal(tray.disks.length, startingCount);
  assert.ok(Math.min(...tray.disks.map(top)) < startingHeight - .25);
});

test('packed optical loads remain normalized after swap removal and while paths are off', () => {
  const tray = create({ trayTop: -13.5, bulkRight: 11.33, target: 100 });
  const removed = tray.disks[10], last = tray.disks.at(-1);
  tray.remove(removed);
  assert.equal(last.slot, 10);
  assert.ok(Array.from(tray.contacts.columns.i.subarray(0, tray.contacts.size)).every(id => id !== removed.id));
  tray.setPaths(false);
  assert.equal(tray.contacts.size, 0);
  for (const disk of tray.disks) {
    for (let i = 0; i < tray.loadCounts[disk.slot]; i++) {
      const offset = (disk.slot * tray.maxLoads + i) * 4;
      const [x, y, fx, fy] = tray.diskLoads.subarray(offset, offset + 4);
      assert.ok(Math.abs(x*x + y*y - 1) < 1e-6);
      assert.ok(Number.isFinite(fx) && Number.isFinite(fy));
    }
  }
  assert.ok(tray.loadCounts.some(n => n > 1));
  tray.setPaths(true);
  assert.ok(tray.contacts.size > 0);
});

test('changing the ceiling preserves transforms and the open floor', () => {
  const tray = create({ trayTop: -.8, bulkRight: 18.2, target: 100 });
  const state = () => tray.disks.map(disk => ({ ...disk.body.getPosition(), angle: disk.angle }));
  const before = state();
  tray.releaseFloor();
  tray.setTrayBounds(-35);
  assert.deepEqual(state(), before);
  assert.equal(tray.floorClosed, false);
  tray.setPressure(0);
  step(tray, 650);
  assert.equal(tray.disks.length, 0);
});

test('audio synthesizer defaults on, unlocks cleanly, and synthesizes modal clinks, snaps, and stereo flow', async () => {
  const audioCode = fs.readFileSync(require.resolve('../dist/audio.js'), 'utf8');
  let oscCount = 0;
  let startsSuspended = false, allowResume = false;
  const param = () => ({ value: 0, setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {}, setTargetAtTime() {} });
  const node = () => ({ connect() {}, start() {}, stop() {}, gain: param(), frequency: param(), Q: param(), pan: param(),
    delayTime: param(), threshold: param(), knee: param(), ratio: param(), attack: param(), release: param() });
  class FakeAudioContext {
    constructor() { this.sampleRate = 44100; this.currentTime = 1; this.state = startsSuspended ? 'suspended' : 'running'; this.destination = {}; }
    createDynamicsCompressor() { return node(); }
    createGain() { return node(); }
    createDelay() { return node(); }
    createBiquadFilter() { return node(); }
    createStereoPanner() { return node(); }
    createBuffer(ch, len) { return { getChannelData: () => new Float32Array(len) }; }
    createBufferSource() { return node(); }
    createOscillator() { oscCount++; return node(); }
    async resume() {
      if (!allowResume) throw new Error('Autoplay blocked');
      this.state = 'running';
    }
  }
  const audioScope = vm.createContext({ AudioContext: FakeAudioContext, performance: { now: () => 1000 } });
  vm.runInContext(audioCode, audioScope);
  const audio = audioScope.forceAudio.createForceAudio(true);
  assert.equal(audio.enabled, true);
  assert.equal(audio.unlock(false), true);
  assert.equal(oscCount, 4);
  audio.unlock();
  assert.equal(oscCount, 4);
  const before = oscCount;
  audio.clink(.7, .4, -.3, false);
  audio.clink(.7, .4, .3, true);
  audio.snap(.6, .1);
  audio.updateFlow(2.5, 40, {
    slipEnergy: 1.5,
    impacts: [
      { strength: 1.6, x: 2, radius: .2, wall: 0 },
      { strength: 1.2, x: 6, radius: .8, wall: 1 },
      { strength: .9, x: 10, radius: .5, wall: 0 }
    ]
  }, x => (x - 6) / 6);
  audio.shutter();
  audio.lift(.1);
  audio.chime(false);
  audio.chime(true);
  audio.collapse();
  assert.ok(oscCount >= before + 22);
  assert.equal(audio.setEnabled(false), false);

  startsSuspended = true;
  const gatedAudio = audioScope.forceAudio.createForceAudio(true);
  const beforeUnlock = oscCount;
  assert.equal(gatedAudio.unlock(false), false);
  await Promise.resolve();
  assert.equal(oscCount, beforeUnlock);
  allowResume = true;
  gatedAudio.unlock();
  await Promise.resolve();
  assert.equal(oscCount, beforeUnlock + 4);
});

test('waterfall recirculates a bounded inventory and keeps draining', () => {
  const target = 200;
  const tray = create({ trayTop: -14, bulkRight: 11.33, target, waterfall: true });
  assert.equal(tray.floorClosed, false);
  assert.equal(tray.drop(), null);
  let previousDrained = 0;
  let widened = false;
  const radii = new Set();
  for (let tick = 1; tick <= 3600; tick++) {
    tray.step(0, tick % 4 === 0);
    assert.equal(tray.fed - tray.drained, tray.disks.length);
    assert.ok(tray.disks.length <= target);
    widened ||= tray.drainOpening === 1;
    if (tick % 10 === 0) for (const disk of tray.disks) radii.add(disk.radius);
    if (tick % 600 === 0) {
      assert.ok(tray.drained - previousDrained > 40);
      previousDrained = tray.drained;
    }
  }
  assert.ok(tray.drained > target * 3);
  assert.equal(radii.size, target);
  assert.equal(widened, true);
});
