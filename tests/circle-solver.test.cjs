const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const vm = require('node:vm');

globalThis.forceModel = require('../dist/physics-geometry.js');
globalThis.forceCircleSolver = require('../dist/circle-solver.js');
require('../dist/circle-experiment.js');
const scope = globalThis;
const create = scope.forceCircleExperiment.createCircleExperiment;

test('the 1,000-disc tray starts half full, exposes loads, and empties with pressure released', () => {
  const trayTop = -14;
  const bulkRight = 11.33;
  const tray = create({ trayTop, bulkRight, target: 1000 });
  assert.equal(tray.disks.length, 1000);
  const sizes = tray.disks.map(d => d.radius);
  assert.equal(new Set(sizes).size, 1000);
  const ratio = Math.max(...sizes) / Math.min(...sizes);
  assert.ok(ratio > 1.2 && ratio < 1.38);
  const uniform = create({ trayTop, bulkRight, target: 40, bidisperse: false });
  const uSizes = uniform.disks.map(d => d.radius);
  assert.ok(Math.max(...uSizes) / Math.min(...uSizes) < 1.043);
  const top = Math.min(...tray.disks.map(d => d.body.getPosition().y - d.radius));
  const floor = scope.forceModel.chamber.floor;
  assert.ok((floor - top) / (floor - trayTop) > .43 && (floor - top) / (floor - trayTop) < .57);
  assert.ok(tray.contacts.size > 1000);
  assert.ok(tray.loadCounts.some(n => n > 1));
  assert.ok(tray.loadCounts.every(n => n <= tray.maxLoads));
  const disk = tray.drop(4);
  const origin = { ...disk.body.getPosition() };
  tray.grab(disk, origin);
  tray.dragTo({ x: origin.x + .5, y: origin.y });
  for (let n = 0; n < 24; n++) tray.step(0, n % 2 === 1);
  assert.ok(disk.body.getPosition().x - origin.x > .2);
  tray.releaseGrip();
  tray.remove(disk);
  tray.setPressure(0);
  tray.releaseFloor();
  for (let n = 0; n < 720 && tray.disks.length; n++) tray.step(0, false);
  assert.equal(tray.disks.length, 0);
});

test('releasing a free disc preserves velocity and adds only gravity and damping', () => {
    const tray = create({ trayTop: -14, bulkRight: 11.33, target: 40 });
    const disk = tray.drop(4);
    const origin = { ...disk.body.getPosition() };
    tray.grab(disk, origin);
    tray.dragTo({ x: origin.x + .7, y: origin.y + .1 });
    for (let n = 0; n < 20; n++) tray.step(0, n % 2 === 1);
    const before = { ...disk.body.getLinearVelocity() };
    tray.releaseGrip();
    const released = disk.body.getLinearVelocity();
    assert.equal(before.x, released.x);
    assert.equal(before.y, released.y);
    let lastX = released.x, lastY = released.y;
    for (let n = 0; n < 30; n++) {
      tray.step(0, n % 2 === 1);
      const v = disk.body.getLinearVelocity();
      assert.ok(Math.abs(v.x) <= Math.abs(lastX) + 1e-8);
      assert.ok(v.y - lastY <= 9 / 120 + .01);
      lastX = v.x;
      lastY = v.y;
    }
});

test('rotating a landscape tray grows the vertical grid above its original ceiling', () => {
  const { createCircleSolver } = require('../dist/circle-solver.js');
  const sim = createCircleSolver({ left: 0, right: 12, top: 8, floor: 10, radius: .15 });
  sim.setTop(-35);
  const rows = new Set(Array.from({ length: 10 }, (_, n) => sim.cellY(-20 + n)));
  assert.equal(rows.size, 10);
  const left = sim.add(1, -22), right = sim.add(1.25, -22);
  sim.step();
  assert.ok(sim.vx[left] < 0 && sim.vx[right] > 0);
});

