/* Frame bench, run as the game itself.
 *
 * An iframe parent cannot measure this page: the game's CSP is frame-ancestors 'none'
 * and that is worth keeping. So the bench walks the same page through one scene per load
 * — clean state, no warm cache between scenes — sampling the page's own
 * requestAnimationFrame for five seconds after two seconds of warm-up. Results accumulate
 * in sessionStorage and the last load reports them and uploads one row per scene.
 *
 * Entry: ?bench=0 (the footer links there). ?bench=<n> is the scene index.
 */
(function () {
  const params = new URLSearchParams(location.search);
  if (!params.has('bench')) return;
  const index = Number(params.get('bench')) || 0;
  const SCENES = [
    { name: 'puzzle vault', query: 'stack=1&level=vault' },
    { name: 'puzzle cathedral', query: 'stack=1&level=cathedral' },
    { name: 'sandbox default', query: '' },
    { name: 'sandbox torus', query: 'wrap=1' },
    { name: 'sandbox planet 400', query: 'planet=400' }
  ];
  const KEY = 'force-chains-bench';
  const WARMUP_MS = 2000, SAMPLE_MS = 5000;

  const load = () => {
    try { return JSON.parse(sessionStorage.getItem(KEY) || '{"started":0,"rows":[]}'); }
    catch { return { started: 0, rows: [] }; }
  };
  const save = state => { try { sessionStorage.setItem(KEY, JSON.stringify(state)); } catch { /* optional */ } };

  function percentile(sorted, p) {
    const i = Math.min(sorted.length - 1, Math.max(0, Math.round((p / 100) * (sorted.length - 1))));
    return sorted[i];
  }

  function sample(ms) {
    // Two limits: enough frame time to be representative, and a wall-clock ceiling. The
    // heavy scenes can be slow enough that five seconds of frames takes far longer than
    // five seconds — without the ceiling the walk stalls on exactly the scene it exists to
    // measure.
    return new Promise(resolve => {
      const deltas = [];
      const wallStart = performance.now();
      let last = 0, elapsed = 0, stop = false;
      const finish = () => { if (!stop) { stop = true; resolve(deltas); } };
      const tick = now => {
        if (stop) return;
        if (last) { deltas.push(now - last); elapsed += now - last; }
        last = now;
        if (elapsed >= ms || performance.now() - wallStart >= ms * 3) { finish(); return; }
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
      setTimeout(finish, ms * 4);
    });
  }

  const device = () => ({
    cores: navigator.hardwareConcurrency || null,
    memory: navigator.deviceMemory || null,
    dpr: +(window.devicePixelRatio || 1).toFixed(2),
    screen: `${screen.width}x${screen.height}`
  });

  function go(next) {
    // next === SCENES.length is the reporting load, which carries no scene query.
    const scene = SCENES[next];
    const q = new URLSearchParams(scene ? scene.query : '');
    q.set('bench', String(next));
    location.replace(`?${q.toString()}`);
  }

  function useStyles() {
    // CSP allows self stylesheets only, so the bench's CSS is a file loaded on demand.
    if (document.querySelector('link[data-bench]')) return;
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = 'bench.css?build=dev';
    link.dataset.bench = '1';
    document.head.appendChild(link);
  }

  function overlay(state) {
    useStyles();
    const box = document.createElement('div');
    box.className = 'bench-overlay';
    const rows = state.rows.map(r =>
      `<tr><td>${r.scene}</td><td>${r.fps}</td><td>${r.p50}</td><td>${r.p95}</td><td>${r.worst}</td><td>${r.droppedPct}%</td></tr>`).join('');
    box.innerHTML = `<h2>Frame bench · ${device().cores || '?'} cores · dpr ${device().dpr}</h2>
      <table class="bench-table">
        <tr><th>scene</th><th>fps</th><th>p50</th><th>p95</th><th>worst</th><th>dropped</th></tr>${rows}</table>
      <p class="bench-note">p50/p95/worst are frame intervals in ms; dropped is the share above 1.5× the median.</p>
      <p><a href="./">back to the game</a></p>
      <pre class="bench-json">${JSON.stringify(state.rows, null, 1)}</pre>`;
    document.body.appendChild(box);
    document.title = 'Frame bench · results';
  }

  async function post(rows) {
    const sid = (crypto.randomUUID ? crypto.randomUUID() : String(Math.random())).replace(/-/g, '').slice(0, 16);
    const dev = device();
    // No level: the collector only accepts known puzzle ids, and a bench scene is not one.
    // The scene name travels in meta, which is where the numbers live anyway.
    const events = rows.map(r => ({
      type: 'bench', sid, durationMs: SAMPLE_MS,
      meta: {
        scene: r.scene, fps: r.fps, p50ms: r.p50, p95ms: r.p95,
        worstMs: r.worst, droppedPct: r.droppedPct,
        cores: dev.cores || 0, dpr: String(dev.dpr)
      }
    }));
    const res = await fetch('/api/telemetry', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ events })
    });
    return res.status;
  }

  window.addEventListener('load', async () => {
    const state = load();
    if (index === 0 || !state.rows.length) { state.rows = []; }
    if (index >= SCENES.length) {
      overlay(state);
      try { await post(state.rows); } catch { /* the numbers are on screen regardless */ }
      return;
    }
    await new Promise(r => setTimeout(r, WARMUP_MS));
    const deltas = await sample(SAMPLE_MS);
    const sorted = deltas.slice().sort((a, b) => a - b);
    const p50 = percentile(sorted, 50);
    state.rows[index] = {
      scene: SCENES[index].name,
      frames: deltas.length,
      fps: +(1000 / p50).toFixed(1),
      p50: +p50.toFixed(1),
      p95: +percentile(sorted, 95).toFixed(1),
      worst: +sorted[sorted.length - 1].toFixed(1),
      droppedPct: +((100 * deltas.filter(d => d > p50 * 1.5).length) / deltas.length).toFixed(1)
    };
    state.rows = state.rows.filter(Boolean);
    save(state);
    go(index + 1);
  });
})();
