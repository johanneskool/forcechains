/* Photoelastic Material (PhotoelasticUI) — Frame-Pinned Elastic Sheet
 * Portable 2D elastic membrane with live surface-normal reflection, grid refraction,
 * coupled assembly impulses, and 100% solver-derived photoelastic strain fringes.
 * Works standalone on any website (zero dependency on Force Chains optics.js).
 */
(function (root) {
  const size = 17;
  const count = size * size;
  const interval = 1 / (size - 1);
  const wavelengths = [630e-9, 540e-9, 460e-9];

  const SHEET_PRESETS = {
    polycarbonate: { maxPull: .10, damping: .68, springHeld: .011, springFree: .028, opticalGain: 390, specGain: 22, refrGain: .026, baseTint: [16, 25, 21], fringeTint: [54, 62, 58] },
    elastomer:     { maxPull: .14, damping: .74, springHeld: .008, springFree: .020, opticalGain: 230, specGain: 15, refrGain: .040, baseTint: [20, 27, 32], fringeTint: [46, 56, 62] },
    acrylic:       { maxPull: .085, damping: .64, springHeld: .014, springFree: .034, opticalGain: 175, specGain: 32, refrGain: .032, baseTint: [17, 23, 30], fringeTint: [48, 56, 64] }
  };

  function getPreset(name) {
    return SHEET_PRESETS[name] || SHEET_PRESETS.polycarbonate;
  }

  function createSheet(aspect, material = 'polycarbonate') {
    const preset = getPreset(material);
    const x = new Float32Array(count), y = new Float32Array(count);
    const vx = new Float32Array(count), vy = new Float32Array(count);
    const weight = new Float32Array(count);
    const stiffnessX = aspect * aspect / (1 + aspect * aspect);
    const stiffnessY = 1 - stiffnessX;
    let pullX = 0, pullY = 0, held = false, speed = 0;

    function grip(u, v) {
      held = true;
      pullX = pullY = 0;
      for (let row = 1; row < size - 1; row++) {
        for (let col = 1; col < size - 1; col++) {
          const dx = col * interval - u, dy = (row * interval - v) * aspect;
          weight[row * size + col] = Math.exp(-70 * (dx * dx + dy * dy));
        }
      }
    }

    function pull(dx, dy) {
      const lim = preset.maxPull;
      pullX = Math.max(-lim, Math.min(lim, dx));
      pullY = Math.max(-lim, Math.min(lim, dy));
    }

    function impulse(u, v, dx, dy) {
      held = false;
      for (let row = 1; row < size - 1; row++) {
        for (let col = 1; col < size - 1; col++) {
          const du = col * interval - u, dv = (row * interval - v) * aspect;
          const w = Math.exp(-46 * (du * du + dv * dv));
          const i = row * size + col;
          vx[i] += dx * w;
          vy[i] += dy * w;
        }
      }
    }

    function step() {
      let movement = 0;
      speed = 0;
      // Boundary vertices are mounted to the frame. Only interior points evolve.
      const damp = preset.damping;
      const spring = held ? preset.springHeld : preset.springFree;
      for (let row = 1; row < size - 1; row++) {
        for (let col = 1; col < size - 1; col++) {
          const i = row * size + col;
          const left = i - 1, right = i + 1, above = i - size, below = i + size;
          const blend = held ? weight[i] * .108 : 0;
          vx[i] = damp * (vx[i] + .32 * (stiffnessX * (x[left] + x[right] - 2 * x[i])
            + stiffnessY * (x[above] + x[below] - 2 * x[i])) + blend * (pullX - x[i]) - spring * x[i]);
          vy[i] = damp * (vy[i] + .32 * (stiffnessX * (y[left] + y[right] - 2 * y[i])
            + stiffnessY * (y[above] + y[below] - 2 * y[i])) + blend * (pullY - y[i]) - spring * y[i]);
          speed = Math.max(speed, Math.abs(vx[i]), Math.abs(vy[i]));
          movement = Math.max(movement, Math.abs(x[i]), Math.abs(y[i]));
        }
      }
      for (let i = 0; i < count; i++) { x[i] += vx[i]; y[i] += vy[i]; }
      return movement;
    }

    function strain(q, shear, nx, ny) {
      for (let row = 1; row < size - 1; row++) {
        for (let col = 1; col < size - 1; col++) {
          const i = row * size + col;
          const dux = (x[i + 1] - x[i - 1]) / (2 * interval);
          const duy = (x[i + size] - x[i - size]) / (2 * interval * aspect);
          const dvx = (y[i + 1] - y[i - 1]) * aspect / (2 * interval);
          const dvy = (y[i + size] - y[i - size]) / (2 * interval);
          q[i] = dux - dvy;
          shear[i] = duy + dvx;
          if (nx && ny) {
            // Out-of-plane surface normal slope from local stretch/bulge (Poisson effect).
            nx[i] = -(dux + dvx * .35);
            ny[i] = -(dvy + duy * .35);
          }
        }
      }
    }

    return {
      x, y, preset, grip, pull, impulse, step, strain,
      get speed() { return speed; },
      release() { held = false; }
    };
  }

  // Standalone single-layer Jones-vector transmission (used if Force Chains optics.js is absent).
  function standaloneTransmission(q, shear, channel, angle, circular) {
    const p = Math.hypot(q, shear);
    if (!p) {
      const c = Math.cos(angle);
      return c * c;
    }
    const phase = Math.PI * 1.15e-9 * p / wavelengths[channel];
    const s = Math.sin(phase);
    if (circular) {
      const ca = Math.cos(angle), sa = Math.sin(angle);
      const dark = sa * sa * s * s;
      const bright = ca * ca * (1 - s * s);
      return Math.min(1, dark + bright);
    }
    const theta = .5 * Math.atan2(shear, q);
    const iso = Math.sin(2 * theta - angle);
    return Math.min(1, Math.cos(angle) ** 2 + (iso * iso - Math.cos(angle) ** 2) * s * s);
  }

  if (typeof module === 'object') {
    module.exports = { createSheet, SHEET_PRESETS, standaloneTransmission };
    return;
  }

  const doc = root.document;
  if (!doc) return;

  const lessMotion = root.matchMedia('(prefers-reduced-motion: reduce)');
  const forcedColors = root.matchMedia('(forced-colors: active)');
  const surface = doc.createElement('canvas');
  surface.className = 'pm-sheet-surface';
  surface.setAttribute('aria-hidden', 'true');
  surface.width = 240;
  surface.height = 144;
  const ctx = surface.getContext('2d');
  if (!ctx) return;
  let frame = ctx.createImageData(surface.width, surface.height);

  function ensureSheetCanvas(box) {
    const aspect = box.height / Math.max(1, box.width);
    const targetW = Math.min(360, Math.max(180, Math.round(box.width * .45)));
    const targetH = Math.min(260, Math.max(112, Math.round(targetW * aspect)));
    if (surface.width !== targetW || surface.height !== targetH) {
      surface.width = targetW;
      surface.height = targetH;
      frame = ctx.createImageData(targetW, targetH);
    }
  }
  const q = new Float32Array(count), shear = new Float32Array(count);
  const nx = new Float32Array(count), ny = new Float32Array(count);
  const spectrum = Array.from({ length: 3 }, () => new Float32Array(count));
  const attached = new WeakSet();
  let current = null, scheduled = 0;

  function mix(a, b, t) { return a + (b - a) * t; }

  function sample(field, u, v) {
    const col = Math.max(0, Math.min(size - 1.001, u * (size - 1)));
    const row = Math.max(0, Math.min(size - 1.001, v * (size - 1)));
    const cx = Math.floor(col), cy = Math.floor(row);
    const i = cy * size + cx, s = col - cx, t = row - cy;
    return mix(mix(field[i], field[i + 1], s), mix(field[i + size], field[i + size + 1], s), t);
  }

  function gridPulse(coord) {
    const f = coord - Math.floor(coord);
    const dist = f < .5 ? f : 1 - f;
    const t = Math.max(0, 1 - dist * 16);
    return t * t;
  }

  function getLiveOptics() {
    if (root.PhotoelasticUI?.getOptics) return root.PhotoelasticUI.getOptics();
    return { angleRad: Math.PI / 2, polarized: true, circular: true };
  }

  function resolveMaterial(el) {
    const host = el.closest?.('[data-pm-material]');
    return host?.dataset.pmMaterial || 'polycarbonate';
  }

  function paint(sheet, movement) {
    const { width, height, data } = frame;
    const preset = sheet.preset;
    const opt = getLiveOptics();
    const hasForceOptics = typeof root.forceOptics !== 'undefined';
    const lens = hasForceOptics ? root.forceOptics.polarizers(0, opt.angleRad, opt.circular) : null;
    sheet.strain(q, shear, nx, ny);
    // Sample one stress colour per mesh vertex. Raster work only interpolates.
    const gain = opt.polarized ? preset.opticalGain : 0;
    for (let i = 0; i < count; i++) {
      if (!gain) {
        spectrum[0][i] = spectrum[1][i] = spectrum[2][i] = 0;
        continue;
      }
      const qi = q[i] * gain, si = shear[i] * gain;
      for (let k = 0; k < 3; k++) {
        const tr = hasForceOptics
          ? root.forceOptics.transmission(qi, si, k, lens)
          : standaloneTransmission(qi, si, k, opt.angleRad, opt.circular);
        spectrum[k][i] = Math.sqrt(Math.max(0, tr));
      }
    }
    const [red, green, blue] = spectrum;
    const highContrast = Boolean(current.panel.closest?.('[data-pm-contrast="high"]'));
    const brightField = opt.polarized ? Math.cos(opt.angleRad) ** 2 : 0;
    const baseScale = highContrast ? .72 : 1;
    const fringeScale = (1 - .42 * brightField) * (highContrast ? .78 : 1);
    const br = preset.baseTint[0] * baseScale, bg = preset.baseTint[1] * baseScale, bb = preset.baseTint[2] * baseScale;
    const fr = preset.fringeTint[0] * fringeScale, fg = preset.fringeTint[1] * fringeScale, fb = preset.fringeTint[2] * fringeScale;
    const gridX = current.width / 24, gridY = current.height / 24;
    const refr = preset.refrGain;
    const specDisabled = current.panel.closest?.('[data-pm-specular="off"]');
    const specGain = specDisabled ? 0 : preset.specGain * (highContrast ? .55 : 1) * (1 - .3 * brightField);
    for (let j = 0; j < height; j++) {
      const v = (j + .5) / height;
      for (let i = 0; i < width; i++) {
        const u = (i + .5) / width;
        const dx = sample(sheet.x, u, v), dy = sample(sheet.y, u, v);
        const snx = sample(nx, u, v), sny = sample(ny, u, v);
        // Refract underlying calibration grid through deformed surface normals.
        const rx = u - dx - refr * snx;
        const ry = v - dy - refr * sny;
        const line = Math.max(gridPulse(rx * gridX), gridPulse(ry * gridY));
        // Live studio specular reflection off the tilted surface normal (luminance-bounded for text APCA).
        const invLen = 1 / Math.hypot(snx, sny, 1);
        const ndh = Math.max(0, (.82 + .36 * snx - .44 * sny) * invLen);
        const spec = specGain * Math.min(1, Math.pow(ndh, 5) * Math.min(1.4, Math.hypot(snx, sny) * 2.4));
        const gloss = 7 * (1 - ry) + 8 * line + spec;
        const offset = (j * width + i) * 4;
        data[offset]     = Math.min(255, br + gloss + fr * sample(red, rx, ry));
        data[offset + 1] = Math.min(255, bg + gloss + fg * sample(green, rx, ry));
        data[offset + 2] = Math.min(255, bb + gloss + fb * sample(blue, rx, ry));
        data[offset + 3] = 255;
      }
    }
    ctx.putImageData(frame, 0, 0);
    surface.style.top = current.panel.scrollTop + 'px';
    surface.style.setProperty('--pm-sheet-opacity', String(Math.min(.92, Math.max(movement * 62, sheet.speed * 180))));
  }

  function clearSheet() {
    if (!current) return;
    current.panel.classList.remove('pm-sheet-held');
    current = null;
    surface.remove();
  }

  function animate() {
    scheduled = 0;
    if (!current) return;
    const { panel, sheet, held } = current;
    if ((panel.hasAttribute('popover') && !panel.matches(':popover-open')) || lessMotion.matches || forcedColors.matches) {
      clearSheet();
      return;
    }
    let movement = 0;
    for (let step = 0; step < 3; step++) movement = sheet.step();
    if (!held && movement < .00024 && sheet.speed < .00018) {
      clearSheet();
      return;
    }
    paint(sheet, movement);
    if (!held || sheet.speed > .00012) schedule();
  }

  function schedule() {
    if (!scheduled) scheduled = root.requestAnimationFrame(animate);
  }

  function release(event) {
    if (!current || (event && current.pointer !== event.pointerId)) return;
    current.panel.classList.remove('pm-sheet-held');
    current.held = false;
    current.sheet.release();
    schedule();
  }

  function ensureActiveSheet(panel) {
    const box = panel.getBoundingClientRect();
    if (!box.width || !box.height) return null;
    ensureSheetCanvas(box);
    if (current?.panel === panel) {
      current.width = box.width;
      current.height = box.height;
      return current;
    }
    clearSheet();
    const sheet = createSheet(box.height / box.width, resolveMaterial(panel));
    current = { panel, sheet, held: false, pointer: null, x: 0, y: 0, width: box.width, height: box.height };
    surface.style.setProperty('--pm-sheet-opacity', '0');
    surface.style.top = panel.scrollTop + 'px';
    panel.prepend(surface);
    return current;
  }

  function bindPanel(panel) {
    if (attached.has(panel)) return;
    attached.add(panel);

    if (root.PhotoelasticUI?.registerSheet) {
      root.PhotoelasticUI.registerSheet(panel, (u, v, dx, dy) => {
        if (!panel.closest('.pm-root') || lessMotion.matches || forcedColors.matches) return;
        const active = ensureActiveSheet(panel);
        if (!active) return;
        active.sheet.impulse(u, v, dx, dy);
        schedule();
      });
    }

    panel.addEventListener('scroll', () => {
      if (current?.panel === panel) surface.style.top = panel.scrollTop + 'px';
    }, { passive: true });

    panel.addEventListener('pointerdown', event => {
      if (!panel.closest('.pm-root')) return;
      if (event.button !== 0 || !event.isPrimary || lessMotion.matches || forcedColors.matches) return;
      if (event.target.closest('button, input, select, textarea, a, label, summary, [contenteditable], [role="button"], [data-pm-role]')) return;
      const box = panel.getBoundingClientRect();
      if (!box.width || !box.height) return;
      clearSheet();
      ensureSheetCanvas(box);
      const sheet = createSheet(box.height / box.width, resolveMaterial(panel));
      sheet.grip((event.clientX - box.left) / box.width, (event.clientY - box.top) / box.height);
      current = {
        panel, sheet, held: true, pointer: event.pointerId,
        x: event.clientX, y: event.clientY, width: box.width, height: box.height
      };
      const isScrollableTouch = event.pointerType === 'touch' && panel.scrollHeight > panel.clientHeight + 8;
      if (!isScrollableTouch) {
        try { panel.setPointerCapture(event.pointerId); } catch { /* synthetic events */ }
        event.preventDefault();
      }
      surface.style.setProperty('--pm-sheet-opacity', '0');
      surface.style.top = panel.scrollTop + 'px';
      panel.prepend(surface);
      panel.classList.add('pm-sheet-held');
      schedule();
    });

    panel.addEventListener('pointermove', event => {
      if (current?.panel !== panel || current.pointer !== event.pointerId || !current.held) return;
      current.sheet.pull((event.clientX - current.x) / current.width, (event.clientY - current.y) / current.height);
      schedule();
    });

    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) panel.addEventListener(type, release);
    panel.addEventListener('toggle', event => {
      if (current?.panel === panel && event.newState === 'closed') clearSheet();
    });
  }

  function attachSheets(container = doc) {
    if (!container?.querySelectorAll) return;
    for (const panel of container.querySelectorAll('[data-pm-sheet]')) bindPanel(panel);
  }

  attachSheets(doc);
  doc.addEventListener('pm:optics-change', () => { if (current) schedule(); });
  root.addEventListener('blur', () => release());
  if (root.PhotoelasticUI) {
    const baseAttach = root.PhotoelasticUI.attach;
    root.PhotoelasticUI.attach = container => {
      baseAttach(container);
      attachSheets(container);
    };
  }
})(globalThis);