test('surface friction damps translation and rotation', () => {
  const { createCircleSolver } = require('../dist/circle-solver.js');
  const options = { left: 0, right: 12, top: 0, floor: 10, radius: .15, gravity: 0 };
  const clean = createCircleSolver(options), rough = createCircleSolver(options);
  rough.setFriction(100);
  for (const sim of [clean, rough]) {
    const id = sim.add(4, 4);
    sim.vx[id] = 1;
    sim.spin[id] = 3;
    for (let n = 0; n < 20; n++) sim.step();
  }
  assert.ok(rough.vx[0] < clean.vx[0]);
  assert.equal(rough.spin[0], 0);
});

test('a contact-supported stack sleeps, preserves optical force, and wakes on input', () => {
  const { createCircleSolver } = require('../dist/circle-solver.js');
  const sim = createCircleSolver({ left: 0, right: 12, top: 0, floor: 10, radius: .15 });
  sim.setPressure(0);
  const id = sim.add(4, 9.85);
  for (let n = 0; n < 180; n++) sim.step();
  assert.equal(sim.awake[id], 0);
  assert.equal(sim.hasContact[id], 1);
  let reaction = 0;
  sim.forEachContact((a, b, x, y, fx, fy, force) => { if (b === -4) reaction = force; });
  assert.ok(reaction > 0);
  sim.setPressure(1);
  assert.equal(sim.awake[id], 1);
  sim.setPressure(0);
  for (let n = 0; n < 400; n++) sim.step();
  assert.equal(sim.awake[id], 0);
  sim.grab(id, 4, 9.85);
  assert.equal(sim.awake[id], 1);
});

test('grabbing one resting island leaves a disconnected resting island asleep with preserved load', () => {
  const { createCircleSolver } = require('../dist/circle-solver.js');
  const sim = createCircleSolver({ left: 0, right: 12, top: 0, floor: 10, radius: .15 });
  sim.setPressure(0);
  const leftId = sim.add(2, 9.85);
  const rightId = sim.add(8, 9.85);
  for (let n = 0; n < 180; n++) sim.step();
  assert.equal(sim.awake[leftId], 0);
  assert.equal(sim.awake[rightId], 0);
  sim.grab(leftId, 2, 9.85);
  sim.dragTo(2.4, 9.5);
  for (let n = 0; n < 10; n++) sim.step();
  assert.equal(sim.awake[leftId], 1);
  assert.equal(sim.awake[rightId], 0);
  let rightFloorForce = 0;
  sim.forEachContact((a, b, x, y, fx, fy, force) => { if (a === rightId && b === -4) rightFloorForce = force; });
  assert.ok(rightFloorForce > 0);
});

test('distribution has zero Planck dependency or obsolete physics.js', () => {
  const path = require('node:path');
  const dist = path.resolve(__dirname, '../dist');
  assert.equal(fs.existsSync(path.join(dist, 'physics.js')), false);
  assert.equal(fs.existsSync(path.join(dist, 'planck.min.js')), false);
  for (const file of ['index.html', 'diagnostics.html']) {
    const html = fs.readFileSync(path.join(dist, file), 'utf8');
    assert.ok(!/planck|physics\.js/i.test(html), file + ' should not reference Planck or physics.js');
  }
});

