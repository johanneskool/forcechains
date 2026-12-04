/* Composition layer shared by the solver and simulator views. */
(function (root) {
  function createCircleExperiment({ trayTop, bulkRight, target = 800, bidisperse = true, capacity: requestedCapacity }) {
    const { chamber, pistonHalfWidth, maxDiscs } = root.forceModel;
    const capacity = Math.ceil(Math.max(maxDiscs, requestedCapacity || target + 40) / 16) * 16;
    const maxLoads = 16;
    const usable = bulkRight - chamber.left - .46;
    const fillHeight = (chamber.floor - trayTop) * (bidisperse ? .58 : .5);
    const columns = Math.max(2, Math.round(Math.sqrt(target * usable / fillHeight * Math.sqrt(3) / 2)));
    const rows = Math.ceil(target / columns);
    const radius = Math.min(usable / (2.01 * columns + 1), fillHeight / (Math.sqrt(3) * rows + 1));
    const solver = root.forceCircleSolver.createCircleSolver({
      capacity, left: chamber.left, right: bulkRight, top: trayTop, floor: chamber.floor, radius
    });
    const disks = [], byId = new Array(capacity);
    const diskLoads = new Float32Array(capacity * maxLoads * 4);
    const loadCounts = new Uint8Array(capacity);
    const i = new Int32Array(capacity * 4), j = new Int32Array(i.length);
    const x = new Float64Array(i.length), y = new Float64Array(i.length);
    const compression = new Float64Array(i.length), flags = new Uint8Array(i.length);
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
      const disk = {
        id: nextId++, index, slot: disks.length, radius: actualRadius, body,
        stressScale: -2 / (Math.PI * actualRadius), get angle() { return solver.angle[index]; }
      };
      disks.push(disk);
      byId[index] = disk;
      return disk;
    }

    for (let n = 0; n < target; n++) {
      const row = Math.floor(n / columns), column = n % columns;
      add(chamber.left + radius * (1.03 + 1.97*column + .985*(row%2)),
        chamber.floor - radius * (.985 + 1.707*row));
    }
    for (let n = 0; n < 75; n++) solver.step();
    solver.takeAudioEvents();

    function pack(disk, px, py, fx, fy) {
      if (!disk) return;
      const scale = disk.stressScale;
      const slot = disk.slot, count = loadCounts[slot];
      const start = slot * maxLoads * 4;
      let offset = start + count * 4;
      if (count === maxLoads) {
        let weakest = (fx*fx + fy*fy) * scale * scale;
        for (let k = start; k < start + maxLoads * 4; k += 4) {
          const oldX = diskLoads[k+2], oldY = diskLoads[k+3], strength = oldX*oldX + oldY*oldY;
          if (strength < weakest) { weakest = strength; offset = k; }
        }
        if (offset >= start + maxLoads * 4) return;
      }
      const dx = px - solver.x[disk.index], dy = py - solver.y[disk.index];
      const length = Math.sqrt(dx*dx + dy*dy);
      if (length < .0001) return;
      diskLoads[offset] = dx / length;
      diskLoads[offset+1] = dy / length;
      diskLoads[offset+2] = fx * scale;
      diskLoads[offset+3] = fy * scale;
      if (count < maxLoads) loadCounts[slot]++;
    }

    function record(a, b, px, py, fx, fy, force) {
      const first = byId[a], second = b >= 0 ? byId[b] : null;
      if (pathsEnabled && contactCount < i.length) {
        const k = contactCount++;
        i[k] = first.id; j[k] = second?.id ?? b;
        x[k] = px; y[k] = py; compression[k] = force; flags[k] = 1;
      }
      if (fx*fx + fy*fy >= .04) {
        pack(first, px, py, -fx, -fy);
        pack(second, px, py, fx, fy);
      }
    }

    function refreshLoads() {
      contactCount = 0;
      loadCounts.fill(0);
      solver.forEachContact(record);
    }

    function detach(disk) {
      if (push?.disk === disk) push = null;
      byId[disk.index] = null;
      const last = disks.pop();
      if (last !== disk) {
        disks[disk.slot] = last;
        last.slot = disk.slot;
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
    const piston = {
      getPosition() { platePosition.x = solver.plate + pistonHalfWidth; return platePosition; },
      getLinearVelocity() { plateVelocity.x = solver.plateVelocity; return plateVelocity; }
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
      setPlateTarget: solver.setPlateTarget,
      lockVise: solver.lockVise,
      setFriction: solver.setFriction,
      releaseFloor() { floorClosed = false; solver.releaseFloor(); },
      drop(preferred = (chamber.left + solver.plate) / 2) {
        const py = trayTop + radius * 1.2;
        for (let attempt = 0; attempt < 20; attempt++) {
          const delta = Math.ceil(attempt / 2) * radius * 2.1 * (attempt % 2 ? -1 : 1);
          const px = Math.max(chamber.left + radius, Math.min(solver.plate - radius, preferred + delta));
          if (disks.every(d => (solver.x[d.index]-px)**2 + (solver.y[d.index]-py)**2 > (radius*2.08)**2)) return add(px,py);
        }
        return null;
      },
      remove(disk) { solver.remove(disk.index); detach(disk); refreshLoads(); },
      grab(disk, point) { solver.grab(disk.index, point.x, point.y); push = { disk }; },
      dragTo(point) { solver.dragTo(point.x, point.y); },
      releaseGrip() { solver.releaseGrip(); push = null; },
      takeAudioEvents: solver.takeAudioEvents,
      get plateLoad() { return solver.plateLoad; },
      get push() { return push; }, get floorClosed() { return floorClosed; }
    };
  }
  root.forceCircleExperiment = { createCircleExperiment };
})(globalThis);
