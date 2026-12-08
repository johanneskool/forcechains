#!/usr/bin/env node
/* Disc-scale probe (C3): what does the top end of the log slider cost a phone?
 *
 * Loads the sandbox at three disc counts (800 / 2000 / 3000) in a 390x844 mobile
 * emulation (deviceScaleFactor 2, which is what app.js clamps a phone to anyway:
 * `ratio = min(dpr, 1.75)` on compact screens) and measures, per count:
 *   - nav -> first full-tray paint (the frame where the tray already holds N discs),
 *   - main-thread frame cadence during a 3 s window after the tray is built
 *     (p50 / p95 / worst interval, frames over 50 ms),
 *   - paintBoard and drawForces self-time (so a slow frame can be attributed to
 *     app JS vs. rasterisation),
 *   - long tasks (PerformanceObserver 'longtask') and their blocked total,
 *   - input latency: a real CDP tap on the board and an `input` event on the
 *     pressure slider, each timed to the next paint.
 *
 * Rasteriser: angle/gl-egl by default (a real GPU, i.e. the phone case). Set
 * PROBE_GL=swiftshader for the software-GL control, which is ~10x slower and is
 * NOT a phone figure. The GL renderer string is printed with every row.
 *
 * Usage: node scripts/probe-disc-scale.mjs [baseUrl]
 *   default: a local static server over dist/ on 127.0.0.1 (random free port).
 *   env: PROBE_GL=gpu|swiftshader, PROBE_COUNTS=800,2000,3000, PROBE_DSF=2
 * Exit 0 = measured, 2 = chromium or tray build failure.
 */
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST = path.resolve(__dirname, '../dist');
const COUNTS = (process.env.PROBE_COUNTS || '800,2000,3000').split(',').map(Number);
const VIEWPORT = { w: 390, h: 844, dsf: Number(process.env.PROBE_DSF || 2) };

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8'
};

function startServer() {
  return new Promise(resolve => {
    const server = http.createServer((req, res) => {
      const urlPath = (req.url || '/').split('?')[0];
      if (urlPath.startsWith('/api/')) {
        res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ updatedAt: new Date().toISOString(), levels: {} }));
        return;
      }
      const rel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
      const full = path.join(DIST, rel);
      if (!full.startsWith(DIST) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) {
        res.writeHead(404); res.end('Not found'); return;
      }
      const ext = path.extname(full);
      res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
      res.end(fs.readFileSync(full));
    });
    server.listen(0, '127.0.0.1', () => resolve({ server, baseUrl: `http://127.0.0.1:${server.address().port}` }));
  });
}

function launchChromium() {
  return new Promise((resolve, reject) => {
    const bin = process.env.CHROME_BIN || 'chromium';
    const gpu = process.env.PROBE_GL !== 'swiftshader';
    const glFlags = gpu
      ? ['--use-gl=angle', '--use-angle=gl-egl', '--enable-gpu', '--enable-webgl', '--ignore-gpu-blocklist']
      : ['--use-gl=angle', '--use-angle=swiftshader-webgl', '--enable-webgl', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'];
    const child = spawn(bin, [
      '--headless=new', '--remote-debugging-port=0', '--no-sandbox',
      '--disable-dev-shm-usage', ...glFlags,
      '--window-size=1280,800', 'about:blank'
    ], { stdio: ['ignore', 'pipe', 'pipe'] });
    let stderr = '';
    const timer = setTimeout(() => reject(new Error('Chromium launch timeout:\n' + stderr)), 15000);
    child.stderr.on('data', chunk => {
      stderr += chunk.toString();
      const m = stderr.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (m) { clearTimeout(timer); resolve({ child, wsUrl: m[1] }); }
    });
    child.on('error', err => { clearTimeout(timer); reject(err); });
  });
}

class Cdp {
  constructor(ws) {
    this.ws = ws; this.id = 0; this.pending = new Map();
    ws.addEventListener('message', ev => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result);
      }
    });
  }
  static async connect(url) {
    const ws = new WebSocket(url);
    await new Promise((res, rej) => {
      ws.addEventListener('open', res, { once: true });
      ws.addEventListener('error', rej, { once: true });
    });
    return new Cdp(ws);
  }
  send(method, params = {}, sessionId) {
    const id = ++this.id;
    this.ws.send(JSON.stringify(sessionId ? { id, method, params, sessionId } : { id, method, params }));
    return new Promise((res, rej) => this.pending.set(id, { resolve: res, reject: rej }));
  }
  close() { this.ws.close(); }
}