test('high-speed drop triggers a single crisp restitution bounce, settles quickly, and emits telemetry', () => {
  const { createCircleSolver } = require('../dist/circle-solver.js');
  const sim = createCircleSolver({ left: 0, right: 12, top: 0, floor: 10, radius: .15 });
  sim.setPressure(0);
  const id = sim.add(4, 9.5);
  sim.vy[id] = 4.2;
  let rebounds = 0, wasFalling = true, maxImpact = 0, wallHit = 0;
  for (let n = 0; n < 120; n++) {
    sim.step();
    const ev = sim.takeAudioEvents();
    if (ev.impactStrength > maxImpact) { maxImpact = ev.impactStrength; wallHit = ev.impactWall; }
    if (wasFalling && sim.vy[id] < -.2) { rebounds++; wasFalling = false; }
    else if (sim.vy[id] > .2) wasFalling = true;
  }
  assert.equal(rebounds, 1, 'dropped disc should rebound once and settle without prolonged hopping');
  assert.ok(sim.awake[id] === 0 || Math.abs(sim.vy[id]) < .01, 'dropped disc should settle cleanly within 1 second');
  assert.ok(maxImpact > 1.5, 'solver should emit impact strength telemetry');
  assert.equal(wallHit, 1, 'floor collision should report wall impact');
});

test('slamming side pressure to 100% dissipates energy and settles without rhythmic bouncing', () => {
  const tray = create({ trayTop: -1.2, bulkRight: 16.5, target: 400, bidisperse: true });
  tray.setPressure(100);
  for (let n = 0; n < 1080; n++) {
    tray.step(0, false);
    if (n >= 180 && !tray.isMoving()) break;
  }
  const maxSpeed = Math.max(...tray.disks.map(d => Math.sqrt(d.body.getLinearVelocity().lengthSquared())));
  assert.ok(maxSpeed < .03, 'pile should settle calmly under 100% pressure, got maxSpeed=' + maxSpeed);
  assert.ok(Math.abs(tray.piston.getLinearVelocity().x) < .02, 'piston should settle without oscillating');
});

test('direct-position leadscrew vise tracks target, holds position, and reports live clamping load', () => {
  const { createCircleSolver } = require('../dist/circle-solver.js');
  const sim = createCircleSolver({ left: 0, right: 12, top: 0, floor: 10, radius: .25 });
  sim.setPlateTarget(8.5);
  for (let n = 0; n < 120; n++) sim.step();
  assert.ok(Math.abs(sim.plate - 8.5) < .03, 'unloaded vise should track target 1:1, got ' + sim.plate);
  assert.ok(sim.plateLoad < 1, 'unloaded vise should read near 0% clamping load');
  for (let n = 0; n < 40; n++) sim.add(.3 + (n % 10) * .5, 9.75 - Math.floor(n / 10) * .5);
  sim.setPlateTarget(2.2);
  for (let n = 0; n < 240; n++) sim.step();
  assert.ok(sim.plateLoad > 2, 'compressed pile should register live clamping load, got ' + sim.plateLoad);
  const jammedPlate = sim.plate;
  sim.lockVise();
  // Opening the floor after lockVise() should not lunge the jaw meters past its parked position.
  sim.releaseFloor();
  for (let n = 0; n < 120; n++) sim.step();
  assert.ok(jammedPlate - sim.plate < .25, 'locked vise should not lunge past its parked preload, moved ' + (jammedPlate - sim.plate));
});

test('jammed direct-position vise settles to sleep instead of burning CPU forever', () => {
  const { createCircleSolver } = require('../dist/circle-solver.js');
  const sim = createCircleSolver({ left: 0, right: 12, top: 0, floor: 10, radius: .25 });
  for (let n = 0; n < 16; n++) sim.add(.25 + (n % 4) * .5, 9.75 - Math.floor(n / 4) * .5);
  sim.setPlateTarget(1.5);
  for (let n = 0; n < 300; n++) sim.step();
  sim.lockVise();
  for (let n = 0; n < 300; n++) sim.step();
  let awakeCount = 0;
  for (let i = 0; i < sim.size; i++) if (sim.present[i] && sim.awake[i]) awakeCount++;
  assert.equal(awakeCount, 0, 'jammed direct-vise pile should sleep cleanly');
});

