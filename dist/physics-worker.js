/* global importScripts, forceCircleExperiment, forcePhysicsSnapshot, forceModel */
const physicsBuildQuery = self.location?.search || '';
importScripts(...['physics-geometry.js', 'daily-puzzles.js', 'puzzles.js', 'placement-rules.js', 'circle-solver.js', 'circle-experiment.js', 'physics-snapshot.js']
  .map(file => file + physicsBuildQuery));

let pistonAxis = 'x';
let simulation, timer = null, tick = 0, debt = 0, speed = 1, last = 0, lastOutput = -Infinity;
let quietTicks = 0, running = false, paused = false, needsSnapshot = false;
let generation = 0, pendingReleaseTime = null, yieldQueued = false, restoredAck = false;
let includeContacts = false;
const yieldChannel = new MessageChannel();
yieldChannel.port1.onmessage = () => {
  yieldQueued = false;
  pump();
};
const available = [];
const pointerTargets = [];
let dt = forceModel.timeStep;
let quietLimit = 30;
let layout = forcePhysicsSnapshot;

function snapshot() {
  const buffer = available.pop();
  if (!buffer) return;
  const { values, loads, counts } = layout.view(buffer);
  const { headerSize, diskStride, contactStart, contactStride } = layout;
  const { disks, contacts, piston } = simulation;
  const audioEvents = simulation.takeAudioEvents?.();
  values[0] = disks.length;
  values[1] = includeContacts ? contacts.size : 0;
  values[2] = piston.getPosition()[pistonAxis];
  values[3] = piston.getLinearVelocity()[pistonAxis];
  values[4] = Number(running);
  values[5] = tick;
  values[6] = debt;
  values[7] = Number(simulation.floorClosed);
  values[8] = audioEvents?.slipEnergy ?? 0;
  const impacts = audioEvents?.impacts;
  for (let s = 0; s < 3; s++) {
    const base = 9 + s * 4;
    const item = impacts?.[s];
    values[base] = item ? item.strength : 0;
    values[base + 1] = item ? item.x : 0;
    values[base + 2] = item ? item.radius : .5;
    values[base + 3] = item ? item.wall : 0;
  }
  values[21] = simulation.plateLoad ?? 0;
  values[22] = simulation.fed ?? 0;
  values[23] = simulation.drained ?? 0;
  values[24] = simulation.drainOpening ?? 0;
  values[25] = simulation.stackGate?.[0] ?? 0;
  values[26] = simulation.stackGate?.[1] ?? 0;
  values[27] = simulation.stackGate2?.[0] ?? 0;
  values[28] = simulation.stackGate2?.[1] ?? 0;
  values[29] = simulation.puzzleTargetId ?? -1;
  if (simulation.writeDisks) {
    simulation.writeDisks(values, headerSize, diskStride);
  } else {
    let offset = headerSize;
    for (const disk of disks) {
      const position = disk.body.getPosition(), velocity = disk.body.getLinearVelocity();
      values[offset] = disk.id;
      values[offset+1] = position.x;
      values[offset+2] = position.y;
      values[offset+3] = velocity.x;
      values[offset+4] = velocity.y;
      values[offset+5] = disk.radius;
      values[offset+6] = disk.angle;
      offset += diskStride;
    }
  }
  loads.set(simulation.diskLoads.subarray(0, disks.length * simulation.maxLoads * 4));
  counts.set(simulation.loadCounts.subarray(0, disks.length));
  const { i,j,x,y,compression } = contacts.columns;
  offset = contactStart;
  for (let k = 0; k < values[1]; k++) {
    values[offset] = i[k];
    values[offset+1] = j[k];
    values[offset+2] = x[k];
    values[offset+3] = y[k];
    values[offset+4] = compression[k];
    offset += contactStride;
  }
  lastOutput = performance.now();
  needsSnapshot = false;
  const restored = restoredAck;
  restoredAck = false;
  postMessage({ generation, buffer, restored }, [buffer]);
}

function moveTarget(now) {
  const time = performance.timeOrigin + now - (debt - dt) * 1000 / speed;
  const targetTime = Math.min(time, pendingReleaseTime ?? Infinity);
  while (pointerTargets.length > 1 && pointerTargets[1].time <= targetTime) pointerTargets.shift();
  const first = pointerTargets[0], second = pointerTargets[1];
  if (first && first.time <= targetTime) {
    const fraction = second ? Math.max(0, Math.min(1, (targetTime - first.time) / Math.max(1, second.time - first.time))) : 0;
    simulation.dragTo({
      x: first.x + (second ? fraction * (second.x - first.x) : 0),
      y: first.y + (second ? fraction * (second.y - first.y) : 0)
    });
  }
  return pendingReleaseTime !== null && time >= pendingReleaseTime;
}

function schedulePump(delay) {
  if (timer !== null || yieldQueued || paused) return;
  if (delay <= 0) {
    yieldQueued = true;
    yieldChannel.port2.postMessage(null);
  } else {
    timer = setTimeout(() => {
      timer = null;
      pump();
    }, Math.min(5, delay));
  }
}

