/* Interactive Emergent 2D FEM Photoelasticity Lab */
(function () {
  const { createDiscMesh, createNotchedBeamMesh, createContinuumWorld } = window.forceContinuum;
  const optics = window.forceOptics;

  const canvasBox = document.getElementById('canvas-box');
  const canvas = document.getElementById('lab-canvas');
  const ctx = canvas.getContext('2d');
  const presetButtons = Array.from(document.querySelectorAll('[data-preset]'));
  const pressInput = document.getElementById('press-slider');
  const pressOut = document.getElementById('press-value');
  const stiffnessInput = document.getElementById('stiffness-slider');
  const stiffnessOut = document.getElementById('stiffness-value');
  const angleInput = document.getElementById('angle-slider');
  const angleOut = document.getElementById('angle-value');
  const circularToggle = document.getElementById('circular-toggle');
  const meshToggle = document.getElementById('mesh-toggle');
  const resetBtn = document.getElementById('reset-btn');
  const statsEl = document.getElementById('spec-stats');
  const captionEl = document.getElementById('preset-caption');

  let currentPreset = 'brazilian';
  let world = null;
  let circular = true;
  let showMesh = true;
  let opticalGain = 1.65;
  let solveMs = 0;
  let flamantCanvas = document.createElement('canvas');
  flamantCanvas.width = 160;
  flamantCanvas.height = 160;
  let flamantCtx = flamantCanvas.getContext('2d');
  let flamantImage = flamantCtx.createImageData(160, 160);

  // Offscreen rasterizer for smooth per-pixel triangle photoelasticity
  // (works identically with or without GPU/WebGL, zero driver variance).
  let fieldCanvas = document.createElement('canvas');
  let fieldCtx = fieldCanvas.getContext('2d');
  let fieldImg = null;

  const PRESETS = {
    brazilian: {
      caption: 'Left: stress fringes emerge from a deformable triangle mesh. Right: the rigid-disc Flamant approximation under the same clamping load.',
      build() {
        const w = createContinuumWorld({
          left: -2.0, right: 2.0, top: -1.65, floor: 1.35,
          gravity: 0, youngs: Number(stiffnessInput.value), poisson: 0.36,
          damping: 0.96, substeps: 14, friction: 0.25
        });
        w.addBody(createDiscMesh(0, 0.25, 1.1, 5, 28));
        w.setPlate(-0.85, true);
        return w;
      }
    },
    arch: {
      caption: 'Six soft meshed discs settling under a press. Contacts visibly flatten and force chains emerge purely from continuum elasticity.',
      build() {
        const w = createContinuumWorld({
          left: -1.78, right: 1.78, top: -2.0, floor: 1.55,
          gravity: 4.5, youngs: Number(stiffnessInput.value), poisson: 0.36,
          damping: 0.96, substeps: 14, friction: 0.48
        });
        const r = 0.50;
        // Bottom row of 3 discs (cleanly separated)
        w.addBody(createDiscMesh(-1.12, 1.55 - r, r, 3, 20));
        w.addBody(createDiscMesh(0.0, 1.55 - r, r, 3, 20));
        w.addBody(createDiscMesh(1.12, 1.55 - r, r, 3, 20));
        // Middle row of 2 discs sitting in the saddles
        w.addBody(createDiscMesh(-0.56, 1.55 - r * 2.82, r, 3, 20));
        w.addBody(createDiscMesh(0.56, 1.55 - r * 2.82, r, 3, 20));
        // Top capstone disc (top edge at ~-1.27, cleanly below the press rest position)
        w.addBody(createDiscMesh(0.0, 1.55 - r * 4.64, r, 3, 20));
        w.setPlate(-1.38, true);
        return w;
      }
    },
    notch: {
      caption: 'Three-point bending of a V-notched bar—a shape rigid circles cannot model. Watch stress concentrate right at the notch tip.',
      build() {
        const w = createContinuumWorld({
          left: -3.0, right: 3.0, top: -2.0, floor: 1.9,
          gravity: 1.2, youngs: Number(stiffnessInput.value), poisson: 0.36,
          damping: 0.96, substeps: 14, friction: 0.3
        });
        w.addBody(createNotchedBeamMesh(0, 0.2, 4.4, 1.15, 22, 6, 0.36));
        w.setSupports([
          { x: -1.85, y: 0.78, halfWidth: 0.32 },
          { x: 1.85, y: 0.78, halfWidth: 0.32 }
        ]);
        w.setIndenter({ x: 0, y: -0.68, radius: 0.28, active: true, force: 0 });
        return w;
      }
    }
  };

  function getFilters() {
    const deg = Number(angleInput.value);
    const rad = (deg * Math.PI) / 180;
    return optics.polarizers(0, rad, circular);
  }

  function applyPress() {
    if (!world) return;
    const p = Number(pressInput.value) / 100;
    if (currentPreset === 'brazilian') {
      world.setPlate(-0.85 + p * 0.42, true);
    } else if (currentPreset === 'arch') {
      world.setPlate(-1.38 + p * 0.52, true);
    } else if (currentPreset === 'notch') {
      const ind = world.indenter;
      if (ind) ind.y = -0.65 + p * 0.56;
    }
  }

  function loadPreset(name) {
    currentPreset = name;
    for (const btn of presetButtons) {
      btn.setAttribute('aria-pressed', String(btn.dataset.preset === name));
    }
    captionEl.textContent = PRESETS[name].caption;
    world = PRESETS[name].build();
    applyPress();
    // Pre-settle a few frames so the initial view already shows crisp fringes
    for (let i = 0; i < 18; i++) world.step(1 / 60);
  }

  function worldToScreen(wx, wy, view) {
    return [view.ox + wx * view.scale, view.oy + wy * view.scale];
  }

  function screenToWorld(sx, sy, view) {
    return [(sx - view.ox) / view.scale, (sy - view.oy) / view.scale];
  }

  function getView(width, height) {
    if (currentPreset === 'brazilian') {
      const halfW = width * 0.5;
      const scale = Math.min(halfW / 3.2, height / 3.4);
      return {
        split: true,
        left: { ox: halfW * 0.5, oy: height * 0.52, scale },
        right: { ox: halfW * 1.5, oy: height * 0.52, scale }
      };
    }
    const scale = Math.min(width / 6.4, height / 4.2);
    return {
      split: false,
      left: { ox: width * 0.5, oy: height * 0.54, scale },
      right: null
    };
  }

  // Smooth barycentric rasterizer for emergent FEM triangles -> Michel-Lévy photoelastic fringes
  function rasterizeFemField(view, filters) {
    const fw = Math.max(160, Math.min(520, Math.round(canvas.width * 0.55)));
    const fh = Math.max(100, Math.min(340, Math.round(canvas.height * 0.55)));
    if (fieldCanvas.width !== fw || fieldCanvas.height !== fh) {
      fieldCanvas.width = fw;
      fieldCanvas.height = fh;
      fieldImg = fieldCtx.createImageData(fw, fh);
    }
    const data = fieldImg.data;
    data.fill(0);

    const sxRatio = fw / canvas.width;
    const syRatio = fh / canvas.height;
    const ox = view.ox * sxRatio;
    const oy = view.oy * syRatio;
    const scale = view.scale * sxRatio;

    const x = world.x, y = world.y;
    const triIdx = world.triIdx;
    const ns = world.nodeStress;
    const tCount = world.triCount;
    const lut = optics.michelLevyLUT;
    const lastSample = lut.length / 4 - 1;
    const phaseScale = (optics.stressToRetardation / 2.6 / optics.maxRetardationNm) * lastSample;
    const { baseline, cos, sin } = filters;
    const isCirc = cos * cos + sin * sin < 0.5;

    for (let t = 0; t < tCount; t++) {
      const i0 = triIdx[t * 3], i1 = triIdx[t * 3 + 1], i2 = triIdx[t * 3 + 2];
      const x0 = ox + x[i0] * scale, y0 = oy + y[i0] * scale;
      const x1 = ox + x[i1] * scale, y1 = oy + y[i1] * scale;
      const x2 = ox + x[i2] * scale, y2 = oy + y[i2] * scale;

      const minX = Math.max(0, Math.floor(Math.min(x0, x1, x2)));
      const maxX = Math.min(fw - 1, Math.ceil(Math.max(x0, x1, x2)));
      const minY = Math.max(0, Math.floor(Math.min(y0, y1, y2)));
      const maxY = Math.min(fh - 1, Math.ceil(Math.max(y0, y1, y2)));
      const denom = (y1 - y2) * (x0 - x2) + (x2 - x1) * (y0 - y2);
      if (Math.abs(denom) < 1e-6) continue;
      const invDenom = 1 / denom;

      const q0 = ns[i0 * 2] * opticalGain, u0 = ns[i0 * 2 + 1] * opticalGain;
      const q1 = ns[i1 * 2] * opticalGain, u1 = ns[i1 * 2 + 1] * opticalGain;
      const q2 = ns[i2 * 2] * opticalGain, u2 = ns[i2 * 2 + 1] * opticalGain;

      for (let py = minY; py <= maxY; py++) {
        const cy = py + 0.5;
        for (let px = minX; px <= maxX; px++) {
          const cx = px + 0.5;
          const w0 = ((y1 - y2) * (cx - x2) + (x2 - x1) * (cy - y2)) * invDenom;
          if (w0 < -0.002) continue;
          const w1 = ((y2 - y0) * (cx - x2) + (x0 - x2) * (cy - y2)) * invDenom;
          if (w1 < -0.002) continue;
          const w2 = 1 - w0 - w1;
          if (w2 < -0.002) continue;

          const q = w0 * q0 + w1 * q1 + w2 * q2;
          const u = w0 * u0 + w1 * u1 + w2 * u2;
          const d2 = q * q + u * u;
          const off = (py * fw + px) * 4;
          if (d2 < 0.01) {
            const v = Math.round(255 * Math.sqrt(Math.max(0, baseline)));
            data[off] = Math.max(18, v);
            data[off + 1] = Math.max(26, v);
            data[off + 2] = Math.max(25, v);
            data[off + 3] = 255;
            continue;
          }
          const mag = Math.sqrt(d2);
          const along = q * cos + u * sin;
          const isoclinic = isCirc ? 1 - baseline : (along * along) / d2;
          const contrast = isoclinic - baseline;
          const sample = Math.min(lastSample, mag * phaseScale);
          const idx = sample | 0;
          const frac = sample - idx;
          const iA = idx * 4, iB = Math.min(lastSample, idx + 1) * 4;

          for (let ch = 0; ch < 3; ch++) {
            const lutVal = (lut[iA + ch] + frac * (lut[iB + ch] - lut[iA + ch])) / 255;
            const intensity = baseline + contrast * lutVal;
            data[off + ch] = Math.round(255 * Math.sqrt(Math.max(0, intensity)));
          }
          data[off + 3] = 255;
        }
      }
    }
    fieldCtx.putImageData(fieldImg, 0, 0);
  }

  function drawOpticalBackdrop(width, height, filters) {
    const grad = ctx.createRadialGradient(
      width * 0.5, height * 0.5, width * 0.05,
      width * 0.5, height * 0.5, width * 0.72
    );
    const lift = filters.baseline * 0.35;
    grad.addColorStop(0, `rgb(${Math.round(26 + lift * 90)}, ${Math.round(36 + lift * 95)}, ${Math.round(35 + lift * 90)})`);
    grad.addColorStop(1, '#0d1211');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, width, height);

    // Subtle calibration grid
    ctx.strokeStyle = 'rgba(110, 148, 140, 0.08)';
    ctx.lineWidth = 1;
    const step = 40;
    ctx.beginPath();
    for (let x = step; x < width; x += step) { ctx.moveTo(x, 0); ctx.lineTo(x, height); }
    for (let y = step; y < height; y += step) { ctx.moveTo(0, y); ctx.lineTo(width, y); }
    ctx.stroke();
  }

  function drawFixtures(view) {
    const b = world.bounds;
    const [lx, by] = worldToScreen(b.left, b.floor, view);
    const [rx] = worldToScreen(b.right, b.floor, view);
    ctx.strokeStyle = 'rgba(170, 198, 190, 0.45)';
    ctx.lineWidth = 2;

    if (currentPreset !== 'notch') {
      // Floor anvil
      ctx.fillStyle = 'rgba(42, 52, 50, 0.85)';
      ctx.fillRect(lx, by, rx - lx, 14);
      ctx.beginPath(); ctx.moveTo(lx, by); ctx.lineTo(rx, by); ctx.stroke();
    }

    if (currentPreset === 'arch') {
      // Side walls
      const [, ty] = worldToScreen(b.left, b.top, view);
      ctx.beginPath();
      ctx.moveTo(lx, ty); ctx.lineTo(lx, by);
      ctx.moveTo(rx, ty); ctx.lineTo(rx, by);
      ctx.stroke();
    }

    if (world.plateActive) {
      const [, py] = worldToScreen(0, world.plateY, view);
      ctx.fillStyle = 'rgba(186, 142, 68, 0.85)';
      ctx.fillRect(lx + 6, py - 12, rx - lx - 12, 12);
      ctx.strokeStyle = 'rgba(255, 224, 152, 0.7)';
      ctx.strokeRect(lx + 6, py - 12, rx - lx - 12, 12);
    }

    for (const sup of world.supports) {
      const [sx, sy] = worldToScreen(sup.x, sup.y, view);
      const hw = sup.halfWidth * view.scale;
      ctx.fillStyle = 'rgba(145, 165, 160, 0.85)';
      ctx.beginPath();
      ctx.moveTo(sx - hw, sy + 20);
      ctx.lineTo(sx + hw, sy + 20);
      ctx.lineTo(sx + hw * 0.55, sy);
      ctx.lineTo(sx - hw * 0.55, sy);
      ctx.closePath();
      ctx.fill();
    }

    if (world.indenter && world.indenter.active) {
      const [ix, iy] = worldToScreen(world.indenter.x, world.indenter.y, view);
      const ir = world.indenter.radius * view.scale;
      ctx.fillStyle = 'rgba(196, 152, 74, 0.9)';
      ctx.beginPath();
      ctx.arc(ix, iy, ir, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(255, 226, 160, 0.85)';
      ctx.stroke();
    }
  }

  function drawMeshOverlay(view) {
    const x = world.x, y = world.y, triIdx = world.triIdx;
    ctx.strokeStyle = 'rgba(220, 245, 238, 0.22)';
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    for (let t = 0; t < world.triCount; t++) {
      const i0 = triIdx[t * 3], i1 = triIdx[t * 3 + 1], i2 = triIdx[t * 3 + 2];
      const [x0, y0] = worldToScreen(x[i0], y[i0], view);
      const [x1, y1] = worldToScreen(x[i1], y[i1], view);
      const [x2, y2] = worldToScreen(x[i2], y[i2], view);
      ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.lineTo(x2, y2); ctx.closePath();
    }
    ctx.stroke();
  }

  function drawBodyOutlines(view) {
    ctx.strokeStyle = 'rgba(215, 240, 235, 0.55)';
    ctx.lineWidth = 1.4;
    for (const body of world.bodies) {
      const bnd = body.boundary;
      if (!bnd.length) continue;
      ctx.beginPath();
      for (let k = 0; k < bnd.length; k++) {
        const [sx, sy] = worldToScreen(world.x[bnd[k]], world.y[bnd[k]], view);
        if (k === 0) ctx.moveTo(sx, sy); else ctx.lineTo(sx, sy);
      }
      ctx.closePath();
      ctx.stroke();
    }
  }

  function drawFlamantComparison(rightView, filters) {
    const body = world.bodies[0];
    const r = body.radius;
    // Match total compressive force measured from the FEM top press
    const F = Math.max(0, world.plateForce) * opticalGain;
    const scale = -2 / (Math.PI * r);
    const loads = F > 0.1
      ? Float32Array.of(0, -1, 0, F * scale, 0, 1, 0, -F * scale)
      : null;
    const stress = loads ? optics.computePackedStress(160, loads, 0, 2) : null;
    flamantImage.data.fill(0);
    optics.renderPolarized(flamantImage.data, 160, stress, filters);
    flamantCtx.putImageData(flamantImage, 0, 0);

    const [cx, cy] = worldToScreen(0, 0.25, rightView);
    const pr = r * rightView.scale;
    ctx.drawImage(flamantCanvas, cx - pr, cy - pr, pr * 2, pr * 2);

    // Rigid rim + matching plate & anvil indicators
    ctx.strokeStyle = 'rgba(215, 240, 235, 0.55)';
    ctx.lineWidth = 1.4;
    ctx.beginPath(); ctx.arc(cx, cy, pr, 0, Math.PI * 2); ctx.stroke();

    const [, by] = worldToScreen(0, 0.25 + r, rightView);
    ctx.fillStyle = 'rgba(42, 52, 50, 0.85)';
    ctx.fillRect(cx - pr * 1.4, by, pr * 2.8, 14);
    ctx.fillStyle = 'rgba(186, 142, 68, 0.85)';
    ctx.fillRect(cx - pr * 1.35, cy - pr - 12, pr * 2.7, 12);

    return { F, exactCenterQ: (4 * F) / (Math.PI * r) };
  }

  function updateStats(flamantInfo) {
    const femCenter = world.bodies[0] ? world.bodyCenterStress(world.bodies[0]) : { mag: 0 };
    const femQ = femCenter.mag * opticalGain;
    let html = `
      <div class="stat"><span class="k">Frame time</span><span class="v">${solveMs.toFixed(1)} ms</span></div>
      <div class="stat"><span class="k">Elements</span><span class="v">${world.triCount} tris</span></div>
      <div class="stat"><span class="k">Mesh state</span><span class="v">${world.dofCount} DOFs</span></div>
      <div class="stat"><span class="k">Rigid model</span><span class="v">3 DOFs</span></div>
    `;
    if (flamantInfo) {
      html += `
        <div class="stat wide"><span class="k">Center stress</span><span class="v">${femQ.toFixed(0)} mesh · ${flamantInfo.exactCenterQ.toFixed(0)} analytic</span></div>
      `;
    } else if (currentPreset === 'notch' && world.bodies[0]?.notchVertex >= 0) {
      const nv = world.bodies[0].notchVertex;
      const nq = Math.hypot(world.nodeStress[nv * 2], world.nodeStress[nv * 2 + 1]) * opticalGain;
      html += `<div class="stat wide"><span class="k">Notch-tip stress</span><span class="v">${nq.toFixed(0)}</span></div>`;
    }
    statsEl.innerHTML = html;
  }

  function resize() {
    const cw = canvasBox ? canvasBox.clientWidth : canvas.clientWidth;
    const ch = canvasBox ? canvasBox.clientHeight : canvas.clientHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(320, Math.round(cw * dpr));
    const h = Math.max(240, Math.round(ch * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
  }

  function frame() {
    resize();
    const t0 = performance.now();
    world.step(1 / 60);
    solveMs = solveMs * 0.85 + (performance.now() - t0) * 0.15;

    const filters = getFilters();
    const view = getView(canvas.width, canvas.height);
    drawOpticalBackdrop(canvas.width, canvas.height, filters);

    rasterizeFemField(view.left, filters);
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(fieldCanvas, 0, 0, canvas.width, canvas.height);
    drawFixtures(view.left);
    if (showMesh) drawMeshOverlay(view.left);
    drawBodyOutlines(view.left);

    let flamantInfo = null;
    if (view.split) {
      // Divider line & labels
      const mid = canvas.width * 0.5;
      ctx.strokeStyle = 'rgba(180, 210, 200, 0.25)';
      ctx.setLineDash([6, 6]);
      ctx.beginPath(); ctx.moveTo(mid, 18); ctx.lineTo(mid, canvas.height - 18); ctx.stroke();
      ctx.setLineDash([]);

      flamantInfo = drawFlamantComparison(view.right, filters);

      const titlePx = Math.round(Math.max(15, canvas.width * 0.017));
      const subPx = Math.round(Math.max(11, canvas.width * 0.011));
      ctx.textAlign = 'center';
      ctx.font = `500 ${titlePx}px "Iowan Old Style", "Palatino Linotype", Palatino, Georgia, serif`;
      ctx.fillStyle = 'rgba(245, 241, 231, 0.9)';
      ctx.fillText('Emergent Mesh', mid * 0.5, titlePx + 18);
      ctx.fillText('Rigid Analytic', mid * 1.5, titlePx + 18);
      ctx.font = `500 ${subPx}px system-ui, -apple-system, sans-serif`;
      ctx.fillStyle = 'rgba(157, 164, 154, 0.78)';
      ctx.fillText(`${world.dofCount} DOFs · deformable`, mid * 0.5, titlePx + subPx + 24);
      ctx.fillText('3 DOFs · Flamant', mid * 1.5, titlePx + subPx + 24);
    }

    updateStats(flamantInfo);
    requestAnimationFrame(frame);
  }

  // Pointer drag interaction
  let dragging = false;
  function pointerPos(ev) {
    const rect = canvas.getBoundingClientRect();
    const dpr = canvas.width / rect.width;
    return [(ev.clientX - rect.left) * dpr, (ev.clientY - rect.top) * dpr];
  }
  canvas.addEventListener('pointerdown', ev => {
    const [sx, sy] = pointerPos(ev);
    const view = getView(canvas.width, canvas.height);
    const [wx, wy] = screenToWorld(sx, sy, view.left);
    if (world.setGrab(wx, wy)) {
      dragging = true;
      canvas.setPointerCapture(ev.pointerId);
    }
  });
  canvas.addEventListener('pointermove', ev => {
    if (!dragging) return;
    const [sx, sy] = pointerPos(ev);
    const view = getView(canvas.width, canvas.height);
    const [wx, wy] = screenToWorld(sx, sy, view.left);
    world.moveGrab(wx, wy);
  });
  const endDrag = () => { dragging = false; world.releaseGrab(); };
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);

  // Controls
  for (const btn of presetButtons) {
    btn.addEventListener('click', () => loadPreset(btn.dataset.preset));
  }
  pressInput.addEventListener('input', () => {
    pressOut.textContent = `${pressInput.value}%`;
    applyPress();
  });
  stiffnessInput.addEventListener('input', () => {
    stiffnessOut.textContent = stiffnessInput.value;
    world.updateMaterial(Number(stiffnessInput.value), world.poisson);
  });
  angleInput.addEventListener('input', () => {
    angleOut.textContent = `${angleInput.value}°`;
  });
  circularToggle.addEventListener('click', () => {
    circular = !circular;
    circularToggle.setAttribute('aria-pressed', String(circular));
    circularToggle.textContent = circular ? 'Circular' : 'Linear';
  });
  meshToggle.addEventListener('click', () => {
    showMesh = !showMesh;
    meshToggle.setAttribute('aria-pressed', String(showMesh));
  });
  resetBtn.addEventListener('click', () => loadPreset(currentPreset));

  // Expose for automated verification
  window.__continuumLab = {
    loadPreset,
    get world() { return world; },
    setPress(v) { pressInput.value = String(v); pressOut.textContent = `${v}%`; applyPress(); }
  };

  loadPreset('brazilian');
  requestAnimationFrame(frame);
})();
