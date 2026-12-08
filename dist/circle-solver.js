/* Sequential impulses for discs in an axis-aligned tray. Positive y points down. */
(function (root) {
  const polycarbonateFriction = .38;
  const rubberFriction = .80;
  const glassFriction = .18;
  // At full backing contact the glass presses with a little under twice a disc’s weight.
  const backingLoadPerMass = 16;
  // Experiment rig options. Off by default and free when off: sandbox toys, not the game.
  //   wrapX:      the chamber has no side walls; a disc leaving one side arrives at the other
  //   gravityCenter: {x, y} point mass instead of uniform downward gravity
  function createCircleSolver({ capacity = 1200, left, right, top, floor, radius, gravity = 9, timeStep = 1 / 120, topPusher = false, fixedSide = false, contactRadius = radius, realisticDisks = false, deferCompliance = false, wrapX = false, gravityCenter = null, gravityStrength = 0, selfGravity = 0, selfDamping, floorGrip = 0, discFriction = polycarbonateFriction }) {
    const chamberWidth = right - left;
    let wrap = Boolean(wrapX);
    let gravX = gravityCenter ? gravityCenter.x : 0;
    let gravY = gravityCenter ? gravityCenter.y : 0;
    let gravK = gravityCenter ? gravityStrength : 0;
    // Mutual attraction: the discs pull on each other through a coarse mass grid, so the
    // cluster decides where the centre is instead of inheriting a privileged point.
    let selfG = selfGravity || 0;
    let selfDamp = selfDamping === undefined ? 6 : selfDamping;
    const selfCols = 8, selfRows = 8;
    const selfMass = new Float64Array(selfCols * selfRows);
    const selfX = new Float64Array(selfCols * selfRows);
    const selfY = new Float64Array(selfCols * selfRows);
    const gravSoftSq = (radius * .35) * (radius * .35);
    const dt = timeStep;
    let compliantContacts = realisticDisks && !deferCompliance;
    // A damped spring regularizes the normal impulse. Material values are tuned
    // in the game's units. Radius scales the permitted indentation of each disc.
    const relaxation = .004;
    const springRate = 1 / (dt + relaxation);
    const impulseRate = springRate / dt;
    const compliance = realisticDisks ? new Float64Array(capacity) : null;
    const indentLimit = realisticDisks ? new Float64Array(capacity) : null;
    const skin = contactRadius * .12;
    const verletPad = contactRadius * .42;
    const verletSkin = skin + verletPad;
    const halfPadSq = (verletPad * .5) * (verletPad * .5);
    const cell = radius * 2 + verletSkin;
    const invCell = 1 / cell;
    // Sentinel border (1 empty column left/right, 1 empty row top/bottom) eliminates inner bounds checks.
    const cols = Math.ceil((right - left) / cell) + 4;
    let rows = Math.ceil((floor - top) / cell) + 6;
    let grid = new Int32Array(cols * rows);
    const next = new Int32Array(capacity);
    const bodyCell = new Int32Array(capacity);
    // Loup Verlet (1967) neighbor list: triangle-inequality exact broadphase reuse across ticks.
    const refX = new Float64Array(capacity), refY = new Float64Array(capacity);
    const vlCap = capacity * 12;
    const vlI = new Int32Array(vlCap), vlJ = new Int32Array(vlCap), vlSlot = new Int32Array(vlCap);
    const vlSumR = new Float32Array(vlCap), vlSkinSq = new Float32Array(vlCap);
    const vlInvN = new Float32Array(vlCap), vlMinSq = new Float32Array(vlCap);
    const vwCap = capacity * 4;
    const vwI = new Int32Array(vwCap);
    const vwWall = new Int8Array(vwCap);
    let vlCount = 0, vwCount = 0, refPlate = 0, verletValid = false;
    // A large disc can touch more than eight neighbors in a mixed-size packing.
    const slotsPerBody = contactRadius < radius * .5 ? 32 : 8;
    const maxContacts = capacity * slotsPerBody;
    const posSlop = radius * .002;
    const maxPush = radius * .25;
    const x = new Float64Array(capacity), y = new Float64Array(capacity);
    const vx = new Float64Array(capacity), vy = new Float64Array(capacity);
    const spin = new Float64Array(capacity), angle = new Float64Array(capacity);
    const present = new Uint8Array(capacity);
    const awake = new Uint8Array(capacity), sleepTicks = new Uint8Array(capacity);
    const hasContact = new Uint8Array(capacity);
    let resting = false, plateAwake = true, sleepingCount = 0;
    const radii = new Float64Array(capacity), invRadius = new Float64Array(capacity);
    const invMass = new Float64Array(capacity), invInertia = new Float64Array(capacity);
    const rim = new Float64Array(capacity);
    const air = 1 / (1 + .22 * dt);
    // Cryer's PSOR + Cone-MPE (Coulomb-Cone Projected Rayleigh Eigenmode Jump) achieves
    // 18-pass rigidity in 10 passes at <=2200 discs and cuts 2.5k overlap by ~29%.
    const lite = dt > 1 / 90;
    const iterations = lite ? (capacity > 2200 ? 6 : 8) : (capacity > 5000 ? 6 : capacity > 2200 ? 9 : 10);
    const positionIterations = lite ? (capacity > 2200 ? 2 : 3) : (capacity > 5000 ? 2 : capacity > 2200 ? 3 : 4);
    const sleepThreshold = Math.max(8, Math.round(.25 / dt));
    const a = new Int32Array(maxContacts), b = new Int32Array(maxContacts).fill(-99);
    const normalX = new Float32Array(maxContacts), normalY = new Float32Array(maxContacts);
    const normal = new Float64Array(maxContacts), tangent = new Float64Array(maxContacts);
    let active = new Int32Array(maxContacts), prevActive = new Int32Array(maxContacts);
    const frozen = new Int32Array(maxContacts);
    const invNorm = new Float32Array(maxContacts), invTan = new Float32Array(maxContacts);
    const smoothN = new Float32Array(maxContacts), smoothT = new Float32Array(maxContacts);
    const bias = new Float32Array(maxContacts), friction = new Float32Array(maxContacts);
    // Inline contact cache with a contiguous block of slots for each body.
    const slotCount = new Uint8Array(capacity);
    const fresh = new Uint8Array(maxContacts);
    const seen = new Int32Array(maxContacts);
    const freeIds = [];
    // Contiguous packed scratch buffers for branchless disc-disc PSOR (zero active[k] indirection).
    const ddSlot = new Int32Array(maxContacts), ddI = new Int32Array(maxContacts), ddJ = new Int32Array(maxContacts);
    const ddNx = new Float32Array(maxContacts), ddNy = new Float32Array(maxContacts);
    const ddBias = new Float32Array(maxContacts), ddInvN = new Float32Array(maxContacts);
    const ddSpring = realisticDisks ? new Float64Array(maxContacts) : null;
    const ddResponse = realisticDisks ? new Float64Array(maxContacts) : null;
    const wallSpring = realisticDisks ? new Float64Array(maxContacts) : null;
    const wallResponse = realisticDisks ? new Float64Array(maxContacts) : null;
    const ddSumR = new Float32Array(maxContacts), ddMinSq = new Float32Array(maxContacts);
    const ddN = new Float64Array(maxContacts), ddT = new Float64Array(maxContacts);
    // Scratch impulse snapshots for symmetric double-sweep Cone-MPE eigenmode extrapolation.
    const mpeN0 = new Float64Array(maxContacts), mpeN1 = new Float64Array(maxContacts);
    const mpeT0 = new Float64Array(maxContacts), mpeT1 = new Float64Array(maxContacts);
    const dwSlot = new Int32Array(capacity * 4);
    let gateLeft = -1e9, gateRight = 1e9, gate2Left = 1e9, gate2Right = -1e9;
    let contacts = 0, solveCount = 0, ddCount = 0, dwCount = 0, prevContacts = 0, tick = 0, length = 0, count = 0, closed = true;
    // The plate coordinate increases outward in both orientations (right or up).
    const plateAxis = topPusher ? 0 : 1;
    const plateNormalY = topPusher ? -1 : 0;
    const plateMin = topPusher ? 1.8 * radius - floor : left + 1.2;
    let plateRest = topPusher ? Math.max(plateMin, -top - .46) : right - .46;
    let plate = plateRest, plateVelocity = 0, pressure = topPusher ? 0 : 45, surface = 0, grip = null;
    let plateTarget = null, plateLoad = 0;
    const plateInvMass = fixedSide ? 0 : 1 / 4.4;
    // Per-snapshot top-3 spatially distinct impacts + tangential slip (zero-allocation reusable output).
    const impStr = new Float64Array(3), impX = new Float64Array(3), impRad = new Float64Array(3);
    const impWall = new Uint8Array(3);
    const impactPool = [
      { strength: 0, x: 0, radius: .5, wall: 0 },
      { strength: 0, x: 0, radius: .5, wall: 0 },
      { strength: 0, x: 0, radius: .5, wall: 0 }
    ];
    const audioOut = { impactStrength: 0, impactX: 0, impactRadius: .5, impactWall: 0, slipEnergy: 0, impacts: [] };
    let slipEnergy = 0;

    // Strength used to be closing speed alone, so a brass disc and a glass one dropped
    // from the same height sounded identical even though the brass one lands with 3.5x
    // the force. Scale by the reduced mass of the pair, normalised so two standard
    // discs keep the old loudness.
    function impactMassFactor(i, j) {
      const m0 = Math.PI * radius * radius;
      const mi = invMass[i] > 0 ? 1 / invMass[i] : Infinity;
      const mj = j >= 0 ? (invMass[j] > 0 ? 1 / invMass[j] : Infinity) : Infinity;
      const mu = Number.isFinite(mi) && Number.isFinite(mj) ? (mi * mj) / (mi + mj)
        : Number.isFinite(mi) ? mi : m0;
      return Math.max(.6, Math.min(2.2, Math.sqrt(mu / (m0 * .5))));
    }

    function recordImpact(hit, worldX, radNorm, wall) {
      let slot = -1, weakest = hit;
      for (let s = 0; s < 3; s++) {
        if (impStr[s] > 0 && Math.abs(impX[s] - worldX) < .45) {
          if (hit > impStr[s]) { slot = s; break; }
          return;
        }
        if (impStr[s] < weakest) { weakest = impStr[s]; slot = s; }
      }
      if (slot < 0) return;
      impStr[slot] = hit;
      impX[slot] = worldX;
      impRad[slot] = radNorm;
      impWall[slot] = wall;
    }

    function wakeBody(id) {
      if (id < 0 || !present[id]) return;
      resting = false;
      if (!awake[id]) {
        awake[id] = 1;
        sleepingCount--;
      }
      sleepTicks[id] = 0;
    }

    function wakePlate() {
      resting = false;
      plateAwake = true;
    }

    function add(cx, cy, r = radius, density = 1, pinned = false) {
      let id;
      if (freeIds.length) {
        // FIFO reuse avoids colliding with any contact cache entries expiring over 4 ticks.
        id = freeIds.shift();
      } else {
        if (length >= capacity) return -1;
        id = length++;
      }
      count++;
      resting = false;
      verletValid = false;
      present[id] = awake[id] = 1;
      sleepTicks[id] = 0;
      x[id] = cx; y[id] = cy;
      radii[id] = Math.min(radius, r);
      invRadius[id] = 1 / radii[id];
      if (realisticDisks) {
        const stiffness = pinned ? Infinity : density < .7 ? 3200 : density > 1.5 ? 220000 : 45000;
        compliance[id] = radii[id] / stiffness;
        indentLimit[id] = pinned ? 0 : radii[id] * (density < .7 ? .12 : density > 1.5 ? .012 : .035);
      }
      invMass[id] = pinned ? 0 : 1 / (Math.PI * radii[id] * radii[id] * (density > 0 ? density : 1));
      invInertia[id] = pinned ? 0 : 2 * invMass[id] / (radii[id] * radii[id]);
      vx[id] = vy[id] = spin[id] = rim[id] = angle[id] = 0;
      return id;
    }

    function remove(id) {
      if (!present[id]) return;
      if (!awake[id]) sleepingCount--;
      present[id] = awake[id] = hasContact[id] = 0;
      sleepTicks[id] = 0;
      const base = id * slotsPerBody, end = base + slotCount[id];
      for (let p = base; p < end; p++) {
        const other = b[p];
        if (other >= 0) wakeBody(other);
        else if (other === -1) wakePlate();
        seen[p] = 0; b[p] = -99;
      }
      slotCount[id] = 0;
      freeIds.push(id);
      resting = false;
      verletValid = false;
      count--;
      if (grip?.id === id) grip = null;
    }

    const INV3 = 1 / 3;
    const DD_FRIC = .66;
    const deepOverlap = -radius * .08;
    const maxDeepBias = radius * 12;
    const invDt = 1 / dt;

    function acquireSlot(i, j) {
      const base = i * slotsPerBody;
      const c = slotCount[i];
      const end = base + c;
      let free = -1;
      for (let p = base; p < end; p++) {
        if (b[p] === j) return p;
        if (free < 0 && tick - seen[p] > 4) free = p;
      }
      if (free >= 0) {
        normal[free] = tangent[free] = 0;
        seen[free] = 0;
        return free;
      }
      if (c < slotsPerBody) {
        slotCount[i] = c + 1;
        normal[end] = tangent[end] = 0;
        seen[end] = 0;
        return end;
      }
      let oldest = base, oldestTick = seen[base];
      for (let p = base + 1; p < base + slotsPerBody; p++) {
        if (seen[p] < oldestTick) { oldestTick = seen[p]; oldest = p; }
      }
      if (oldestTick === tick) return -1;
      normal[oldest] = tangent[oldest] = 0;
      seen[oldest] = 0;
      return oldest;
    }

    function contactDisc(i, j, nx, ny, separation, sumR, cachedSlot = -1, cachedInvN = 0, cachedMinSq = 0) {
      if (solveCount >= maxContacts) return -1;
      const slot = (cachedSlot >= 0 && b[cachedSlot] === j && a[cachedSlot] === i) ? cachedSlot : acquireSlot(i, j);
      if (slot < 0) return -1;
      const prevTick = tick - 1;
      const newContact = seen[slot] !== prevTick;
      let dn = 0, dtg = 0;
      if (newContact) {
        normal[slot] = tangent[slot] = 0;
      } else {
        dn = normal[slot];
        dtg = tangent[slot];
      }
      if (sleepingCount > 0 && (!awake[i] || !awake[j])) {
        wakeBody(i); wakeBody(j);
      }
      fresh[slot] = newContact ? 1 : 0;
      seen[slot] = tick;
      active[solveCount++] = slot;
      a[slot] = i; b[slot] = j; normalX[slot] = nx; normalY[slot] = ny;
      let targetBias = separation > 0
        ? -separation * invDt
        : separation < deepOverlap ? Math.min(maxDeepBias, -.06 * (separation - deepOverlap) * invDt) : 0;
      if (compliantContacts) {
        const elasticDepth = Math.min(-separation - posSlop, indentLimit[i] + indentLimit[j]);
        if (elasticDepth > 0) targetBias = Math.max(targetBias, elasticDepth * springRate);
      }
      if (dn === 0) {
        const vn = (vx[j] - vx[i]) * nx + (vy[j] - vy[i]) * ny;
        const hit = -vn;
        if (hit > .36 && separation <= hit * dt) {
          if ((!hasContact[i] || !hasContact[j]) && gravK === 0 && vn < -1.15) {
            const bounce = -.22 * (vn + 1.15);
            if (bounce > targetBias) targetBias = bounce;
          }
          // Sound only on a genuinely new contact, and only above a firmer knock once a
          // pair is resting together: hasContact is per body, so a bias-driven jitter
          // re-fired an "impact" every frame and made a settled heap rattle for ever.
          const audible = hit > (gravK !== 0 ? 4 : (newContact ? .36 : 1.6));
          if (audible) {
            const radNorm = Math.max(0, Math.min(1, (radii[i] * (1 / Math.max(1e-4, radius)) - .72) * (1 / .28)));
            recordImpact(hit * impactMassFactor(i, j), x[i] + nx * radii[i], radNorm, 0);
          }
        }
      }
      // Pack directly into contiguous PSOR/projection buffers while values are hot in registers.
      const m = ddCount++;
      const imSum = invMass[i] + invMass[j];
      const inN = cachedInvN || (imSum > 0 ? 1 / imSum : 0);
      ddSlot[m] = slot; ddI[m] = i; ddJ[m] = j;
      ddNx[m] = nx; ddNy[m] = ny;
      ddBias[m] = targetBias;
      ddInvN[m] = inN;
      ddSumR[m] = sumR;
      if (compliantContacts) {
        const gamma = (compliance[i] + compliance[j]) * impulseRate;
        ddSpring[m] = gamma;
        ddResponse[m] = inN / (1 + gamma * inN);
      }
      if (cachedMinSq) {
        ddMinSq[m] = cachedMinSq;
      } else {
        const minD = sumR - posSlop;
        ddMinSq[m] = minD * minD;
      }
      ddN[m] = dn; ddT[m] = dtg;
      return slot;
    }

    function plateGap(i, r) {
      return plate + (topPusher ? y[i] : -x[i]) - r;
    }

    // The floor opening's edge is a rounded lip, not a knife edge. Supporting the
    // floor a fraction of a radius past each lip stops a disc whose centre crosses
    // the edge from hanging half through it. A true point contact was tried and
    // destabilised the catenary arch; this stays a plane contact, just wider.
    const LIP_REACH_FRACTION = .38;
    function lipReach(r) { return r * LIP_REACH_FRACTION; }

    function farWallGap(i, r) {
      return (topPusher ? right - x[i] : y[i] - top) - r;
    }

    function contactWall(i, j, nx, ny, separation) {
      // A torus has no side walls and no press: the left wall and the plate are simply
      // absent, whatever the broadphase still remembers about them.
      if (wrap && (j === -1 || j === -2)) return;
      if (solveCount >= maxContacts) return;
      const slot = acquireSlot(i, j);
      if (slot < 0) return;
      const prevTick = tick - 1;
      const newContact = seen[slot] !== prevTick;
      if (newContact) normal[slot] = tangent[slot] = 0;
      if (j === -1 && !plateAwake) wakePlate();
      fresh[slot] = newContact ? 1 : 0;
      seen[slot] = tick;
      active[solveCount++] = slot;
      dwSlot[dwCount++] = slot;
      a[slot] = i; b[slot] = j; normalX[slot] = nx; normalY[slot] = ny;
      let targetBias = separation > 0
        ? -separation * invDt
        : separation < deepOverlap ? Math.min(maxDeepBias, -.06 * (separation - deepOverlap) * invDt) : 0;
      if (compliantContacts) {
        const elasticDepth = Math.min(-separation - posSlop, indentLimit[i]);
        if (elasticDepth > 0) targetBias = Math.max(targetBias, elasticDepth * springRate);
      }
      if (normal[slot] === 0) {
        const outwardSpeed = j === -1 ? plateVelocity : 0;
        const vn = outwardSpeed - vx[i] * nx - vy[i] * ny;
        const hit = -vn;
        if (hit > .36 && separation <= hit * dt) {
          if (!hasContact[i] && gravK === 0 && j !== -1 && vn < -1.15) {
            const bounce = -.22 * (vn + 1.15);
            if (bounce > targetBias) targetBias = bounce;
          }
          if (hit > (gravK !== 0 ? 4 : (newContact ? .36 : 1.6))) {
            const radNorm = Math.max(0, Math.min(1, (radii[i] * (1 / Math.max(1e-4, radius)) - .72) * (1 / .28)));
            recordImpact(hit * impactMassFactor(i, -1), x[i] + nx * radii[i], radNorm, 1);
          }
        }
      }
      const masses = invMass[i];
      invNorm[slot] = 1 / (masses + (j === -1 ? plateInvMass : 0));
      if (compliantContacts) {
        const gamma = compliance[i] * impulseRate;
        wallSpring[slot] = gamma;
        wallResponse[slot] = invNorm[slot] / (1 + gamma * invNorm[slot]);
      }
      invTan[slot] = 1 / (masses * 3);
      bias[slot] = targetBias;
      // Rubberized vertical vise jaws (0.80) let clamped granular arches hold against gravity (Janssen's law).
      // In a point-gravity scene the chamber walls are not a floor: with rubber friction
      // the pull of the point mass is simply held in place and nothing ever moves.
      friction[slot] = j < 0 ? (gravK !== 0 ? 0 : rubberFriction) : discFriction;
    }

    function cellX(value) {
      const c = Math.floor((value - left) * invCell) + 1;
      return c < 1 ? 1 : c > cols - 2 ? cols - 2 : c;
    }
    function cellY(value) {
      const r = Math.floor((floor - value) * invCell) + 1;
      return r < 1 ? 1 : r > rows - 2 ? rows - 2 : r;
    }

    function recordVerletPair(lo, hi, dx, dy, d2, sumR) {
      const skinD = sumR + skin;
      const skinSq = skinD * skinD;
      const imSum = invMass[lo] + invMass[hi];
      const inN = imSum > 0 ? 1 / imSum : 0;
      const minD = sumR - posSlop;
      const minSq = minD * minD;
      let slot = -1;
      if (d2 < skinSq) {
        const d = Math.sqrt(d2);
        let nx = 1, ny = 0;
        if (d > 0) { const invD = 1 / d; nx = dx * invD; ny = dy * invD; }
        slot = contactDisc(lo, hi, nx, ny, d - sumR, sumR, -1, inN, minSq);
      }
      if (vlCount < vlCap) {
        const p = vlCount++;
        vlI[p] = lo; vlJ[p] = hi; vlSlot[p] = slot;
        vlSumR[p] = sumR; vlSkinSq[p] = skinSq;
        vlInvN[p] = inN; vlMinSq[p] = minSq;
      } else {
        verletValid = false;
      }
    }

    function testCellVerlet(i, xI, yI, rI, head) {
      for (let j = head; j >= 0; j = next[j]) {
        const dx = x[j] - xI, dy = y[j] - yI;
        const sumR = rI + radii[j];
        const maxD = sumR + verletSkin;
        const d2 = dx * dx + dy * dy;
        if (d2 >= maxD * maxD) continue;
        if (i < j) recordVerletPair(i, j, dx, dy, d2, sumR);
        else recordVerletPair(j, i, -dx, -dy, d2, sumR);
      }
    }

    function detectVerletReuse(plateValid) {
      for (let p = 0; p < vlCount; p++) {
        const i = vlI[p], j = vlJ[p];
        const dx = x[j] - x[i], dy = y[j] - y[i];
        const d2 = dx * dx + dy * dy;
        if (d2 >= vlSkinSq[p]) continue;
        const d = Math.sqrt(d2);
        let nx = 1, ny = 0;
        if (d > 0) { const invD = 1 / d; nx = dx * invD; ny = dy * invD; }
        const sumR = vlSumR[p];
        const slot = contactDisc(i, j, nx, ny, d - sumR, sumR, vlSlot[p], vlInvN[p], vlMinSq[p]);
        vlSlot[p] = slot;
      }
      for (let p = 0; p < vwCount; p++) {
        const i = vwI[p], w = vwWall[p], rI = radii[i];
        if (w === -2) {
          if (wrap) continue;
          const sep = x[i] - left - rI;
          if (sep < skin) contactWall(i, -2, -1, 0, sep);
        } else if (w === -1) {
          if (plateValid && !wrap) {
            const sep = plateGap(i, rI);
            if (sep < skin) contactWall(i, -1, plateAxis, plateNormalY, sep);
          }
        } else if (w === -5) {
          const sep = farWallGap(i, rI);
          if (sep < skin) contactWall(i, -5, topPusher ? 1 : 0, topPusher ? 0 : -1, sep);
        } else if (closed || (y[i] <= floor && (x[i] < gateLeft + lipReach(rI) || x[i] > gateRight - lipReach(rI)) && (x[i] < gate2Left + lipReach(rI) || x[i] > gate2Right - lipReach(rI)))) {
          const sep = floor - y[i] - rI;
          if (sep < skin) contactWall(i, -4, 0, 1, sep);
        }
      }
      if (!plateValid && !wrap) {
        // Plate moved past its Verlet shell: scan plate line O(N) without rebuilding the disc-disc list.
        for (let i = 0; i < length; i++) {
          if (!present[i]) continue;
          const sep = plateGap(i, radii[i]);
          if (sep < skin) contactWall(i, -1, plateAxis, plateNormalY, sep);
        }
      }
      contacts = solveCount;
    }

    function detect() {
      if (sleepingCount === 0 && verletValid) {
        let stillValid = true;
        for (let i = 0; i < length; i++) {
          if (!present[i]) continue;
          const dx = x[i] - refX[i], dy = y[i] - refY[i];
          if (dx * dx + dy * dy >= halfPadSq) { stillValid = false; break; }
        }
        if (stillValid) {
          detectVerletReuse(Math.abs(plate - refPlate) < verletPad * .5);
          return;
        }
      }
      let frozenCount = 0;
      if (sleepingCount > 0) {
        verletValid = false;
        // Preserve contacts between sleeping bodies; wake sleeping neighbors only on motion or loss of support.
        for (let idx = 0; idx < prevContacts; idx++) {
          const k = prevActive[idx], i = a[k], j = b[k];
          const iAlive = present[i] === 1, jAlive = j < 0 || present[j] === 1;
          if (!iAlive || !jAlive) {
            if (iAlive) wakeBody(i);
            if (j >= 0 && jAlive) wakeBody(j);
            if (j === -1) wakePlate();
            continue;
          }
          const iAwake = awake[i] === 1;
          const jAwake = j >= 0 ? awake[j] === 1 : j === -1 && plateAwake;
          if (!iAwake && !jAwake) {
            seen[k] = tick;
            frozen[frozenCount++] = k;
          } else {
            if (!iAwake) wakeBody(i);
            if (j >= 0 && !jAwake) wakeBody(j);
            else if (j === -1 && !plateAwake) wakePlate();
          }
        }
      }
      grid.fill(-1);
      const maxCol = cols - 2, maxRow = rows - 2;
      let minUsedRow = maxRow, maxUsedRow = 1;
      for (let i = 0; i < length; i++) {
        if (!present[i]) continue;
        let cx = Math.floor((x[i] - left) * invCell) + 1;
        if (cx < 1) cx = 1; else if (cx > maxCol) cx = maxCol;
        let cy = Math.floor((floor - y[i]) * invCell) + 1;
        if (cy < 1) cy = 1; else if (cy > maxRow) cy = maxRow;
        if (cy < minUsedRow) minUsedRow = cy;
        if (cy > maxUsedRow) maxUsedRow = cy;
        const index = cx + cols * cy;
        bodyCell[i] = index;
        next[i] = grid[index];
        grid[index] = i;
      }
      if (plateAwake && sleepingCount > 0) {
        // Wake any sleeping disc the moving vise jaw sweeps into.
        for (let i = 0; i < length; i++) {
          if (present[i] && !awake[i] && plateGap(i, radii[i]) < skin) wakeBody(i);
        }
      }
      if (sleepingCount === 0) {
        // Rebuild raster-ordered Verlet neighbor list for exact reuse across upcoming ticks.
        vlCount = 0;
        vwCount = 0;
        verletValid = true;
        refPlate = plate;
        for (let i = 0; i < length; i++) { refX[i] = x[i]; refY[i] = y[i]; }
        for (let row = minUsedRow; row <= maxUsedRow; row++) {
          const rowBase = row * cols;
          for (let col = 1; col <= maxCol; col++) {
            const idx = rowBase + col;
            const head = grid[idx];
            if (head < 0) continue;
            const h1 = grid[idx + 1];
            const h2 = grid[idx + cols - 1];
            const h3 = grid[idx + cols];
            const h4 = grid[idx + cols + 1];
            for (let i = head; i >= 0; i = next[i]) {
              const xI = x[i], yI = y[i], rI = radii[i];
              for (let j = next[i]; j >= 0; j = next[j]) {
                const dx = x[j] - xI, dy = y[j] - yI;
                const sumR = rI + radii[j];
                const maxD = sumR + verletSkin;
                const d2 = dx * dx + dy * dy;
                if (d2 >= maxD * maxD) continue;
                recordVerletPair(j, i, -dx, -dy, d2, sumR);
              }
              if (h1 >= 0) testCellVerlet(i, xI, yI, rI, h1);
              if (h2 >= 0) testCellVerlet(i, xI, yI, rI, h2);
              if (h3 >= 0) testCellVerlet(i, xI, yI, rI, h3);
              if (h4 >= 0) testCellVerlet(i, xI, yI, rI, h4);
              let sep = xI - left - rI;
              if (sep < verletSkin) {
                if (vwCount < vwCap) { vwI[vwCount] = i; vwWall[vwCount++] = -2; } else verletValid = false;
                if (sep < skin) contactWall(i, -2, -1, 0, sep);
              }
              sep = plateGap(i, rI);
              if (sep < verletSkin) {
                if (vwCount < vwCap) { vwI[vwCount] = i; vwWall[vwCount++] = -1; } else verletValid = false;
                if (sep < skin) contactWall(i, -1, plateAxis, plateNormalY, sep);
              }
              sep = farWallGap(i, rI);
              if (sep < verletSkin) {
                if (vwCount < vwCap) { vwI[vwCount] = i; vwWall[vwCount++] = -5; } else verletValid = false;
                if (sep < skin) contactWall(i, -5, topPusher ? 1 : 0, topPusher ? 0 : -1, sep);
              }
              if (closed || (yI <= floor && (xI < gateLeft + lipReach(rI) || xI > gateRight - lipReach(rI)) && (xI < gate2Left + lipReach(rI) || xI > gate2Right - lipReach(rI)))) {
                sep = floor - yI - rI;
                if (sep < verletSkin) {
                  if (vwCount < vwCap) { vwI[vwCount] = i; vwWall[vwCount++] = -4; } else verletValid = false;
                  if (sep < skin) contactWall(i, -4, 0, 1, sep);
                }
              }
            }
          }
        }
      } else {
        for (let i = 0; i < length; i++) {
          if (!present[i] || !awake[i]) continue;
          const xI = x[i], yI = y[i], rI = radii[i];
          const idx = bodyCell[i];
          for (let dr = -cols; dr <= cols; dr += cols) {
            const base = idx + dr;
            for (let dc = -1; dc <= 1; dc++) {
              for (let j = grid[base + dc]; j >= 0; j = next[j]) {
                if (j === i || (awake[j] && j <= i)) continue;
                const dx = x[j] - xI, dy = y[j] - yI;
                const sumR = rI + radii[j];
                const maxD = sumR + skin;
                const d2 = dx * dx + dy * dy;
                if (d2 >= maxD * maxD) continue;
                const d = Math.sqrt(d2);
                let nx = 1, ny = 0;
                if (d > 0) { const invD = 1 / d; nx = dx * invD; ny = dy * invD; }
                if (i < j) contactDisc(i, j, nx, ny, d - sumR, sumR);
                else contactDisc(j, i, -nx, -ny, d - sumR, sumR);
              }
            }
          }
          let sep = xI - left - rI;
          if (sep < skin) contactWall(i, -2, -1, 0, sep);
          sep = plateGap(i, rI);
          if (sep < skin) contactWall(i, -1, plateAxis, plateNormalY, sep);
          sep = farWallGap(i, rI);
          if (sep < skin) contactWall(i, -5, topPusher ? 1 : 0, topPusher ? 0 : -1, sep);
          if (closed || (yI <= floor && (xI < gateLeft || xI > gateRight) && (xI < gate2Left || xI > gate2Right))) {
            sep = floor - yI - rI;
            if (sep < skin) contactWall(i, -4, 0, 1, sep);
          }
        }
      }
      if (wrap) detectWrap();
      contacts = solveCount;
      for (let idx = 0; idx < frozenCount && contacts < maxContacts; idx++) active[contacts++] = frozen[idx];
    }

    // The grid never pairs a body at the left edge with one at the right edge, so on a
    // torus the seam was a free boundary: overlapping discs there simply passed through
    // each other. One bounded extra pass over the two edge bands fixes that.
    function detectWrap() {
      const band = cell;
      for (let i = 0; i < length; i++) {
        if (!present[i] || x[i] > left + band) continue;
        const rI = radii[i];
        for (let j = 0; j < length; j++) {
          if (j === i || !present[j] || x[j] < right - band) continue;
          let dx = x[j] - x[i];
          if (dx > chamberWidth * .5) dx -= chamberWidth;
          else if (dx < -chamberWidth * .5) dx += chamberWidth;
          const dy = y[j] - y[i];
          const sumR = rI + radii[j];
          const maxD = sumR + skin;
          const d2 = dx * dx + dy * dy;
          if (d2 >= maxD * maxD) continue;
          const d = Math.sqrt(d2);
          let nx = 1, ny = 0;
          if (d > 0) { const invD = 1 / d; nx = dx * invD; ny = dy * invD; }
          if (i < j) contactDisc(i, j, nx, ny, d - sumR, sumR);
          else contactDisc(j, i, -nx, -ny, d - sumR, sumR);
        }
      }
    }

    function solveWall(k, omega) {
      const i = a[k], j = b[k], nx = normalX[k], ny = normalY[k];
      const imI = invMass[i];
      const outwardSpeed = j === -1 ? plateVelocity : 0;
      const vxI = vx[i], vyI = vy[i], sI = rim[i];
      const rn = outwardSpeed - vxI * nx - vyI * ny;
      const oldNormal = normal[k];
      let nextNormal = compliantContacts
        ? oldNormal + omega * (bias[k] - rn - wallSpring[k] * oldNormal) * wallResponse[k]
        : oldNormal + omega * (bias[k] - rn) * invNorm[k];
      if (nextNormal < 0) nextNormal = 0;
      normal[k] = nextNormal;
      const dn = nextNormal - oldNormal;
      if (j === -1) plateVelocity += dn * plateInvMass;
      const vxMid = vxI - nx * dn * imI, vyMid = vyI - ny * dn * imI;
      const rt = vxMid * ny - vyMid * nx - sI;
      const oldTangent = tangent[k], limit = nextNormal * friction[k];
      let nextTangent = oldTangent - rt * invTan[k];
      if (nextTangent < -limit) nextTangent = -limit;
      else if (nextTangent > limit) nextTangent = limit;
      tangent[k] = nextTangent;
      const delta = nextTangent - oldTangent;
      vx[i] = vxMid + ny * delta * imI;
      vy[i] = vyMid - nx * delta * imI;
      rim[i] = sI - 2 * delta * imI;
    }

    function psorForward(ddCount, omega) {
      for (let m = 0; m < ddCount; m++) {
        const i = ddI[m], j = ddJ[m], nx = ddNx[m], ny = ddNy[m];
        const vxI = vx[i], vyI = vy[i], vxJ = vx[j], vyJ = vy[j];
        const dvx = vxJ - vxI, dvy = vyJ - vyI;
        const inN = ddInvN[m];
        const rn = dvx * nx + dvy * ny;
        const oldN = ddN[m];
        let nextN = compliantContacts
        ? oldN + omega * (ddBias[m] - rn - ddSpring[m] * oldN) * ddResponse[m]
        : oldN + omega * (ddBias[m] - rn) * inN;
        if (nextN <= 0) {
          if (oldN === 0) continue;
          nextN = 0;
        }
        ddN[m] = nextN;
        const dn = nextN - oldN;
        const sI = rim[i], sJ = rim[j];
        // Normal and tangent impulses are orthogonal (nx*(-ny) + ny*nx = 0), so rt is invariant to dn.
        const rt = -dvx * ny + dvy * nx - sI - sJ;
        const oldT = ddT[m], lim = nextN * DD_FRIC;
        let nextT = oldT - rt * (inN * INV3);
        if (nextT < -lim) nextT = -lim;
        else if (nextT > lim) nextT = lim;
        ddT[m] = nextT;
        const dtg = nextT - oldT;
        const imI = invMass[i], imJ = invMass[j];
        const ix = nx * dn - ny * dtg, iy = ny * dn + nx * dtg;
        vx[i] = vxI - ix * imI; vy[i] = vyI - iy * imI;
        vx[j] = vxJ + ix * imJ; vy[j] = vyJ + iy * imJ;
        const ds = 2 * dtg;
        rim[i] = sI - ds * imI; rim[j] = sJ - ds * imJ;
      }
    }

    function psorBackward(ddCount, omega) {
      for (let m = ddCount - 1; m >= 0; m--) {
        const i = ddI[m], j = ddJ[m], nx = ddNx[m], ny = ddNy[m];
        const vxI = vx[i], vyI = vy[i], vxJ = vx[j], vyJ = vy[j];
        const dvx = vxJ - vxI, dvy = vyJ - vyI;
        const inN = ddInvN[m];
        const rn = dvx * nx + dvy * ny;
        const oldN = ddN[m];
        let nextN = compliantContacts
        ? oldN + omega * (ddBias[m] - rn - ddSpring[m] * oldN) * ddResponse[m]
        : oldN + omega * (ddBias[m] - rn) * inN;
        if (nextN <= 0) {
          if (oldN === 0) continue;
          nextN = 0;
        }
        ddN[m] = nextN;
        const dn = nextN - oldN;
        const sI = rim[i], sJ = rim[j];
        const rt = -dvx * ny + dvy * nx - sI - sJ;
        const oldT = ddT[m], lim = nextN * DD_FRIC;
        let nextT = oldT - rt * (inN * INV3);
        if (nextT < -lim) nextT = -lim;
        else if (nextT > lim) nextT = lim;
        ddT[m] = nextT;
        const dtg = nextT - oldT;
        const imI = invMass[i], imJ = invMass[j];
        const ix = nx * dn - ny * dtg, iy = ny * dn + nx * dtg;
        vx[i] = vxI - ix * imI; vy[i] = vyI - iy * imI;
        vx[j] = vxJ + ix * imJ; vy[j] = vyJ + iy * imJ;
        const ds = 2 * dtg;
        rim[i] = sI - ds * imI; rim[j] = sJ - ds * imJ;
      }
    }

    function coneMpeJump(ddCount) {
      // Coulomb-Cone Projected Rayleigh Eigenmode Jump (Cone-MPE):
      // Measures two consecutive symmetric PSOR double-sweep increments r1 = x1 - x0, r2 = x2 - x1.
      // When r1 and r2 align along a slow global force-chain arch eigenmode, leaps directly along it
      // via Rayleigh step gamma = -(r2 . (r2 - r1)) / ||r2 - r1||^2 and projects back onto the Coulomb cone.
      let r1r2 = 0, r1sq = 0, r2sq = 0, r2dr = 0, drsq = 0;
      for (let m = 0; m < ddCount; m++) {
        const r1n = mpeN1[m] - mpeN0[m], r2n = ddN[m] - mpeN1[m], drn = r2n - r1n;
        const r1t = mpeT1[m] - mpeT0[m], r2t = ddT[m] - mpeT1[m], drt = r2t - r1t;
        r1r2 += r1n * r2n + r1t * r2t;
        r1sq += r1n * r1n + r1t * r1t;
        r2sq += r2n * r2n + r2t * r2t;
        r2dr += r2n * drn + r2t * drt;
        drsq += drn * drn + drt * drt;
      }
      if (drsq <= 1e-12 || r1r2 <= 0 || r1r2 * r1r2 <= .25 * r1sq * r2sq) return;
      let gamma = -r2dr / drsq;
      if (gamma <= .15) return;
      if (gamma > 4) gamma = 4;
      for (let m = 0; m < ddCount; m++) {
        const curN = ddN[m], curT = ddT[m];
        let nxtN = curN + gamma * (curN - mpeN1[m]);
        if (nxtN < 0) nxtN = 0;
        const lim = nxtN * DD_FRIC;
        let nxtT = curT + gamma * (curT - mpeT1[m]);
        if (nxtT < -lim) nxtT = -lim;
        else if (nxtT > lim) nxtT = lim;
        const dn = nxtN - curN, dtg = nxtT - curT;
        if (dn === 0 && dtg === 0) continue;
        ddN[m] = nxtN; ddT[m] = nxtT;
        const i = ddI[m], j = ddJ[m], nx = ddNx[m], ny = ddNy[m];
        const ix = nx * dn - ny * dtg, iy = ny * dn + nx * dtg;
        const imI = invMass[i], imJ = invMass[j], ds = 2 * dtg;
        vx[i] -= ix * imI; vy[i] -= iy * imI; rim[i] -= ds * imI;
        vx[j] += ix * imJ; vy[j] += iy * imJ; rim[j] -= ds * imJ;
      }
    }

    function projectDiscsForward(ddCount, checkPresent) {
      for (let m = 0; m < ddCount; m++) {
        const i = ddI[m], j = ddJ[m];
        if (checkPresent && (!present[i] || !present[j])) continue;
        const dx = x[j] - x[i], dy = y[j] - y[i];
        const d2 = dx * dx + dy * dy;
        if (d2 >= ddMinSq[m]) continue;
        const d = Math.sqrt(d2);
        let nx, ny;
        if (d > 1e-6) { const invD = 1 / d; nx = dx * invD; ny = dy * invD; }
        else { nx = ddNx[m]; ny = ddNy[m]; }
        const overlap = ddSumR[m] - d - posSlop;
        if (overlap <= 0) continue;
        const clamped = overlap * .42;
        const push = (clamped < maxPush ? clamped : maxPush) * ddInvN[m];
        const imI = invMass[i], imJ = invMass[j];
        x[i] -= nx * push * imI; y[i] -= ny * push * imI;
        x[j] += nx * push * imJ; y[j] += ny * push * imJ;
      }
    }

    function projectDiscsBackward(ddCount, checkPresent) {
      for (let m = ddCount - 1; m >= 0; m--) {
        const i = ddI[m], j = ddJ[m];
        if (checkPresent && (!present[i] || !present[j])) continue;
        const dx = x[j] - x[i], dy = y[j] - y[i];
        const d2 = dx * dx + dy * dy;
        if (d2 >= ddMinSq[m]) continue;
        const d = Math.sqrt(d2);
        let nx, ny;
        if (d > 1e-6) { const invD = 1 / d; nx = dx * invD; ny = dy * invD; }
        else { nx = ddNx[m]; ny = ddNy[m]; }
        const overlap = ddSumR[m] - d - posSlop;
        if (overlap <= 0) continue;
        const clamped = overlap * .42;
        const push = (clamped < maxPush ? clamped : maxPush) * ddInvN[m];
        const imI = invMass[i], imJ = invMass[j];
        x[i] -= nx * push * imI; y[i] -= ny * push * imI;
        x[j] += nx * push * imJ; y[j] += ny * push * imJ;
      }
    }

    function projectWalls(dwCount, reverse) {
      for (let stepIdx = 0; stepIdx < dwCount; stepIdx++) {
        const k = dwSlot[reverse ? dwCount - 1 - stepIdx : stepIdx];
        const i = a[k], j = b[k];
        if (!present[i]) continue;
        let sep;
        if (j === -2) sep = x[i] - left - radii[i];
        else if (j === -1) sep = plateGap(i, radii[i]);
        else if (j === -5) sep = farWallGap(i, radii[i]);
        else {
          if (!closed && (y[i] > floor || (x[i] >= gateLeft && x[i] <= gateRight) || (x[i] >= gate2Left && x[i] <= gate2Right))) continue;
          sep = floor - y[i] - radii[i];
        }
        const elasticDepth = compliantContacts ? Math.min(indentLimit[i], normal[k] / dt * compliance[i]) : 0;
        const overlap = -(sep + posSlop + elasticDepth);
        if (overlap <= 0) continue;
        const clamped = overlap * .42;
        const push = (clamped < maxPush ? clamped : maxPush) * invNorm[k];
        const nx = normalX[k], ny = normalY[k], imI = invMass[i];
        x[i] -= nx * push * imI;
        y[i] -= ny * push * imI;
        if (j === -1 && plateAwake) plate += push * plateInvMass;
      }
    }

    function applyGrip() {
      if (!grip) return;
      const {id, ux, uy, targetX, targetY} = grip;
      const s = Math.sin(angle[id]), c = Math.cos(angle[id]);
      const rx = c*ux - s*uy, ry = s*ux + c*uy;
      const dx = targetX - x[id] - rx, dy = targetY - y[id] - ry;
      const ax = 520 * dx - 34 * (vx[id] - spin[id]*ry);
      const ay = 520 * dy - 34 * (vy[id] + spin[id]*rx);
      const scale = dt * Math.min(1, 85 / (Math.sqrt(ax*ax + ay*ay) || 1));
      vx[id] += ax * scale;
      vy[id] += ay * scale;
      spin[id] += 2 * (rx*ay - ry*ax) * scale / (radii[id]*radii[id]);
    }

    const parent = new Int32Array(capacity), islandAwake = new Uint8Array(capacity);

    function find(i) {
      while (parent[i] !== i) {
        parent[i] = parent[parent[i]];
        i = parent[i];
      }
      return i;
    }

    function wakeAll() {
      resting = false;
      plateAwake = true;
      sleepingCount = 0;
      awake.set(present);
      sleepTicks.fill(0);
    }

    function step() {
      if (resting) {
        // A sleeping chamber never steps again, so a field could not restart it.
        if (gravK === 0 && selfG === 0) return;
        wakeAll();
      }
      tick++;
      const swap = prevActive; prevActive = active; active = swap;
      prevContacts = contacts;
      contacts = solveCount = ddCount = dwCount = 0;
      if (wrap) {
        // A torus has no side walls, so it has no press either.
        plate = plateRest;
        plateVelocity = 0;
      } else if (plateAwake && (gravK === 0 || plateTarget !== null)) {
        if (plateTarget !== null) {
          // Critically damped, force- and speed-limited bench leadscrew servo tracking plateTarget 1:1.
          const rawForce = 480 * (plate - plateTarget) + 78 * plateVelocity;
          const force = Math.max(-220, Math.min(480, rawForce));
          plateVelocity = Math.max(-5, Math.min(5, (plateVelocity - dt * force * plateInvMass) / (1 + 4 * dt)));
        } else {
          const force = pressure * 1.9 + .36 * Math.max(0, pressure - 50) ** 2;
          plateVelocity = (plateVelocity + dt * (13 * (plateRest - plate) - force) * plateInvMass) / (1 + 12 * dt);
        }
      } else if (gravK !== 0) {
        // In a point-gravity scene the press has nothing to press, so it waits at rest:
        // left on its pressure servo it chased the floating ball and sprang back for ever.
        // Dragging it still works — that is the plateTarget branch above.
        plate = plateRest;
        plateVelocity = 0;
      }
      let selfCellW = 0, selfCellH = 0, selfC0 = left, selfR0 = top;
      if (selfG !== 0) {
        selfCellW = chamberWidth / selfCols;
        selfCellH = (floor - top) / selfRows;
        selfMass.fill(0); selfX.fill(0); selfY.fill(0);
        for (let i = 0; i < length; i++) {
          if (!present[i]) continue;
          let k = Math.floor((x[i] - left) / selfCellW);
          if (k < 0) k = 0; else if (k >= selfCols) k = selfCols - 1;
          let r = Math.floor((y[i] - top) / selfCellH);
          if (r < 0) r = 0; else if (r >= selfRows) r = selfRows - 1;
          const c = r * selfCols + k;
          const m = Math.PI * radii[i] * radii[i] * (invMass[i] > 0 ? 1 / invMass[i] : 0);
          selfMass[c] += m;
          selfX[c] += x[i] * m;
          selfY[c] += y[i] * m;
        }
        for (let c = 0; c < selfMass.length; c++) {
          if (selfMass[c] > 0) { selfX[c] /= selfMass[c]; selfY[c] /= selfMass[c]; }
        }
      }
      for (let i = 0; i < length; i++) {
        // A point mass has to reach sleeping bodies too: a settled pile never wakes on
        // its own, so switching the field on did nothing until something was disturbed.
        if ((gravK !== 0 || selfG !== 0) && present[i] && invMass[i] !== 0) awake[i] = 1;
        if (!present[i] || !awake[i] || invMass[i] === 0) continue;
        vx[i] *= air;
        if (selfG !== 0) {
          let ax = 0, ay = 0;
          for (let c = 0; c < selfMass.length; c++) {
            const m = selfMass[c];
            if (m === 0) continue;
            const ddx = selfX[c] - x[i], ddy = selfY[c] - y[i];
            const d2 = ddx * ddx + ddy * ddy + selfCellW * selfCellW * .25;
            const a = Math.min(selfG * m / d2, 26) / Math.sqrt(d2);
            ax += ddx * a; ay += ddy * a;
          }
          vx[i] += ax * dt; vy[i] += ay * dt;
          const medium = 1 / (1 + selfDamp * dt);
          vx[i] *= medium; vy[i] *= medium;
        } else if (gravK !== 0) {
          // Point mass with softening: a = k * r_hat / (r^2 + soft^2)
          let dx = gravX - x[i];
          const dy = gravY - y[i];
          // Across the seam the short way round is through the border, so a disc at the
          // right edge is pulled by a centre just past the left edge, not dragged the long
          // way round the chamber.
          if (wrap) {
            if (dx > chamberWidth * .5) dx -= chamberWidth;
            else if (dx < -chamberWidth * .5) dx += chamberWidth;
          }
          const d2 = dx * dx + dy * dy + gravSoftSq;
          // Cap the pull: an uncapped 1/r^2 turns the core into a pinball machine, flinging
          // discs out at hundreds of units per second and rattling for ever. A capped core
          // behaves like a body of uniform density instead.
          const accel = Math.min(gravK / d2, 26);
          const inv = accel / Math.sqrt(d2);
          vx[i] += dx * inv * dt;
          vy[i] += dy * inv * dt;
          // Several hundred discs falling into one point never settle without some drag:
          // they keep crashing together and the rattle never stops. A viscous medium
          // lets the ball settle into a body instead of a permanent collision cascade.
          const medium = 1 / (1 + 6 * dt);
          vx[i] *= medium;
          vy[i] *= medium;
        } else {
          vy[i] = (vy[i] + gravity * dt) * air;
        }
        spin[i] /= 1 + .35 * dt;
        // The plate drag is a floor-contact effect and it annihilates slow motion (it
        // removes a fixed speed per step, so anything slower than ~3 units/s is zeroed).
        // Without a floor — a point mass — it must not apply.
        if (surface && gravK === 0) {
          const speed = Math.sqrt(vx[i]*vx[i] + vy[i]*vy[i]);
          const slipDrop = surface * glassFriction * backingLoadPerMass * dt;
          const retained = speed ? Math.max(0, 1 - slipDrop / speed) : 0;
          vx[i] *= retained; vy[i] *= retained;
          const spinDrop = slipDrop * (4 / 3) / radii[i];
          spin[i] = Math.abs(spin[i]) <= spinDrop ? 0 : spin[i] - Math.sign(spin[i]) * spinDrop;
        }
      }
      if (floorGrip > 0) {
        // Rubber floor: a disc touching the floor loses roll as well as glide, so it
        // stops like a puck on a mat instead of skating for seconds.
        for (let i = 0; i < length; i++) {
          if (!present[i] || invMass[i] === 0) continue;
          if (floor - y[i] - radii[i] >= skin) continue;
          const damp = 1 / (1 + floorGrip * 9 * dt);
          vx[i] *= damp;
          spin[i] *= damp;
        }
      }
      if (wrap) {
        for (let i = 0; i < length; i++) {
          if (!present[i]) continue;
          if (x[i] < left) x[i] += chamberWidth;
          else if (x[i] >= right) x[i] -= chamberWidth;
        }
      }
      applyGrip();
      detect();
      for (let i = 0; i < length; i++) rim[i] = spin[i] * radii[i];
      // Sequential warm-start directly from contiguous dd* and dwSlot arrays (zero active[k] indirection).
      for (let m = 0; m < ddCount; m++) {
        const dn = ddN[m], dtangent = ddT[m];
        if (dn === 0 && dtangent === 0) continue;
        const i = ddI[m], j = ddJ[m], nx = ddNx[m], ny = ddNy[m];
        const ix = nx * dn - ny * dtangent, iy = ny * dn + nx * dtangent;
        const imI = invMass[i], imJ = invMass[j], ds = 2 * dtangent;
        vx[i] -= ix * imI; vy[i] -= iy * imI; rim[i] -= ds * imI;
        vx[j] += ix * imJ; vy[j] += iy * imJ; rim[j] -= ds * imJ;
      }
      for (let m = 0; m < dwCount; m++) {
        const k = dwSlot[m], dn = normal[k], dtangent = tangent[k];
        if (dn === 0 && dtangent === 0) continue;
        const i = a[k], j = b[k], nx = normalX[k], ny = normalY[k];
        const ix = nx * dn - ny * dtangent, iy = ny * dn + nx * dtangent;
        const imI = invMass[i];
        vx[i] -= ix * imI; vy[i] -= iy * imI; rim[i] -= 2 * dtangent * imI;
        if (j === -1) plateVelocity += dn * plateInvMass;
      }
      const canMpe = iterations >= 8 && ddCount > 32;
      for (let pass = 0; pass < iterations; pass++) {
        // Alternate traversal with Cryer PSOR (omega=1.35 -> 1.0 polish) + mid-solve Cone-MPE jump.
        const omega = pass < iterations - 2 ? 1.35 : 1;
        if (pass & 1) {
          for (let m = dwCount - 1; m >= 0; m--) solveWall(dwSlot[m], omega);
          psorBackward(ddCount, omega);
        } else {
          psorForward(ddCount, omega);
          for (let m = 0; m < dwCount; m++) solveWall(dwSlot[m], omega);
        }
        if (canMpe) {
          if (pass === 1) {
            for (let m = 0; m < ddCount; m++) { mpeN0[m] = ddN[m]; mpeT0[m] = ddT[m]; }
          } else if (pass === 3) {
            for (let m = 0; m < ddCount; m++) { mpeN1[m] = ddN[m]; mpeT1[m] = ddT[m]; }
          } else if (pass === 5) {
            coneMpeJump(ddCount);
          }
        }
      }
      for (let i = 0; i < length; i++) if (present[i] && awake[i]) spin[i] = rim[i] * invRadius[i];
      hasContact.fill(0);
      let plateForce = 0;
      // Single merged write-back + smoothing + slip pass over contiguous disc-disc arrays.
      for (let m = 0; m < ddCount; m++) {
        const k = ddSlot[m], i = ddI[m], j = ddJ[m];
        const nk = ddN[m], tk = ddT[m];
        normal[k] = nk;
        tangent[k] = tk;
        if (nk > 0) {
          hasContact[i] = 1;
          hasContact[j] = 1;
          if (slipEnergy < 12 && nk > .018) {
            const rvx = vx[j] - vx[i], rvy = vy[j] - vy[i];
            const vt = Math.abs(-rvx * ddNy[m] + rvy * ddNx[m] - rim[i] - rim[j]);
            if (vt > .08) slipEnergy = Math.min(12, slipEnergy + vt * nk * 18);
          }
        }
        if (fresh[k]) {
          smoothN[k] = nk; smoothT[k] = tk;
        } else {
          smoothN[k] += .25 * (nk - smoothN[k]);
          smoothT[k] += .25 * (tk - smoothT[k]);
        }
      }
      for (let m = 0; m < dwCount; m++) {
        const k = dwSlot[m], i = a[k], j = b[k];
        const nk = normal[k], tk = tangent[k];
        if (nk > 0) {
          hasContact[i] = 1;
          if (slipEnergy < 12 && nk > .018) {
            const vt = Math.abs(vx[i] * normalY[k] - vy[i] * normalX[k] - rim[i]);
            if (vt > .08) slipEnergy = Math.min(12, slipEnergy + vt * nk * 18);
          }
        }
        if (fresh[k]) {
          smoothN[k] = nk; smoothT[k] = tk;
        } else {
          smoothN[k] += .25 * (nk - smoothN[k]);
          smoothT[k] += .25 * (tk - smoothT[k]);
        }
        if (j === -1) plateForce += smoothN[k] * invDt;
      }
      for (let index = solveCount; index < contacts; index++) {
        const k = active[index];
        if (normal[k] > 0) {
          hasContact[a[k]] = 1;
          if (b[k] >= 0) hasContact[b[k]] = 1;
        }
        if (b[k] === -1) plateForce += smoothN[k] * invDt;
      }
      // Map live contact force on the jaw into a 0..100% load-cell reading.
      const liveLoad = Math.max(0, Math.min(100, plateForce / 4.2));
      plateLoad += .25 * (liveLoad - plateLoad);
      const limit = plateMin;
      if (plateAwake) {
        plate += plateVelocity * dt;
        if (plate > plateRest || plate < limit) {
          plate = Math.max(limit, Math.min(plateRest, plate)); plateVelocity = 0;
        }
      }
      let readyCount = 0, removedAny = false;
      for (let i = 0; i < length; i++) {
        if (!present[i] || !awake[i]) continue;
        if (invMass[i] === 0) {
          sleepTicks[i] = sleepThreshold;
          readyCount++;
          continue;
        }
        x[i] += vx[i] * dt; y[i] += vy[i] * dt; angle[i] += spin[i] * dt;
        if (!closed && y[i] - radii[i] > floor + 1) {
          remove(i);
          removedAny = true;
          continue;
        }
        const quiet = hasContact[i] && vx[i]*vx[i] + vy[i]*vy[i] < .0001 && Math.abs(spin[i]) * radii[i] < .01;
        sleepTicks[i] = quiet && grip?.id !== i ? Math.min(sleepThreshold, sleepTicks[i] + 1) : 0;
        if (sleepTicks[i] >= sleepThreshold) readyCount++;
      }
      if (compliantContacts) {
        for (let m = 0; m < ddCount; m++) {
          const i = ddI[m], j = ddJ[m];
          const force = ddN[m] / dt;
          ddSumR[m] -= Math.min(indentLimit[i], force * compliance[i]) + Math.min(indentLimit[j], force * compliance[j]);
          const minD = ddSumR[m] - posSlop;
          ddMinSq[m] = minD * minD;
        }
      }
      // Split-impulse projection keeps penetration beyond the elastic allowance from adding bounce.
      for (let pass = 0; pass < positionIterations; pass++) {
        if (pass & 1) {
          projectWalls(dwCount, true);
          projectDiscsBackward(ddCount, removedAny);
        } else {
          projectDiscsForward(ddCount, removedAny);
          projectWalls(dwCount, false);
        }
      }
      if (plateAwake && (plate > plateRest || plate < limit)) {
        plate = Math.max(limit, Math.min(plateRest, plate)); plateVelocity = 0;
      }
      // Put connected contact islands to sleep together so load-bearing equilibrium stays intact.
      if (readyCount > 0 || (plateAwake && !grip && Math.abs(plateVelocity) < .01)) {
        for (let i = 0; i < length; i++) {
          parent[i] = i;
          islandAwake[i] = present[i] && awake[i] && invMass[i] > 0 && sleepTicks[i] < sleepThreshold ? 1 : 0;
        }
        let plateRoot = -1;
        let plateBusy = Boolean(grip) || Math.abs(plateVelocity) >= .01 ||
          (plateTarget !== null && plateLoad < 1 && Math.abs(plate - plateTarget) > .003);
        for (let index = 0; index < solveCount; index++) {
          const k = active[index], i = a[k], j = b[k];
          if (j >= 0) {
            const ri = find(i), rj = find(j);
            if (ri !== rj) {
              parent[rj] = ri;
              islandAwake[ri] |= islandAwake[rj];
            }
          } else if (j === -1) {
            const ri = find(i);
            if (plateRoot < 0) plateRoot = ri;
            else {
              const rp = find(plateRoot);
              if (rp !== ri) {
                parent[ri] = rp;
                islandAwake[rp] |= islandAwake[ri];
              }
            }
          }
        }
        if (plateRoot >= 0) {
          const rp = find(plateRoot);
          if (plateBusy) islandAwake[rp] = 1;
          else if (islandAwake[rp]) plateBusy = true;
        }
        if (plateAwake && !plateBusy) {
          plateAwake = false;
          plateVelocity = 0;
        }
        let anyAwake = plateAwake || Boolean(grip);
        for (let i = 0; i < length; i++) {
          if (!present[i] || !awake[i]) continue;
          // With a point mass on, nothing is allowed to sleep: the sleep pass zeroes
          // velocities at the end of the step, which cancelled the pull every frame and
          // left a settled pile frozen under a running simulation.
          if (gravK === 0 && !islandAwake[find(i)]) {
            awake[i] = 0;
            sleepingCount++;
            vx[i] = vy[i] = spin[i] = 0;
          } else {
            anyAwake = true;
          }
        }
        if (!anyAwake) resting = true;
      }
    }

    return {
      add, remove, step, x, y, vx, vy, spin, angle, present, awake, hasContact, cellY, radius,
      setSelfGravity(strength = 0) {
        selfG = strength;
        resting = false;
        wakeAll();
      },
      setGravity({ center = null, strength = 0 } = {}) {
        gravX = center ? center.x : 0;
        gravY = center ? center.y : 0;
        gravK = center ? strength : 0;
        resting = false;
        wakeAll();
      },
      setTop(value) {
        top = value;
        if (topPusher) {
          const parked = plateTarget === null && pressure === 0 && plate >= plateRest - .003;
          plateRest = Math.max(plateMin, -top - .46);
          plate = parked ? plateRest : Math.min(plate, plateRest);
          if (plateTarget !== null) plateTarget = Math.min(plateTarget, plateRest);
        }
        const needed = Math.ceil((floor - value) * invCell) + 6;
        if (needed > rows) {
          rows = needed;
          grid = new Int32Array(cols * rows);
        }
        verletValid = false;
        wakeAll();
      },
      enableCompliance() {
        if (!realisticDisks || compliantContacts) return;
        compliantContacts = true;
        wakeAll();
      },
      setPressure(value) { pressure = Math.max(0, Math.min(100, value)); plateTarget = null; wakeAll(); },
      setPlateTarget(target) {
        plateTarget = Math.max(plateMin, Math.min(plateRest, target));
        wakePlate();
      },
      lockVise() {
        if (plateTarget === null) return;
        // Preserve elastic clamping preload (~0.14u) without phantom lunge travel if the arch yields.
        if (plateTarget < plate - .14) plateTarget = plate - .14;
      },
      setFriction(value) { surface = Math.max(0, Math.min(100, value)) / 100; wakeAll(); },
      releaseFloor(leftEdge = -1e9, rightEdge = 1e9) {
        closed = false;
        gateLeft = leftEdge;
        gateRight = rightEdge;
        gate2Left = 1e9;
        gate2Right = -1e9;
        verletValid = false;
        wakeAll();
      },
      releaseFloor2(l1, r1, l2, r2) {
        closed = false;
        gateLeft = l1;
        gateRight = r1;
        gate2Left = l2;
        gate2Right = r2;
        verletValid = false;
        wakeAll();
      },
      grab(id, targetX, targetY) {
        if (!present[id]) return;
        wakeBody(id);
        const rx = targetX - x[id], ry = targetY - y[id];
        const c = Math.cos(angle[id]), s = Math.sin(angle[id]);
        grip = { id, ux: c*rx + s*ry, uy: c*ry - s*rx, targetX, targetY };
      },
      dragTo(targetX, targetY) { if (grip) { grip.targetX = targetX; grip.targetY = targetY; } },
      releaseGrip() { grip = null; },
      forEachContact(fn) {
        const invDt = 1 / dt;
        for (let index = 0; index < contacts; index++) {
          const k = active[index], i = a[k], j = b[k];
          const sn = smoothN[k];
          if (sn <= 0 || !present[i] || (j >= 0 && !present[j])) continue;
          const nx = normalX[k], ny = normalY[k], st = smoothT[k];
          const rI = radii[i];
          fn(i, j, x[i] + nx * rI, y[i] + ny * rI, (nx * sn - ny * st) * invDt,
            (ny * sn + nx * st) * invDt, sn * invDt, nx, ny);
        }
      },
      packLoads(slotOf, stressScaleOf, diskLoads, loadCounts, maxLoads, paths) {
        const invDt = 1 / dt;
        const stride = maxLoads * 4;
        let pathCount = 0;
        const pathLimit = paths ? paths.i.length : 0;
        for (let index = 0; index < contacts; index++) {
          const k = active[index], i = a[k], j = b[k];
          const sn = smoothN[k];
          if (sn <= 0 || !present[i] || (j >= 0 && !present[j])) continue;
          const nx = normalX[k], ny = normalY[k], st = smoothT[k];
          const fx = (nx * sn - ny * st) * invDt;
          const fy = (ny * sn + nx * st) * invDt;
          if (paths && pathCount < pathLimit) {
            const p = pathCount++;
            paths.i[p] = paths.idOf[i];
            paths.j[p] = j >= 0 ? paths.idOf[j] : j;
            const rI = radii[i];
            paths.x[p] = x[i] + nx * rI;
            paths.y[p] = y[i] + ny * rI;
            paths.compression[p] = sn * invDt;
            paths.flags[p] = 1;
          }
          const f2 = fx * fx + fy * fy;
          if (f2 < .04) continue;
          const slotI = slotOf[i];
          if (slotI >= 0) {
            const scale = stressScaleOf[i];
            const c = loadCounts[slotI], start = slotI * stride;
            let offset = start + c * 4;
            if (c === maxLoads) {
              let weakest = f2 * scale * scale;
              for (let p = start, end = start + stride; p < end; p += 4) {
                const ox = diskLoads[p + 2], oy = diskLoads[p + 3], s = ox * ox + oy * oy;
                if (s < weakest) { weakest = s; offset = p; }
              }
              if (offset >= start + stride) offset = -1;
            }
            if (offset >= 0) {
              const radiusFraction = realisticDisks
                ? 1 - Math.min(indentLimit[i], sn * invDt * compliance[i]) * invRadius[i] : 1;
              diskLoads[offset] = nx * radiusFraction;
              diskLoads[offset + 1] = ny * radiusFraction;
              diskLoads[offset + 2] = -fx * scale;
              diskLoads[offset + 3] = -fy * scale;
              if (c < maxLoads) loadCounts[slotI] = c + 1;
            }
          }
          if (j >= 0) {
            const slotJ = slotOf[j];
            if (slotJ >= 0) {
              const scale = stressScaleOf[j];
              const c = loadCounts[slotJ], start = slotJ * stride;
              let offset = start + c * 4;
              if (c === maxLoads) {
                let weakest = f2 * scale * scale;
                for (let p = start, end = start + stride; p < end; p += 4) {
                  const ox = diskLoads[p + 2], oy = diskLoads[p + 3], s = ox * ox + oy * oy;
                  if (s < weakest) { weakest = s; offset = p; }
                }
                if (offset >= start + stride) offset = -1;
              }
              if (offset >= 0) {
                const radiusFraction = realisticDisks
                  ? 1 - Math.min(indentLimit[j], sn * invDt * compliance[j]) * invRadius[j] : 1;
                diskLoads[offset] = -nx * radiusFraction;
                diskLoads[offset + 1] = -ny * radiusFraction;
                diskLoads[offset + 2] = fx * scale;
                diskLoads[offset + 3] = fy * scale;
                if (c < maxLoads) loadCounts[slotJ] = c + 1;
              }
            }
          }
        }
        return pathCount;
      },
      takeAudioEvents() {
        let best = 0;
        for (let s = 1; s < 3; s++) if (impStr[s] > impStr[best]) best = s;
        const impacts = audioOut.impacts;
        impacts.length = 0;
        for (let s = 0; s < 3; s++) {
          if (impStr[s] > 0) {
            const slot = impactPool[impacts.length];
            slot.strength = impStr[s]; slot.x = impX[s]; slot.radius = impRad[s]; slot.wall = impWall[s];
            impacts.push(slot);
          }
        }
        audioOut.impactStrength = impStr[best];
        audioOut.impactX = impX[best];
        audioOut.impactRadius = impRad[best];
        audioOut.impactWall = impWall[best];
        audioOut.slipEnergy = slipEnergy;
        impStr.fill(0);
        slipEnergy = 0;
        return audioOut;
      },
      captureState() {
        const cLen = length * slotsPerBody;
        return {
          length, count, contacts, prevContacts, tick, closed,
          resting, plateAwake, sleepingCount,
          gateLeft, gateRight, gate2Left, gate2Right,
          plate, plateVelocity, pressure, surface, plateTarget, plateLoad, compliantContacts,
          freeIds: freeIds.slice(),
          x: x.slice(0, length), y: y.slice(0, length),
          vx: vx.slice(0, length), vy: vy.slice(0, length),
          spin: spin.slice(0, length), angle: angle.slice(0, length),
          radii: radii.slice(0, length), invRadius: invRadius.slice(0, length),
          invMass: invMass.slice(0, length), invInertia: invInertia.slice(0, length),
          rim: rim.slice(0, length),
          compliance: compliance ? compliance.slice(0, length) : null,
          indentLimit: indentLimit ? indentLimit.slice(0, length) : null,
          present: present.slice(0, length), awake: awake.slice(0, length),
          sleepTicks: sleepTicks.slice(0, length), hasContact: hasContact.slice(0, length),
          slotCount: slotCount.slice(0, length),
          a: a.slice(0, cLen), b: b.slice(0, cLen), seen: seen.slice(0, cLen),
          normalX: normalX.slice(0, cLen), normalY: normalY.slice(0, cLen),
          normal: normal.slice(0, cLen), tangent: tangent.slice(0, cLen),
          smoothN: smoothN.slice(0, cLen), smoothT: smoothT.slice(0, cLen),
          invNorm: invNorm.slice(0, cLen), invTan: invTan.slice(0, cLen),
          bias: bias.slice(0, cLen), friction: friction.slice(0, cLen),
          fresh: fresh.slice(0, cLen),
          active: active.slice(0, contacts),
          prevActive: prevActive.slice(0, prevContacts),
          verletValid, refPlate, vlCount, vwCount,
          refX: refX.slice(0, length), refY: refY.slice(0, length),
          vlI: vlI.slice(0, vlCount), vlJ: vlJ.slice(0, vlCount), vlSlot: vlSlot.slice(0, vlCount),
          vlSumR: vlSumR.slice(0, vlCount), vlSkinSq: vlSkinSq.slice(0, vlCount),
          vlInvN: vlInvN.slice(0, vlCount), vlMinSq: vlMinSq.slice(0, vlCount),
          vwI: vwI.slice(0, vwCount), vwWall: vwWall.slice(0, vwCount)
        };
      },
      restoreState(s) {
        if (!s) return false;
        present.fill(0); awake.fill(0); sleepTicks.fill(0); hasContact.fill(0); slotCount.fill(0);
        b.fill(-99); seen.fill(0); fresh.fill(0);
        length = s.length; count = s.count; contacts = s.contacts; prevContacts = s.prevContacts;
        solveCount = ddCount = dwCount = 0;
        tick = s.tick; closed = s.closed;
        resting = s.resting; plateAwake = s.plateAwake; sleepingCount = s.sleepingCount;
        gateLeft = s.gateLeft; gateRight = s.gateRight; gate2Left = s.gate2Left; gate2Right = s.gate2Right;
        plate = s.plate; plateVelocity = s.plateVelocity; pressure = s.pressure; surface = s.surface;
        plateTarget = s.plateTarget; plateLoad = s.plateLoad; compliantContacts = s.compliantContacts;
        freeIds.length = 0;
        for (let k = 0; k < s.freeIds.length; k++) freeIds.push(s.freeIds[k]);
        x.set(s.x); y.set(s.y); vx.set(s.vx); vy.set(s.vy);
        spin.set(s.spin); angle.set(s.angle);
        radii.set(s.radii); invRadius.set(s.invRadius);
        invMass.set(s.invMass); invInertia.set(s.invInertia); rim.set(s.rim);
        if (compliance && s.compliance) compliance.set(s.compliance);
        if (indentLimit && s.indentLimit) indentLimit.set(s.indentLimit);
        present.set(s.present); awake.set(s.awake);
        sleepTicks.set(s.sleepTicks); hasContact.set(s.hasContact); slotCount.set(s.slotCount);
        a.set(s.a); b.set(s.b); seen.set(s.seen);
        normalX.set(s.normalX); normalY.set(s.normalY);
        normal.set(s.normal); tangent.set(s.tangent);
        smoothN.set(s.smoothN); smoothT.set(s.smoothT);
        invNorm.set(s.invNorm); invTan.set(s.invTan);
        bias.set(s.bias); friction.set(s.friction); fresh.set(s.fresh);
        active.set(s.active); prevActive.set(s.prevActive);
        verletValid = Boolean(s.verletValid);
        refPlate = s.refPlate; vlCount = s.vlCount; vwCount = s.vwCount;
        refX.set(s.refX); refY.set(s.refY);
        vlI.set(s.vlI); vlJ.set(s.vlJ); vlSlot.set(s.vlSlot);
        vlSumR.set(s.vlSumR); vlSkinSq.set(s.vlSkinSq);
        vlInvN.set(s.vlInvN); vlMinSq.set(s.vlMinSq);
        vwI.set(s.vwI); vwWall.set(s.vwWall);
        grip = null;
        impStr.fill(0);
        slipEnergy = 0;
        return true;
      },
      get count() { return count; }, get contacts() { return contacts; }, get rig() { return { wrap, gravX, gravY, gravK, floorGrip, resting, sleepingCount, x0: x[0], y0: y[0], vx0: vx[0], vy0: vy[0], awake0: awake[0] }; },
      get size() { return length; }, get plate() { return plate; }, get plateVelocity() { return plateVelocity; },
      get plateLoad() { return plateLoad; }, get resting() { return resting; }, get timeStep() { return dt; }
    };
  }
  if (typeof module === 'object') module.exports = { createCircleSolver };
  else root.forceCircleSolver = { createCircleSolver };
})(globalThis);
