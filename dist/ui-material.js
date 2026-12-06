/* Contact response for the puzzle instrument's photoelastic controls. */
(function () {
  if (!document.documentElement.classList.contains('ui-photoelastic') || typeof forceOptics === 'undefined') return;

  const lessMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const forcedColors = matchMedia('(forced-colors: active)');
  const lens = forceOptics.polarizers(0, Math.PI / 2, true);
  const surface = document.createElement('canvas');
  surface.className = 'material-stress-face';
  surface.setAttribute('aria-hidden', 'true');
  surface.width = 64;
  surface.height = 30;
  const ctx = surface.getContext('2d');
  if (!ctx) return;
  const frame = ctx.createImageData(surface.width, surface.height);
  let press = null, scheduled = 0;

  function clearPress() {
    if (press) {
      press.control.style.removeProperty('--material-flex-shape');
      press.control.classList.remove('material-cap-loaded');
    }
    press = null;
    surface.remove();
  }

  function flexCap(control, x, amplitude, patchLeft, patchRight) {
    const top = [], bottom = [];
    const patchWidth = patchRight - patchLeft;
    // Integrate the same bending moment twice and fix displacement at both supports.
    const integratedMoment = u => (1 - x) * u ** 3 / 6
      - (Math.max(0, u - patchLeft) ** 4 - Math.max(0, u - patchRight) ** 4) / (24 * patchWidth);
    const endpoint = integratedMoment(1);
    for (let step = 0; step <= 12; step++) {
      const u = step / 12;
      const dip = amplitude * 132 * Math.max(0, endpoint * u - integratedMoment(u));
      const pct = (u * 100).toFixed(2) + '%';
      top.push(pct + ' ' + dip.toFixed(2) + 'px');
      bottom.unshift(pct + ' calc(100% - ' + (dip * .24).toFixed(2) + 'px)');
    }
    control.style.setProperty('--material-flex-shape', 'polygon(' + [...top, ...bottom].join(', ') + ')');
  }

  const solidButtons = new Map();
  function paintSolidButton(control, x, y, amplitude) {
    const rect = control.getBoundingClientRect();
    const aspect = Math.round(rect.height / rect.width * 12) / 12;
    if (!solidButtons.has(aspect)) solidButtons.set(aspect, forcePhotoelasticSolid.buildButton(forceContinuum, aspect));
    const { solid, load, halfHeight } = solidButtons.get(aspect);
    const response = load(2 * x - 1, (2 * y - 1) * halfHeight, 16 * amplitude);
    const coordinates = forcePhotoelasticSolid.paint(frame, solid, response, {
      angle: Math.PI / 2, circular: true, extentX: 1.01, extentY: halfHeight * 1.012,
      tilt: 1.5, tint: [28, 48, 39]
    });
    const contour = solid.boundary.map(i => {
      const [u, v] = coordinates[i];
      return (100 * u / surface.width).toFixed(2) + '% ' + (100 * v / surface.height).toFixed(2) + '%';
    });
    control.style.setProperty('--material-flex-shape', 'polygon(' + contour.join(', ') + ')');
    control.classList.add('material-cap-loaded');
    ctx.putImageData(frame, 0, 0);
    // The rim is part of the projected mesh, so its highlights travel with the cap.
    const rim = ctx.createLinearGradient(0, 0, 0, surface.height);
    rim.addColorStop(0, 'rgba(217, 242, 228, .8)');
    rim.addColorStop(.55, 'rgba(130, 176, 152, .48)');
    rim.addColorStop(1, 'rgba(23, 40, 35, .9)');
    ctx.beginPath();
    for (const [i, id] of solid.boundary.entries()) {
      const [u, v] = coordinates[id];
      if (i) ctx.lineTo(u, v);
      else ctx.moveTo(u, v);
    }
    ctx.closePath();
    ctx.strokeStyle = rim;
    ctx.lineWidth = 1.15;
    ctx.stroke();
  }

  function showStress(now) {
    scheduled = 0;
    if (!press) return;
    const { control, down, released } = press;
    if (surface.parentNode !== control || !control.getClientRects().length || lessMotion.matches || forcedColors.matches) {
      clearPress();
      return;
    }
    const age = Math.max(0, now - down);
    const follow = 1 - Math.exp(-Math.max(1, now - press.lastFrame) / 24);
    press.fx += (press.x - press.fx) * follow;
    press.fy += (press.y - press.fy) * follow;
    press.lastFrame = now;
    const x = press.fx, y = press.fy;
    const following = Math.abs(x - press.x) + Math.abs(y - press.y) > .003;
    // Obtain a brief press even for a keyboard activation or a very quick tap.
    const decay = released === null ? 1 : Math.max(0, 1 - (now - released) / 140);
    if (!decay) {
      clearPress();
      return;
    }
    const amplitude = Math.min(1, .34 + age / 55) * decay * decay;
    const dial = control.dataset.materialContact === 'dial';
    if (!dial && typeof forcePhotoelasticSolid !== 'undefined' && typeof forceContinuum !== 'undefined') {
      paintSolidButton(control, x, y, amplitude);
      if (released !== null || age < 55 || following) schedulePaint();
      return;
    }
    const patchLeft = x - .09, patchRight = x + .09;
    const patchWidth = patchRight - patchLeft;
    if (!dial) flexCap(control, x, amplitude, patchLeft, patchRight);
    for (let row = 0; row < surface.height; row++) {
      const v = (row + .5) / surface.height;
      for (let col = 0; col < surface.width; col++) {
        const u = (col + .5) / surface.width;
        const dx = u - x, dy = v - y;
        const offset = (row * surface.width + col) * 4;
        const contact = 85 * Math.exp(-78 * (dx * dx + dy * dy));
        let q, shear;
        if (dial) {
          // A local tangential load transmits shear between the finger and the hub.
          const rx = u - .5, ry = v - .5;
          const radius = Math.hypot(rx, ry);
          const along = (rx * (x - .5) + ry * (y - .5)) * 4;
          const alongWeight = Math.max(0, along) * Math.max(0, 1 - (radius - .23) ** 2 * 11);
          q = (contact + 115 * alongWeight * (rx * rx - ry * ry)) * amplitude;
          shear = 245 * alongWeight * rx * ry * amplitude;
        } else {
          // Distribute the load across a fingertip-width patch. Integrating the
          // load along the span gives continuous shear and bending through it.
          const depth = 2 * v - 1;
          const fromLeft = Math.max(0, u - patchLeft);
          const fromRight = Math.max(0, u - patchRight);
          const moment = (1 - x) * u - (fromLeft ** 2 - fromRight ** 2) / (2 * patchWidth);
          const shearFactor = 1 - x - (fromLeft - fromRight) / patchWidth;
          q = (530 * moment * depth - contact) * amplitude;
          shear = 108 * shearFactor * (1 - depth * depth) * amplitude;
        }
        for (let channel = 0; channel < 3; channel++) {
          frame.data[offset + channel] = 255 * Math.sqrt(Math.max(0, forceOptics.transmission(q, shear, channel, lens)));
        }
        frame.data[offset + 3] = dial ? 255 : 160 + 70 * Math.exp(-22 * dx * dx);
      }
    }
    ctx.putImageData(frame, 0, 0);
    if (released !== null || age < 55 || following) schedulePaint();
  }

  function schedulePaint() {
    if (!scheduled) scheduled = requestAnimationFrame(showStress);
  }

  function findContact(target) {
    const control = target.closest?.('.stack-game [data-material-contact]');
    return control && !control.disabled ? control : null;
  }

  function pressControl(control, x, y, pointer, released = null) {
    if (lessMotion.matches || forcedColors.matches) return;
    if (press) clearPress();
    const clamp = n => Math.max(.12, Math.min(.88, n));
    const now = performance.now();
    const fx = clamp(x), fy = clamp(y);
    press = { control, x: fx, y: fy, fx, fy, pointer, down: now, lastFrame: now, released };
    control.prepend(surface);
    schedulePaint();
  }

  document.addEventListener('pointerdown', event => {
    if (event.button !== 0 || !event.isPrimary) return;
    const control = findContact(event.target);
    if (!control) return;
    const box = control.getBoundingClientRect();
    if (box.width && box.height) {
      pressControl(control, (event.clientX - box.left) / box.width, (event.clientY - box.top) / box.height, event.pointerId);
    }
  }, true);

  for (const type of ['pointerup', 'pointercancel']) {
    document.addEventListener(type, event => {
      if (!press || event.pointerId !== press.pointer) return;
      press.released = performance.now();
      schedulePaint();
    }, true);
  }

  document.addEventListener('pointermove', event => {
    if (!press || event.pointerId !== press.pointer || press.released !== null) return;
    const box = press.control.getBoundingClientRect();
    if (!box.width || !box.height) return;
    press.x = Math.min(.88, Math.max(.12, (event.clientX - box.left) / box.width));
    press.y = Math.min(.88, Math.max(.12, (event.clientY - box.top) / box.height));
    schedulePaint();
  }, true);

  window.addEventListener('blur', clearPress);

  document.addEventListener('click', event => {
    const control = event.detail === 0 && findContact(event.target);
    if (control) pressControl(control, .5, .42, null, performance.now());
  }, true);

  for (const panel of document.querySelectorAll('#controls-menu, #levels-menu')) {
    const trigger = document.querySelector(`[popovertarget="${panel.id}"]`);
    panel.addEventListener('toggle', event => {
      if (event.newState !== 'open' || !trigger) return;
      const anchor = trigger.getBoundingClientRect();
      const bounds = panel.getBoundingClientRect();
      if (!bounds.width) return;
      const origin = Math.max(4, Math.min(bounds.width - 4, anchor.left + anchor.width / 2 - bounds.left));
      panel.style.setProperty('--material-origin', `${origin}px`);
    });
  }
})();
