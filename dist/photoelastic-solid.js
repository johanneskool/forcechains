/* Quasistatic small-strain 3D FEM and integrated photoelasticity.
 * Standalone zero-dependency solver for PhotoelasticUI and Force Chains.
 * Mesh coordinates are normalized by the specimen half-width; displacements
 * solve in units of that length, with applied forces divided by E * length².
 */
(function (root) {
  const poisson = .37;
  const mu = .5 / (1 + poisson);
  const lambda = poisson / ((1 + poisson) * (1 - 2 * poisson));
  const wavelengths = [630e-9, 540e-9, 460e-9];
  const defaultStressOptic = 78e-12;

  const MATERIALS = {
    polycarbonate: {
      youngs: 2.6e9,
      stressOptic: 78e-12,
      thickness: .08,
      tint: [19, 32, 27],
      forceScale: 16,
      tilt: 1.55,
      gloss: 14
    },
    elastomer: {
      youngs: .55e9,
      stressOptic: 28e-12,
      thickness: .11,
      tint: [24, 32, 38],
      forceScale: 7.5,
      tilt: 2.4,
      gloss: 10
    },
    acrylic: {
      youngs: 3.2e9,
      stressOptic: 26e-12,
      thickness: .085,
      tint: [20, 29, 37],
      forceScale: 18,
      tilt: 1.15,
      gloss: 20
    }
  };

  function getMaterial(name) {
    return MATERIALS[name] || MATERIALS.polycarbonate;
  }

  function makeBoxMesh(w, h, nx, ny) {
    const verts = [];
    const tris = [];
    const boundary = [];
    for (let j = 0; j <= ny; j++) {
      const y = (j / ny - .5) * h;
      for (let i = 0; i <= nx; i++) {
        verts.push((i / nx - .5) * w, y);
      }
    }
    const stride = nx + 1;
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        const a = j * stride + i, b = a + 1, c = a + stride, d = c + 1;
        tris.push(a, b, d, a, d, c);
      }
    }
    for (let i = 0; i <= nx; i++) boundary.push(i);
    for (let j = 1; j <= ny; j++) boundary.push(j * stride + nx);
    for (let i = nx - 1; i >= 0; i--) boundary.push(ny * stride + i);
    for (let j = ny - 1; j >= 1; j--) boundary.push(j * stride);
    return { verts, tris, boundary };
  }

  function makeDiscMesh(radius, rings, segs) {
    const verts = [0, 0];
    const tris = [];
    const boundary = [];
    for (let ring = 1; ring <= rings; ring++) {
      const r = radius * ring / rings;
      for (let s = 0; s < segs; s++) {
        const a = (s / segs) * 2 * Math.PI;
        verts.push(Math.cos(a) * r, Math.sin(a) * r);
      }
    }
    for (let s = 0; s < segs; s++) {
      const next = (s + 1) % segs;
      tris.push(0, 1 + s, 1 + next);
    }
    for (let ring = 1; ring < rings; ring++) {
      const inner = 1 + (ring - 1) * segs;
      const outer = 1 + ring * segs;
      for (let s = 0; s < segs; s++) {
        const next = (s + 1) % segs;
        tris.push(inner + s, outer + s, outer + next);
        tris.push(inner + s, outer + next, inner + next);
      }
    }
    const outerStart = 1 + (rings - 1) * segs;
    for (let s = 0; s < segs; s++) boundary.push(outerStart + s);
    return { verts, tris, boundary };
  }

  function cross(a, b) {
    return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  }

  function dot(a, b) {
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  }

  function factor(matrix, size) {
    for (let i = 0; i < size; i++) {
      for (let j = 0; j <= i; j++) {
        let v = matrix[i * size + j];
        for (let k = 0; k < j; k++) v -= matrix[i * size + k] * matrix[j * size + k];
        if (i === j && !(v > 0)) throw new Error('Unconstrained elastic mesh');
        matrix[i * size + j] = i === j ? Math.sqrt(v) : v / matrix[j * size + j];
      }
    }
  }

  function solve(matrix, values) {
    const n = values.length;
    for (let i = 0; i < n; i++) {
      let v = values[i];
      for (let k = 0; k < i; k++) v -= matrix[i * n + k] * values[k];
      values[i] = v / matrix[i * n + i];
    }
    for (let i = n - 1; i >= 0; i--) {
      let v = values[i];
      for (let k = i + 1; k < n; k++) v -= matrix[k * n + i] * values[k];
      values[i] = v / matrix[i * n + i];
    }
  }

  function createSolid(mesh, { thickness, lengthMetres, youngs, stressOptic = defaultStressOptic, support }) {
    const layers = 2;
    const count = mesh.verts.length / 2;
    const points = [];
    const free = [];
    const indices = new Int32Array(count * (layers + 1) * 3).fill(-1);
    const masses = new Float64Array(count * (layers + 1));
    for (let layer = 0; layer <= layers; layer++) {
      const z = (layer / layers - .5) * thickness;
      for (let i = 0; i < count; i++) {
        const point = [mesh.verts[i * 2], mesh.verts[i * 2 + 1], z];
        points.push(point);
        for (let axis = 0; axis < 3; axis++) {
          const index = ((layer * count + i) * 3) + axis;
          if (!support(point, layer, i, axis)) {
            indices[index] = free.length;
            free.push(index);
          }
        }
      }
    }
    const size = free.length;
    const stiffness = new Float64Array(size * size);
    const elements = [];
    const triangles = [];
    for (let t = 0; t < mesh.tris.length; t += 3) {
      // A consistent vertex ordering gives adjacent prisms the same face diagonal.
      const [a, b, c] = mesh.tris.slice(t, t + 3).sort((i, j) => i - j);
      triangles.push([a, b, c]);
      for (let layer = 0; layer < layers; layer++) {
        const i = layer * count;
        const j = i + count;
        addTet([i + a, i + b, i + c, j + c]);
        addTet([i + a, i + b, j + b, j + c]);
        addTet([i + a, j + a, j + b, j + c]);
      }
    }
    const radiusSquared = points.reduce((sum, p, i) => sum + masses[i] * (p[0] ** 2 + p[1] ** 2), 0);
    const mass = masses.reduce((sum, value) => sum + value, 0);
    factor(stiffness, size);

    function addTet(nodes) {
      const origin = points[nodes[0]];
      const edges = nodes.slice(1).map(node => points[node].map((x, i) => x - origin[i]));
      const normals = [cross(edges[1], edges[2]), cross(edges[2], edges[0]), cross(edges[0], edges[1])];
      const det = dot(edges[0], normals[0]);
      const volume = Math.abs(det) / 6;
      const grads = normals.map(normal => normal.map(value => value / det));
      grads.unshift([0, 1, 2].map(axis => -grads.reduce((sum, grad) => sum + grad[axis], 0)));
      const centerZ = nodes.reduce((sum, node) => sum + points[node][2], 0) * .25;
      elements.push({ nodes, grads, centerZ, volume });
      for (let ai = 0; ai < 4; ai++) {
        masses[nodes[ai]] += volume * .25;
        const a = grads[ai];
        for (let bi = 0; bi < 4; bi++) {
          const b = grads[bi];
          for (let x = 0; x < 3; x++) {
            const row = indices[nodes[ai] * 3 + x];
            if (row < 0) continue;
            for (let y = 0; y < 3; y++) {
              const col = indices[nodes[bi] * 3 + y];
              if (col < 0) continue;
              const isotropic = x === y ? mu * dot(a, b) : 0;
              stiffness[row * size + col] += volume * (isotropic + mu * a[y] * b[x] + lambda * a[x] * b[y]);
            }
          }
        }
      }
    }

    function response(forces, balance = false) {
      const rhs = new Float64Array(size);
      let fx = 0, fy = 0, moment = 0;
      if (balance) {
        for (let i = 0; i < points.length; i++) {
          fx += forces[i * 3];
          fy += forces[i * 3 + 1];
          moment += points[i][0] * forces[i * 3 + 1] - points[i][1] * forces[i * 3];
        }
      }
      for (let i = 0; i < size; i++) {
        const index = free[i];
        const node = Math.floor(index / 3), axis = index % 3;
        const massShare = masses[node];
        let value = forces[index];
        if (balance && axis === 0) value -= massShare * (fx / mass - moment / radiusSquared * points[node][1]);
        if (balance && axis === 1) value -= massShare * (fy / mass + moment / radiusSquared * points[node][0]);
        rhs[i] = value;
      }
      solve(stiffness, rhs);
      const displacement = new Float64Array(points.length * 3);
      for (let i = 0; i < size; i++) displacement[free[i]] = rhs[i];
      const stress = elements.map(({ nodes, grads }) => {
        let xx = 0, yy = 0, xy = 0;
        for (let i = 0; i < 4; i++) {
          const dx = displacement[nodes[i] * 3], dy = displacement[nodes[i] * 3 + 1];
          xx += dx * grads[i][0];
          yy += dy * grads[i][1];
          xy += dx * grads[i][1] + dy * grads[i][0];
        }
        return [2 * mu * youngs * (xx - yy), 2 * mu * youngs * xy];
      });
      return { displacement, stress };
    }

    const rays = triangles.map((_, triangle) => {
      const base = triangle * layers * 3;
      return elements.slice(base, base + layers * 3).map((el, i) => ({
        index: base + i, z: el.centerZ
      })).sort((a, b) => a.z - b.z);
    });
    function colour(response, triangle, angle, circular) {
      // The centroid ray of the reference prism crosses each of its three
      // tetrahedra for one third of the slab. Scale those lengths by strain.
      const nodes = triangles[triangle], movement = response.displacement;
      let thicknessChange = 0;
      for (const i of nodes) thicknessChange += movement[(layers * count + i) * 3 + 2] - movement[i * 3 + 2];
      const depth = Math.max(0, thickness + thicknessChange / 3) * lengthMetres / (layers * 3);
      return polarizedColour(rays[triangle].map(el => ({ depth, stress: response.stress[el.index] })), angle, circular, stressOptic);
    }

    return { points, count, layers, triangles, boundary: mesh.boundary, youngs, stressOptic, lengthMetres, response, colour };
  }

  function polarizedColour(path, angle, circular, stressOptic = defaultStressOptic) {
    return wavelengths.map(wavelength => {
      // Real and imaginary components of the Jones vector in the scene basis.
      let xr = circular ? .5 : 1, xi = circular ? .5 : 0;
      let yr = circular ? .5 : 0, yi = circular ? -.5 : 0;
      for (const { depth, stress: [q, u] } of path) {
        const p = Math.hypot(q, u);
        if (!p) continue;
        const phase = Math.PI * stressOptic * p * depth / wavelength;
        const c = Math.cos(phase), s = Math.sin(phase);
        const a = q / p * s, b = u / p * s;
        const nxr = c * xr - a * xi - b * yi;
        const nxi = c * xi + a * xr + b * yr;
        const nyr = c * yr + a * yi - b * xi;
        yi = c * yi - a * yr + b * xr;
        xr = nxr; xi = nxi; yr = nyr;
      }
      if (circular) {
        const afterXr = (xr + xi + yr - yi) * .5;
        const afterXi = (xi - xr + yi + yr) * .5;
        const afterYr = (xr - xi + yr + yi) * .5;
        yi = (xi + xr + yi - yr) * .5;
        xr = afterXr; xi = afterXi; yr = afterYr;
      }
      const c = Math.cos(angle), s = Math.sin(angle);
      const intensity = (c * xr + s * yr) ** 2 + (c * xi + s * yi) ** 2;
      return Math.sqrt(Math.min(1, intensity));
    });
  }

  function paint(image, solid, response, {
    angle, circular, extentX, extentY, tilt = 0, tint, light = true,
    opticalOnly = false, lightPos = null, gloss = 16, highContrast = false
  }) {
    const { width, height, data } = image;
    const coordinates = [];
    const vertexColours = new Float32Array(solid.count * 3);
    const vertexDepth = new Float32Array(solid.count);
    const weights = new Uint16Array(solid.count);
    const front = solid.layers * solid.count;
    data.fill(0);
    for (let i = 0; i < solid.count; i++) {
      const [x, y] = solid.points[i];
      const dx = response.displacement[(front + i) * 3];
      const dy = response.displacement[(front + i) * 3 + 1];
      const dz = response.displacement[(front + i) * 3 + 2];
      vertexDepth[i] = dz;
      coordinates.push([
        (x + dx + tilt * dz + extentX) * width / (2 * extentX),
        (y + dy + tilt * dz + extentY) * height / (2 * extentY)
      ]);
    }
    for (const [index, triangle] of solid.triangles.entries()) {
      const colour = light ? solid.colour(response, index, angle, circular) : [0, 0, 0];
      for (const id of triangle) {
        weights[id]++;
        for (let k = 0; k < 3; k++) vertexColours[id * 3 + k] += colour[k];
      }
    }
    const lx = lightPos ? lightPos[0] * width : width * .36;
    const ly = lightPos ? lightPos[1] * height : height * .18;
    // Neutral-density exposure compensation for parallel-polarizer bright-field (angle -> 0°)
    // and high-contrast seat mode so light UI ink stays above WCAG AA contrast at every angle.
    const brightField = light ? Math.cos(angle) ** 2 : 0;
    const contrastScale = highContrast ? .76 : 1;
    const tintScale = highContrast ? .72 : 1;
    const spectralGain = (132 - 66 * brightField) * contrastScale;
    const glossEff = gloss > 0 ? gloss * (1 - .35 * brightField) * (highContrast ? .55 : 1) : 0;
    const edge = (a, b, x, y) => (b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0]);
    for (const ids of solid.triangles) {
      const [a, b, c] = ids.map(id => coordinates[id]);
      const area = edge(a, b, c[0], c[1]);
      if (Math.abs(area) < 1e-8) continue;
      // Approximate surface slope across the triangle from front-layer dz for live specular reflection.
      const za = vertexDepth[ids[0]], zb = vertexDepth[ids[1]], zc = vertexDepth[ids[2]];
      const dzx = ((zb - za) * (c[1] - a[1]) - (zc - za) * (b[1] - a[1])) / area;
      const dzy = ((zc - za) * (b[0] - a[0]) - (zb - za) * (c[0] - a[0])) / area;
      const slopeBoost = (opticalOnly || glossEff <= 0) ? 0 : Math.min(22, Math.hypot(dzx, dzy) * 1100) * (1 - .35 * brightField) * (highContrast ? .55 : 1);
      const left = Math.max(0, Math.floor(Math.min(a[0], b[0], c[0])));
      const right = Math.min(width, Math.ceil(Math.max(a[0], b[0], c[0])));
      const top = Math.max(0, Math.floor(Math.min(a[1], b[1], c[1])));
      const bottom = Math.min(height, Math.ceil(Math.max(a[1], b[1], c[1])));
      for (let y = top; y < bottom; y++) {
        for (let x = left; x < right; x++) {
          const wa = edge(b, c, x + .5, y + .5) / area;
          const wb = edge(c, a, x + .5, y + .5) / area;
          const wc = 1 - wa - wb;
          if (Math.min(wa, wb, wc) < -1e-6) continue;
          const offset = (y * width + x) * 4;
          let highlight = 0;
          if (!opticalOnly && glossEff > 0) {
            const dx = (x + .5 - lx) / width;
            const dy = (y + .5 - ly) / height;
            const spec = Math.exp(-6.5 * (dx * dx + dy * dy));
            highlight = (glossEff * .55) * (1 - y / height) + glossEff * spec + slopeBoost * (.35 + .65 * spec);
          }
          for (let k = 0; k < 3; k++) {
            const spectral = wa * vertexColours[ids[0] * 3 + k] / weights[ids[0]]
              + wb * vertexColours[ids[1] * 3 + k] / weights[ids[1]]
              + wc * vertexColours[ids[2] * 3 + k] / weights[ids[2]];
            data[offset + k] = opticalOnly ? 255 * spectral : Math.min(255, tint[k] * tintScale + highlight + spectralGain * spectral);
          }
          data[offset + 3] = 255;
        }
      }
    }
    return coordinates;
  }

  function buildButton(continuum, aspect, material = 'polycarbonate') {
    const mat = getMaterial(material);
    const halfHeight = Math.max(.28, Math.min(.98, aspect));
    const mesh = continuum?.createBoxMesh
      ? continuum.createBoxMesh(0, 0, 2, 2 * halfHeight, 8, 4)
      : makeBoxMesh(2, 2 * halfHeight, 8, 4);
    const solid = createSolid(mesh, {
      thickness: mat.thickness, youngs: mat.youngs, stressOptic: mat.stressOptic, lengthMetres: .017,
      support: (p, layer) => layer === 0 && Math.abs(p[0]) > .99
    });
    function load(x, y, newtons) {
      const forces = new Float64Array(solid.points.length * 3);
      let total = 0;
      const front = solid.layers * solid.count;
      for (let i = front; i < solid.points.length; i++) {
        const [u, v] = solid.points[i];
        const weight = Math.exp(-34 * ((u - x) ** 2 + (v - y) ** 2));
        forces[i * 3 + 2] = -weight;
        total += weight;
      }
      const factor = newtons / (total * solid.youngs * solid.lengthMetres ** 2);
      for (let i = front; i < solid.points.length; i++) forces[i * 3 + 2] *= factor;
      return solid.response(forces);
    }
    return { solid, halfHeight, material: mat, load };
  }

  function buildCard(continuum, aspect, material = 'polycarbonate') {
    const mat = getMaterial(material);
    const halfHeight = Math.max(.35, Math.min(1.15, aspect));
    const mesh = continuum?.createBoxMesh
      ? continuum.createBoxMesh(0, 0, 2, 2 * halfHeight, 8, 6)
      : makeBoxMesh(2, 2 * halfHeight, 8, 6);
    // Clamped across the full thickness along the top spine (prevents hinge rigid-body mode)
    // so pulling a lower corner bends the 3D cantilevered plate diagonally.
    const solid = createSolid(mesh, {
      thickness: mat.thickness * .88, youngs: mat.youngs, stressOptic: mat.stressOptic, lengthMetres: .022,
      support: p => p[1] < -halfHeight + .03
    });
    function load(x, y, pullX, pullY, newtons) {
      const forces = new Float64Array(solid.points.length * 3);
      let total = 0;
      const front = solid.layers * solid.count;
      for (let i = front; i < solid.points.length; i++) {
        const [u, v] = solid.points[i];
        const weight = Math.exp(-16 * ((u - x) ** 2 + (v - y) ** 2));
        forces[i * 3] = pullX * weight;
        forces[i * 3 + 1] = pullY * weight;
        forces[i * 3 + 2] = .65 * weight;
        total += weight;
      }
      const factor = newtons / (Math.max(1e-6, total) * solid.youngs * solid.lengthMetres ** 2);
      for (let i = front; i < solid.points.length; i++) {
        forces[i * 3] *= factor;
        forces[i * 3 + 1] *= factor;
        forces[i * 3 + 2] *= factor;
      }
      return solid.response(forces);
    }
    return { solid, halfHeight, material: mat, load };
  }

  function buildDial(continuum, material = 'polycarbonate') {
    const mat = getMaterial(material);
    const mesh = continuum?.createDiscMesh
      ? continuum.createDiscMesh(0, 0, 1, 2, 16)
      : makeDiscMesh(1, 2, 16);
    // Pinned at the central shaft collar on the back layer so rim torque shears cleanly into the hub.
    const solid = createSolid(mesh, {
      thickness: .18, youngs: mat.youngs, stressOptic: mat.stressOptic, lengthMetres: .022,
      support: (p, layer, node) => node === 0 || (layer === 0 && Math.hypot(p[0], p[1]) < .55)
    });
    function load(x, y, newtons, tx = -y, ty = x) {
      const forces = new Float64Array(solid.points.length * 3);
      const tLen = Math.hypot(tx, ty) || 1;
      const ux = tx / tLen, uy = ty / tLen;
      let total = 0;
      const front = solid.layers * solid.count;
      for (let i = front + 1; i < solid.points.length; i++) {
        const [u, v] = solid.points[i];
        const weight = Math.exp(-12 * ((u - x) ** 2 + (v - y) ** 2));
        forces[i * 3] = ux * weight;
        forces[i * 3 + 1] = uy * weight;
        forces[i * 3 + 2] = -.45 * weight;
        total += weight;
      }
      const factor = newtons / (Math.max(1e-6, total) * solid.youngs * solid.lengthMetres ** 2);
      for (let i = front + 1; i < solid.points.length; i++) {
        forces[i * 3] *= factor;
        forces[i * 3 + 1] *= factor;
        forces[i * 3 + 2] *= factor;
      }
      return solid.response(forces);
    }
    return { solid, material: mat, load };
  }

  function buildDisc(continuum, material = 'polycarbonate') {
    const youngs = material === 'silicone' ? 8e6 : material === 'brass' ? 100e9 : 2.6e9;
    const mesh = continuum?.createDiscMesh
      ? continuum.createDiscMesh(0, 0, 1, 2, 16)
      : makeDiscMesh(1, 2, 16);
    const solid = createSolid(mesh, {
      thickness: .28, youngs, lengthMetres: .025,
      support: (_p, layer, node, axis) => (node === 0 && layer === 1)
        || (node === 0 && layer === 0 && axis < 2)
        || (node === 1 && layer === 1 && axis === 1)
    });
    function load(values, offset, count) {
      const forces = new Float64Array(solid.points.length * 3);
      const forceScale = (material === 'silicone' ? 1 : 9) / (youngs * solid.lengthMetres ** 2);
      const layerWeights = [.24, .52, .24];
      for (let k = offset; k < offset + count * 4; k += 4) {
        const dx = values[k], dy = values[k + 1];
        const r = Math.hypot(dx, dy);
        if (!r) continue;
        const direction = ((Math.atan2(dy, dx) / (2 * Math.PI) + 1) % 1) * solid.boundary.length;
        const first = Math.floor(direction), fraction = direction - first;
        const nodes = [solid.boundary[first], solid.boundary[(first + 1) % solid.boundary.length]];
        for (let j = 0; j < nodes.length; j++) {
          for (let layer = 0; layer <= solid.layers; layer++) {
            const node = (layer * solid.count + nodes[j]) * 3;
            const weight = forceScale * layerWeights[layer] * (j ? fraction : 1 - fraction);
            forces[node] -= values[k + 2] * weight;
            forces[node + 1] -= values[k + 3] * weight;
          }
        }
      }
      return solid.response(forces, true);
    }
    return { solid, load };
  }

  const api = {
    MATERIALS,
    createSolid,
    polarizedColour,
    paint,
    buildButton,
    buildCard,
    buildDial,
    buildDisc
  };
  if (typeof module === 'object') module.exports = api;
  else root.forcePhotoelasticSolid = api;
})(globalThis);
