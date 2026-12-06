/* Standalone demo wiring for PhotoelasticUI (zero Force Chains dependencies) */
(function () {
  const rootEl = document.documentElement;
  const angleSlider = document.querySelector('#demo-angle');
  const dialBtn = document.querySelector('#demo-dial');
  const dialAxis = document.querySelector('#demo-dial-axis');
  const dialReadout = document.querySelector('#demo-dial-readout');
  const angleReadout = document.querySelector('#demo-angle-readout');
  const polarizedBtn = document.querySelector('#demo-polarized');
  const circularBtn = document.querySelector('#demo-circular');
  const specularBtn = document.querySelector('#demo-specular');
  const contrastBtn = document.querySelector('#demo-contrast');
  const impulseBtn = document.querySelector('#demo-impulse');
  const benchEl = document.querySelector('.demo-bench');
  const drawerEl = document.querySelector('#demo-drawer');

  let angleDeg = 90;
  let polarized = true;
  let circular = true;

  function syncOptics() {
    const label = Math.round(angleDeg) + '°';
    if (dialReadout) dialReadout.value = label;
    if (angleReadout) angleReadout.value = label;
    if (angleSlider) angleSlider.value = String(Math.round(angleDeg));
    if (dialAxis) dialAxis.style.setProperty('--demo-dial-rot', Math.round(angleDeg) + 'deg');
    if (typeof PhotoelasticUI !== 'undefined') {
      PhotoelasticUI.setOptics({ angleRad: angleDeg * Math.PI / 180, polarized, circular });
    }
  }

  for (const btn of document.querySelectorAll('[data-preset]')) {
    btn.addEventListener('click', () => {
      const preset = btn.dataset.preset;
      rootEl.dataset.pmMaterial = preset;
      for (const other of document.querySelectorAll('[data-preset]')) {
        other.setAttribute('aria-pressed', String(other === btn));
      }
      if (benchEl && typeof PhotoelasticUI !== 'undefined') {
        PhotoelasticUI.impulseSheet(benchEl, .5, .18, 0, .048);
      }
    });
  }

  for (const latch of document.querySelectorAll('[data-pm-role="latch"]')) {
    latch.addEventListener('click', () => {
      const next = latch.getAttribute('aria-pressed') !== 'true';
      latch.setAttribute('aria-pressed', String(next));
      if (latch === polarizedBtn) { polarized = next; syncOptics(); }
      if (latch === circularBtn) { circular = next; syncOptics(); }
      if (latch === specularBtn) {
        rootEl.dataset.pmSpecular = next ? 'on' : 'off';
        if (drawerEl && typeof PhotoelasticUI !== 'undefined') PhotoelasticUI.impulseSheet(drawerEl, .5, .5, .025, .02);
      }
      if (latch === contrastBtn) {
        rootEl.dataset.pmContrast = next ? 'high' : 'normal';
        if (drawerEl && typeof PhotoelasticUI !== 'undefined') PhotoelasticUI.impulseSheet(drawerEl, .5, .65, -.02, .025);
      }
    });
  }

  angleSlider?.addEventListener('input', () => {
    angleDeg = Number(angleSlider.value);
    syncOptics();
  });

  if (dialBtn) {
    let dragging = false;
    let startX = 0;
    let startAngle = 90;
    dialBtn.addEventListener('pointerdown', event => {
      dragging = true;
      startX = event.clientX;
      startAngle = angleDeg;
      try { dialBtn.setPointerCapture(event.pointerId); } catch { /* synthetic */ }
    });
    dialBtn.addEventListener('pointermove', event => {
      if (!dragging) return;
      angleDeg = Math.max(0, Math.min(90, startAngle + (event.clientX - startX) * .6));
      syncOptics();
    });
    for (const type of ['pointerup', 'pointercancel']) {
      dialBtn.addEventListener(type, () => { dragging = false; });
    }
  }

  impulseBtn?.addEventListener('click', () => {
    if (benchEl && typeof PhotoelasticUI !== 'undefined') {
      PhotoelasticUI.impulseSheet(benchEl, .72, .62, -.05, .045);
    }
  });

  syncOptics();
})();