const sleep = ms => new Promise(r => setTimeout(r, ms));
const round = n => Math.round(n * 10) / 10;

/* Runs before any page script: samples rAF, wraps the renderer's paintBoard so a
 * paint can be tied to the tray it drew, and collects long tasks. */
const INJECT = `(() => {
  const P = window.__probe = { t0: performance.now(), N: 0, frames: [], paints: [], longTasks: [], errors: [], wrapped: false, tDiscs: null, dcl: null, load: null };
  P.N = Math.max(20, Number(new URLSearchParams(location.search).get('discs')) || 0);
  addEventListener('error', e => P.errors.push(String(e.message || e.type)));
  addEventListener('DOMContentLoaded', () => { P.dcl = Math.round(performance.now()); });
  addEventListener('load', () => { P.load = Math.round(performance.now()); });
  try {
    new PerformanceObserver(list => { for (const e of list.getEntries()) P.longTasks.push({ start: Math.round(e.startTime), dur: Math.round(e.duration) }); })
      .observe({ entryTypes: ['longtask'] });
  } catch {}
  const count = () => { try { return experiment?.disks?.length || 0; } catch { return 0; } };
  const wrap = () => {
    if (P.wrapped) return;
    if (typeof window.paintBoard !== 'function') return;
    const orig = window.paintBoard;
    window.paintBoard = function (now, hold) {
      const start = performance.now();
      const n = count();
      try { return orig.apply(this, arguments); }
      finally { P.paints.push({ t: Math.round(start), n, d: Math.round((performance.now() - start) * 10) / 10 }); }
    };
    P.draws = [];
    if (typeof window.drawForces === 'function') {
      const draw = window.drawForces;
      window.drawForces = function (now) {
        const start = performance.now();
        try { return draw.apply(this, arguments); }
        finally { P.draws.push({ t: Math.round(start), d: Math.round((performance.now() - start) * 10) / 10 }); }
      };
    }
    P.wrapped = true;
  };
  const loop = ts => {
    P.frames.push(Math.round(ts));
    wrap();
    if (P.tDiscs === null && count() >= P.N) P.tDiscs = Math.round(ts);
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
})();`;

function stats(samples) {
  if (!samples.length) return { n: 0 };
  const sorted = [...samples].sort((a, b) => a - b);
  const at = q => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];
  return {
    n: sorted.length,
    p50: round(at(0.5)),
    p95: round(at(0.95)),
    max: round(sorted[sorted.length - 1]),
    over50: sorted.filter(v => v > 50).length
  };
}