function pump() {
  if (!simulation || paused || !running) return;
  const now = performance.now();
  debt = Math.min(6 * dt, debt + (now - last) * speed / 1000);
  last = now;
  const budget = now + (dt > .012 ? 20 : 12);
  const due = Math.floor(debt / dt);
  let stepped = 0;
  while (stepped < due) {
    const release = moveTarget(now);
    const sample = stepped + 1 === due || performance.now() + 2 >= budget;
    simulation.step(0, sample);
    if (release) {
      simulation.releaseGrip();
      pointerTargets.length = 0;
      pendingReleaseTime = null;
    }
    stepped++;
    tick++;
    debt -= dt;
    if (sample || performance.now() >= budget) break;
  }
  if (stepped) {
    needsSnapshot = true;
    const moving = simulation.isMoving ? simulation.isMoving()
      : (simulation.push || Math.abs(simulation.piston.getLinearVelocity()[pistonAxis]) > .015 ||
        simulation.disks.some(disk => disk.body.getLinearVelocity().lengthSquared() > .000225 ||
          Math.abs(disk.body.getAngularVelocity()) * disk.radius > .015 || !simulation.hasContact(disk.index)));
    quietTicks = moving ? 0 : quietTicks + stepped;
    if (quietTicks >= quietLimit) {
      running = false;
      debt = 0;
    }
  }
  if (needsSnapshot && (!running || now - lastOutput >= 1000 / 65)) snapshot();
  if (running) schedulePump((dt - debt) * 1000 / speed);
}

function wake() {
  quietTicks = 0;
  if (!running) {
    running = true;
    last = performance.now();
  }
  needsSnapshot = true;
  schedulePump(0);
}

self.onmessage = ({ data }) => {
  if (data.type === 'selfgravity') {
    simulation?.setSelfGravity?.(data.strength || 0);
    running = true;
    wake();
    snapshot();
    return;
  }
  if (data.type === 'gravity') {
    simulation?.setGravity?.(data.center, data.strength);
    running = true;
    wake();
    snapshot();
    return;
  }
  if (data.type === 'initialize') {
    generation = data.generation;
    timer = null;
    layout = forcePhysicsSnapshot.forCapacity(data.options?.capacity || forcePhysicsSnapshot.capacity);
    pistonAxis = data.options?.topPusher && !data.options.waterfall ? 'y' : 'x';
    simulation = forceCircleExperiment.createCircleExperiment(data.options);
    dt = simulation.timeStep || data.options?.timeStep || forceModel.timeStep;
    quietLimit = Math.max(8, Math.round(.25 / dt));
    // A rig scene is never "quiet": a point mass keeps pulling and a torus keeps the
    // ring circulating, so idling would freeze the experiment the moment it settles.
    if (data.options?.wrapX || data.options?.gravityStrength) quietLimit = Infinity;
    speed = data.speed;
    includeContacts = Boolean(data.options.pathsEnabled);
    simulation.setPaths(includeContacts);
    available.push(...data.buffers);
    running = false;
    wake();
    snapshot();
    return;
  }
  if (!simulation || data.generation !== generation) return;
  if (data.type === 'recycle') {
    available.push(data.buffer);
    if (!running && needsSnapshot) snapshot();
    return;
  }
  if (data.type === 'pause') {
    paused = data.value;
    if (paused) {
      clearTimeout(timer);
      timer = null;
    } else if (running) {
      last = performance.now();
      schedulePump(0);
    }
    return;
  }
  if (data.type === 'paths') {
    includeContacts = Boolean(data.enabled);
    simulation.setPaths(includeContacts);
    needsSnapshot = true;
    snapshot();
    return;
  }
  if (data.type === 'rate') { speed = data.value; return; }
  const disk = data.id === undefined ? null : simulation.disks.find(d => d.id === data.id);
  switch (data.type) {
    case 'bounds': simulation.setTrayBounds(data.top); break;
    case 'pressure': simulation.setPressure(data.value); break;
    case 'plateTarget': simulation.setPlateTarget(data.target); break;
    case 'lockVise': simulation.lockVise(); break;
    case 'friction': simulation.setFriction(data.value); break;
    case 'floor': simulation.releaseFloor(data.gateLeft, data.gateRight); break;
    case 'drop':
      if (!simulation.drop(data.x, data.y)) postMessage({ generation, full: true });
      break;
    case 'placeOnStack': {
      const accepted = Boolean(simulation.placeOnStack(data.x, data.y, data.radius, data.density));
      postMessage({ generation, placementAccepted: accepted });
      if (!accepted) return;
      break;
    }
    case 'placeFree': {
      const accepted = Boolean(simulation.placeFree(data.x, data.y, data.radius, data.density, data.grace || 0, data.mode || 'axis'));
      postMessage({ generation, placementAccepted: accepted });
      if (!accepted) return;
      break;
    }
    case 'pushStackUndo':
      simulation.pushStackUndo?.();
      return;
    case 'popStackUndo':
      simulation.popStackUndo?.();
      return;
    case 'undoStack':
      pointerTargets.length = 0;
      pendingReleaseTime = null;
      simulation.undoStack?.();
      restoredAck = true;
      needsSnapshot = true;
      debt = 0;
      if (!simulation.isMoving?.()) {
        running = false;
        quietTicks = quietLimit;
        snapshot();
        return;
      }
      break;
    case 'restoreStack':
      simulation.restoreStack(data.disks);
      restoredAck = true;
      break;
    case 'removeMany': {
      const ids = new Set(data.ids);
      simulation.removeMany(simulation.disks.filter(disk => ids.has(disk.id)));
      break;
    }
    case 'grab':
      if (disk) {
        pointerTargets.length = 0;
        pendingReleaseTime = null;
        simulation.grab(disk, data.point);
      }
      break;
    case 'drag':
      pointerTargets.push(...data.targets.slice(-32));
      if (pointerTargets.length > 32) pointerTargets.splice(0, pointerTargets.length - 32);
      break;
    case 'release':
      pendingReleaseTime = data.time ?? (performance.timeOrigin + performance.now());
      break;
    default: return;
  }
  wake();
};
