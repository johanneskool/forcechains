/* 2D Stable Neo-Hookean Continuum FEM (XPBD) for emergent photoelasticity.
 * Zero dependencies; works in both browser (globalThis.forceContinuum) and Node.
 */
(function (root) {
  function createDiscMesh(cx, cy, radius, rings = 4, sectors = 24) {
    const verts = [cx, cy];
    const tris = [];
    const boundary = [];
    for (let r = 1; r <= rings; r++) {
      const rad = (radius * r) / rings;
      for (let s = 0; s < sectors; s++) {
        const a = (s / sectors) * Math.PI * 2;
        verts.push(cx + Math.cos(a) * rad, cy + Math.sin(a) * rad);
        if (r === rings) boundary.push(1 + (r - 1) * sectors + s);
      }
    }
    // Inner fan (CCW in standard y-down screen coords: check signed area > 0)
    for (let s = 0; s < sectors; s++) {
      const sNext = (s + 1) % sectors;
      tris.push(0, 1 + s, 1 + sNext);
    }
    // Concentric quads split into 2 alternating triangles
    for (let r = 1; r < rings; r++) {
      const inner = 1 + (r - 1) * sectors;
      const outer = 1 + r * sectors;
      for (let s = 0; s < sectors; s++) {
        const sNext = (s + 1) % sectors;
        const i0 = inner + s, i1 = inner + sNext;
        const o0 = outer + s, o1 = outer + sNext;
        if ((r + s) & 1) {
          tris.push(i0, o0, o1, i0, o1, i1);
        } else {
          tris.push(i0, o0, i1, i1, o0, o1);
        }
      }
    }
    return { verts, tris, boundary, kind: 'disc', radius };
  }

  function createNotchedBeamMesh(cx, cy, width, height, nx = 22, ny = 7, notchDepth = 0.32) {
    const x0 = cx - width * 0.5;
    const y0 = cy - height * 0.5;
    const verts = [];
    const idx = (ix, iy) => iy * (nx + 1) + ix;
    const mid = nx / 2;
    for (let iy = 0; iy <= ny; iy++) {
      const ty = iy / ny;
      for (let ix = 0; ix <= nx; ix++) {
        const tx = ix / nx;
        const x = x0 + tx * width;
        // V-notch carved upward into the bottom edge (iy === ny) at the center
        const distFromMid = Math.abs(ix - mid);
        let notchLift = 0;
        if (distFromMid < 2.0) {
          const profile = 1 - distFromMid / 2.0; // 1 at center, 0 at ±2 cols
          notchLift = profile * notchDepth * height * Math.pow(ty, 1.35);
        }
        const y = y0 + ty * height - notchLift;
        verts.push(x, y);
      }
    }
    const tris = [];
    for (let iy = 0; iy < ny; iy++) {
      for (let ix = 0; ix < nx; ix++) {
        const a = idx(ix, iy), b = idx(ix + 1, iy);
        const c = idx(ix, iy + 1), d = idx(ix + 1, iy + 1);
        if ((ix + iy) & 1) {
          tris.push(a, b, d, a, d, c);
        } else {
          tris.push(a, b, c, b, d, c);
        }
      }
    }
    const boundary = [];
    for (let ix = 0; ix <= nx; ix++) boundary.push(idx(ix, 0));
    for (let iy = 1; iy <= ny; iy++) boundary.push(idx(nx, iy));
    for (let ix = nx - 1; ix >= 0; ix--) boundary.push(idx(ix, ny));
    for (let iy = ny - 1; iy >= 1; iy--) boundary.push(idx(0, iy));
    return { verts, tris, boundary, kind: 'beam', width, height, nx, ny, notchVertex: idx(Math.round(mid), ny) };
  }

  function createBoxMesh(cx, cy, width, height, nx = 4, ny = 3, opts = {}) {
    const x0 = cx - width * 0.5, y0 = cy - height * 0.5;
    const verts = [], tris = [], boundary = [];
    const idx = (ix, iy) => iy * (nx + 1) + ix;
    for (let iy = 0; iy <= ny; iy++) {
      for (let ix = 0; ix <= nx; ix++) {
        verts.push(x0 + (ix / nx) * width, y0 + (iy / ny) * height);
      }
    }
    for (let iy = 0; iy < ny; iy++) {
      for (let ix = 0; ix < nx; ix++) {
        const a = idx(ix, iy), b = idx(ix + 1, iy), c = idx(ix, iy + 1), d = idx(ix + 1, iy + 1);
        if ((ix + iy) & 1) tris.push(a, b, d, a, d, c);
        else tris.push(a, b, c, b, d, c);
      }
    }
    for (let ix = 0; ix <= nx; ix++) boundary.push(idx(ix, 0));
    for (let iy = 1; iy <= ny; iy++) boundary.push(idx(nx, iy));
    for (let ix = nx - 1; ix >= 0; ix--) boundary.push(idx(ix, ny));
    for (let iy = ny - 1; iy >= 1; iy--) boundary.push(idx(0, iy));
    return { verts, tris, boundary, kind: 'box', width, height, nx, ny, ...opts };
  }

  function createTrapezoidMesh(cx, cy, topW, botW, height, angle = 0, nx = 4, ny = 3, opts = {}) {
    const ca = Math.cos(angle), sa = Math.sin(angle);
    const verts = [], tris = [], boundary = [];
    const idx = (ix, iy) => iy * (nx + 1) + ix;
    for (let iy = 0; iy <= ny; iy++) {
      const ty = iy / ny;
      const w = topW + (botW - topW) * ty;
      const ly = (ty - 0.5) * height;
      for (let ix = 0; ix <= nx; ix++) {
        const lx = ((ix / nx) - 0.5) * w;
        verts.push(cx + lx * ca - ly * sa, cy + lx * sa + ly * ca);
      }
    }
    for (let iy = 0; iy < ny; iy++) {
      for (let ix = 0; ix < nx; ix++) {
        const a = idx(ix, iy), b = idx(ix + 1, iy), c = idx(ix, iy + 1), d = idx(ix + 1, iy + 1);
        if ((ix + iy) & 1) tris.push(a, b, d, a, d, c);
        else tris.push(a, b, c, b, d, c);
      }
    }
    for (let ix = 0; ix <= nx; ix++) boundary.push(idx(ix, 0));
    for (let iy = 1; iy <= ny; iy++) boundary.push(idx(nx, iy));
    for (let ix = nx - 1; ix >= 0; ix--) boundary.push(idx(ix, ny));
    for (let iy = ny - 1; iy >= 1; iy--) boundary.push(idx(0, iy));
    return { verts, tris, boundary, kind: 'trapezoid', topW, botW, height, nx, ny, ...opts };
  }

  function createWedgeMesh(cx, cy, width, height, nx = 4, ny = 3, opts = {}) {
    const x0 = cx - width * 0.5, y0 = cy - height * 0.5;
    const verts = [], tris = [], boundary = [];
    const idx = (ix, iy) => iy * (nx + 1) + ix;
    for (let iy = 0; iy <= ny; iy++) {
      const ty = iy / ny;
      for (let ix = 0; ix <= nx; ix++) {
        const tx = ix / nx;
        const localTop = y0 + height * (1 - tx) * 0.82;
        const y = localTop + ty * (y0 + height - localTop);
        verts.push(x0 + tx * width, y);
      }
    }
    for (let iy = 0; iy < ny; iy++) {
      for (let ix = 0; ix < nx; ix++) {
        const a = idx(ix, iy), b = idx(ix + 1, iy), c = idx(ix, iy + 1), d = idx(ix + 1, iy + 1);
        if ((ix + iy) & 1) tris.push(a, b, d, a, d, c);
        else tris.push(a, b, c, b, d, c);
      }
    }
    for (let ix = 0; ix <= nx; ix++) boundary.push(idx(ix, 0));
    for (let iy = 1; iy <= ny; iy++) boundary.push(idx(nx, iy));
    for (let ix = nx - 1; ix >= 0; ix--) boundary.push(idx(ix, ny));
    for (let iy = ny - 1; iy >= 1; iy--) boundary.push(idx(0, iy));
    return { verts, tris, boundary, kind: 'wedge', width, height, nx, ny, ...opts };
  }

  function createContinuumWorld({
    left = -3.2, right = 3.2, top = -2.2, floor = 2.2,
    gravity = 0, youngs = 420, poisson = 0.36, density = 1.0,
    damping = 0.996, substeps = 12, friction = 0.35, skin = 0.025
  } = {}) {
    const bodies = [];
    let x = new Float64Array(0), y = new Float64Array(0);
    let px = new Float64Array(0), py = new Float64Array(0);
    let vx = new Float64Array(0), vy = new Float64Array(0);
    let invMass = new Float64Array(0);
    let pinned = new Uint8Array(0);
    let triIdx = new Int32Array(0);
    let dmInv = new Float64Array(0); // 4 per tri: [b00, b01, b10, b11]
    let restArea = new Float64Array(0);
    let triStress = new Float32Array(0); // 2 per tri: [q, u]
    let triSyy = new Float32Array(0); // 1 per tri: sigma_yy for exact Love-Weber vertical load
    let nodeStress = new Float32Array(0); // 2 per node: [q, u] (area-weighted)
    let nodePrincipal = new Float32Array(0); // 2 per node: [tension (>=0), compression (>=0)]
    let nodeWeight = new Float32Array(0);
    let nodeCount = 0, triCount = 0;

    let E = youngs, nu = poisson;
    let mu = 0, lam = 0;
    function updateMaterial(newE = E, newNu = nu) {
      E = Math.max(25, newE);
      nu = Math.max(0.05, Math.min(0.46, newNu));
      mu = E / (2 * (1 + nu));
      lam = (E * nu) / (1 - nu * nu); // Exact 2D plane-stress Lamé parameter
    }
    updateMaterial(E, nu);

    let plateY = top;
    let plateActive = false;
    let plateForce = 0;
    let maxSpeedSq = 0;
    let supports = []; // optional point/pad supports [{x, y, halfWidth}]
    let indenter = null; // optional top indenter {x, y, radius, active, force}
    let grab = null; // { bodyIndex, nodeIndex, x, y }

    function addBody(mesh) {
      const vStart = nodeCount;
      const vLen = mesh.verts.length / 2;
      const tStart = triCount;
      const tLen = mesh.tris.length / 3;
      const newNodeCount = nodeCount + vLen;
      const newTriCount = triCount + tLen;

      const growF64 = (arr, n) => { const out = new Float64Array(n); out.set(arr); return out; };
      const growF32 = (arr, n) => { const out = new Float32Array(n); out.set(arr); return out; };
      const growI32 = (arr, n) => { const out = new Int32Array(n); out.set(arr); return out; };
      const growU8 = (arr, n) => { const out = new Uint8Array(n); out.set(arr); return out; };

      x = growF64(x, newNodeCount); y = growF64(y, newNodeCount);
      px = growF64(px, newNodeCount); py = growF64(py, newNodeCount);
      vx = growF64(vx, newNodeCount); vy = growF64(vy, newNodeCount);
      invMass = growF64(invMass, newNodeCount);
      pinned = growU8(pinned, newNodeCount);
      triIdx = growI32(triIdx, newTriCount * 3);
      dmInv = growF64(dmInv, newTriCount * 4);
      restArea = growF64(restArea, newTriCount);
      triStress = growF32(triStress, newTriCount * 2);
      triSyy = growF32(triSyy, newTriCount);
      nodeStress = growF32(nodeStress, newNodeCount * 2);
      nodePrincipal = growF32(nodePrincipal, newNodeCount * 2);
      nodeWeight = growF32(nodeWeight, newNodeCount);

      for (let i = 0; i < vLen; i++) {
        x[vStart + i] = px[vStart + i] = mesh.verts[i * 2];
        y[vStart + i] = py[vStart + i] = mesh.verts[i * 2 + 1];
      }

      const massAcc = new Float64Array(vLen);
      for (let t = 0; t < tLen; t++) {
        let i0 = mesh.tris[t * 3];
        let i1 = mesh.tris[t * 3 + 1];
        let i2 = mesh.tris[t * 3 + 2];
        let d00 = mesh.verts[i1 * 2] - mesh.verts[i0 * 2];
        let d10 = mesh.verts[i1 * 2 + 1] - mesh.verts[i0 * 2 + 1];
        let d01 = mesh.verts[i2 * 2] - mesh.verts[i0 * 2];
        let d11 = mesh.verts[i2 * 2 + 1] - mesh.verts[i0 * 2 + 1];
        let det = d00 * d11 - d01 * d10;
        if (det < 0) {
          const tmp = i1; i1 = i2; i2 = tmp;
          d00 = mesh.verts[i1 * 2] - mesh.verts[i0 * 2];
          d10 = mesh.verts[i1 * 2 + 1] - mesh.verts[i0 * 2 + 1];
          d01 = mesh.verts[i2 * 2] - mesh.verts[i0 * 2];
          d11 = mesh.verts[i2 * 2 + 1] - mesh.verts[i0 * 2 + 1];
          det = d00 * d11 - d01 * d10;
        }
        const area = Math.max(1e-6, 0.5 * det);
        const triG = tStart + t;
        triIdx[triG * 3] = vStart + i0;
        triIdx[triG * 3 + 1] = vStart + i1;
        triIdx[triG * 3 + 2] = vStart + i2;
        restArea[triG] = area;
        const invDet = 1 / det;
        dmInv[triG * 4] = d11 * invDet;
        dmInv[triG * 4 + 1] = -d01 * invDet;
        dmInv[triG * 4 + 2] = -d10 * invDet;
        dmInv[triG * 4 + 3] = d00 * invDet;
        const bodyDensity = mesh.density ?? density;
        const mShare = (area * bodyDensity) / 3;
        massAcc[i0] += mShare;
        massAcc[i1] += mShare;
        massAcc[i2] += mShare;
      }

      for (let i = 0; i < vLen; i++) {
        if (mesh.pinned) {
          invMass[vStart + i] = 0;
          pinned[vStart + i] = 1;
        } else {
          invMass[vStart + i] = massAcc[i] > 1e-8 ? 1 / massAcc[i] : 0;
        }
      }

      const boundary = mesh.boundary.map(i => vStart + i);
      const body = {
        id: bodies.length,
        kind: mesh.kind || 'mesh',
        tag: mesh.tag || '',
        matId: mesh.matId || 0,
        density: mesh.density ?? density,
        youngs: mesh.youngs || 0,
        pinned: Boolean(mesh.pinned),
        removed: false,
        fractured: false,
        nx: mesh.nx || 0,
        ny: mesh.ny || 0,
        vStart, vCount: vLen,
        tStart, tCount: tLen,
        boundary,
        boundaries: [boundary],
        radius: mesh.radius || 0,
        notchVertex: mesh.notchVertex != null ? vStart + mesh.notchVertex : -1,
        minX: 0, maxX: 0, minY: 0, maxY: 0
      };
      bodies.push(body);
      nodeCount = newNodeCount;
      triCount = newTriCount;
      return body;
    }

    function solveTriangles(invDtSq) {
      for (let bi = 0; bi < bodies.length; bi++) {
        const body = bodies[bi];
        if (body.removed || body.pinned) continue;
        const bE = body.youngs || E;
        const bMu = bE / (2 * (1 + nu));
        const bLam = (bE * nu) / (1 - nu * nu);
        const alphaS = 1 / (2 * bMu * invDtSq);
        const alphaV = 1 / (bLam * invDtSq);
        const tEnd = body.tStart + body.tCount;
        for (let t = body.tStart; t < tEnd; t++) {
        const i0 = triIdx[t * 3], i1 = triIdx[t * 3 + 1], i2 = triIdx[t * 3 + 2];
        const w0 = invMass[i0], w1 = invMass[i1], w2 = invMass[i2];
        if (w0 + w1 + w2 === 0) continue;

        const b00 = dmInv[t * 4], b01 = dmInv[t * 4 + 1];
        const b10 = dmInv[t * 4 + 2], b11 = dmInv[t * 4 + 3];
        const area = restArea[t];

        // 1. Exact 2D Corotated stretch/shear constraint: C_S = ||F - R||_F (vanishes at F = R)
        let d00 = x[i1] - x[i0], d10 = y[i1] - y[i0];
        let d01 = x[i2] - x[i0], d11 = y[i2] - y[i0];
        let f00 = d00 * b00 + d01 * b10;
        let f01 = d00 * b01 + d01 * b11;
        let f10 = d10 * b00 + d11 * b10;
        let f11 = d10 * b01 + d11 * b11;

        const tr = f00 + f11;
        const sk = f10 - f01;
        const rLen = Math.hypot(tr, sk);
        const rc = rLen > 1e-8 ? tr / rLen : 1;
        const rs = rLen > 1e-8 ? sk / rLen : 0;
        // R = [[rc, -rs], [rs, rc]]
        const e00 = f00 - rc, e01 = f01 + rs, e10 = f10 - rs, e11 = f11 - rc;
        const cS = Math.sqrt(e00 * e00 + e01 * e01 + e10 * e10 + e11 * e11);
        if (cS > 1e-8) {
          const invC = 1 / cS;
          const g00 = e00 * invC, g01 = e01 * invC, g10 = e10 * invC, g11 = e11 * invC;
          const g1x = g00 * b00 + g01 * b01, g1y = g10 * b00 + g11 * b01;
          const g2x = g00 * b10 + g01 * b11, g2y = g10 * b10 + g11 * b11;
          const g0x = -(g1x + g2x), g0y = -(g1y + g2y);
          const wSum = w0 * (g0x * g0x + g0y * g0y) + w1 * (g1x * g1x + g1y * g1y) + w2 * (g2x * g2x + g2y * g2y);
          const dl = -cS / (wSum + alphaS / area);
          x[i0] += w0 * dl * g0x; y[i0] += w0 * dl * g0y;
          x[i1] += w1 * dl * g1x; y[i1] += w1 * dl * g1y;
          x[i2] += w2 * dl * g2x; y[i2] += w2 * dl * g2y;
        }

        // 2. Volumetric trace constraint: C_V = tr(R^T F) - 2 (vanishes at F = R)
        d00 = x[i1] - x[i0]; d10 = y[i1] - y[i0];
        d01 = x[i2] - x[i0]; d11 = y[i2] - y[i0];
        f00 = d00 * b00 + d01 * b10;
        f01 = d00 * b01 + d01 * b11;
        f10 = d10 * b00 + d11 * b10;
        f11 = d10 * b01 + d11 * b11;

        const tr2 = f00 + f11, sk2 = f10 - f01;
        const rLen2 = Math.hypot(tr2, sk2);
        const rc2 = rLen2 > 1e-8 ? tr2 / rLen2 : 1;
        const rs2 = rLen2 > 1e-8 ? sk2 / rLen2 : 0;
        const cV = rLen2 - 2; // exact tr(R^T F) - 2
        if (Math.abs(cV) > 1e-8) {
          // grad_F (tr(R^T F)) = R = [[rc2, -rs2], [rs2, rc2]]
          const g1x = rc2 * b00 - rs2 * b01, g1y = rs2 * b00 + rc2 * b01;
          const g2x = rc2 * b10 - rs2 * b11, g2y = rs2 * b10 + rc2 * b11;
          const g0x = -(g1x + g2x), g0y = -(g1y + g2y);
          const wSum = w0 * (g0x * g0x + g0y * g0y) + w1 * (g1x * g1x + g1y * g1y) + w2 * (g2x * g2x + g2y * g2y);
          const dl = -cV / (wSum + alphaV / area);
          x[i0] += w0 * dl * g0x; y[i0] += w0 * dl * g0y;
          x[i1] += w1 * dl * g1x; y[i1] += w1 * dl * g1y;
          x[i2] += w2 * dl * g2x; y[i2] += w2 * dl * g2y;
        }

        // 3. Signed-area inversion barrier: prevent det(F) < 0.35 (un-inverts flipped triangles via cof(F))
        d00 = x[i1] - x[i0]; d10 = y[i1] - y[i0];
        d01 = x[i2] - x[i0]; d11 = y[i2] - y[i0];
        f00 = d00 * b00 + d01 * b10;
        f01 = d00 * b01 + d01 * b11;
        f10 = d10 * b00 + d11 * b10;
        f11 = d10 * b01 + d11 * b11;
        const detF = f00 * f11 - f01 * f10;
        if (detF < 0.35) {
          const cInv = Math.max(-0.5, detF - 0.35);
          const g1x = f11 * b00 - f10 * b01, g1y = -f01 * b00 + f00 * b01;
          const g2x = f11 * b10 - f10 * b11, g2y = -f01 * b10 + f00 * b11;
          const g0x = -(g1x + g2x), g0y = -(g1y + g2y);
          const wSum = w0 * (g0x * g0x + g0y * g0y) + w1 * (g1x * g1x + g1y * g1y) + w2 * (g2x * g2x + g2y * g2y);
          if (wSum > 1e-12) {
            const dl = -0.35 * cInv / (wSum + 1e-4);
            x[i0] += w0 * dl * g0x; y[i0] += w0 * dl * g0y;
            x[i1] += w1 * dl * g1x; y[i1] += w1 * dl * g1y;
            x[i2] += w2 * dl * g2x; y[i2] += w2 * dl * g2y;
          }
        }
        }
      }
    }

    function updateBounds() {
      for (let b = 0; b < bodies.length; b++) {
        const body = bodies[b];
        let minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9;
        const bnd = body.boundary;
        for (let k = 0; k < bnd.length; k++) {
          const i = bnd[k];
          const xi = x[i], yi = y[i];
          if (xi < minX) minX = xi;
          if (xi > maxX) maxX = xi;
          if (yi < minY) minY = yi;
          if (yi > maxY) maxY = yi;
        }
        body.minX = minX; body.maxX = maxX;
        body.minY = minY; body.maxY = maxY;
      }
    }

    function resolveBodyPair(a, b) {
      // Anti-swallow guard for disc bodies: if centers penetrate deeply, separate whole bodies
      if (a.radius > 0 && b.radius > 0) {
        const ax = x[a.vStart], ay = y[a.vStart];
        const bx = x[b.vStart], by = y[b.vStart];
        const dx = ax - bx, dy = ay - by;
        const dSq = dx * dx + dy * dy;
        const minCenterDist = 0.72 * (a.radius + b.radius);
        if (dSq < minCenterDist * minCenterDist) {
          const d = Math.sqrt(dSq);
          const nx = d > 1e-6 ? dx / d : 1, ny = d > 1e-6 ? dy / d : 0;
          const push = 0.25 * (minCenterDist - d);
          for (let i = a.vStart; i < a.vStart + a.vCount; i++) {
            if (invMass[i] > 0) { x[i] += nx * push; y[i] += ny * push; }
          }
          for (let i = b.vStart; i < b.vStart + b.vCount; i++) {
            if (invMass[i] > 0) { x[i] -= nx * push; y[i] -= ny * push; }
          }
        }
      }
      const bndA = a.boundary, bndB = b.boundary;
      for (let k = 0; k < bndA.length; k++) {
        const vi = bndA[k];
        const vx0 = x[vi], vy0 = y[vi];
        if (vx0 < b.minX - skin || vx0 > b.maxX + skin || vy0 < b.minY - skin || vy0 > b.maxY + skin) continue;
        let inside = false;
        // Count ray crossings and find the nearest edge in the same pass.
        let bestDistSq = 1e9, bestE0 = -1, bestE1 = -1, bestT = 0, bestCx = 0, bestCy = 0;
        const nB = bndB.length;
        for (let m = 0; m < nB; m++) {
          const e0 = bndB[m], e1 = bndB[m + 1 === nB ? 0 : m + 1];
          const x0 = x[e0], y0 = y[e0], x1 = x[e1], y1 = y[e1];
          if ((y1 > vy0) !== (y0 > vy0) &&
              vx0 < ((x0 - x1) * (vy0 - y1)) / ((y0 - y1) || 1e-12) + x1) inside = !inside;
          const ex = x1 - x0, ey = y1 - y0;
          const lenSq = ex * ex + ey * ey;
          let t = lenSq > 1e-12 ? ((vx0 - x0) * ex + (vy0 - y0) * ey) / lenSq : 0;
          if (t < 0) t = 0; else if (t > 1) t = 1;
          const cx = x0 + t * ex, cy = y0 + t * ey;
          const dx = vx0 - cx, dy = vy0 - cy;
          const dSq = dx * dx + dy * dy;
          if (dSq < bestDistSq) {
            bestDistSq = dSq; bestE0 = e0; bestE1 = e1; bestT = t; bestCx = cx; bestCy = cy;
          }
        }
        if (bestE0 < 0) continue;
        if (!inside && bestDistSq >= skin * skin) continue;

        const dist = Math.sqrt(bestDistSq);
        let nx, ny, pen;
        if (inside) {
          if (dist < 1e-12) continue;
          nx = (bestCx - vx0) / dist;
          ny = (bestCy - vy0) / dist;
          pen = dist + skin;
        } else {
          if (dist < 1e-12) continue;
          nx = (vx0 - bestCx) / dist;
          ny = (vy0 - bestCy) / dist;
          pen = skin - dist;
        }
        const wv = invMass[vi];
        const w0 = invMass[bestE0], w1 = invMass[bestE1];
        const b0 = 1 - bestT, b1 = bestT;
        const wEdge = w0 * b0 * b0 + w1 * b1 * b1;
        const wSum = wv + wEdge;
        if (wSum <= 0) continue;

        const corr = pen / wSum;
        x[vi] += wv * corr * nx;
        y[vi] += wv * corr * ny;
        x[bestE0] -= w0 * b0 * corr * nx;
        y[bestE0] -= w0 * b0 * corr * ny;
        x[bestE1] -= w1 * b1 * corr * nx;
        y[bestE1] -= w1 * b1 * corr * ny;

        // Tangential Coulomb friction via relative substep displacement
        const tx = -ny, ty = nx;
        const rvx = (x[vi] - px[vi]) - (b0 * (x[bestE0] - px[bestE0]) + b1 * (x[bestE1] - px[bestE1]));
        const rvy = (y[vi] - py[vi]) - (b0 * (y[bestE0] - py[bestE0]) + b1 * (y[bestE1] - py[bestE1]));
        const vt = rvx * tx + rvy * ty;
        const maxSlip = pen * friction;
        const slip = Math.max(-maxSlip, Math.min(maxSlip, vt));
        const tCorr = slip / wSum;
        x[vi] -= wv * tCorr * tx;
        y[vi] -= wv * tCorr * ty;
        x[bestE0] += w0 * b0 * tCorr * tx;
        y[bestE0] += w0 * b0 * tCorr * ty;
        x[bestE1] += w1 * b1 * tCorr * tx;
        y[bestE1] += w1 * b1 * tCorr * ty;
      }
    }

    function solveContacts(subDt) {
      let stepPlateImpulse = 0;
      let stepIndenterImpulse = 0;
      const invSubDtSq = 1 / (subDt * subDt);
      for (let i = 0; i < nodeCount; i++) {
        if (invMass[i] === 0) continue;
        const mass = 1 / invMass[i];
        // Floor
        if (y[i] > floor) {
          const pen = y[i] - floor;
          y[i] = floor;
          const dx = x[i] - px[i];
          const maxDx = pen * friction;
          x[i] -= Math.max(-maxDx, Math.min(maxDx, dx));
        }
        // Walls
        if (x[i] < left) {
          const pen = left - x[i];
          x[i] = left;
          const dy = y[i] - py[i];
          y[i] -= Math.max(-pen * friction, Math.min(pen * friction, dy));
        } else if (x[i] > right) {
          const pen = x[i] - right;
          x[i] = right;
          const dy = y[i] - py[i];
          y[i] -= Math.max(-pen * friction, Math.min(pen * friction, dy));
        }
        // Top press plate
        if (plateActive && y[i] < plateY) {
          const pen = plateY - y[i];
          y[i] = plateY;
          stepPlateImpulse += pen * mass * invSubDtSq;
          const dx = x[i] - px[i];
          const maxDx = pen * friction;
          x[i] -= Math.max(-maxDx, Math.min(maxDx, dx));
        }
        // Optional point/pad supports (for 3-point bending beam)
        for (let s = 0; s < supports.length; s++) {
          const sup = supports[s];
          if (Math.abs(x[i] - sup.x) <= sup.halfWidth && y[i] > sup.y && py[i] <= sup.y + 0.35) {
            const pen = y[i] - sup.y;
            y[i] = sup.y;
            const dx = x[i] - px[i];
            x[i] -= Math.max(-pen * friction, Math.min(pen * friction, dx));
          }
        }
        // Optional cylindrical top indenter (for 3-point bending)
        if (indenter && indenter.active) {
          const dx = x[i] - indenter.x, dy = y[i] - indenter.y;
          const dSq = dx * dx + dy * dy;
          const r = indenter.radius;
          if (dSq < r * r && dSq > 1e-12) {
            const d = Math.sqrt(dSq);
            const pen = r - d;
            const nx = dx / d, ny = dy / d;
            x[i] += nx * pen;
            y[i] += ny * pen;
            if (ny > 0) stepIndenterImpulse += pen * ny * mass * invSubDtSq;
          }
        }
      }

      if (bodies.length > 1) {
        updateBounds();
        for (let a = 0; a < bodies.length; a++) {
          const ba = bodies[a];
          if (ba.removed) continue;
          for (let b = a + 1; b < bodies.length; b++) {
            const bb = bodies[b];
            if (bb.removed) continue;
            if (ba.maxX < bb.minX || ba.minX > bb.maxX || ba.maxY < bb.minY || ba.minY > bb.maxY) continue;
            resolveBodyPair(ba, bb);
            resolveBodyPair(bb, ba);
          }
        }
      }

      return { stepPlateImpulse, stepIndenterImpulse };
    }

    function computeElementStress() {
      nodeStress.fill(0);
      nodePrincipal.fill(0);
      nodeWeight.fill(0);
      for (let bi = 0; bi < bodies.length; bi++) {
        const body = bodies[bi];
        if (body.removed) continue;
        const bE = body.youngs || E;
        const bMu = bE / (2 * (1 + nu));
        const bLam = (bE * nu) / (1 - nu * nu);
        const tEnd = body.tStart + body.tCount;
        for (let t = body.tStart; t < tEnd; t++) {
        const i0 = triIdx[t * 3], i1 = triIdx[t * 3 + 1], i2 = triIdx[t * 3 + 2];
        const b00 = dmInv[t * 4], b01 = dmInv[t * 4 + 1];
        const b10 = dmInv[t * 4 + 2], b11 = dmInv[t * 4 + 3];
        const d00 = x[i1] - x[i0], d10 = y[i1] - y[i0];
        const d01 = x[i2] - x[i0], d11 = y[i2] - y[i0];
        const f00 = d00 * b00 + d01 * b10;
        const f01 = d00 * b01 + d01 * b11;
        const f10 = d10 * b00 + d11 * b10;
        const f11 = d10 * b01 + d11 * b11;
        // Exact 2D polar decomposition F = R * S -> corotated strain eps = S - I
        const tr = f00 + f11, sk = f10 - f01;
        const rLen = Math.hypot(tr, sk);
        const rc = rLen > 1e-8 ? tr / rLen : 1;
        const rs = rLen > 1e-8 ? sk / rLen : 0;
        // S = R^T * F (symmetric)
        const s00 = rc * f00 + rs * f10 - 1;
        const s01 = rc * f01 + rs * f11;
        const s11 = -rs * f01 + rc * f11 - 1;
        const trE = s00 + s11;
        // Corotated plane-stress Hooke's law in local frame: sigL = 2*mu*eps + lam*tr(eps)*I
        const lxx = 2 * bMu * s00 + bLam * trE;
        const lyy = 2 * bMu * s11 + bLam * trE;
        const lxy = 2 * bMu * s01;
        // Rotate deviatoric stress (lxx - lyy, 2*lxy) into world frame by 2*theta:
        // cos(2theta) = rc^2 - rs^2, sin(2theta) = 2*rc*rs
        const c2 = rc * rc - rs * rs, s2 = 2 * rc * rs;
        const ql = lxx - lyy, ul = 2 * lxy;
        const q = c2 * ql - s2 * ul;
        const u = s2 * ql + c2 * ul;
        const meanSig = 0.5 * (lxx + lyy);
        triSyy[t] = meanSig - 0.5 * q;
        triStress[t * 2] = q;
        triStress[t * 2 + 1] = u;

        const w = restArea[t];
        const dev = 0.5 * Math.hypot(q, u);
        const sig1 = meanSig + dev;
        const sig2 = meanSig - dev;
        const tens = sig1 > 0 ? sig1 : 0;
        const comp = sig2 < 0 ? -sig2 : 0;
        nodeStress[i0 * 2] += q * w; nodeStress[i0 * 2 + 1] += u * w; nodeWeight[i0] += w;
        nodeStress[i1 * 2] += q * w; nodeStress[i1 * 2 + 1] += u * w; nodeWeight[i1] += w;
        nodeStress[i2 * 2] += q * w; nodeStress[i2 * 2 + 1] += u * w; nodeWeight[i2] += w;
        nodePrincipal[i0 * 2] += tens * w; nodePrincipal[i0 * 2 + 1] += comp * w;
        nodePrincipal[i1 * 2] += tens * w; nodePrincipal[i1 * 2 + 1] += comp * w;
        nodePrincipal[i2 * 2] += tens * w; nodePrincipal[i2 * 2 + 1] += comp * w;
        }
      }
      for (let i = 0; i < nodeCount; i++) {
        const w = nodeWeight[i];
        if (w > 1e-12) {
          nodeStress[i * 2] /= w;
          nodeStress[i * 2 + 1] /= w;
          nodePrincipal[i * 2] /= w;
          nodePrincipal[i * 2 + 1] /= w;
        }
      }
    }

    function step(dt = 1 / 60) {
      const subDt = dt / substeps;
      const invSubDt = 1 / subDt;
      const invSubDtSq = invSubDt * invSubDt;
      const subDamp = Math.pow(damping, 1 / substeps);
      let plateAcc = 0;
      let indenterAcc = 0;

      for (let s = 0; s < substeps; s++) {
        for (let i = 0; i < nodeCount; i++) {
          px[i] = x[i];
          py[i] = y[i];
          if (invMass[i] === 0) continue;
          vy[i] += gravity * subDt;
          vx[i] *= subDamp;
          vy[i] *= subDamp;
          x[i] += vx[i] * subDt;
          y[i] += vy[i] * subDt;
        }
        if (grab && grab.nodes && grab.nodes.length) {
          const maxPull = 0.012;
          for (let k = 0; k < grab.nodes.length; k++) {
            const { idx: gi, ox, oy, w } = grab.nodes[k];
            if (invMass[gi] === 0) continue;
            const dx = (grab.x + ox) - x[gi];
            const dy = (grab.y + oy) - y[gi];
            const dist = Math.hypot(dx, dy);
            const stepPull = Math.min(maxPull, dist * 0.08 * w);
            if (dist > 1e-6) {
              x[gi] += (dx / dist) * stepPull;
              y[gi] += (dy / dist) * stepPull;
            }
          }
        }
        solveTriangles(invSubDtSq);
        const { stepPlateImpulse, stepIndenterImpulse } = solveContacts(subDt);
        plateAcc += stepPlateImpulse;
        indenterAcc += stepIndenterImpulse;
        for (let i = 0; i < nodeCount; i++) {
          if (invMass[i] === 0) { vx[i] = vy[i] = 0; continue; }
          let nvx = (x[i] - px[i]) * invSubDt;
          let nvy = (y[i] - py[i]) * invSubDt;
          const v2 = nvx * nvx + nvy * nvy;
          if (v2 > 144) { // cap at 12 u/s to prevent violent contact tunneling
            const s = 12 / Math.sqrt(v2);
            nvx *= s; nvy *= s;
          }
          vx[i] = nvx;
          vy[i] = nvy;
        }
        if (s === substeps - 1) {
          let stepMaxV2 = 0;
          for (let bi = 0; bi < bodies.length; bi++) {
            const body = bodies[bi];
            if (body.removed) continue;
            for (let i = body.vStart; i < body.vStart + body.vCount; i++) {
              if (invMass[i] === 0) continue;
              const v2 = vx[i] * vx[i] + vy[i] * vy[i];
              if (v2 > stepMaxV2) stepMaxV2 = v2;
            }
          }
          maxSpeedSq = stepMaxV2;
        }
      }
      computeElementStress();
      // Exact Love-Weber static vertical clamping force: F = (1 / height) * integral(-sigma_yy dA)
      if (bodies.length > 0 && plateActive) {
        let sumNegSyyA = 0;
        const b0 = bodies[0];
        const h = b0.radius > 0 ? Math.max(0.2, b0.maxY - b0.minY || 2 * b0.radius) : 1;
        for (let t = b0.tStart; t < b0.tStart + b0.tCount; t++) {
          sumNegSyyA += -triSyy[t] * restArea[t];
        }
        plateForce = Math.max(0, sumNegSyyA / h);
      } else {
        plateForce = 0;
      }
      if (indenter) indenter.force = (indenter.force || 0) * 0.65 + (indenterAcc / substeps) * 0.35;
    }

    function setPlate(yPos, active = true) { plateY = yPos; plateActive = active; }
    function setSupports(list) { supports = list || []; }
    function setIndenter(cfg) { indenter = cfg; }
    function setGravity(g) { gravity = g; }
    function setGrab(gx, gy) {
      let best = -1, bestD = 0.45 * 0.45, bestBody = null;
      for (let b = 0; b < bodies.length; b++) {
        const body = bodies[b];
        for (let i = body.vStart; i < body.vStart + body.vCount; i++) {
          if (invMass[i] === 0) continue;
          const d = (x[i] - gx) ** 2 + (y[i] - gy) ** 2;
          if (d < bestD) { bestD = d; best = i; bestBody = body; }
        }
      }
      if (best < 0 || !bestBody) { grab = null; return false; }
      const nodes = [];
      const reach = 0.48;
      for (let i = bestBody.vStart; i < bestBody.vStart + bestBody.vCount; i++) {
        const d = Math.hypot(x[i] - gx, y[i] - gy);
        if (d < reach) {
          nodes.push({ idx: i, ox: x[i] - gx, oy: y[i] - gy, w: 1 - d / reach });
        }
      }
      grab = { nodeIndex: best, nodes, x: gx, y: gy };
      return true;
    }
    function moveGrab(gx, gy) { if (grab) { grab.x = gx; grab.y = gy; } }
    function releaseGrab() { grab = null; }

    function bodyCenter(body) {
      let sx = 0, sy = 0;
      for (let i = body.vStart; i < body.vStart + body.vCount; i++) {
        sx += x[i]; sy += y[i];
      }
      const n = Math.max(1, body.vCount);
      return { x: sx / n, y: sy / n };
    }

    function setBodyPosition(body, targetCx, targetCy) {
      const c = bodyCenter(body);
      const dx = targetCx - c.x, dy = targetCy - c.y;
      for (let i = body.vStart; i < body.vStart + body.vCount; i++) {
        x[i] += dx; y[i] += dy;
        px[i] = x[i]; py[i] = y[i];
        vx[i] = 0; vy[i] = 0;
      }
    }

    function setBodyRemoved(body, flag) {
      body.removed = Boolean(flag);
      for (let i = body.vStart; i < body.vStart + body.vCount; i++) {
        if (flag) { vx[i] = 0; vy[i] = 0; }
      }
    }

    function fractureNotchedBeam(body) {
      if (!body || body.kind !== 'beam' || body.fractured || !body.nx || !body.ny) return false;
      const nx = body.nx, ny = body.ny;
      const mid = Math.round(nx / 2);
      const v0 = body.vStart;
      const seamCount = ny + 1;
      const newStart = nodeCount;
      const newNodeCount = nodeCount + seamCount;
      const growF64 = (arr, n) => { const out = new Float64Array(n); out.set(arr); return out; };
      const growF32 = (arr, n) => { const out = new Float32Array(n); out.set(arr); return out; };
      const growU8 = (arr, n) => { const out = new Uint8Array(n); out.set(arr); return out; };

      x = growF64(x, newNodeCount); y = growF64(y, newNodeCount);
      px = growF64(px, newNodeCount); py = growF64(py, newNodeCount);
      vx = growF64(vx, newNodeCount); vy = growF64(vy, newNodeCount);
      invMass = growF64(invMass, newNodeCount);
      pinned = growU8(pinned, newNodeCount);
      nodeStress = growF32(nodeStress, newNodeCount * 2);
      nodePrincipal = growF32(nodePrincipal, newNodeCount * 2);
      nodeWeight = growF32(nodeWeight, newNodeCount);

      const seamMap = new Map();
      for (let iy = 0; iy <= ny; iy++) {
        const oldIdx = v0 + iy * (nx + 1) + mid;
        const dupIdx = newStart + iy;
        seamMap.set(oldIdx, dupIdx);
        // Slightly separate the two halves along the crack seam so fracture opens cleanly.
        const kick = 0.014 * (0.4 + 0.6 * (iy / ny));
        x[dupIdx] = x[oldIdx] + kick;
        y[dupIdx] = y[oldIdx];
        px[dupIdx] = x[dupIdx]; py[dupIdx] = y[dupIdx];
        vx[dupIdx] = vx[oldIdx] + 0.25; vy[dupIdx] = vy[oldIdx];
        x[oldIdx] -= kick; px[oldIdx] = x[oldIdx];
        vx[oldIdx] -= 0.25;
        invMass[oldIdx] *= 2;
        invMass[dupIdx] = invMass[oldIdx];
        pinned[dupIdx] = pinned[oldIdx];
      }
      // Rewire right-half triangles (columns ix >= mid) to use the duplicated seam vertices.
      for (let iy = 0; iy < ny; iy++) {
        for (let ix = mid; ix < nx; ix++) {
          const cellBase = body.tStart + (iy * nx + ix) * 2;
          for (let k = 0; k < 6; k++) {
            const gi = triIdx[cellBase * 3 + k];
            if (seamMap.has(gi)) triIdx[cellBase * 3 + k] = seamMap.get(gi);
          }
        }
      }
      // Build two separate closed boundary loops (left half and right half).
      const gIdx = (ix, iy) => v0 + iy * (nx + 1) + ix;
      const leftLoop = [];
      for (let ix = 0; ix <= mid; ix++) leftLoop.push(gIdx(ix, 0));
      for (let iy = 1; iy <= ny; iy++) leftLoop.push(gIdx(mid, iy));
      for (let ix = mid - 1; ix >= 0; ix--) leftLoop.push(gIdx(ix, ny));
      for (let iy = ny - 1; iy >= 1; iy--) leftLoop.push(gIdx(0, iy));

      const rightLoop = [];
      for (let ix = mid; ix <= nx; ix++) rightLoop.push(ix === mid ? seamMap.get(gIdx(mid, 0)) : gIdx(ix, 0));
      for (let iy = 1; iy <= ny; iy++) rightLoop.push(gIdx(nx, iy));
      for (let ix = nx - 1; ix >= mid; ix--) rightLoop.push(ix === mid ? seamMap.get(gIdx(mid, ny)) : gIdx(ix, ny));
      for (let iy = ny - 1; iy >= 1; iy--) rightLoop.push(seamMap.get(gIdx(mid, iy)));

      body.boundaries = [leftLoop, rightLoop];
      body.boundary = leftLoop;
      body.fractured = true;
      nodeCount = newNodeCount;
      return true;
    }

    function snapshot() {
      return {
        nodeCount,
        x: new Float64Array(x.subarray(0, nodeCount)),
        y: new Float64Array(y.subarray(0, nodeCount)),
        vx: new Float64Array(vx.subarray(0, nodeCount)),
        vy: new Float64Array(vy.subarray(0, nodeCount)),
        invMass: new Float64Array(invMass.subarray(0, nodeCount)),
        triIdx: new Int32Array(triIdx),
        supports: supports.map(s => ({ ...s })),
        bodies: bodies.map(b => ({
          removed: b.removed,
          fractured: b.fractured,
          boundary: b.boundary.slice(),
          boundaries: b.boundaries.map(loop => loop.slice())
        }))
      };
    }

    function restore(snap) {
      if (!snap) return;
      nodeCount = snap.nodeCount;
      x = new Float64Array(snap.x);
      y = new Float64Array(snap.y);
      px = new Float64Array(snap.x);
      py = new Float64Array(snap.y);
      vx = new Float64Array(snap.vx);
      vy = new Float64Array(snap.vy);
      invMass = new Float64Array(snap.invMass);
      pinned = new Uint8Array(nodeCount);
      nodeStress = new Float32Array(nodeCount * 2);
      nodePrincipal = new Float32Array(nodeCount * 2);
      nodeWeight = new Float32Array(nodeCount);
      triIdx.set(snap.triIdx);
      supports = snap.supports.map(s => ({ ...s }));
      for (let i = 0; i < bodies.length && i < snap.bodies.length; i++) {
        bodies[i].removed = snap.bodies[i].removed;
        bodies[i].fractured = snap.bodies[i].fractured;
        bodies[i].boundary = snap.bodies[i].boundary.slice();
        bodies[i].boundaries = snap.bodies[i].boundaries.map(loop => loop.slice());
      }
      maxSpeedSq = 0;
      computeElementStress();
    }

    function bodyCenterStress(body) {
      // Center node is vStart for disc meshes
      const i = body.vStart;
      const q = nodeStress[i * 2], u = nodeStress[i * 2 + 1];
      return { q, u, mag: Math.hypot(q, u) };
    }

    return {
      addBody, step, computeElementStress, updateMaterial,
      setPlate, setSupports, setIndenter, setGravity,
      setGrab, moveGrab, releaseGrab, bodyCenterStress,
      bodyCenter, setBodyPosition, setBodyRemoved, fractureNotchedBeam, snapshot, restore,
      get x() { return x; }, get y() { return y; },
      get triIdx() { return triIdx; }, get triStress() { return triStress; },
      get nodeStress() { return nodeStress; }, get nodePrincipal() { return nodePrincipal; },
      get bodies() { return bodies; },
      get nodeCount() { return nodeCount; }, get triCount() { return triCount; },
      get dofCount() { return nodeCount * 2; },
      get plateY() { return plateY; }, get plateActive() { return plateActive; },
      get plateForce() { return plateForce; }, get indenter() { return indenter; },
      get supports() { return supports; }, get substeps() { return substeps; },
      get youngs() { return E; }, get poisson() { return nu; },
      get maxSpeedSq() { return maxSpeedSq; },
      get bounds() { return { left, right, top, floor }; }
    };
  }

  const continuum = {
    createDiscMesh, createNotchedBeamMesh, createBoxMesh, createTrapezoidMesh, createWedgeMesh, createContinuumWorld
  };
  if (typeof module === 'object') module.exports = continuum;
  else root.forceContinuum = continuum;
})(globalThis);
