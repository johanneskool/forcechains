/* global forcePhysicsSnapshot, forceModel */
let physicsGeneration = 0;
const physicsBuildQuery = document.currentScript?.src
  ? new URL(document.currentScript.src).search : '';

function createThreadedCircleExperiment(options, updated, failed) {
  // Pooled provider for the shared placement predicate (see placement-rules.js).
  const clientPool = [];
  const clientProvider = { count: 0, x(i) { return clientPool[i].x; }, y(i) { return clientPool[i].y; }, r(i) { return clientPool[i].r; } };
  const worker = new Worker('physics-worker.js' + physicsBuildQuery);
  const layout = forcePhysicsSnapshot.forCapacity(options.capacity || forcePhysicsSnapshot.capacity);
  const generation = ++physicsGeneration;
  const disks = [], byId = new Map();
  let frameStamp = 0, stackGate = null, stackGate2 = null, puzzleTargetId = -1;
  const i = new Int32Array(layout.maxContacts), j = new Int32Array(layout.maxContacts);
  const x = new Float64Array(layout.maxContacts), y = new Float64Array(layout.maxContacts);
  const compression = new Float64Array(layout.maxContacts);
  const flags = new Uint8Array(layout.maxContacts).fill(1);
  let snapshot, previousBuffer, contacts = 0, push = null, floorClosed = true, running = true;
  let tick = 0, debt = 0;
  const impactPool = [
    { strength: 0, x: 0, radius: .5, wall: 0 },
    { strength: 0, x: 0, radius: .5, wall: 0 },
    { strength: 0, x: 0, radius: .5, wall: 0 }
  ];
  const audioEvents = { slipEnergy: 0, impacts: [] };
  const audioOut = { slipEnergy: 0, impacts: [] };
  const pistonAxis = options.topPusher && !options.waterfall ? 'y' : 'x';
  let platePosition = pistonAxis === 'y' ? options.trayTop + .46 - forceModel.pistonHalfWidth
    : options.bulkRight - forceModel.pistonHalfWidth;
  let plateVelocity = 0, plateLoad = 0, fed = 0, drained = 0, drainOpening = 0;
  const platePoint = { x: 0, y: 0 }, plateMotion = { x: 0, y: 0 };
  const blankLoads = new Float32Array(layout.capacity * layout.maxLoads * 4);
  const blankCounts = new Uint8Array(layout.capacity);
  const send = (type, payload) => worker.postMessage({ type, generation, ...payload });

  worker.onmessage = ({ data }) => {
    if (data.generation !== generation) return;
    if (data.full) { updated({ full: true }); return; }
    if ('placementAccepted' in data) { updated(data); return; }
    snapshot = layout.view(data.buffer);
    const { values } = snapshot;
    const count = values[0];
    contacts = values[1];
    platePosition = values[2]; plateVelocity = values[3]; running = Boolean(values[4]);
    tick = values[5]; debt = values[6]; floorClosed = Boolean(values[7]);
    audioEvents.slipEnergy = values[8];
    audioEvents.impacts.length = 0;
    for (let s = 0; s < 3; s++) {
      const base = 9 + s * 4;
      if (values[base] > 0) {
        const slot = impactPool[audioEvents.impacts.length];
        slot.strength = values[base]; slot.x = values[base + 1]; slot.radius = values[base + 2]; slot.wall = values[base + 3];
        audioEvents.impacts.push(slot);
      }
    }
    plateLoad = values[21];
    fed = values[22]; drained = values[23]; drainOpening = values[24];
    if (options.stackGame && !stackGate) {
      stackGate = [values[25], values[26]];
      if (values[28] > values[27]) stackGate2 = [values[27], values[28]];
      puzzleTargetId = values[29];
    }
    frameStamp++;
    const prevLen = disks.length;
    if (prevLen > count) disks.length = count;
    let offset = layout.headerSize;
    for (let slot = 0; slot < count; slot++) {
      const id = values[offset];
      let disk = slot < prevLen && disks[slot].id === id ? disks[slot] : byId.get(id);
      if (!disk) {
        const position = { x: 0, y: 0 };
        const velocity = { x: 0, y: 0, lengthSquared() { return this.x*this.x + this.y*this.y; } };
        disk = { id, position, velocity, body: {
          getPosition: () => position, getLinearVelocity: () => velocity,
          isAwake: () => running, getAngularVelocity: () => 0
        }};
        byId.set(id, disk);
      }
      disk.slot = slot;
      disk.stamp = frameStamp;
      disk.position.x = values[offset+1]; disk.position.y = values[offset+2];
      disk.velocity.x = values[offset+3]; disk.velocity.y = values[offset+4];
      disk.radius = values[offset+5];
      disk.angle = values[offset+6];
      const dFlags = values[offset+7] | 0;
      disk.pinned = Boolean(dFlags & 1);
      disk.heavy = Boolean(dFlags & 2);
      disk.isTarget = Boolean(dFlags & 4);
      disk.soft = Boolean(dFlags & 8);
      disk.density = disk.soft ? .55 : disk.heavy ? 3.8 : 1;
      disks[slot] = disk;
      offset += layout.diskStride;
    }
    // Also sweep when a removal and an addition land in the same snapshot.
    if (byId.size > count) {
      for (const [id, disk] of byId) if (disk.stamp !== frameStamp) byId.delete(id);
    }
    if (push && !byId.has(push.disk.id)) push = null;
    offset = layout.contactStart;
    for (let k = 0; k < contacts; k++) {
      i[k] = values[offset]; j[k] = values[offset+1];
      x[k] = values[offset+2]; y[k] = values[offset+3];
      compression[k] = values[offset+4];
      offset += layout.contactStride;
    }
    if (previousBuffer) worker.postMessage({ type: 'recycle', generation, buffer: previousBuffer }, [previousBuffer]);
    previousBuffer = data.buffer;
    updated(data.restored ? { restored: true } : undefined);
  };
  worker.onerror = () => { worker.terminate(); failed(); };

  const buffers = [new ArrayBuffer(layout.size), new ArrayBuffer(layout.size)];
  worker.postMessage({ type: 'initialize', generation, options, speed: options.speed, buffers }, buffers);
  return {
    threaded: true, realisticDisks: Boolean(options.realisticDisks), wrapX: Boolean(options.wrapX), disks, homeRight: options.bulkRight, maxLoads: layout.maxLoads,
    timeStep: options.timeStep || forceModel.timeStep,
    contacts: { columns: { i,j,x,y,compression,flags }, get size() { return contacts; } },
    piston: {
      getPosition() { platePoint[pistonAxis] = platePosition; return platePoint; },
      getLinearVelocity() { plateMotion[pistonAxis] = plateVelocity; return plateMotion; }
    },
    setTrayBounds(top) { send('bounds', { top }); return false; },
    setPressure(value) { send('pressure', { value }); },
    setPlateTarget(target) { send('plateTarget', { target }); },
    lockVise() { send('lockVise'); },
    setFriction(value) { send('friction', { value }); },
    setRate(value) { send('rate', { value }); },
    setPaused(value) { send('pause', { value }); },
    drop(x, y) {
      if (disks.length >= layout.capacity) return null;
      send('drop', { x, y });
      return true;
    },
    releaseFloor(gateLeft, gateRight) { floorClosed = false; send('floor', { gateLeft, gateRight }); },
    setGravity(center, strength) { send('gravity', { center, strength }); },
    setSelfGravity(strength) { send('selfgravity', { strength }); },
    placeOnStack(x, y, radius, density = 1) { send('placeOnStack', { x, y, radius, density }); },
    placeFree(x, y, radius, density = 1, grace = 0, mode = 'axis') { send('placeFree', { x, y, radius, density, grace, mode }); },
    // Mirrors the engine's search so the ghost can show where the disc will really go.
    resolvePlacement(x, y, radius, grace, mode = 'axis') {
      if (!(grace > 0)) return null;
      const step = Math.max(.03, radius * .06);
      const fits = (px, py) => this.canPlaceFree(px, py, radius);
      if (mode === 'axis') {
        for (let d = step; d <= grace + 1e-9; d += step) {
          if (fits(x - d, y)) return { x: x - d, y };
          if (fits(x + d, y)) return { x: x + d, y };
        }
        return null;
      }
      if (mode === 'cradle') {
        const held = (px, py) => {
          let n = 0;
          const r = radius;
          for (const d of (this.disks || [])) {
            if (d.hidden) continue;
            const p = d.body.getPosition();
            if (Math.hypot(p.x - px, p.y - py) <= r + d.radius + .09) n++;
          }
          return n >= 2;
        };
        for (let ring = step; ring <= grace + 1e-9; ring += step) {
          const samples = Math.max(10, Math.round((2 * Math.PI * ring) / step));
          for (let i = 0; i < samples; i++) {
            const a = (i / samples) * Math.PI * 2;
            const px = x + Math.cos(a) * ring;
            const py = y + Math.sin(a) * ring;
            if (fits(px, py) && held(px, py)) return { x: px, y: py };
          }
        }
        return null;
      }
      for (let ring = step; ring <= grace + 1e-9; ring += step) {
        const samples = Math.max(10, Math.round((2 * Math.PI * ring) / step));
        for (let i = 0; i < samples; i++) {
          const a = (i / samples) * Math.PI * 2;
          const px = x + Math.cos(a) * ring;
          const py = y + Math.sin(a) * ring;
          if (fits(px, py)) return { x: px, y: py };
        }
      }
      return null;
    },
    // The predicate is shared with the engine (placement-rules.js), so the ghost cannot
    // promise a spot the worker refuses — which it did when this was a second copy.
    canPlaceFree(x, y, radius) {
      if (!(radius > 0)) return false;
      clientProvider.count = 0;
      for (const d of (this.disks || [])) {
        if (d.hidden) continue;
        const p = d.body.getPosition();
        const slot = clientPool[clientProvider.count] || (clientPool[clientProvider.count] = { x: 0, y: 0, r: 0 });
        slot.x = p.x; slot.y = p.y; slot.r = d.radius;
        clientProvider.count++;
      }
      return forcePlacementRules.canPlaceAt(
        { left: options.left, right: options.bulkRight, top: options.trayTop, floor: options.floor, radius: options.radius || radius },
        clientProvider,
        x, y, radius
      );
    },
    pushStackUndo() { send('pushStackUndo'); },
    popStackUndo() { send('popStackUndo'); },
    undoStack() { send('undoStack'); },
    restoreStack(disks) { send('restoreStack', { disks }); },
    removeMany(discs) { send('removeMany', { ids: discs.map(disk => disk.id) }); },
    grab(disk, point) { push = { disk }; send('grab', { id: disk.id, point }); },
    dragSamples(targets) { send('drag', { targets }); },
    releaseGrip(time) { push = null; send('release', { time }); },
    setPaths(enabled) { send('paths', { enabled }); },
    takeAudioEvents() {
      audioOut.slipEnergy = audioEvents.slipEnergy;
      audioOut.impacts.length = 0;
      for (let s = 0; s < audioEvents.impacts.length; s++) audioOut.impacts.push(audioEvents.impacts[s]);
      audioEvents.slipEnergy = 0;
      audioEvents.impacts.length = 0;
      return audioOut;
    },
    dispose() { worker.terminate(); },
    get diskLoads() { return snapshot?.loads ?? blankLoads; },
    get loadCounts() { return snapshot?.counts ?? blankCounts; },
    get push() { return push; }, get floorClosed() { return floorClosed; },
    get running() { return running; }, get tick() { return tick; }, get debt() { return debt; },
    get plateLoad() { return plateLoad; },
    get fed() { return fed; },
    get drained() { return drained; },
    get drainOpening() { return drainOpening; },
    get stackGate() { return stackGate; },
    get stackGate2() { return stackGate2; },
    get puzzleTargetId() { return puzzleTargetId; }
  };
}