test('60 Hz JIT-less mode settles cleanly with low overlap and sustains clamping load', () => {
  const tray = create({ trayTop: -12, bulkRight: 11.33, target: 200, bidisperse: true, timeStep: 1 / 60 });
  assert.equal(tray.timeStep, 1 / 60);
  tray.setPressure(100);
  for (let n = 0; n < 240; n++) tray.step(0, false);
  const maxSpeed = Math.max(...tray.disks.map(d => Math.sqrt(d.body.getLinearVelocity().lengthSquared())));
  assert.ok(maxSpeed < .05, '60 Hz pile should settle calmly, got maxSpeed=' + maxSpeed);
  assert.ok(tray.plateLoad > 70, '60 Hz pile should sustain clamping load, got ' + tray.plateLoad);
});

test('the top pusher clamps vertically and has a stationary right wall', () => {
  const { createCircleSolver } = require('../dist/circle-solver.js');
  const sim = createCircleSolver({ left: 0, right: 6, top: 0, floor: 6, radius: .25, topPusher: true });
  const clamped = sim.add(3, 5.75);
  const nearRight = sim.add(5.74, 4);
  sim.vx[nearRight] = 4;
  for (let tick = 0; tick < 120; tick++) sim.step();
  assert.ok(sim.x[nearRight] + .25 < 6.01);

  sim.setPlateTarget(-5.7);
  for (let tick = 0; tick < 480; tick++) sim.step();
  assert.ok(sim.plateLoad > 1);
  assert.ok(Math.abs(sim.x[clamped] - 3) < .001);
  assert.ok(Math.abs(sim.y[clamped] - 5.75) < .02);
  let verticalContact = false;
  sim.forEachContact((i, wall, x, y, fx, fy, load, nx, ny) => {
    if (i === clamped && wall === -1 && load > 0) verticalContact = nx === 0 && ny === -1;
  });
  assert.equal(verticalContact, true);

  sim.releaseFloor();
  for (let tick = 0; tick < 480; tick++) sim.step();
  assert.equal(sim.present[clamped], 0);
});

test('experimental contacts compress by material and release the load when the floor opens', () => {
  const { createCircleSolver } = require('../dist/circle-solver.js');
  const contactInset = (density, realisticDisks) => {
    const solver = createCircleSolver({
      left: 0, right: 12, top: 0, floor: 10, radius: .5, fixedSide: true, realisticDisks
    });
    const id = solver.add(4, 9.5, .5, density);
    const loads = new Float32Array(64), counts = new Uint8Array(1);
    for (let tick = 0; tick < 240; tick++) solver.step();
    solver.packLoads([0], [1], loads, counts, 16);
    assert.equal(counts[0], 1);
    const inset = 1 - Math.hypot(loads[0], loads[1]);
    assert.ok(solver.y[id] < 9.6, 'the floor must still support the disc');
    solver.releaseFloor();
    for (let tick = 0; tick < 24; tick++) solver.step();
    counts.fill(0);
    solver.packLoads([0], [1], loads, counts, 16);
    assert.equal(counts[0], 0);
    return inset;
  };
  assert.equal(contactInset(1, false), 0);
  const polycarbonate = contactInset(1, true);
  assert.ok(polycarbonate > 0);
  assert.ok(contactInset(.55, true) > polycarbonate);
  assert.ok(contactInset(3.8, true) < polycarbonate);
});

test('a disc already falling below an open floor gate is not popped upward through the abutment', () => {
  const solver = scope.forceCircleSolver.createCircleSolver({
    capacity: 16, left: .67, right: 11.33, top: -2, floor: 9.55, radius: .72, fixedSide: true
  });
  solver.releaseFloor(3.5, 8.0);
  // Disc center has already passed below floor=9.55 and drifted slightly left of gateLeft=3.5.
  const id = solver.add(3.42, 9.72, .72, 1, false);
  solver.vy[id] = 1.5;
  for (let tick = 0; tick < 20; tick++) solver.step();
  assert.ok(!solver.present[id] || solver.y[id] > 9.72, 'falling disc must continue downward, never pop up through the floor');
});
