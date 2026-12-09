/* Composition layer shared by the solver and simulator views. */
(function (root) {
  // The placement predicate is shared with the threaded client. In the browser it is a
  // global loaded before this file; under node the tests require() both, so resolve it
  // either way rather than assuming the script order.
  const placementRules = root.forcePlacementRules
    || (typeof require === 'function' ? (() => { try { return require('./placement-rules.js'); } catch { return null; } })() : null);
  const topArchCache = new Map();
  function prepareTopArch(trayTop, bulkRight, target, capacity) {
    const cacheKey = `${trayTop}|${bulkRight}|${target}`;
    const cached = topArchCache.get(cacheKey);
    if (cached) return cached;
    const { chamber, stackLayout, topArchLayout, centeredOpening } = root.forceModel;
    const { left, floor } = chamber;
    const bridge = createCircleExperiment({
      trayTop: stackLayout.top, bulkRight: stackLayout.right, target: stackLayout.target, stackGame: true
    }).disks;
    const radius = Math.max(...bridge.map(disk => disk.radius));
    const smallRadius = topArchLayout.smallRadius;
    const sandbox = root.forceCircleSolver.createCircleSolver({
      left, right: bulkRight, top: trayTop, floor, radius, contactRadius: smallRadius, topPusher: true, capacity
    });
    const radii = [];
    for (const disk of bridge) {
      const { x, y } = disk.body.getPosition();
      radii[sandbox.add(x, y, disk.radius)] = disk.radius;
    }
    const settle = ticks => {
      for (let tick = 0; tick < ticks; tick++) sandbox.step();
    };
    sandbox.releaseFloor(...centeredOpening(bulkRight, topArchLayout.opening));
    settle(200);
    // Lay the small discs down in well-spaced mini-batches so the bridge takes the load gently without slow 1-by-1 init.
    const inset = smallRadius + .04;
    const span = bulkRight - left - 2 * inset;
    const toAdd = target - bridge.length;
    for (let n = 0; n < toAdd; n++) {
      const x = left + inset + span * ((n * .618033988749895 + .07) % 1);
      let y = floor - smallRadius;
      for (let id = 0; id < sandbox.size; id++) {
        if (!sandbox.present[id]) continue;
        const distance = radii[id] + smallRadius + .01;
        const dx = x - sandbox.x[id];
        if (Math.abs(dx) < distance) y = Math.min(y, sandbox.y[id] - Math.sqrt(distance * distance - dx * dx));
      }
      radii[sandbox.add(x, y, smallRadius)] = smallRadius;
      if ((n & 3) === 3 || n + 1 === toAdd) settle(6);
    }
    settle(260);
    const packing = [];
    for (let id = 0; id < sandbox.size; id++) {
      if (sandbox.present[id]) packing.push({ x: sandbox.x[id], y: sandbox.y[id], radius: radii[id] });
    }
    const result = { packing, radius };
    topArchCache.set(cacheKey, result);
    return result;
  }

  function createCircleExperiment({ trayTop, bulkRight, target = 800, bidisperse = true, capacity: requestedCapacity, timeStep, topPusher = false, waterfall = false, stackGame = false, topArch = false, puzzleId = null, realisticDisks = false, guidedPlacement = true, wrapX = false, gravityCenter = null, gravityStrength = 0, selfGravity = 0, selfDamping, floorGrip, radiusScale = 1, scatter = false, uniformGravity, cloudSpin = 0 }) {
    const { chamber, pistonHalfWidth, maxDiscs, stackLayout, topArchLayout, centeredOpening } = root.forceModel;
    const rawPuzzle = stackGame && puzzleId && root.forcePuzzles ? root.forcePuzzles.getLevel(puzzleId) : null;
    const puzzle = rawPuzzle && rawPuzzle.engine !== 'continuum' ? rawPuzzle : null;
    if (puzzle) {
      trayTop = puzzle.layout.top;
      bulkRight = puzzle.layout.right;
    }
    const useTopPusher = topPusher && !waterfall && !stackGame;
    if (stackGame) bidisperse = false;
    const capacity = Math.ceil(Math.max(maxDiscs, requestedCapacity || target + 40) / 16) * 16;
    const maxLoads = 16;
    const usable = bulkRight - chamber.left - .46;
    const fillHeight = (chamber.floor - trayTop) * (bidisperse ? .58 : .5);
    const columns = Math.max(2, Math.round(Math.sqrt(target * usable / fillHeight * Math.sqrt(3) / 2)));
    const rows = Math.ceil(target / columns);
    const archSeed = topArch ? prepareTopArch(trayTop, bulkRight, target, capacity) : null;
    const baseRadius = puzzle?.layout.radius ?? archSeed?.radius ?? Math.min(usable / (2.01 * columns + 1), fillHeight / (Math.sqrt(3) * rows + 1));
    // The rig scenes shrink the discs so a few hundred of them have room to move and can
    // be seen as individual bodies instead of filling the chamber wall to wall.
    const radius = baseRadius * radiusScale;
    const solver = root.forceCircleSolver.createCircleSolver({
      capacity, realisticDisks, deferCompliance: stackGame, left: chamber.left, right: bulkRight, top: trayTop, floor: chamber.floor, radius, topPusher: useTopPusher,
      fixedSide: puzzle ? puzzle.layout.fixedSide !== false : stackGame,
      contactRadius: puzzle?.layout.contactRadius ?? (topArch ? topArchLayout.smallRadius : radius),
      timeStep: timeStep || root.forceModel.timeStep || 1 / 120,
      // Experiment rig options (sandbox only): a toroidal chamber and a point mass.
      wrapX: Boolean(wrapX),
      selfGravity: selfGravity || 0,
      selfDamping: selfDamping,
      gravityCenter: gravityCenter || null,
      gravityStrength: gravityStrength || 0,
      // The chamber floor is rubber, not glass: discs used to skate for seconds on a
      // nudge. Measured on a single disc shoved at 1/3/6 units per second: with the grip
      // off it slides 0.52 units and keeps creeping for 11.7 s; at 0.8 it stops inside
      // 0.36/0.52/0.61 s having travelled 0.09/0.30/0.65.
      // Only the stacking chamber gets the rubber floor: the tray scenes depend on discs
      // sliding into arches and lose their structures when the floor bites.
      floorGrip: floorGrip === undefined ? (stackGame ? .35 : 0) : floorGrip,
      // A scene waiting for its point mass must not fall in the meantime.
      gravity: uniformGravity === undefined ? 9 : uniformGravity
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
    let stackGate = null, stackGate2 = null, puzzleTargetId = -1;
    const stackUndoSnapshots = [];

    // Available grains form a closed inventory. A drained grain re-enters with its original radius.
    const reservoir = waterfall ? new Float64Array(target) : null;
    let reservoirHead = 0, available = waterfall ? target : 0;
    let fed = 0, drained = 0, feedCredit = 0, flowTime = 0, lastDrain = 0;
    let drainOpening = 0, flushUntil = 0;
    const center = (chamber.left + bulkRight - .46) / 2;
    const span = bulkRight - .46 - chamber.left;

    function grainRadius(serial) {
      const variation = (Math.imul(serial + 1, 0x9e3779b1) >>> 0) / 4294967296;
      const mix = (Math.imul(serial + 17, 0x85ebca6b) >>> 0) / 4294967296;
      // Bimodal bidisperse mix (~58% small 0.74-0.79r, ~42% large 0.96-1.00r) suppresses hexagonal crystallization.
      return bidisperse
        ? radius * (mix < .58 ? .74 + .05 * variation : .96 + .04 * variation)
        : radius * (.96 + .04 * variation);
    }

    function add(px, py, actualRadius = grainRadius(nextId), density = 1, pinned = false) {
      const index = solver.add(px, py, actualRadius, density, pinned);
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
      // The dark-field waterfall uses higher optical gain to reveal brief impacts.
      const stressScale = (waterfall ? -5 : -2) / (Math.PI * actualRadius);
      const disk = {
        id, index, slot, radius: actualRadius, density, pinned, heavy: density > 1.5, soft: density < 0.7, isTarget: false, body,
        stressScale, get angle() { return solver.angle[index]; }
      };
      disks.push(disk);
      byId[index] = disk;
      slotOf[index] = slot;
      idOf[index] = id;
      stressScaleOf[index] = stressScale;
      return disk;
    }

    function setDrain(opening) {
      drainOpening = opening;
      floorClosed = false;
      if (opening === 1) solver.releaseFloor();
      else solver.releaseFloor(center - span * opening / 2, center + span * opening / 2);
    }

    if (puzzle && puzzle.engine !== 'continuum' && typeof puzzle.setup === 'function') {
      solver.setPressure(0);
    } else if (archSeed) {
      let top = chamber.floor;
      for (const disk of archSeed.packing) {
        add(disk.x, disk.y, disk.radius);
        top = Math.min(top, disk.y - disk.radius);
      }
      solver.setPlateTarget(-top - .08);
    } else if (scatter) {
      // A scene that should show a collapse: start with the discs spread evenly over the
      // whole chamber instead of packed in the bottom, so the field has somewhere to pull.
      solver.setPressure(0);
      const spanX = bulkRight - chamber.left - 2 * radius;
      const spanY = chamber.floor - trayTop - 2 * radius;
      const across = Math.max(2, Math.round(Math.sqrt(target * spanX / Math.max(.1, spanY))));
      const down = Math.ceil(target / across);
      const dx = across > 1 ? spanX / (across - 1) : 0;
      const dy = down > 1 ? spanY / (down - 1) : 0;
      const midX = (chamber.left + bulkRight) / 2, midY = (trayTop + chamber.floor) / 2;
      // Nothing makes the middle special: the cloud starts off-centre by a random amount,
      // so the mass decides where the cluster forms.
      const shiftX = (Math.random() - .5) * spanX * .34;
      const shiftY = (Math.random() - .5) * spanY * .30;
      for (let n = 0; n < target; n++) {
        const px = chamber.left + radius + (n % across) * dx + shiftX;
        const py = trayTop + radius + Math.floor(n / across) * dy + shiftY;
        const disk = add(px, py);
        if (disk && cloudSpin) {
          // A little rotation: a cloud with angular momentum spirals in instead of
          // collapsing straight to a point, which is what makes it look alive.
          solver.vx[disk.index] = -(py - midY) * cloudSpin;
          solver.vy[disk.index] = (px - midX) * cloudSpin;
        }
      }
      solver.takeAudioEvents();
    } else if (waterfall) {
      solver.setPressure(0);
      setDrain(.74);
      for (let n = 0; n < target; n++) reservoir[n] = grainRadius(n);
    } else {
      if (stackGame) solver.setPressure(0);
      for (let n = 0; n < target; n++) {
        const row = Math.floor(n / columns), column = n % columns;
        add(chamber.left + radius * (1.03 + 1.97*column + .985*(row%2)),
          chamber.floor - radius * (.985 + 1.707*row));
      }
      const warmupSteps = Math.max(20, Math.round(75 * (1 / 120) / solver.timeStep));
      for (let n = 0; n < warmupSteps; n++) solver.step();
      solver.takeAudioEvents();
    }

    function feedWaterfall() {
      const fallTime = Math.sqrt(2 * (chamber.floor - trayTop) / 9);
      const rate = target / (fallTime + .95);
      feedCredit = Math.min(8, feedCredit + rate * solver.timeStep);
      let added = 0;
      while (available && feedCredit >= 1) {
        const r = reservoir[reservoirHead];
        const py = trayTop + radius * 1.15;
        let grain = null;
        for (let attempt = 0; attempt < 12; attempt++) {
          const phase = ((fed + attempt + 1) * .618033988749895) % 1;
          const px = center + (phase - .5) * span * .69;
          if (!disks.some(d => solver.y[d.index] < py + 2.1 * radius &&
              (solver.x[d.index] - px) ** 2 + (solver.y[d.index] - py) ** 2 < (d.radius + r + .02 * radius) ** 2)) {
            grain = add(px, py, r);
            if (grain) {
              solver.vx[grain.index] = (center - px) * 1.25 + Math.sin(fed * .17) * .24;
              solver.vy[grain.index] = 2.2;
            }
            break;
          }
        }
        if (!grain) break;
        reservoirHead = (reservoirHead + 1) % reservoir.length;
        available--;
        fed++;
        added++;
        feedCredit--;
      }
      return added;
    }

    // Live-disc snapshot for the shared placement predicate. Pooled, so a frame of ghost
    // calls allocates nothing; O(live discs) per call, which is the same order as the
    // predicate itself.
    const livePool = [];
    const liveProvider = {
      count: 0,
      x(i) { return livePool[i].x; },
      y(i) { return livePool[i].y; },
      r(i) { return livePool[i].r; }
    };
    function refreshLive() {
      let k = 0;
      for (const d of disks) {
        if (d.hidden) continue;
        const slot = livePool[k] || (livePool[k] = { x: 0, y: 0, r: 0 });
        slot.x = solver.x[d.index];
        slot.y = solver.y[d.index];
        slot.r = d.radius;
        k++;
      }
      liveProvider.count = k;
    }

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
        for (let k = disks.length - 1; k >= 0; k--) {
          const disk = disks[k];
          if (solver.present[disk.index]) continue;
          if (waterfall) {
            reservoir[(reservoirHead + available) % reservoir.length] = disk.radius;
            available++;
            drained++;
            lastDrain = flowTime;
          }
          detach(disk);
        }
      }
      let added = 0;
      if (waterfall) {
        flowTime += solver.timeStep;
        // The small ledges can collect grains. Periodically clear them, sooner if the outlet stalls.
        if (drainOpening < 1 && (flowTime >= flushUntil + 8 || flowTime - lastDrain > 3)) {
          setDrain(1);
          flushUntil = flowTime + 1.5;
        } else if (drainOpening === 1 && flowTime >= flushUntil) setDrain(.74);
        added = feedWaterfall();
      }
      if (sample || changed || added) refreshLoads();
    }

    function removeMany(discs) {
      if (waterfall || !discs.length) return;
      for (const disk of discs) {
        if (disk.pinned || disks[disk.slot] !== disk) continue;
        solver.remove(disk.index);
        detach(disk);
      }
      refreshLoads();
    }

    const platePosition = { x: 0, y: 0 }, plateVelocity = { x: 0, y: 0 };
    const pistonAxis = useTopPusher ? 'y' : 'x';
    const outward = useTopPusher ? -1 : 1;
    const piston = {
      getPosition() { platePosition[pistonAxis] = outward * (solver.plate + pistonHalfWidth); return platePosition; },
      getLinearVelocity() { plateVelocity[pistonAxis] = outward * solver.plateVelocity; return plateVelocity; }
    };
    function isMoving() {
      if (waterfall || push) return true;
      if (solver.resting) return false;
      if (Math.abs(solver.plateVelocity) > .015) return true;
      const svx = solver.vx, svy = solver.vy, ssp = solver.spin, shc = solver.hasContact;
      for (let k = 0, n = disks.length; k < n; k++) {
        const d = disks[k];
        if (d.pinned) continue;
        const idx = d.index;
        const vx = svx[idx], vy = svy[idx];
        if (vx * vx + vy * vy > .000225 || Math.abs(ssp[idx]) * d.radius > .015 || !shc[idx]) return true;
      }
      return false;
    }

    function settleQuiet(maxSeconds = 10) {
      let quiet = 0;
      const maxSteps = Math.round(maxSeconds / solver.timeStep);
      for (let n = 0; n < maxSteps; n++) {
        step(0, false);
        quiet = isMoving() ? 0 : quiet + 1;
        if (quiet * solver.timeStep >= .25) break;
      }
    }

    if (puzzle && puzzle.engine !== 'continuum' && typeof puzzle.setup === 'function') {
      const api = {
        add,
        step(ticks) { for (let n = 0; n < ticks; n++) step(0, false); },
        settle(ticks) {
          let quiet = 0;
          for (let n = 0; n < ticks; n++) {
            step(0, false);
            quiet = isMoving() ? 0 : quiet + 1;
            if (quiet >= 30) break;
          }
        },
        setPressure(v) { solver.setPressure(v); },
        lockAtPreload(preload) { solver.setPlateTarget(solver.plate - preload); },
        releaseFloor(gL, gR) {
          floorClosed = false;
          if (gL !== undefined && gR !== undefined) {
            stackGate = [gL, gR];
            stackGate2 = null;
            solver.releaseFloor(gL, gR);
          } else {
            stackGate = [chamber.left, bulkRight];
            stackGate2 = null;
            solver.releaseFloor();
          }
        },
        releaseFloor2(l1, r1, l2, r2) {
          floorClosed = false;
          stackGate = [l1, r1];
          stackGate2 = [l2, r2];
          solver.releaseFloor2(l1, r1, l2, r2);
        },
        placeOnTop(px, r, density = 1) {
          const surface = root.forceModel.stackPlacementY(
            disks, px, trayTop, r, solver.plate, trayTop,
            disk => solver.x[disk.index], disk => solver.y[disk.index]
          );
          if (surface === null) return null;
          return add(px, surface, r, density, false);
        },
        pickRescueTarget() {
          refreshLoads();
          // Choose a mid-arch disc with strong load AND discs above it (so unloading it is genuinely solvable!).
          const loads = new Float64Array(disks.length);
          solver.forEachContact((ci, cj, _x, _y, _fx, _fy, n) => {
            const si = slotOf[ci], sj = cj >= 0 ? slotOf[cj] : -1;
            if (si >= 0) loads[si] += n;
            if (sj >= 0) loads[sj] += n;
          });
          let best = null, bestScore = -1;
          for (let s = 0; s < disks.length; s++) {
            const d = disks[s];
            if (d.pinned) continue;
            const py = solver.y[d.index], px = solver.x[d.index];
            if (py < 4.4 || py > 6.8) continue;
            let above = 0;
            for (let k = 0; k < disks.length; k++) {
              const o = disks[k];
              if (o === d || o.pinned) continue;
              const oy = solver.y[o.index], ox = solver.x[o.index];
              if (oy < py - d.radius * .5 && Math.abs(ox - px) < d.radius * 2.2) above++;
            }
            if (above < 2) continue;
            const score = loads[s] * (1 + .25 * above);
            if (score > bestScore) { bestScore = score; best = d; }
          }
          if (best) {
            best.isTarget = true;
            puzzleTargetId = best.id;
          }
        }
      };
      puzzle.setup(api, { left: chamber.left, floor: chamber.floor, centeredOpening });
      settleQuiet(10);
      if (realisticDisks) {
        solver.enableCompliance();
        settleQuiet(10);
      }
      solver.takeAudioEvents();
    } else if (stackGame) {
      for (let n = 0; n < Math.round(1.25 / solver.timeStep); n++) step(0, false);
      stackGate = centeredOpening(solver.plate, stackLayout.opening);
      floorClosed = false;
      solver.releaseFloor(...stackGate);
      settleQuiet(10);
      solver.takeAudioEvents();
    }
    refreshLoads();
    return {
      // What the solver actually believes about the rig, for the worker echo and tests.
      get rig() { return solver.rig; },
      setGravity(center, strength) { solver.setGravity({ center, strength }); },
      setSelfGravity(strength) { solver.setSelfGravity(strength); },
      realisticDisks, stackGate, stackGate2, get puzzleTargetId() { return puzzleTargetId; }, disks, diskLoads, loadCounts, maxLoads, homeRight: bulkRight, piston, step,
      contacts: { columns: { i,j,x,y,compression,flags }, get size() { return contactCount; } },
      setTrayBounds(top) { trayTop = top; solver.setTop(top); return false; },
      hasContact(index) { return Boolean(solver.hasContact[index]); },
      setPaths(enabled) {
        pathsEnabled = Boolean(enabled);
        refreshLoads();
      },
      setPressure(value) { if (!waterfall) solver.setPressure(value); },
      setPlateTarget(face) { if (!waterfall) solver.setPlateTarget(outward * face); },
      lockVise: solver.lockVise,
      setFriction: solver.setFriction,
      releaseFloor(gateLeft, gateRight) { if (!waterfall) { floorClosed = false; solver.releaseFloor(gateLeft, gateRight); } },
      drop(preferred, preferredY) {
        if (waterfall) return null;
        const right = topPusher ? bulkRight : solver.plate;
        preferred ??= (chamber.left + right) / 2;
        const dropRadius = topArch ? topArchLayout.smallRadius : radius;
        const topY = (topPusher ? -solver.plate : trayTop) + dropRadius * 1.2;
        const maxY = chamber.floor - dropRadius * 1.2;
        if (topY > maxY) return null;
        const tryY = Number.isFinite(preferredY) ? Math.max(topY, Math.min(maxY, preferredY)) : topY;
        const candidateYs = tryY === topY ? [topY] : [tryY, topY];
        for (const py of candidateYs) {
          for (let attempt = 0; attempt < 20; attempt++) {
            const delta = Math.ceil(attempt / 2) * dropRadius * 2.1 * (attempt % 2 ? -1 : 1);
            const px = Math.max(chamber.left + dropRadius, Math.min(right - dropRadius, preferred + delta));
            const hasSpace = disks.every(disk => {
              const clearance = topArch ? disk.radius + dropRadius * 1.08 : radius * 2.08;
              return (solver.x[disk.index] - px) ** 2 + (solver.y[disk.index] - py) ** 2 > clearance ** 2;
            });
            if (hasSpace) return add(px, py, topArch ? dropRadius : undefined);
          }
        }
        return null;
      },
      remove(disk) { removeMany([disk]); },
      removeMany,
      placeOnStack(x, y, r, density = 1) {
        if (!stackGame || !(r > 0) || r > radius + .01) return null;
        const surface = root.forceModel.stackPlacementY(
          disks, x, y, r, solver.plate, trayTop,
          disk => solver.x[disk.index], disk => solver.y[disk.index], guidedPlacement
        );
        if (surface === null) return null;
        const disk = add(x, surface, r, density, false);
        if (disk) refreshLoads();
        return disk;
      },
      // The tolerance is the solver's own: a disc at rest touches its neighbours and the
      // walls exactly, so demanding clearance made a disc impossible to put back where it
      // came from — the bottom-left corner of the Vault was permanently red.
      canPlaceFree(x, y, r) {
        if (!stackGame || !(r > 0) || r > radius + .01) return false;
        // The predicate itself lives in placement-rules.js, shared with the threaded
        // client's mirror, so the two can no longer drift apart (they did: the ghost
        // promised spots the worker refused). The tolerance it applies — a settled disc
        // sits a sliver inside the floor and its neighbours — is in there.
        refreshLive();
        return placementRules.canPlaceAt(
          { left: chamber.left, right: bulkRight, top: trayTop, floor: chamber.floor, radius },
          liveProvider,
          x, y, r
        );
      },
      // Nearest legal spot within `grace` of the hand. A snug gap — a hole exactly one
      // disc wide, the space under an arch — is unreachable by an exact release, so the
      // press is allowed to slide to the closest spot that fits. The search is small and
      // only runs when the exact spot is illegal, so open-space drops are untouched.
      // How many things would hold a disc placed at (x, y): neighbours within a
      // contact gap, plus the walls and floor. Used by the 'cradle' assist, which
      // only helps when the release is aimed into something that will hold it.
      contactCountAt(x, y, r) {
        let n = 0;
        for (const d of disks) {
          if (d.hidden) continue;
          const dx = solver.x[d.index] - x, dy = solver.y[d.index] - y;
          if (dx * dx + dy * dy <= (r + d.radius + .09) ** 2) n++;
        }
        if (x - r <= chamber.left + .08) n++;
        if (x + r >= bulkRight - .08) n++;
        if (y + r >= chamber.floor - .08) n++;
        return n;
      },
      // Modes: 'nearest' slides anywhere legal, 'axis' only searches sideways at the
      // release height (a hole is usually a horizontal gap), 'cradle' only accepts a
      // spot that something will hold.
      resolvePlacement(x, y, r, grace, mode = 'nearest') {
        if (!(grace > 0)) return null;
        const fits = (px, py) => this.canPlaceFree(px, py, r)
          && (mode !== 'cradle' || this.contactCountAt(px, py, r) >= 2);
        if (mode === 'axis') {
          const step = Math.max(.03, r * .06);
          for (let d = step; d <= grace + 1e-9; d += step) {
            if (fits(x - d, y)) return { x: x - d, y };
            if (fits(x + d, y)) return { x: x + d, y };
          }
          return null;
        }
        const step = Math.max(.03, r * .06);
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
      placeFree(x, y, r, density = 1, grace = 0, mode = 'axis') {
        let spot = this.canPlaceFree(x, y, r) ? { x, y } : null;
        if (!spot && grace > 0) spot = this.resolvePlacement(x, y, r, grace, mode);
        if (!spot) return null;
        const disk = add(spot.x, spot.y, r, density, false);
        if (disk) refreshLoads();
        return disk;
      },
      pushStackUndo() {
        if (!stackGame) return false;
        stackUndoSnapshots.push({
          solverState: solver.captureState(),
          disks: disks.map(d => ({
            id: d.id, index: d.index, radius: d.radius, density: d.density,
            pinned: d.pinned, heavy: d.heavy, soft: d.soft, isTarget: d.isTarget, stressScale: d.stressScale
          })),
          nextId, puzzleTargetId, floorClosed,
          stackGate: stackGate ? [...stackGate] : null,
          stackGate2: stackGate2 ? [...stackGate2] : null
        });
        if (stackUndoSnapshots.length > 30) stackUndoSnapshots.shift();
        return true;
      },
      popStackUndo() {
        if (!stackGame || !stackUndoSnapshots.length) return false;
        stackUndoSnapshots.pop();
        return true;
      },
      undoStack() {
        if (!stackGame || !stackUndoSnapshots.length) return false;
        const snap = stackUndoSnapshots.pop();
        solver.restoreState(snap.solverState);
        disks.length = 0;
        byId.fill(undefined);
        slotOf.fill(-1);
        idOf.fill(0);
        stressScaleOf.fill(0);
        for (let slot = 0; slot < snap.disks.length; slot++) {
          const s = snap.disks[slot];
          const index = s.index;
          const pos = { x: solver.x[index], y: solver.y[index] };
          const velocity = { x: solver.vx[index], y: solver.vy[index], lengthSquared() { return this.x*this.x + this.y*this.y; } };
          const body = {
            getPosition() { pos.x = solver.x[index]; pos.y = solver.y[index]; return pos; },
            getLinearVelocity() { velocity.x = solver.vx[index]; velocity.y = solver.vy[index]; return velocity; },
            getAngularVelocity() { return solver.spin[index]; },
            isAwake() { return Boolean(solver.awake[index]); }
          };
          const disk = {
            id: s.id, index, slot, radius: s.radius, density: s.density,
            pinned: s.pinned, heavy: s.heavy, soft: s.soft, isTarget: s.isTarget,
            body, stressScale: s.stressScale, get angle() { return solver.angle[index]; }
          };
          disks.push(disk);
          byId[index] = disk;
          slotOf[index] = slot;
          idOf[index] = s.id;
          stressScaleOf[index] = s.stressScale;
        }
        nextId = snap.nextId;
        puzzleTargetId = snap.puzzleTargetId;
        floorClosed = snap.floorClosed;
        stackGate = snap.stackGate ? [...snap.stackGate] : null;
        stackGate2 = snap.stackGate2 ? [...snap.stackGate2] : null;
        push = null;
        solver.takeAudioEvents();
        refreshLoads();
        return true;
      },
      restoreStack(savedDisks) {
        if (!stackGame || !Array.isArray(savedDisks)) return false;
        for (const disk of [...disks]) {
          if (disks[disk.slot] !== disk) continue;
          solver.remove(disk.index);
          detach(disk);
        }
        puzzleTargetId = -1;
        for (const s of savedDisks) {
          const d = add(s.x, s.y, s.r, s.density || 1, Boolean(s.pinned));
          if (d) {
            if (Number.isInteger(s.id)) {
              d.id = s.id;
              idOf[d.index] = s.id;
              if (s.id >= nextId) nextId = s.id + 1;
            }
            solver.angle[d.index] = s.angle || 0;
            if (s.isTarget) { d.isTarget = true; puzzleTargetId = d.id; }
          }
        }
        for (let k = 0; k < 40; k++) solver.step();
        solver.takeAudioEvents();
        refreshLoads();
        return true;
      },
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
          values[offset + 7] = (d.pinned ? 1 : 0) | (d.heavy ? 2 : 0) | (d.isTarget ? 4 : 0) | (d.soft ? 8 : 0);
          offset += stride;
        }
      },
      isMoving,
      get fed() { return fed; },
      get drained() { return drained; },
      get drainOpening() { return drainOpening; },
      get plateLoad() { return solver.plateLoad; },
      get timeStep() { return solver.timeStep; },
      get push() { return push; }, get floorClosed() { return floorClosed; }
    };
  }
  root.forceCircleExperiment = { createCircleExperiment };
})(globalThis);
