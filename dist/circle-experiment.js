/* Composition layer shared by the solver and simulator views. */
(function (root) {
  function createCircleExperiment({ trayTop, bulkRight, target = 800, bidisperse = true, capacity: requestedCapacity, timeStep, topPusher = false }) {
    const { chamber, pistonHalfWidth, maxDiscs } = root.forceModel;
    const capacity = Math.ceil(Math.max(maxDiscs, requestedCapacity || target + 40) / 16) * 16;
    const maxLoads = 16;
    const usable = bulkRight - chamber.left - .46;
    const fillHeight = (chamber.floor - trayTop) * (bidisperse ? .58 : .5);
    const columns = Math.max(2, Math.round(Math.sqrt(target * usable / fillHeight * Math.sqrt(3) / 2)));
    const rows = Math.ceil(target / columns);
    const radius = Math.min(usable / (2.01 * columns + 1), fillHeight / (Math.sqrt(3) * rows + 1));
    const solver = root.forceCircleSolver.createCircleSolver({
      capacity, left: chamber.left, right: bulkRight, top: trayTop, floor: chamber.floor, radius, topPusher,
      timeStep: timeStep || root.forceModel.timeStep || 1 / 120
    });
    const disks = [], byId = new Array(capacity);
    const slotOf = new Int32Array(capacity).fill(-1);
    const idOf = new Int32Array(capacity);
    const stressScaleOf = new Float32Array(capacity);
    const diskLoads = new Float32Array(capacity * maxLoads * 4);
    const loadCounts = new Uint8Array(capacity);
    const i = new Int32Array(capacity * 4), j = new Int32Array(i.length);
    const x = new Float64Array(i.length), y = new Float64Array(i.length);
    const compression = new Float64Array(i.length), flags = new Uint8Array(i.length);
    const pathBuffers = { idOf, i, j, x, y, compression, flags };
    let nextId = 0, contactCount = 0, push = null, floorClosed = true, pathsEnabled = true;

    function add(px, py) {
      const variation = (Math.imul(nextId + 1, 0x9e3779b1) >>> 0) / 4294967296;
      const mix = (Math.imul(nextId + 17, 0x85ebca6b) >>> 0) / 4294967296;
      // Bimodal bidisperse mix (~58% small 0.74-0.79r, ~42% large 0.96-1.00r) suppresses hexagonal crystallization.
      const actualRadius = bidisperse
        ? radius * (mix < .58 ? .74 + .05 * variation : .96 + .04 * variation)
        : radius * (.96 + .04 * variation);
      const index = solver.add(px, py, actualRadius);
      if (index < 0) return null;
      const pos = { x: px, y: py };
      const velocity = { x: 0, y: 0, lengthSquared() { return this.x*this.x + this.y*this.y; } };
      const body = {
        getPosition() { pos.x = solver.x[index]; pos.y = solver.y[index]; return pos; },
        getLinearVelocity() { velocity.x = solver.vx[index]; velocity.y = solver.vy[index]; return velocity; },
        getAngularVelocity() { return solver.spin[index]; },
        isAwake() { return Boolean(solver.awake[index]); }
      };
      const id = nextId++;
      const slot = disks.length;
      const stressScale = -2 / (Math.PI * actualRadius);
      const disk = {
        id, index, slot, radius: actualRadius, body,
        stressScale, get angle() { return solver.angle[index]; }
      };
      disks.push(disk);
      byId[index] = disk;
      slotOf[index] = slot;
      idOf[index] = id;
      stressScaleOf[index] = stressScale;
      return disk;
    }

    for (let n = 0; n < target; n++) {
      const row = Math.floor(n / columns), column = n % columns;
      add(chamber.left + radius * (1.03 + 1.97*column + .985*(row%2)),
        chamber.floor - radius * (.985 + 1.707*row));
    }
    const warmupSteps = Math.max(20, Math.round(75 * (1 / 120) / solver.timeStep));
    for (let n = 0; n < warmupSteps; n++) solver.step();
    solver.takeAudioEvents();

    function refreshLoads() {
      loadCounts.fill(0);
      contactCount = solver.packLoads(slotOf, stressScaleOf, diskLoads, loadCounts, maxLoads, pathsEnabled ? pathBuffers : null);
    }

    function detach(disk) {
      if (push?.disk === disk) push = null;
      byId[disk.index] = null;
      slotOf[disk.index] = -1;
      const last = disks.pop();
      if (last !== disk) {
        disks[disk.slot] = last;
        last.slot = disk.slot;
        slotOf[last.index] = last.slot;
      }
    }

    function step(_verticalAcceleration = 0, sample = true) {
      solver.step();
      const changed = solver.count !== disks.length;
      if (changed) {
        for (let k = disks.length - 1; k >= 0; k--) if (!solver.present[disks[k].index]) detach(disks[k]);
      }
      if (sample || changed) refreshLoads();
    }

    const platePosition = { x: 0, y: 0 }, plateVelocity = { x: 0, y: 0 };
    const pistonAxis = topPusher ? 'y' : 'x';
    const outward = topPusher ? -1 : 1;
    const piston = {
      getPosition() { platePosition[pistonAxis] = outward * (solver.plate + pistonHalfWidth); return platePosition; },
      getLinearVelocity() { plateVelocity[pistonAxis] = outward * solver.plateVelocity; return plateVelocity; }
    };
    refreshLoads();
    return {
      disks, diskLoads, loadCounts, maxLoads, homeRight: bulkRight, piston, step,
      contacts: { columns: { i,j,x,y,compression,flags }, get size() { return contactCount; } },
      setTrayBounds(top) { trayTop = top; solver.setTop(top); return false; },
      hasContact(index) { return Boolean(solver.hasContact[index]); },
      setPaths(enabled) {
        pathsEnabled = Boolean(enabled);
        refreshLoads();
      },
      setPressure: solver.setPressure,
      setPlateTarget(face) { solver.setPlateTarget(outward * face); },
      lockVise: solver.lockVise,
      setFriction: solver.setFriction,
      releaseFloor(gateLeft, gateRight) { floorClosed = false; solver.releaseFloor(gateLeft, gateRight); },
      drop(preferred) {
        const right = topPusher ? bulkRight : solver.plate;
        preferred ??= (chamber.left + right) / 2;
        const py = (topPusher ? -solver.plate : trayTop) + radius * 1.2;
        if (py + radius >= chamber.floor) return null;
        for (let attempt = 0; attempt < 20; attempt++) {
          const delta = Math.ceil(attempt / 2) * radius * 2.1 * (attempt % 2 ? -1 : 1);
          const px = Math.max(chamber.left + radius, Math.min(right - radius, preferred + delta));
          if (disks.every(d => (solver.x[d.index]-px)**2 + (solver.y[d.index]-py)**2 > (radius*2.08)**2)) return add(px,py);
        }
        return null;
      },
      remove(disk) { solver.remove(disk.index); detach(disk); refreshLoads(); },
      grab(disk, point) { solver.grab(disk.index, point.x, point.y); push = { disk }; },
      dragTo(point) { solver.dragTo(point.x, point.y); },
      releaseGrip() { solver.releaseGrip(); push = null; },
      takeAudioEvents: solver.takeAudioEvents,
      writeDisks(values, startOffset, stride) {
        const sx = solver.x, sy = solver.y, svx = solver.vx, svy = solver.vy, sang = solver.angle;
        let offset = startOffset;
        for (let k = 0, n = disks.length; k < n; k++) {
          const d = disks[k], idx = d.index;
          values[offset] = d.id;
          values[offset + 1] = sx[idx];
          values[offset + 2] = sy[idx];
          values[offset + 3] = svx[idx];
          values[offset + 4] = svy[idx];
          values[offset + 5] = d.radius;
          values[offset + 6] = sang[idx];
          offset += stride;
        }
      },
      isMoving() {
        if (push) return true;
        if (solver.resting) return false;
        if (Math.abs(solver.plateVelocity) > .015) return true;
        const svx = solver.vx, svy = solver.vy, ssp = solver.spin, shc = solver.hasContact;
        for (let k = 0, n = disks.length; k < n; k++) {
          const d = disks[k], idx = d.index;
          const vx = svx[idx], vy = svy[idx];
          if (vx * vx + vy * vy > .000225 || Math.abs(ssp[idx]) * d.radius > .015 || !shc[idx]) return true;
        }
        return false;
      },
      get plateLoad() { return solver.plateLoad; },
      get timeStep() { return solver.timeStep; },
      get push() { return push; }, get floorClosed() { return floorClosed; }
    };
  }
  root.forceCircleExperiment = { createCircleExperiment };
})(globalThis);
