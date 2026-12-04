/* Sequential impulses for discs in an axis-aligned tray. Positive y points down. */
(function (root) {
  function createCircleSolver({ capacity = 1200, left, right, top, floor, radius, gravity = 9 }) {
    const dt = 1 / 120;
    const skin = radius * .12;
    const cols = Math.ceil((right - left) / (radius * 2 + skin)) + 2;
    const cell = radius * 2 + skin;
    let rows = Math.ceil((floor - top) / cell) + 4;
    let grid = new Int32Array(cols * rows);
    const next = new Int32Array(capacity);
    const x = new Float64Array(capacity), y = new Float64Array(capacity);
    const vx = new Float64Array(capacity), vy = new Float64Array(capacity);
    const spin = new Float64Array(capacity), angle = new Float64Array(capacity);
    const present = new Uint8Array(capacity);
    const awake = new Uint8Array(capacity), sleepTicks = new Uint8Array(capacity);
    const hasContact = new Uint8Array(capacity);
    let resting = false, plateAwake = true, sleepingCount = 0;
    const radii = new Float64Array(capacity);
    const invMass = new Float64Array(capacity), invInertia = new Float64Array(capacity);
    const air = 1 / (1 + .22 * dt);
    const iterations = capacity > 5000 ? 8 : capacity > 2200 ? 12 : 18;
    const positionIterations = capacity > 5000 ? 2 : capacity > 2200 ? 3 : 4;
    const maxContacts = capacity * 8;
    const a = new Int32Array(maxContacts), b = new Int32Array(maxContacts);
    const normalX = new Float64Array(maxContacts), normalY = new Float64Array(maxContacts);
    const normal = new Float64Array(maxContacts), tangent = new Float64Array(maxContacts);
    let active = new Int32Array(maxContacts), prevActive = new Int32Array(maxContacts);
    const frozen = new Int32Array(maxContacts);
    const invNorm = new Float64Array(maxContacts), invTan = new Float64Array(maxContacts);
    const smoothN = new Float64Array(maxContacts), smoothT = new Float64Array(maxContacts);
    const bias = new Float64Array(maxContacts), friction = new Float64Array(maxContacts);
    const px = new Float64Array(maxContacts), py = new Float64Array(maxContacts);
    const cached = null;
    // Zero-GC flat open-addressed contact cache (power-of-2 size >= 2 * maxContacts).
    let hashSize = 1;
    while (hashSize < maxContacts * 2) hashSize <<= 1;
    const hashMask = hashSize - 1;
    const hashKeys = new Float64Array(hashSize).fill(-1);
    const hashSlots = new Int32Array(hashSize).fill(-1);
    const cacheKeys = new Float64Array(maxContacts);
    const cacheBuckets = new Int32Array(maxContacts);
    const fresh = new Uint8Array(maxContacts);
    const seen = new Int32Array(maxContacts);
    const unused = [];
    const freeIds = [];
    let contacts = 0, solveCount = 0, prevContacts = 0, tick = 0, used = 0, length = 0, count = 0, closed = true;

    function hashGet(key) {
      let bucket = ((Math.imul(key | 0, 2654435761) ^ Math.imul((key / 4294967296) | 0, 2246822519)) >>> 0) & hashMask;
      while (true) {
        const stored = hashKeys[bucket];
        if (stored === key) return hashSlots[bucket];
        if (stored < 0) return -1;
        bucket = (bucket + 1) & hashMask;
      }
    }

    function hashSet(key, slot) {
      let bucket = ((Math.imul(key | 0, 2654435761) ^ Math.imul((key / 4294967296) | 0, 2246822519)) >>> 0) & hashMask;
      while (hashKeys[bucket] >= 0 && hashKeys[bucket] !== key) bucket = (bucket + 1) & hashMask;
      hashKeys[bucket] = key;
      hashSlots[bucket] = slot;
      cacheBuckets[slot] = bucket;
    }

    function hashDelete(slot) {
      let bucket = cacheBuckets[slot];
      if (hashKeys[bucket] !== cacheKeys[slot]) {
        // Fallback linear probe if prior deletions shifted it.
        const key = cacheKeys[slot];
        bucket = ((Math.imul(key | 0, 2654435761) ^ Math.imul((key / 4294967296) | 0, 2246822519)) >>> 0) & hashMask;
        while (hashKeys[bucket] >= 0 && hashKeys[bucket] !== key) bucket = (bucket + 1) & hashMask;
        if (hashKeys[bucket] !== key) return;
      }
      // Backward-shift deletion preserves open-addressing probe chains with zero tombstones.
      let hole = bucket;
      while (true) {
        const nextBucket = (hole + 1) & hashMask;
        const nextKey = hashKeys[nextBucket];
        if (nextKey < 0) {
          hashKeys[hole] = -1;
          hashSlots[hole] = -1;
          return;
        }
        const ideal = ((Math.imul(nextKey | 0, 2654435761) ^ Math.imul((nextKey / 4294967296) | 0, 2246822519)) >>> 0) & hashMask;
        const distHole = (hole - ideal) & hashMask;
        const distNext = (nextBucket - ideal) & hashMask;
        if (distHole < distNext) {
          hashKeys[hole] = nextKey;
          const movedSlot = hashSlots[nextBucket];
          hashSlots[hole] = movedSlot;
          cacheBuckets[movedSlot] = hole;
          hole = nextBucket;
        } else {
          // Continue scanning forward to check if a later key wraps past hole.
          let scan = (nextBucket + 1) & hashMask;
          let shifted = false;
          while (hashKeys[scan] >= 0) {
            const sk = hashKeys[scan];
            const sIdeal = ((Math.imul(sk | 0, 2654435761) ^ Math.imul((sk / 4294967296) | 0, 2246822519)) >>> 0) & hashMask;
            if (((hole - sIdeal) & hashMask) < ((scan - sIdeal) & hashMask)) {
              hashKeys[hole] = sk;
              const ms = hashSlots[scan];
              hashSlots[hole] = ms;
              cacheBuckets[ms] = hole;
              hole = scan;
              shifted = true;
              break;
            }
            scan = (scan + 1) & hashMask;
          }
          if (!shifted) {
            hashKeys[hole] = -1;
            hashSlots[hole] = -1;
            return;
          }
        }
      }
    }
    const plateRest = right - .46;
    let plate = plateRest, plateVelocity = 0, pressure = 45, surface = 0, grip = null;
    let plateTarget = null, plateLoad = 0;
    const plateInvMass = 1 / 4.4;
    // Per-snapshot top-3 spatially distinct impacts + tangential slip accumulated at 120 Hz.
    const impStr = new Float64Array(3), impX = new Float64Array(3), impRad = new Float64Array(3);
    const impWall = new Uint8Array(3);
    let slipEnergy = 0;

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

    function add(cx, cy, r = radius) {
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
      present[id] = awake[id] = 1;
      sleepTicks[id] = 0;
      x[id] = cx; y[id] = cy;
      radii[id] = Math.min(radius, r);
      invMass[id] = 1 / (Math.PI * radii[id] * radii[id]);
      invInertia[id] = 2 * invMass[id] / (radii[id] * radii[id]);
      vx[id] = vy[id] = spin[id] = angle[id] = 0;
      return id;
    }

    function remove(id) {
      if (!present[id]) return;
      if (!awake[id]) sleepingCount--;
      present[id] = awake[id] = hasContact[id] = 0;
      sleepTicks[id] = 0;
      freeIds.push(id);
      resting = false;
      count--;
      if (grip?.id === id) grip = null;
    }

    function contact(i, j, nx, ny, separation) {
      if (separation >= skin || solveCount >= maxContacts) return;
      const key = i * (capacity + 8) + j + 6;
      let slot = hashGet(key);
      const newContact = slot < 0 || seen[slot] !== tick - 1;
      if (slot < 0) {
        if (!unused.length && used >= maxContacts) return;
        slot = unused.pop() ?? used++;
        cacheKeys[slot] = key;
        hashSet(key, slot);
        normal[slot] = tangent[slot] = 0;
      } else if (seen[slot] !== tick - 1) normal[slot] = tangent[slot] = 0;
      if (j >= 0 && (!awake[i] || !awake[j])) {
        wakeBody(i); wakeBody(j);
      } else if (j === -1 && !plateAwake) {
        wakePlate();
      }
      fresh[slot] = Number(newContact);
      seen[slot] = tick;
      active[solveCount++] = slot;
      a[slot] = i; b[slot] = j; normalX[slot] = nx; normalY[slot] = ny;
      px[slot] = x[i] + nx * radii[i]; py[slot] = y[i] + ny * radii[i];
      // Split-impulse: resolve normal overlaps purely in position space (zero jelly velocity injection).
      // Only deep emergency overlaps (>8% radius) add a gentle velocity push.
      let targetBias = separation > 0
        ? -separation / dt
        : separation < -radius * .08 ? Math.min(radius * 12, -.06 * (separation + radius * .08) / dt) : 0;
      if (normal[slot] === 0) {
        const jx = j >= 0 ? vx[j] : j === -1 ? plateVelocity : 0;
        const jy = j >= 0 ? vy[j] : 0;
        const vn = (jx - vx[i]) * nx + (jy - vy[i]) * ny;
        const hit = -vn;
        // Only apply restitution when at least one disc was airborne (never inside a loaded pile).
        if (hit > .36 && separation <= hit * dt) {
          if ((!hasContact[i] || (j >= 0 && !hasContact[j])) && j !== -1 && vn < -1.15) {
            const bounce = -.22 * (vn + 1.15);
            if (bounce > targetBias) targetBias = bounce;
          }
          const radNorm = Math.max(0, Math.min(1, (radii[i] / Math.max(1e-4, radius) - .72) / .28));
          recordImpact(hit, px[slot], radNorm, j < 0 ? 1 : 0);
        }
      }
      bias[slot] = targetBias;
      friction[slot] = j >= 0 ? .61 : j === -1 ? .43 : .46;
    }

    function cellX(value) { return Math.max(0, Math.min(cols - 1, Math.floor((value - left) / cell))); }
    function cellY(value) { return Math.max(0, Math.min(rows - 1, Math.floor((floor - value) / cell))); }

    function detect() {
      let frozenCount = 0;
      if (sleepingCount > 0) {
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
      for (let i = 0; i < length; i++) {
        if (!present[i]) continue;
        const index = cellX(x[i]) + cols * cellY(y[i]);
        next[i] = grid[index];
        grid[index] = i;
      }
      if (plateAwake && sleepingCount > 0) {
        // Wake any sleeping disc the moving vise jaw sweeps into.
        for (let i = 0; i < length; i++) {
          if (present[i] && !awake[i] && plate - x[i] - radii[i] < skin) wakeBody(i);
        }
      }
      const reach = 2 * radius + skin, reachSq = reach * reach;
      const allAwake = sleepingCount === 0;
      for (let i = 0; i < length; i++) {
        if (!present[i] || !awake[i]) continue;
        const cx = cellX(x[i]), cy = cellY(y[i]);
        for (let row = Math.max(0, cy - 1); row <= Math.min(rows - 1, cy + 1); row++) {
          const base = row * cols;
          for (let col = Math.max(0, cx - 1); col <= Math.min(cols - 1, cx + 1); col++) {
            if (allAwake) {
              for (let j = grid[base + col]; j > i; j = next[j]) {
                const dx = x[j] - x[i], dy = y[j] - y[i];
                const d2 = dx*dx + dy*dy;
                if (d2 >= reachSq) continue;
                const d = Math.sqrt(d2);
                contact(i, j, d ? dx/d : 1, d ? dy/d : 0, d - radii[i] - radii[j]);
              }
            } else {
              for (let j = grid[base + col]; j >= 0; j = next[j]) {
                if (j === i || (awake[j] && j <= i)) continue;
                const dx = x[j] - x[i], dy = y[j] - y[i];
                const d2 = dx*dx + dy*dy;
                if (d2 >= reachSq) continue;
                const d = Math.sqrt(d2);
                const nx = d ? dx/d : 1, ny = d ? dy/d : 0;
                if (i < j) contact(i, j, nx, ny, d - radii[i] - radii[j]);
                else contact(j, i, -nx, -ny, d - radii[i] - radii[j]);
              }
            }
          }
        }
        contact(i, -2, -1, 0, x[i] - left - radii[i]);
        contact(i, -1, 1, 0, plate - x[i] - radii[i]);
        contact(i, -5, 0, -1, y[i] - top - radii[i]);
        if (closed) contact(i, -4, 0, 1, floor - y[i] - radii[i]);
      }
      contacts = solveCount;
      for (let idx = 0; idx < frozenCount && contacts < maxContacts; idx++) active[contacts++] = frozen[idx];
    }

    function solve(k) {
      const i = a[k], j = b[k], nx = normalX[k], ny = normalY[k];
      const jx = j >= 0 ? vx[j] : j === -1 ? plateVelocity : 0;
      const jy = j >= 0 ? vy[j] : 0;
      const rn = (jx - vx[i])*nx + (jy - vy[i])*ny;
      const oldNormal = normal[k];
      const nextNormal = Math.max(0, oldNormal + (bias[k] - rn) * invNorm[k]);
      normal[k] = nextNormal;
      const dn = nextNormal - oldNormal;
      const ix = nx * dn, iy = ny * dn;
      vx[i] -= ix * invMass[i]; vy[i] -= iy * invMass[i];
      if (j >= 0) {
        vx[j] += ix * invMass[j]; vy[j] += iy * invMass[j];
      } else if (j === -1) plateVelocity += ix * plateInvMass;
      const rvx = (j >= 0 ? vx[j] : j === -1 ? plateVelocity : 0) - vx[i];
      const rvy = (j >= 0 ? vy[j] : 0) - vy[i];
      const rt = -rvx*ny + rvy*nx - radii[i] * spin[i] - (j >= 0 ? radii[j] * spin[j] : 0);
      const oldTangent = tangent[k], limit = nextNormal * friction[k];
      const nextTangent = Math.max(-limit, Math.min(limit, oldTangent - rt * invTan[k]));
      tangent[k] = nextTangent;
      const delta = nextTangent - oldTangent;
      const tx = -ny * delta, ty = nx * delta;
      vx[i] -= tx * invMass[i]; vy[i] -= ty * invMass[i];
      spin[i] -= radii[i] * delta * invInertia[i];
      if (j >= 0) {
        vx[j] += tx * invMass[j]; vy[j] += ty * invMass[j];
        spin[j] -= radii[j] * delta * invInertia[j];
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
      if (resting) return;
      tick++;
      const swap = prevActive; prevActive = active; active = swap;
      prevContacts = contacts;
      contacts = solveCount = 0;
      if (plateAwake) {
        if (plateTarget !== null) {
          // Critically damped, force- and speed-limited bench leadscrew servo tracking plateTarget 1:1.
          const rawForce = 480 * (plate - plateTarget) + 78 * plateVelocity;
          const force = Math.max(-220, Math.min(480, rawForce));
          plateVelocity = Math.max(-5, Math.min(5, (plateVelocity - dt * force * plateInvMass) / (1 + 4 * dt)));
        } else {
          const force = pressure * 1.9 + .12 * Math.max(0, pressure - 55) ** 2;
          plateVelocity = (plateVelocity + dt * (13 * (plateRest - plate) - force) * plateInvMass) / (1 + 12 * dt);
        }
      }
      for (let i = 0; i < length; i++) {
        if (!present[i] || !awake[i]) continue;
        vx[i] *= air;
        vy[i] = (vy[i] + gravity * dt) * air;
        spin[i] /= 1 + .35 * dt;
        if (surface) {
          const speed = Math.sqrt(vx[i]*vx[i] + vy[i]*vy[i]);
          const retained = speed ? Math.max(0, 1 - surface * 2.8 * dt / speed) : 0;
          vx[i] *= retained; vy[i] *= retained;
          const spinDrop = surface * 2.8 * (4 / 3) * dt / radii[i];
          spin[i] = Math.abs(spin[i]) <= spinDrop ? 0 : spin[i] - Math.sign(spin[i]) * spinDrop;
        }
      }
      applyGrip();
      detect();
      for (let index = 0; index < solveCount; index++) {
        const k = active[index], i = a[k], j = b[k];
        const masses = invMass[i] + (j >= 0 ? invMass[j] : 0);
        invNorm[k] = 1 / (masses + (j === -1 ? plateInvMass : 0));
        invTan[k] = 1 / (masses * 3);
        const dn = normal[k], dtangent = tangent[k];
        if (dn || dtangent) {
          const nx = normalX[k], ny = normalY[k];
          const ix = nx * dn - ny * dtangent, iy = ny * dn + nx * dtangent;
          vx[i] -= ix * invMass[i]; vy[i] -= iy * invMass[i];
          spin[i] -= radii[i] * dtangent * invInertia[i];
          if (j >= 0) {
            vx[j] += ix * invMass[j]; vy[j] += iy * invMass[j];
            spin[j] -= radii[j] * dtangent * invInertia[j];
          } else if (j === -1) plateVelocity += ix * plateInvMass;
        }
      }
      if ((tick & 3) === 0) {
        for (let k = 0; k < used; k++) {
          if (seen[k] && tick - seen[k] > 4) {
            hashDelete(k);
            seen[k] = 0;
            unused.push(k);
          }
        }
      }
      for (let pass = 0; pass < iterations; pass++) {
        // Alternate traversal so contact correction propagates both ways across a dense pile.
        if (pass & 1) {
          for (let index = solveCount - 1; index >= 0; index--) solve(active[index]);
        } else {
          for (let index = 0; index < solveCount; index++) solve(active[index]);
        }
      }
      hasContact.fill(0);
      let plateForce = 0;
      for (let index = 0; index < solveCount; index++) {
        const k = active[index], i = a[k], j = b[k];
        if (normal[k] > 0) {
          hasContact[i] = 1;
          if (j >= 0) hasContact[j] = 1;
          // Track high-load tangential slip for dry granular creak/snap acoustic feedback.
          if (normal[k] > .018) {
            const rvx = (j >= 0 ? vx[j] : j === -1 ? plateVelocity : 0) - vx[i];
            const rvy = (j >= 0 ? vy[j] : 0) - vy[i];
            const vt = Math.abs(-rvx * normalY[k] + rvy * normalX[k] - radii[i] * spin[i] - (j >= 0 ? radii[j] * spin[j] : 0));
            if (vt > .08) slipEnergy = Math.min(12, slipEnergy + vt * normal[k] * 18);
          }
        }
        // A newly detected contact starts at its first solved force.
        if (fresh[k]) {
          smoothN[k] = normal[k]; smoothT[k] = tangent[k];
        } else {
          smoothN[k] += .25 * (normal[k] - smoothN[k]);
          smoothT[k] += .25 * (tangent[k] - smoothT[k]);
        }
        if (j === -1) plateForce += smoothN[k] / dt;
      }
      for (let index = solveCount; index < contacts; index++) {
        const k = active[index];
        if (normal[k] > 0) {
          hasContact[a[k]] = 1;
          if (b[k] >= 0) hasContact[b[k]] = 1;
        }
        if (b[k] === -1) plateForce += smoothN[k] / dt;
      }
      // Map live contact force on the jaw into a 0..100% load-cell reading.
      const liveLoad = Math.max(0, Math.min(100, plateForce / 4.2));
      plateLoad += .25 * (liveLoad - plateLoad);
      const limit = left + 1.2;
      if (plateAwake) {
        plate += plateVelocity * dt;
        if (plate > plateRest || plate < limit) {
          plate = Math.max(limit, Math.min(plateRest, plate)); plateVelocity = 0;
        }
      }
      let readyCount = 0;
      for (let i = 0; i < length; i++) {
        if (!present[i] || !awake[i]) continue;
        x[i] += vx[i] * dt; y[i] += vy[i] * dt; angle[i] += spin[i] * dt;
        if (!closed && y[i] - radii[i] > floor + 1) {
          remove(i);
          continue;
        }
        const quiet = hasContact[i] && vx[i]*vx[i] + vy[i]*vy[i] < .0001 && Math.abs(spin[i]) * radii[i] < .01;
        sleepTicks[i] = quiet && grip?.id !== i ? Math.min(30, sleepTicks[i] + 1) : 0;
        if (sleepTicks[i] >= 30) readyCount++;
      }
      // Split-impulse nonlinear Gauss-Seidel position projection: keeps discs rigid without adding bounce energy.
      for (let pass = 0; pass < positionIterations; pass++) {
        const reverse = (pass & 1) === 1;
        for (let stepIdx = 0; stepIdx < solveCount; stepIdx++) {
          const k = active[reverse ? solveCount - 1 - stepIdx : stepIdx];
          const i = a[k], j = b[k];
          if (!present[i] || (j >= 0 && !present[j])) continue;
          let sep, nx = normalX[k], ny = normalY[k];
          if (j >= 0) {
            const dx = x[j] - x[i], dy = y[j] - y[i];
            const d2 = dx * dx + dy * dy;
            const minDist = radii[i] + radii[j] - radius * .002;
            if (d2 >= minDist * minDist) continue;
            const d = Math.sqrt(d2);
            if (d > 1e-6) { nx = dx / d; ny = dy / d; }
            sep = d - radii[i] - radii[j];
          } else if (j === -2) {
            sep = x[i] - left - radii[i];
          } else if (j === -1) {
            sep = plate - x[i] - radii[i];
          } else if (j === -5) {
            sep = y[i] - top - radii[i];
          } else {
            if (!closed) continue;
            sep = floor - y[i] - radii[i];
          }
          const overlap = -(sep + radius * .002);
          if (overlap <= 0) continue;
          const push = Math.min(radius * .25, overlap * .42) * invNorm[k];
          x[i] -= nx * push * invMass[i];
          y[i] -= ny * push * invMass[i];
          if (j >= 0) {
            x[j] += nx * push * invMass[j];
            y[j] += ny * push * invMass[j];
          } else if (j === -1 && plateAwake) {
            plate += nx * push * plateInvMass;
          }
        }
      }
      if (plateAwake && (plate > plateRest || plate < limit)) {
        plate = Math.max(limit, Math.min(plateRest, plate)); plateVelocity = 0;
      }
      // Put connected contact islands to sleep together so load-bearing equilibrium stays intact.
      if (readyCount > 0 || (plateAwake && !grip && Math.abs(plateVelocity) < .01)) {
        for (let i = 0; i < length; i++) {
          parent[i] = i;
          islandAwake[i] = present[i] && awake[i] && sleepTicks[i] < 30 ? 1 : 0;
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
          if (!islandAwake[find(i)]) {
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
      setTop(value) {
        top = value;
        const needed = Math.ceil((floor - value) / cell) + 4;
        if (needed > rows) {
          rows = needed;
          grid = new Int32Array(cols * rows);
        }
        wakeAll();
      },
      setPressure(value) { pressure = Math.max(0, Math.min(100, value)); plateTarget = null; wakeAll(); },
      setPlateTarget(targetX) {
        plateTarget = Math.max(left + 1.2, Math.min(plateRest, targetX));
        wakePlate();
      },
      lockVise() {
        if (plateTarget === null) return;
        // Preserve elastic clamping preload (~0.14u) without phantom lunge travel if the arch yields.
        if (plateTarget < plate - .14) plateTarget = plate - .14;
      },
      setFriction(value) { surface = Math.max(0, Math.min(100, value)) / 100; wakeAll(); },
      releaseFloor() { closed = false; wakeAll(); },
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
        for (let index = 0; index < contacts; index++) {
          const k = active[index], i = a[k], j = b[k];
          if (smoothN[k] <= 0 || !present[i] || (j >= 0 && !present[j])) continue;
          fn(i, j, px[k], py[k], (normalX[k]*smoothN[k] - normalY[k]*smoothT[k])/dt,
            (normalY[k]*smoothN[k] + normalX[k]*smoothT[k])/dt, smoothN[k]/dt);
        }
      },
      takeAudioEvents() {
        let best = 0;
        for (let s = 1; s < 3; s++) if (impStr[s] > impStr[best]) best = s;
        const impacts = [];
        for (let s = 0; s < 3; s++) {
          if (impStr[s] > 0) impacts.push({ strength: impStr[s], x: impX[s], radius: impRad[s], wall: impWall[s] });
        }
        const out = {
          impactStrength: impStr[best], impactX: impX[best], impactRadius: impRad[best], impactWall: impWall[best],
          slipEnergy, impacts
        };
        impStr.fill(0);
        slipEnergy = 0;
        return out;
      },
      get count() { return count; }, get contacts() { return contacts; },
      get size() { return length; }, get plate() { return plate; }, get plateVelocity() { return plateVelocity; },
      get plateLoad() { return plateLoad; }
    };
  }
  if (typeof module === 'object') module.exports = { createCircleSolver };
  else root.forceCircleSolver = { createCircleSolver };
})(globalThis);
