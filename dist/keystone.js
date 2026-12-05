/* Maxwell-Coulomb Keystone Criticality Operator (K_i):
   Combines the 2x2 Cauchy/Love-Weber force-fabric eigenvalue anisotropy (alpha_i),
   2-hop opposing-pair topological bypass redundancy (R_i) on the active contact graph,
   and free-boundary arch-rim exposure (beta_i) to distinguish true load-bearing arch
   keystones from hydrostatically redundant or unloaded discs in O(E). */
(function (root) {
  function computeKeystones(experiment) {
    const { disks, diskLoads, loadCounts, maxLoads, contacts } = experiment;
    const count = disks.length;
    const criticality = new Float32Array(count);
    const axisX = new Float32Array(count);
    const axisY = new Float32Array(count);
    const anisotropy = new Float32Array(count);
    const redundancy = new Float32Array(count);
    const thrust = new Float32Array(count);
    const idToSlot = new Map();
    for (let s = 0; s < count; s++) idToSlot.set(disks[s].id, s);

    // 1. Per-disc 2x2 symmetric Force-Fabric Stress Tensor & angular exposure from diskLoads.
    let thrustSum = 0, loadedCount = 0;
    const anglesBuf = new Float64Array(maxLoads);
    const exposure = new Float32Array(count);
    for (let s = 0; s < count; s++) {
      const n = loadCounts[s];
      if (!n) continue;
      const base = s * maxLoads * 4;
      let sxx = 0, syy = 0, sxy = 0;
      for (let k = 0; k < n; k++) {
        const o = base + k * 4;
        const ux = diskLoads[o], uy = diskLoads[o + 1];
        const fx = diskLoads[o + 2], fy = diskLoads[o + 3];
        // Stored load vector f is scaled by -2/(pi*r), so u . f > 0 under compression.
        sxx += ux * fx;
        syy += uy * fy;
        sxy += .5 * (ux * fy + uy * fx);
        anglesBuf[k] = Math.atan2(uy, ux);
      }
      const p = .5 * (sxx + syy);
      const halfDiff = .5 * (sxx - syy);
      const q = Math.sqrt(halfDiff * halfDiff + sxy * sxy);
      const l1 = Math.max(0, p + q);
      const l2 = Math.max(0, p - q);
      if (l1 <= 1e-4) continue;
      // Recover the Love-Weber force-moment M_i = sum(r_c x f_c) ~ r^2 * opticalStress (invariant on uniform discs).
      const r = disks[s].radius || 1;
      const physThrust = l1 * r * r;
      thrust[s] = physThrust;
      thrustSum += physThrust;
      loadedCount++;
      anisotropy[s] = (l1 - l2) / (l1 + l2 + 1e-6);
      const phi = .5 * Math.atan2(2 * sxy, sxx - syy);
      axisX[s] = Math.cos(phi);
      axisY[s] = Math.sin(phi);

      // Compute largest angular gap around disc s to detect open arch-rim / vault exposure.
      if (n === 1) {
        exposure[s] = 1;
      } else {
        // Insertion sort small n (<=16)
        for (let a = 1; a < n; a++) {
          const val = anglesBuf[a];
          let b = a - 1;
          while (b >= 0 && anglesBuf[b] > val) { anglesBuf[b + 1] = anglesBuf[b]; b--; }
          anglesBuf[b + 1] = val;
        }
        let maxGap = (anglesBuf[0] + Math.PI * 2) - anglesBuf[n - 1];
        for (let a = 1; a < n; a++) {
          const gap = anglesBuf[a] - anglesBuf[a - 1];
          if (gap > maxGap) maxGap = gap;
        }
        // >115 deg gap marks exposed vault/arch boundary; 200+ deg saturates to 1.
        exposure[s] = Math.max(0, Math.min(1, (maxGap - 2.0) / 1.5));
      }
    }

    const meanThrust = loadedCount ? thrustSum / loadedCount : 1;

    // 2. Build active load-bearing contact graph for 2-hop opposing-pair bypass redundancy (R_i).
    const adj = Array.from({ length: count }, () => []);
    const adjDir = Array.from({ length: count }, () => []);
    const cols = contacts?.columns;
    const cSize = contacts?.size || 0;
    if (cols && cSize > 0) {
      let compSum = 0;
      for (let k = 0; k < cSize; k++) compSum += cols.compression[k];
      const compCutoff = (compSum / cSize) * .12;
      for (let k = 0; k < cSize; k++) {
        if (cols.compression[k] < compCutoff) continue;
        const sa = idToSlot.get(cols.i[k]);
        if (sa === undefined) continue;
        const bId = cols.j[k];
        const sb = bId >= 0 ? idToSlot.get(bId) : bId; // walls kept as negative sentinel IDs
        if (bId >= 0 && sb === undefined) continue;
        const pa = disks[sa].position || disks[sa].body.getPosition();
        let dx = cols.x[k] - pa.x, dy = cols.y[k] - pa.y;
        const len = Math.hypot(dx, dy) || 1;
        dx /= len; dy /= len;
        adj[sa].push(sb);
        adjDir[sa].push(dx, dy);
        if (bId >= 0) {
          adj[sb].push(sa);
          adjDir[sb].push(-dx, -dy);
        }
      }
    }

    // Helper: does there exist a 1-hop or 2-hop bypass between neighbors u and v excluding disc s?
    function hasBypass(u, v, excluded) {
      if (u < 0 && v < 0) return false; // two distinct walls cannot bypass through a disc
      if (u < 0) { const t = u; u = v; v = t; }
      const nu = adj[u];
      if (!nu) return false;
      for (let a = 0; a < nu.length; a++) {
        const m = nu[a];
        if (m === v) return true; // direct 1-hop triangle edge (u-v)
        if (m === excluded || m < 0) continue;
        const nm = adj[m];
        for (let b = 0; b < nm.length; b++) {
          if (nm[b] === v) return true; // 2-hop bypass (u-m-v)
        }
      }
      return false;
    }

    let criticalCount = 0, peakScore = 0, peakSlot = -1;
    for (let s = 0; s < count; s++) {
      if (thrust[s] <= 0) continue;
      const nb = adj[s];
      const dirs = adjDir[s];
      let opposing = 0, bypassed = 0;
      for (let a = 0; a < nb.length; a++) {
        const ax = dirs[a * 2], ay = dirs[a * 2 + 1];
        for (let b = a + 1; b < nb.length; b++) {
          const dot = ax * dirs[b * 2] + ay * dirs[b * 2 + 1];
          // Opposing hemisphere contacts (dot < -0.15) form a load-bearing chain piercing disc s.
          if (dot < -.15) {
            opposing++;
            if (hasBypass(nb[a], nb[b], s)) bypassed++;
          }
        }
      }
      const R = opposing ? bypassed / opposing : 0;
      redundancy[s] = R;
      const loadFactor = Math.tanh(thrust[s] / Math.max(1e-4, 1.25 * meanThrust));
      const bridgeFactor = .30 + .70 * anisotropy[s];
      const topoFactor = 1 - .65 * R;
      const rimFactor = .72 + .48 * exposure[s];
      const score = Math.max(0, Math.min(1, loadFactor * bridgeFactor * topoFactor * rimFactor));
      criticality[s] = score;
      if (score >= .55) criticalCount++;
      if (score > peakScore) { peakScore = score; peakSlot = s; }
    }

    return {
      criticality, axisX, axisY, anisotropy, redundancy, thrust,
      criticalCount, peakScore, peakSlot
    };
  }

  const api = { computeKeystones };
  if (typeof module === 'object') module.exports = api;
  else root.forceKeystone = api;
})(globalThis);