async function measure(cdp, baseUrl, count) {
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId: sid } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  const evalJs = async expr => {
    const res = await cdp.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }, sid);
    if (res.exceptionDetails) throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text);
    return res.result?.value;
  };
  try {
    await cdp.send('Page.enable', {}, sid);
    await cdp.send('Runtime.enable', {}, sid);
    await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: INJECT }, sid);
    await cdp.send('Emulation.setDeviceMetricsOverride',
      { width: VIEWPORT.w, height: VIEWPORT.h, deviceScaleFactor: VIEWPORT.dsf, mobile: true }, sid);

    const t0 = Date.now();
    await cdp.send('Page.navigate', { url: `${baseUrl}/?discs=${count}` }, sid);

    let built = null;
    for (let i = 0; i < 200 && !built; i++) {
      await sleep(100);
      built = await evalJs(`(() => {
        const n = (() => { try { return experiment?.disks?.length || 0; } catch { return 0; } })();
        return n >= ${count} ? { n, at: Math.round(performance.now()), threaded: (() => { try { return experiment.threaded; } catch { return null; } })() } : null;
      })()`);
    }
    if (!built) {
      const why = await evalJs(`(() => {
        try { return { puzzleHost: /^(puzzles|play|game)\\./i.test(location.hostname), stack: Boolean(stackGame), n: (experiment?.disks?.length || 0) }; }
        catch (e) { return { error: e.message }; }
      })()`);
      throw new Error(`tray never reached ${count} discs (${Date.now() - t0} ms); state ${JSON.stringify(why)}`
        + (why?.puzzleHost ? ' — play.jkool.dev serves the puzzle game; the sandbox lives on forcechains.jkool.dev' : ''));
    }

    // 3 s of steady state: what the phone's main thread has to do while the sim runs.
    const tickStart = await evalJs(`({ tick: (() => { try { return experiment.tick || 0; } catch { return 0; } })(), at: Math.round(performance.now()) })`);
    await sleep(3000);
    const tickEnd = await evalJs(`({ tick: (() => { try { return experiment.tick || 0; } catch { return 0; } })(), at: Math.round(performance.now()) })`);

    // Real input round trips: a CDP tap on the board, then a slider input.
    const tapAt = await evalJs(`(() => {
      const r = document.getElementById('board').getBoundingClientRect();
      return { x: Math.round(r.left + r.width * 0.5), y: Math.round(r.top + r.height * 0.55) };
    })()`);
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: tapAt.x, y: tapAt.y, button: 'none' }, sid);
    await sleep(60); // let the hover handler settle so only the press is timed
    const tapStart = await evalJs('performance.now()');
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: tapAt.x, y: tapAt.y, button: 'left', clickCount: 1 }, sid);
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: tapAt.x, y: tapAt.y, button: 'left', clickCount: 1 }, sid);
    await sleep(400);
    const sliderStart = await evalJs(`(() => {
      const el = document.getElementById('pressure');
      const t = performance.now();
      el.value = '40';
      el.dispatchEvent(new Event('input', { bubbles: true }));
      return t;
    })()`);

    // Give the two interactions time to paint, then take the whole sample.
    await sleep(1200);
    const s = await evalJs(`(() => {
      const P = window.__probe;
      return {
        t0: Math.round(P.t0), dcl: P.dcl, load: P.load, tDiscs: P.tDiscs,
        frames: P.frames, paints: P.paints, draws: P.draws || [], longTasks: P.longTasks, errors: P.errors,
        wrapped: P.wrapped,
        now: Math.round(performance.now()),
        disks: (() => { try { return experiment.disks.length; } catch { return 0; } })(),
        target: (() => { try { return targetDiscs; } catch { return null; } })(),
        frameInterval: (() => { try { return Math.round(frameInterval); } catch { return null; } })(),
        tick: (() => { try { return experiment.tick || 0; } catch { return 0; } })(),
        running: (() => { try { return experiment.running; } catch { return null; } })(),
        meterHidden: document.getElementById('worker-meter')?.hidden ?? null,
        label: document.getElementById('disc-scale-value')?.value || ''
      };
    })()`);

    const navAt = s.t0; // in-page time origin is the same document; t0 ≈ a few ms after nav
    const fullPaint = s.paints.find(p => p.n >= count) || null;
    const windowStart = navAt + Math.max(0, (built.at - navAt) + 1000);
    const windowEnd = windowStart + 3000;
    const windowFrames = s.frames.filter(t => t >= windowStart && t <= windowEnd);
    const gaps = windowFrames.slice(1).map((t, i) => t - windowFrames[i]);
    const paintDur = s.paints.filter(p => p.t >= windowStart && p.t <= windowEnd).map(p => p.d);
    const drawDur = s.draws.filter(p => p.t >= windowStart && p.t <= windowEnd).map(p => p.d);
    const tapPaint = s.paints.find(p => p.t > tapStart) || null;
    const sliderPaint = s.paints.find(p => p.t > sliderStart) || null;
    const ticksPerSec = Math.max(0, Math.round((tickEnd.tick - tickStart.tick) * 1000 / Math.max(1, tickEnd.at - tickStart.at)));

    // Then drive the disc slider from N to its top end. The app debounces the
    // rebuild by 220 ms, so a raw wall time includes that on purpose.
    let grow = null;
    if (count < 3000) {
      const growStart = Date.now();
      await evalJs(`(() => {
        const el = document.getElementById('disc-scale');
        el.value = '1000';
        el.dispatchEvent(new Event('input', { bubbles: true }));
        return true;
      })()`);
      for (let i = 0; i < 100; i++) {
        await sleep(100);
        const n = await evalJs(`(() => { try { return experiment.disks.length; } catch { return 0; } })()`);
        if (n >= 3000) { grow = Date.now() - growStart; break; }
      }
    }

    return {
      count,
      build: await evalJs(`(document.getElementById('build-stamp')?.textContent || '').trim()`),
      gl: await evalJs(`(() => {
        try {
          const c = document.createElement('canvas');
          const gl = c.getContext('webgl2') || c.getContext('webgl');
          if (!gl) return 'no webgl';
          const ext = gl.getExtension('WEBGL_debug_renderer_info');
          return ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
        } catch (e) { return 'error: ' + e.message; }
      })()`),
      dclMs: s.dcl,
      loadMs: s.load,
      trayMs: fullPaint ? fullPaint.t : (built.at - navAt),
      firstPaintMs: s.paints.length ? s.paints[0].t : null,
      paintCount: s.paints.length,
      wrapped: s.wrapped,
      threads: built.threaded,
      disks: s.disks,
      target: s.target,
      meterHidden: s.meterHidden,
      label: s.label,
      frameInterval: s.frameInterval,
      steady: stats(gaps),
      paint: stats(paintDur),
      draw: stats(drawDur),
      ticksPerSec,
      running: s.running,
      longTasks: s.longTasks.length,
      longTaskMs: s.longTasks.reduce((a, l) => a + l.dur, 0),
      longTaskMax: s.longTasks.reduce((a, l) => Math.max(a, l.dur), 0),
      tapLatencyMs: tapPaint ? round(tapPaint.t - tapStart) : null,
      sliderLatencyMs: sliderPaint ? round(sliderPaint.t - sliderStart) : null,
      growTo3000Ms: grow,
      errors: s.errors
    };
  } finally {
    await cdp.send('Target.closeTarget', { targetId }).catch(() => {});
  }
}

