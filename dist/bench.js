/* Frame bench: the same build, measured on the device that has to run it.
 *
 * Each scene is the real page in an iframe (same origin, so its own
 * requestAnimationFrame is callable from here). We sample that clock for 5 s after a
 * 2 s warm-up, keep the deltas, and report p50/p95/worst plus the share of frames that
 * missed 1.5x the median — a stalled frame is what a player feels, not a mean.
 */
(function () {
  const ONLY = new URLSearchParams(location.search).get('only');
  const ALL_SCENES = [
    { name: 'puzzle vault', url: 'index.html?stack=1&level=vault' },
    { name: 'puzzle cathedral', url: 'index.html?stack=1&level=cathedral' },
    { name: 'sandbox default', url: 'index.html' },
    { name: 'sandbox torus', url: 'index.html?wrap=1' },
    { name: 'sandbox planet 400', url: 'index.html?planet=400' }
  ];
  const SCENES = ONLY ? ALL_SCENES.filter(s => s.name.includes(ONLY)) : ALL_SCENES;
  const WARMUP_MS = 2000, SAMPLE_MS = 5000;
  const runBtn = document.getElementById('run');
  const statusEl = document.getElementById('status');
  const tbody = document.querySelector('#results tbody');
  const jsonEl = document.getElementById('json');

  const sleep = ms => new Promise(r => setTimeout(r, ms));

  function percentile(sorted, p) {
    if (!sorted.length) return null;
    const i = Math.min(sorted.length - 1, Math.max(0, Math.round((p / 100) * (sorted.length - 1))));
    return sorted[i];
  }

  function sample(fwin, ms) {
    return new Promise(resolve => {
      const deltas = [];
      let last = 0, stop = false;
      const tick = now => {
        if (stop) return;
        if (last) deltas.push(now - last);
        last = now;
        if (deltas.length && deltas.reduce((a, b) => a + b, 0) >= ms) { stop = true; resolve(deltas); return; }
        fwin.requestAnimationFrame(tick);
      };
      fwin.requestAnimationFrame(tick);
    });
  }

  async function runScene(scene) {
    const frame = document.createElement('iframe');
    frame.src = scene.url;
    frame.setAttribute('aria-hidden', 'true');
    frame.style.cssText = 'position:fixed;left:0;top:0;width:390px;height:844px;border:0;opacity:.02;pointer-events:none;';
    document.body.appendChild(frame);
    await new Promise(res => { frame.onload = res; });
    await sleep(WARMUP_MS);
    const deltas = await sample(frame.contentWindow, SAMPLE_MS);
    frame.remove();

    const sorted = deltas.slice().sort((a, b) => a - b);
    const p50 = percentile(sorted, 50), p95 = percentile(sorted, 95);
    const worst = sorted[sorted.length - 1];
    const dropped = deltas.filter(d => d > p50 * 1.5).length;
    return {
      scene: scene.name,
      frames: deltas.length,
      fps: +(1000 / p50).toFixed(1),
      p50: +p50.toFixed(1),
      p95: +p95.toFixed(1),
      worst: +worst.toFixed(1),
      droppedPct: +((100 * dropped) / deltas.length).toFixed(1)
    };
  }

  function row(r) {
    const tr = document.createElement('tr');
    for (const v of [r.scene, r.fps, r.p50, r.p95, r.worst, r.droppedPct + '%']) {
      const td = document.createElement('td');
      td.textContent = v;
      tr.appendChild(td);
    }
    tbody.appendChild(tr);
  }

  function device() {
    return {
      cores: navigator.hardwareConcurrency || null,
      memory: navigator.deviceMemory || null,
      dpr: +(window.devicePixelRatio || 1).toFixed(2),
      screen: `${screen.width}x${screen.height}`,
      ua: navigator.userAgent
    };
  }

  async function post(rows) {
    const sid = (crypto.randomUUID ? crypto.randomUUID() : String(Math.random())).replace(/-/g, '').slice(0, 16);
    const dev = device();
    const events = rows.map(r => ({
      type: 'bench', sid, level: r.scene.slice(0, 24), durationMs: SAMPLE_MS,
      value: Math.round(r.p50 * 10), moves: Math.round(r.p95 * 10),
      meta: JSON.stringify({ ...r, ...dev }).slice(0, 400)
    }));
    const res = await fetch('/api/telemetry', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ events })
    });
    return res.status;
  }

  runBtn.addEventListener('click', async () => {
    runBtn.disabled = true;
    tbody.innerHTML = '';
    const rows = [];
    for (const scene of SCENES) {
      statusEl.textContent = `Running ${scene.name}…`;
      try {
        const r = await runScene(scene);
        rows.push(r);
        row(r);
      } catch (e) {
        statusEl.textContent = `${scene.name} failed: ${e.message}`;
      }
    }
    jsonEl.textContent = JSON.stringify(rows, null, 2);
    statusEl.textContent = 'Uploading…';
    try {
      const code = await post(rows);
      statusEl.textContent = `Done. ${rows.length} scenes measured, upload HTTP ${code}.`;
    } catch (e) {
      statusEl.textContent = `Done locally; upload failed: ${e.message}`;
    }
    runBtn.disabled = false;
  });
})();
