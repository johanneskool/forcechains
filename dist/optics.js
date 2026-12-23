(function (root) {
  // Range of the colour table. Wide enough that a loaded disc runs through several
  // orders of colour instead of stopping at pale yellow.
  const maxRetardationNm = 5200;
  function buildMichelLevyLUT(size = 512, maxDeltaNm = maxRetardationNm) {
    function x1931(w) {
      const t1 = (w - 442.0) * (w < 442.0 ? 0.0624 : 0.0374);
      const t2 = (w - 599.8) * (w < 599.8 ? 0.0264 : 0.0323);
      const t3 = (w - 501.1) * (w < 501.1 ? 0.0490 : 0.0382);
      return 0.362 * Math.exp(-0.5 * t1 * t1) + 1.056 * Math.exp(-0.5 * t2 * t2) - 0.065 * Math.exp(-0.5 * t3 * t3);
    }
    function y1931(w) {
      const t1 = (w - 568.8) * (w < 568.8 ? 0.0213 : 0.0247);
      const t2 = (w - 530.9) * (w < 530.9 ? 0.0613 : 0.0322);
      return 0.821 * Math.exp(-0.5 * t1 * t1) + 0.286 * Math.exp(-0.5 * t2 * t2);
    }
    function z1931(w) {
      const t1 = (w - 437.0) * (w < 437.0 ? 0.0845 : 0.0278);
      const t2 = (w - 459.0) * (w < 459.0 ? 0.0385 : 0.0725);
      return 1.217 * Math.exp(-0.5 * t1 * t1) + 0.681 * Math.exp(-0.5 * t2 * t2);
    }
    const steps = 32, w0 = 380, dw = 320 / (steps - 1);
    const ws = [], cx = [], cy = [], cz = [];
    let wx = 0, wy = 0, wz = 0;
    for (let s = 0; s < steps; s++) {
      const w = w0 + s * dw;
      const x = x1931(w), y = y1931(w), z = z1931(w);
      ws.push(w); cx.push(x); cy.push(y); cz.push(z);
      wx += x; wy += y; wz += z;
    }
    const wr =  3.2406 * wx - 1.5372 * wy - 0.4986 * wz;
    const wg = -0.9689 * wx + 1.8758 * wy + 0.0415 * wz;
    const wb =  0.0557 * wx - 0.2040 * wy + 1.0570 * wz;
    const lut = new Uint8Array(size * 4);
    for (let i = 0; i < size; i++) {
      const delta = (i / (size - 1)) * maxDeltaNm;
      let X = 0, Y = 0, Z = 0;
      for (let s = 0; s < steps; s++) {
        const k = Math.sin(Math.PI * delta / ws[s]);
        const t = k * k;
        X += cx[s] * t; Y += cy[s] * t; Z += cz[s] * t;
      }
      const r = Math.max(0, Math.min(1, ( 3.2406 * X - 1.5372 * Y - 0.4986 * Z) / wr));
      const g = Math.max(0, Math.min(1, (-0.9689 * X + 1.8758 * Y + 0.0415 * Z) / wg));
      const b = Math.max(0, Math.min(1, ( 0.0557 * X - 0.2040 * Y + 1.0570 * Z) / wb));
      lut[4 * i] = Math.round(r * 255);
      lut[4 * i + 1] = Math.round(g * 255);
      lut[4 * i + 2] = Math.round(b * 255);
      lut[4 * i + 3] = 255;
    }
    return lut;
  }
  const michelLevyLUT = buildMichelLevyLUT();
  const lastSample = michelLevyLUT.length / 4 - 1;
  // Optical gain of the material: how much colour one unit of stress makes.
  const stressToRetardation = .021 * 2.6 * 545 / Math.PI;
  const phaseScale = stressToRetardation / maxRetardationNm * lastSample;

  function transmissionAt(sample, channel, baseline, contrast) {
    const index = sample | 0;
    const first = michelLevyLUT[4 * index + channel];
    const second = michelLevyLUT[4 * Math.min(lastSample, index + 1) + channel];
    return baseline + contrast * (first + (sample - index) * (second - first)) / 255;
  }

  const samples = new Map();

  function pixelCenters(size) {
    if (!samples.has(size)) {
      const count = size * size;
      const xs = new Float32Array(count), ys = new Float32Array(count);
      const offsets = new Uint32Array(count), alphas = new Uint8ClampedArray(count);
      let used = 0;
      for (let row = 0; row < size; row++) {
        const y = (row + .5) * 2 / size - 1;
        for (let col = 0; col < size; col++) {
          const x = (col + .5) * 2 / size - 1;
          const coverage = (.98 - Math.sqrt(x*x+y*y)) * size / 2 + .5;
          if (coverage <= 0) continue;
          xs[used] = x;
          ys[used] = y;
          offsets[used] = 4 * (row * size + col);
          alphas[used++] = 255 * Math.min(1, coverage);
        }
      }
      samples.set(size, { xs, ys, offsets, alphas, used });
    }
    return samples.get(size);
  }

  function polarizers(first, second, circular = false) {
    const difference = second - first;
    const sum = second + first;
    return {
      baseline: Math.cos(difference) ** 2,
      cos: circular ? 0 : Math.cos(sum),
      sin: circular ? 0 : Math.sin(sum)
    };
  }

  // The sandbox changes analyzer separation. Blindspot rotates a crossed pair
  // together so a change of orientation cannot light up an unloaded disc.
  function dialFilters(degrees, circular) {
    const angle = degrees * Math.PI / 180;
    const fixed = 22 * Math.PI / 180;
    return circular ? polarizers(fixed, fixed + angle, true)
      : polarizers(angle, angle + Math.PI / 2);
  }

  function transmission(q, u, channel, filters) {
    const differenceSquared = q * q + u * u;
    if (differenceSquared < .01) return filters.baseline;
    const circular = filters.cos * filters.cos + filters.sin * filters.sin < .5;
    const along = q * filters.cos + u * filters.sin;
    const isoclinic = circular ? 1 - filters.baseline : along * along / differenceSquared;
    return transmissionAt(Math.min(lastSample, Math.sqrt(differenceSquared) * phaseScale),
      channel, filters.baseline, isoclinic - filters.baseline);
  }

  const hertzBaseSq = .0025;
  const hertzSlope = .0005;
  const hertzMaxSq = .055;
  let contactA2 = new Float32Array(32);

  function hertzFootprintSq(fx, fy) {
    const a2 = hertzBaseSq + hertzSlope * Math.sqrt(fx * fx + fy * fy);
    return a2 > hertzMaxSq ? hertzMaxSq : a2;
  }

  function computePackedStress(size, loads, offset, count, stress = new Float32Array(2 * size * size), deformed = false) {
    const { xs, ys, used } = pixelCenters(size);
    if (count > contactA2.length) contactA2 = new Float32Array(count);
    for (let c = 0; c < count; c++) {
      const k = offset + c * 4;
      const footprint = hertzFootprintSq(loads[k + 2], loads[k + 3]);
      // An indented circular contact has normalized half-width squared 1 - edge².
      contactA2[c] = deformed
        ? Math.max(footprint, 1 - loads[k] * loads[k] - loads[k + 1] * loads[k + 1])
        : footprint;
    }
    for (let index = 0; index < used; index++) {
      const x = xs[index], y = ys[index];
      let q = 0;
      let u = 0;
      // Sum the deviatoric parts of the Flamant solutions for boundary loads.
      // The circular disk's isotropic stress correction cancels in q and u.
      // Soften the point-load singularity over a 2D Hertzian contact footprint (a^2 ~ |F|/R).
      for (let c = 0; c < count; c++) {
        const k = offset + c * 4;
        const nx = loads[k], ny = loads[k+1], fx = loads[k+2], fy = loads[k+3];
        const dx = x - nx;
        const dy = y - ny;
        const dx2 = dx*dx, dy2 = dy*dy;
        const distanceSquared = dx2 + dy2 + contactA2[c];
        const weight = (dx * fx + dy * fy) / (distanceSquared * distanceSquared);
        q += weight * (dx2 - dy2);
        u += weight * 2 * dx * dy;
      }

      stress[2*index] = q;
      stress[2*index+1] = u;
    }
    return stress;
  }

  function renderPolarized(pixels, size, stress, filters) {
    const { baseline, cos, sin } = filters;
    const { offsets, alphas, used } = pixelCenters(size);
    const red = 255 * Math.sqrt(baseline);
    if (!stress) {
      for (let index = 0; index < used; index++) {
        const i = offsets[index];
        pixels[i] = red;
        pixels[i+1] = red;
        pixels[i+2] = red;
        pixels[i+3] = alphas[index];
      }
      return;
    }
    const circular = cos * cos + sin * sin < .5;
    for (let index = 0; index < used; index++) {
      const i = offsets[index];
      const q = stress[2*index], u = stress[2*index+1];
      const differenceSquared = q * q + u * u;
      pixels[i + 3] = alphas[index];
      if (differenceSquared < .01) {
        pixels[i] = red;
        pixels[i+1] = red;
        pixels[i+2] = red;
        continue;
      }
      const difference = Math.sqrt(differenceSquared);
      const along = q * cos + u * sin;
      const isoclinic = circular ? 1 - baseline : along * along / differenceSquared;
      const contrast = isoclinic - baseline;
      const sample = Math.min(lastSample, difference * phaseScale);
      for (let channel = 0; channel < 3; channel++) {
        const intensity = transmissionAt(sample, channel, baseline, contrast);
        pixels[i + channel] = 255 * Math.sqrt(Math.max(0, intensity));
      }
    }
  }

  function exposure(pixels, size, radius, loads, filters) {
    const scale = -2 / (Math.PI * radius);
    const packed = Float32Array.from(loads.flatMap(({nx,ny,fx,fy}) => [nx,ny,fx*scale,fy*scale]));
    renderPolarized(pixels, size, loads.length ? computePackedStress(size, packed, 0, loads.length) : null, filters);
  }

  const optics = { exposure, computePackedStress, renderPolarized, polarizers, dialFilters, transmission, michelLevyLUT, stressToRetardation, maxRetardationNm, hertzFootprintSq };
  if (typeof module === 'object') module.exports = optics;
  else root.forceOptics = optics;
})(globalThis);