async function main() {
  const argv = process.argv.slice(2);
  let server = null;
  let baseUrl = argv[0];
  if (!baseUrl) {
    const started = await startServer();
    server = started.server;
    baseUrl = started.baseUrl;
  }
  const { child, wsUrl } = await launchChromium();
  const cdp = await Cdp.connect(wsUrl);
  let exitCode = 0;
  try {
    const rows = [];
    for (const count of COUNTS) {
      const r = await measure(cdp, baseUrl, count);
      rows.push(r);
      console.log(`\n=== ${r.count} discs @ ${VIEWPORT.w}x${VIEWPORT.h} dsf=${VIEWPORT.dsf} (${baseUrl}) ===`);
      console.log(`  build ${r.build} | GL ${r.gl}`);
      console.log(`  threaded=${r.threads} | live=${r.disks} | label=${r.label} | meter hidden=${r.meterHidden}`);
      console.log(`  DCL ${r.dclMs} ms, load ${r.loadMs} ms, first paint ${r.firstPaintMs} ms, full tray painted ${r.trayMs} ms (${r.paintCount} paints)`);
      console.log(`  steady rAF (${r.steady.n} frames / 3 s): p50 ${r.steady.p50} ms, p95 ${r.steady.p95} ms, worst ${r.steady.max} ms, ${r.steady.over50} over 50 ms`);
      console.log(`  paintBoard (${r.paint.n} calls): p50 ${r.paint.p50} ms, p95 ${r.paint.p95} ms, worst ${r.paint.max} ms | worker ${r.ticksPerSec} ticks/s, running=${r.running}`);
      console.log(`  drawForces (${r.draw.n} calls): p50 ${r.draw.p50} ms, p95 ${r.draw.p95} ms, worst ${r.draw.max} ms`);
      console.log(`  long tasks: ${r.longTasks} (${r.longTaskMs} ms total, worst ${r.longTaskMax} ms) | app frameInterval ${r.frameInterval} ms`);
      console.log(`  input -> paint: tap ${r.tapLatencyMs} ms, slider ${r.sliderLatencyMs} ms`);
      if (r.growTo3000Ms !== null) console.log(`  disc slider -> 3000 (220 ms debounce included): ${r.growTo3000Ms} ms to a full tray`);
      if (r.errors.length) console.log(`  page errors: ${r.errors.join(' | ')}`);
      if (!r.wrapped) console.log('  note: paintBoard wrapper never installed; paint times fall back to tray time');
    }
    const top = rows[rows.length - 1];
    console.log(`\nverdict input: ${top.count} discs — worst rAF ${top.steady.max} ms, long-task total ${top.longTaskMs} ms, tap ${top.tapLatencyMs} ms, slider ${top.sliderLatencyMs} ms`);
  } finally {
    cdp.close();
    child.kill('SIGKILL');
    server?.close();
  }
  process.exitCode = exitCode;
}

main().catch(err => { console.error('FAILED:', err.message); process.exit(2); });
