/* Photoelastic Material (PhotoelasticUI) — Portable 3D FEM Control Runtime
 * 100% solver-derived optics (zero precoded fringes):
 *  - plate / latch -> edge-supported 3D tetrahedral FEM (buildButton)
 *  - card          -> top-seated peelable 3D tetrahedral FEM (buildCard)
 *  - dial          -> hub-pinned 3D tetrahedral FEM torque disc (buildDial)
 *  - hover sheen   -> pure specular light-vector tracking (--pm-hx, --pm-hy)
 *  - coupled open  -> popover triggers inject real physical impulses into [data-pm-sheet]
 */
(function (root) {
  const optics = {
    angleRad: Math.PI / 2,
    polarized: true,
    circular: true
  };
  const sheetHandlers = new WeakMap();
  const attachedPanels = new WeakSet();

  function getOptics() {
    return { angleRad: optics.angleRad, polarized: optics.polarized, circular: optics.circular };
  }

  function setOptics(next) {
    if (!next || typeof next !== 'object') return;
    let changed = false;
    if (typeof next.angleRad === 'number' && Number.isFinite(next.angleRad) && next.angleRad !== optics.angleRad) {
      optics.angleRad = next.angleRad;
      changed = true;
    }
    if (typeof next.polarized === 'boolean' && next.polarized !== optics.polarized) {
      optics.polarized = next.polarized;
      changed = true;
    }
    if (typeof next.circular === 'boolean' && next.circular !== optics.circular) {
      optics.circular = next.circular;
      changed = true;
    }
    if (changed && root.document) {
      root.document.dispatchEvent(new CustomEvent('pm:optics-change', { detail: getOptics() }));
      if (press) schedulePaint();
    }
  }

  function registerSheet(el, handler) {
    if (el && typeof handler === 'function') sheetHandlers.set(el, handler);
  }

  function impulseSheet(el, u, v, dx, dy) {
    const fn = sheetHandlers.get(el);
    if (fn) fn(u, v, dx, dy);
  }

  let press = null;
  let scheduled = 0;

  const doc = root.document;
  if (!doc) {
    const api = { getOptics, setOptics, registerSheet, impulseSheet, attach() {} };
    if (typeof module === 'object') module.exports = api;
    else root.PhotoelasticUI = api;
    return;
  }

  const lessMotion = root.matchMedia('(prefers-reduced-motion: reduce)');
  const forcedColors = root.matchMedia('(forced-colors: active)');
  const surface = doc.createElement('canvas');
  surface.className = 'pm-stress-face';
  surface.setAttribute('aria-hidden', 'true');
  surface.width = 72;
  surface.height = 36;
  const ctx = surface.getContext('2d');
  let frame = ctx ? ctx.createImageData(surface.width, surface.height) : null;

  const MAX_CACHE = 16;
  const modelCache = new Map();

  function getModel(role, material, aspect) {
    const solidApi = root.forcePhotoelasticSolid;
    if (!solidApi) return null;
    const continuum = typeof root.forceContinuum !== 'undefined' ? root.forceContinuum : null;
    const key = role === 'dial' ? `dial:${material}` : `${role}:${material}:${aspect}`;
    if (modelCache.has(key)) {
      const hit = modelCache.get(key);
      modelCache.delete(key);
      modelCache.set(key, hit);
      return hit;
    }
    let built;
    if (role === 'dial') built = solidApi.buildDial(continuum, material);
    else if (role === 'card') built = solidApi.buildCard(continuum, aspect, material);
    else built = solidApi.buildButton(continuum, aspect, material);
    if (modelCache.size >= MAX_CACHE) {
      const oldest = modelCache.keys().next().value;
      modelCache.delete(oldest);
    }
    modelCache.set(key, built);
    return built;
  }

  function resolveMaterial(el) {
    const host = el.closest?.('[data-pm-material]');
    return host?.dataset.pmMaterial || 'polycarbonate';
  }

  function isActiveRoot(el) {
    return Boolean(el?.closest?.('.pm-root'));
  }

  function ensureCanvasAspect(rect, role) {
    if (!ctx) return;
    const dpr = Math.min(2, root.devicePixelRatio || 1);
    const isDial = role === 'dial';
    const maxW = role === 'card' ? 220 : isDial ? 112 : 168;
    const targetW = Math.min(maxW, Math.max(96, Math.round(rect.width * dpr)));
    const ratio = rect.width > 0 ? rect.height / rect.width : .5;
    const targetH = isDial ? targetW : Math.max(36, Math.min(180, Math.round(targetW * ratio)));
    if (surface.width !== targetW || surface.height !== targetH) {
      surface.width = targetW;
      surface.height = targetH;
      frame = ctx.createImageData(targetW, targetH);
    }
  }

  function clearPress() {
    if (press) {
      press.control.style.removeProperty('--pm-flex-shape');
      press.control.classList.remove('pm-cap-loaded');
    }
    press = null;
    surface.remove();
  }

  function paintSolidControl(p, x, y, amplitude) {
    const solidApi = root.forcePhotoelasticSolid;
    if (!solidApi || !ctx || !frame) return false;
    const { control, role, material, rect } = p;
    ensureCanvasAspect(rect, role);
    const aspect = Math.round((rect.height / Math.max(1, rect.width)) * 12) / 12;
    const entry = getModel(role, material, aspect);
    if (!entry) return false;
    const mat = entry.material || solidApi.MATERIALS.polycarbonate;
    const parallax = (x - .5) * .26;
    const liveAngle = optics.angleRad + parallax;
    let response;
    let extentX = 1.015;
    let extentY = (entry.halfHeight || 1) * 1.015;

    if (role === 'dial') {
      const nx = 2 * x - 1;
      const ny = 2 * y - 1;
      const dx = x - p.startX;
      const dy = y - p.startY;
      const tx = Math.hypot(dx, dy) > .02 ? dx : -ny;
      const ty = Math.hypot(dx, dy) > .02 ? dy : nx;
      response = entry.load(nx, ny, mat.forceScale * 1.15 * amplitude, tx, ty);
      extentX = 1.02;
      extentY = 1.02;
    } else if (role === 'card') {
      const nx = 2 * x - 1;
      const ny = (2 * y - 1) * entry.halfHeight;
      const pullX = (x - p.startX) * 3.4;
      const pullY = (y - p.startY) * 3.4;
      response = entry.load(nx, ny, pullX, pullY, mat.forceScale * 3.6 * amplitude);
      extentX = 1.035;
      extentY = entry.halfHeight * 1.035;
    } else {
      response = entry.load(2 * x - 1, (2 * y - 1) * entry.halfHeight, mat.forceScale * amplitude);
    }

    const specOff = Boolean(control.closest?.('[data-pm-specular="off"]'));
    const highContrast = Boolean(control.closest?.('[data-pm-contrast="high"]'));
    const coordinates = solidApi.paint(frame, entry.solid, response, {
      angle: liveAngle,
      circular: optics.circular,
      extentX,
      extentY,
      tilt: mat.tilt,
      tint: mat.tint,
      light: optics.polarized,
      lightPos: [x, y],
      gloss: specOff ? 0 : mat.gloss,
      highContrast
    });

    if (role !== 'dial') {
      const contour = entry.solid.boundary.map(i => {
        const [u, v] = coordinates[i];
        return (100 * u / surface.width).toFixed(2) + '% ' + (100 * v / surface.height).toFixed(2) + '%';
      });
      control.style.setProperty('--pm-flex-shape', 'polygon(' + contour.join(', ') + ')');
      control.classList.add('pm-cap-loaded');
    }

    ctx.putImageData(frame, 0, 0);
    // The lit rim belongs to the projected 3D FEM boundary so it travels with the cap.
    const rim = ctx.createLinearGradient(0, 0, 0, surface.height);
    rim.addColorStop(0, 'rgba(224, 246, 234, .82)');
    rim.addColorStop(.55, 'rgba(132, 180, 156, .48)');
    rim.addColorStop(1, 'rgba(20, 36, 31, .9)');
    ctx.beginPath();
    for (const [i, id] of entry.solid.boundary.entries()) {
      const [u, v] = coordinates[id];
      if (i) ctx.lineTo(u, v);
      else ctx.moveTo(u, v);
    }
    ctx.closePath();
    ctx.strokeStyle = rim;
    ctx.lineWidth = Math.max(1.2, 1.15 * (surface.width / Math.max(1, rect.width)));
    ctx.stroke();
    return true;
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
    const decay = released === null ? 1 : Math.max(0, 1 - (now - released) / 150);
    if (!decay) {
      clearPress();
      return;
    }
    const amplitude = Math.min(1, .34 + age / 55) * decay * decay;
    const painted = paintSolidControl(press, x, y, amplitude);
    if (painted && (released !== null || age < 55 || following)) schedulePaint();
    else if (!painted) clearPress();
  }

  function schedulePaint() {
    if (!scheduled) scheduled = root.requestAnimationFrame(showStress);
  }

  function findContact(target) {
    const control = target.closest?.('.pm-root [data-pm-role]');
    return control && !control.disabled ? control : null;
  }

  function pressControl(control, x, y, pointer, released = null) {
    if (lessMotion.matches || forcedColors.matches || !root.forcePhotoelasticSolid) return;
    if (press) clearPress();
    const box = control.getBoundingClientRect();
    if (!box.width || !box.height) return;
    const clamp = n => Math.max(.1, Math.min(.9, n));
    const now = performance.now();
    const fx = clamp(x), fy = clamp(y);
    press = {
      control,
      role: control.dataset.pmRole || 'plate',
      material: resolveMaterial(control),
      rect: box,
      x: fx,
      y: fy,
      startX: fx,
      startY: fy,
      fx,
      fy,
      pointer,
      down: now,
      lastFrame: now,
      released
    };
    ensureCanvasAspect(box, press.role);
    if (ctx) ctx.clearRect(0, 0, surface.width, surface.height);
    control.prepend(surface);
    schedulePaint();
  }

  // Hover specular sheen (pure surface optics, zero rAF loop)
  doc.addEventListener('pointermove', event => {
    if (press && event.pointerId === press.pointer && press.released === null) {
      const box = press.control.getBoundingClientRect();
      if (box.width && box.height) {
        press.rect = box;
        press.x = Math.min(.92, Math.max(.08, (event.clientX - box.left) / box.width));
        press.y = Math.min(.92, Math.max(.08, (event.clientY - box.top) / box.height));
        schedulePaint();
      }
    }
    if (event.pointerType === 'touch' || lessMotion.matches || forcedColors.matches) return;
    const target = event.target.closest?.('.pm-root [data-pm-role], .pm-root [data-pm-sheet]');
    if (!target || !isActiveRoot(target)) return;
    const box = target.getBoundingClientRect();
    if (!box.width || !box.height) return;
    const hx = ((event.clientX - box.left) / box.width * 100).toFixed(1) + '%';
    const hy = ((event.clientY - box.top) / box.height * 100).toFixed(1) + '%';
    target.style.setProperty('--pm-hx', hx);
    target.style.setProperty('--pm-hy', hy);
  }, true);

  doc.addEventListener('pointerdown', event => {
    if (event.button !== 0 || !event.isPrimary) return;
    const control = findContact(event.target);
    if (!control) return;
    const box = control.getBoundingClientRect();
    if (box.width && box.height) {
      pressControl(control, (event.clientX - box.left) / box.width, (event.clientY - box.top) / box.height, event.pointerId);
    }
  }, true);

  for (const type of ['pointerup', 'pointercancel']) {
    doc.addEventListener(type, event => {
      if (!press || event.pointerId !== press.pointer) return;
      press.released = performance.now();
      schedulePaint();
    }, true);
  }

  root.addEventListener('blur', clearPress);

  doc.addEventListener('click', event => {
    const control = event.detail === 0 && findContact(event.target);
    if (control) pressControl(control, .5, .45, null, performance.now());
  }, true);

  // Coupled assemblies: anchor popovers to their trigger and send a real physical impulse into [data-pm-sheet].
  function attach(container = doc) {
    if (!container?.querySelectorAll) return;
    for (const panel of container.querySelectorAll('[popover][data-pm-sheet]')) {
      if (attachedPanels.has(panel)) continue;
      attachedPanels.add(panel);
      panel.addEventListener('toggle', event => {
        if (event.newState !== 'open' || !isActiveRoot(panel)) return;
        const trigger = panel.id ? doc.querySelector(`[popovertarget="${panel.id}"]`) : null;
        let originU = .5;
        if (trigger) {
          const anchor = trigger.getBoundingClientRect();
          const bounds = panel.getBoundingClientRect();
          if (bounds.width) {
            const origin = Math.max(4, Math.min(bounds.width - 4, anchor.left + anchor.width / 2 - bounds.left));
            panel.style.setProperty('--pm-origin', `${origin}px`);
            originU = Math.max(.12, Math.min(.88, origin / bounds.width));
          }
        }
        // Transfer the latch-release impulse into the sheet's top attachment point.
        if (!lessMotion.matches && !forcedColors.matches) {
          impulseSheet(panel, originU, .12, (originU - .5) * .018, .055);
        }
      });
    }
  }

  attach(doc);

  const api = { getOptics, setOptics, registerSheet, impulseSheet, attach };
  if (typeof module === 'object') module.exports = api;
  else root.PhotoelasticUI = api;
})(globalThis);
