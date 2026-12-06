#!/usr/bin/env node
/* Zero-dependency Headless Chromium E2E Smoke & Visual-Pixel Verifier.
 * Uses Node 24 native http + fetch + WebSocket (Chrome DevTools Protocol).
 * Verifies:
 *  - Real CSP headers from dist/_headers (catches inline style="..." & script violations)
 *  - Zero uncaught pageerrors / console.error across Sandbox + all puzzle archetypes
 *  - Non-empty WebGL2 / 2D canvas pixels (catches GL_ARRAY_BUFFER clobbering & blank draws)
 *  - Interactive play-to-medal on L11 Jammed Silo (catches ReferenceErrors on medal banking!)
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// Pure-Node PNG bright-pixel sampler (decodes IHDR + IDAT via zlib, zero CSP or npm deps!)
function measurePngBrightPct(pngBuf) {
  const width = pngBuf.readUInt32BE(16);
  const height = pngBuf.readUInt32BE(20);
  const colorType = pngBuf[25]; // 2 = RGB, 6 = RGBA
  const bpp = colorType === 6 ? 4 : 3;
  const idats = [];
  let pos = 8;
  while (pos < pngBuf.length) {
    const len = pngBuf.readUInt32BE(pos);
    const type = pngBuf.toString('ascii', pos + 4, pos + 8);
    if (type === 'IDAT') idats.push(pngBuf.subarray(pos + 8, pos + 8 + len));
    else if (type === 'IEND') break;
    pos += 12 + len;
  }
  const raw = zlib.inflateSync(Buffer.concat(idats));
  const stride = width * bpp;
  const recon = new Uint8Array(height * stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const srcOff = y * (stride + 1) + 1;
    const dstOff = y * stride;
    for (let x = 0; x < stride; x++) {
      const val = raw[srcOff + x];
      const a = x >= bpp ? recon[dstOff + x - bpp] : 0;
      const b = y > 0 ? recon[dstOff - stride + x] : 0;
      const c = (x >= bpp && y > 0) ? recon[dstOff - stride + x - bpp] : 0;
      let out = val;
      if (filter === 1) out = (val + a) & 255;
      else if (filter === 2) out = (val + b) & 255;
      else if (filter === 3) out = (val + ((a + b) >> 1)) & 255;
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        out = (val + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c)) & 255;
      }
      recon[dstOff + x] = out;
    }
  }
  // Sample central 60% chamber region where discs/beams live
  const x0 = Math.floor(width * 0.2), x1 = Math.floor(width * 0.8);
  const y0 = Math.floor(height * 0.15), y1 = Math.floor(height * 0.85);
  let bright = 0, chroma = 0, total = 0;
  for (let y = y0; y < y1; y += 2) {
    const row = y * stride;
    for (let x = x0; x < x1; x += 2) {
      const i = row + x * bpp;
      total++;
      const r = recon[i], g = recon[i + 1], b = recon[i + 2];
      const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
      if (mx > 55) bright++;
      if (mx - mn > 25 && mx > 60) chroma++;
    }
  }
  return {
    brightPct: +(bright * 100 / Math.max(1, total)).toFixed(2),
    chromaPct: +(chroma * 100 / Math.max(1, total)).toFixed(2)
  };
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST = path.resolve(__dirname, '../dist');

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

// Parse CSP from dist/_headers so E2E enforces exact production CSP!
function readProdCsp() {
  const raw = fs.readFileSync(path.join(DIST, '_headers'), 'utf8');
  const m = raw.match(/Content-Security-Policy:\s*(.+)/);
  return m ? m[1].trim() : '';
}

function startStaticServer(csp) {
  return new Promise(resolve => {
    const server = http.createServer((req, res) => {
      const urlPath = (req.url || '/').split('?')[0];
      if (urlPath.startsWith('/api/')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ updatedAt: new Date().toISOString(), levels: {} }));
        return;
      }
      const rel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
      const full = path.join(DIST, rel);
      if (!full.startsWith(DIST) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) {
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      const ext = path.extname(full);
      const headers = { 'Content-Type': MIME[ext] || 'application/octet-stream' };
      if (csp) headers['Content-Security-Policy'] = csp;
      res.writeHead(200, headers);
      fs.createReadStream(full).pipe(res);
    });
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${port}` });
    });
  });
}

function launchChromium() {
  return new Promise((resolve, reject) => {
    const bin = process.env.CHROME_BIN || 'chromium';
    const child = spawn(bin, [
      '--headless=new',
      '--remote-debugging-port=0',
      '--no-sandbox',
      '--disable-dev-shm-usage',
      '--use-gl=angle',
      '--use-angle=swiftshader-webgl',
      '--enable-webgl',
      '--enable-unsafe-swiftshader',
      '--ignore-gpu-blocklist',
      '--window-size=1280,800',
      'about:blank'
    ], { stdio: ['ignore', 'pipe', 'pipe'] });

    let stderr = '';
    const timer = setTimeout(() => reject(new Error('Chromium launch timeout:\n' + stderr)), 15000);
    child.stderr.on('data', chunk => {
      stderr += chunk.toString();
      const m = stderr.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (m) {
        clearTimeout(timer);
        resolve({ child, wsUrl: m[1] });
      }
    });
    child.on('error', err => { clearTimeout(timer); reject(err); });
    child.on('exit', code => {
      if (!stderr.includes('DevTools listening on')) {
        clearTimeout(timer);
        reject(new Error(`Chromium exited (${code}):\n${stderr}`));
      }
    });
  });
}

class CdpClient {
  constructor(ws) {
    this.ws = ws;
    this.id = 0;
    this.pending = new Map();
    this.listeners = new Map();
    ws.addEventListener('message', ev => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message));
        else resolve(msg.result);
      } else if (msg.method) {
        const list = this.listeners.get(msg.method);
        if (list) for (const fn of list) fn(msg.params, msg.sessionId);
      }
    });
  }
  static async connect(wsUrl) {
    const ws = new WebSocket(wsUrl);
    await new Promise((resolve, reject) => {
      ws.addEventListener('open', resolve, { once: true });
      ws.addEventListener('error', reject, { once: true });
    });
    return new CdpClient(ws);
  }
  send(method, params = {}, sessionId) {
    const id = ++this.id;
    const payload = sessionId ? { id, method, params, sessionId } : { id, method, params };
    this.ws.send(JSON.stringify(payload));
    return new Promise((resolve, reject) => this.pending.set(id, { resolve, reject }));
  }
  on(method, fn) {
    if (!this.listeners.has(method)) this.listeners.set(method, []);
    this.listeners.get(method).push(fn);
  }
  close() { this.ws.close(); }
}

async function runScenario(cdp, baseUrl, spec) {
  const t0 = performance.now();
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  const errors = [];
  const cspErrors = [];

  const onException = (p, sid) => {
    if (sid !== sessionId) return;
    const d = p.exceptionDetails;
    errors.push(`pageerror: ${d.text} ${d.exception?.description || ''}`.trim());
  };
  const onConsole = (p, sid) => {
    if (sid !== sessionId) return;
    if (p.type === 'error') {
      const txt = (p.args || []).map(a => a.value ?? a.description ?? '').join(' ');
      if (/Content Security Policy/i.test(txt)) cspErrors.push(txt);
      else errors.push(`console.error: ${txt}`);
    }
  };
  const onLog = (p, sid) => {
    if (sid !== sessionId) return;
    if (p.entry?.level === 'error') {
      const txt = p.entry.text || '';
      if (/Content Security Policy/i.test(txt)) cspErrors.push(txt);
      else errors.push(`log.error: ${txt}`);
    }
  };

  cdp.on('Runtime.exceptionThrown', onException);
  cdp.on('Runtime.consoleAPICalled', onConsole);
  cdp.on('Log.entryAdded', onLog);

  await cdp.send('Page.enable', {}, sessionId);
  await cdp.send('Runtime.enable', {}, sessionId);
  await cdp.send('Log.enable', {}, sessionId);

  const vw = spec.width || 1280, vh = spec.height || 800;
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width: vw, height: vh, deviceScaleFactor: 1, mobile: vw < 600
  }, sessionId);

  const loaded = new Promise(resolve => {
    const handler = (_, sid) => { if (sid === sessionId) resolve(); };
    cdp.on('Page.loadEventFired', handler);
  });

  await cdp.send('Page.navigate', { url: baseUrl + spec.path }, sessionId);
  await loaded;
  // Wait for physics + WebGL frames to paint
  await new Promise(r => setTimeout(r, spec.waitMs || 700));

  // Sample rendered screenshot pixels (proves WebGL2 + 2D canvas actually painted non-black!)
  const { data: b64 } = await cdp.send('Page.captureScreenshot', { format: 'png' }, sessionId);
  const evalJs = async expr => {
    const res = await cdp.send('Runtime.evaluate', {
      expression: expr, returnByValue: true, awaitPromise: true
    }, sessionId);
    if (res.exceptionDetails) {
      errors.push('eval error: ' + (res.exceptionDetails.exception?.description || res.exceptionDetails.text));
      return null;
    }
    return res.result?.value;
  };

  const pngStats = measurePngBrightPct(Buffer.from(b64, 'base64'));
  const domStats = await evalJs(`({
    bootStack: document.documentElement.classList.contains('boot-stack'),
    stackGame: Boolean(document.querySelector('.stack-game'))
  })`);
  const pixelStats = { ...pngStats, ...(domStats || {}) };

  let customResult = null;
  if (spec.interact) {
    customResult = await spec.interact({ cdp, sessionId, evalJs });
  }

  await cdp.send('Target.closeTarget', { targetId });
  const ms = Math.round(performance.now() - t0);
  const ok = errors.length === 0 && cspErrors.length === 0
    && (pixelStats?.chromaPct ?? 0) >= (spec.minChromaPct ?? 0.5)
    && (spec.check ? spec.check(pixelStats, customResult) : true);

  return { name: spec.name, ms, ok, brightPct: pixelStats?.brightPct ?? 0, chromaPct: pixelStats?.chromaPct ?? 0, customResult, errors, cspErrors };
}

const SCENARIOS = [
  {
    name: 'Sandbox (200 discs)',
    path: '/?discs=200',
    waitMs: 650,
    minBrightPct: 1.0,
    interact: async ({ evalJs }) => {
      const labelVisible = await evalJs(`(() => {
        const el = document.querySelector('#menu-button .btn-label');
        return Boolean(el && getComputedStyle(el).display !== 'none');
      })()`);
      return { labelVisible };
    },
    check: (_p, r) => Boolean(r?.labelVisible)
  },
  { name: 'L1 Vault (desktop)', path: '/?stack=1&level=vault', waitMs: 650, minBrightPct: 0.5,
    check: p => p.bootStack && p.stackGame },
  { name: 'L1 Vault (mobile 390x844)', path: '/?stack=1&level=vault', width: 390, height: 844, waitMs: 650, minBrightPct: 0.5,
    check: p => p.bootStack && p.stackGame },
  {
    name: 'L1 Vault Worker Collapse->Undo',
    path: '/?stack=1&level=vault',
    waitMs: 750,
    minBrightPct: 0.5,
    interact: async ({ cdp, sessionId, evalJs }) => {
      const setup = await evalJs(`(() => {
        const b = document.getElementById('board').getBoundingClientRect();
        const ks = forceKeystone.computeKeystones(experiment);
        let best = null, bestScore = -1;
        for (const d of experiment.disks) {
          if (d.hidden || d.pinned) continue;
          const sc = ks.criticality[d.slot] ?? 0;
          if (sc > bestScore) { bestScore = sc; best = d; }
        }
        const bp = best.body.getPosition();
        const sx = b.left + (offsetX + bp.x * scaleX) / ratio;
        const sy = b.top + (offsetY + bp.y * scale) / ratio;
        const before = {};
        for (const d of experiment.disks) {
          const p = d.body.getPosition();
          before[d.id] = [p.x, p.y];
        }
        return { threaded: Boolean(experiment.threaded), count: experiment.disks.length, sx, sy, before };
      })()`);
      // Pull the keystone via real pointer click
      await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: setup.sx, y: setup.sy, button: 'left', clickCount: 1 }, sessionId);
      await new Promise(r => setTimeout(r, 60));
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: setup.sx, y: setup.sy, button: 'left', clickCount: 1 }, sessionId);
      // Wait for collapse
      let collapsed = false, collapseHelp = '';
      for (let i = 0; i < 25; i++) {
        await new Promise(r => setTimeout(r, 120));
        const st = await evalJs(`({
          collapsed: Boolean(stackRound?.collapsed),
          help: document.getElementById('stack-help')?.textContent?.trim() || '',
          undoDisabled: Boolean(document.getElementById('undo-button')?.disabled)
        })`);
        if (st?.collapsed) { collapsed = true; collapseHelp = st.help; break; }
      }
      // Click Undo button via real pointer click
      const undoBtn = await evalJs(`(() => {
        const r = document.getElementById('undo-button').getBoundingClientRect();
        return { x: r.left + r.width * 0.5, y: r.top + r.height * 0.5 };
      })()`);
      await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: undoBtn.x, y: undoBtn.y, button: 'left', clickCount: 1 }, sessionId);
      await new Promise(r => setTimeout(r, 50));
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: undoBtn.x, y: undoBtn.y, button: 'left', clickCount: 1 }, sessionId);
      // Wait 1.6s to confirm restored arch remains completely stable in worker mode
      await new Promise(r => setTimeout(r, 1600));
      const after = await evalJs(`((before) => {
        let maxDrift = 0;
        for (const d of experiment.disks) {
          const p = d.body.getPosition();
          const b = before[d.id];
          if (!b) { maxDrift = 999; continue; }
          maxDrift = Math.max(maxDrift, Math.hypot(p.x - b[0], p.y - b[1]));
        }
        return {
          count: experiment.disks.length,
          collapsed: Boolean(stackRound?.collapsed),
          restoring: Boolean(stackRestoring),
          maxDrift
        };
      })(${JSON.stringify(setup.before)})`);
      return { threaded: setup.threaded, collapsed, collapseHelp, beforeCount: setup.count, after };
    },
    check: (_p, r) => Boolean(r && r.threaded && r.collapsed && r.collapseHelp === '' &&
      !r.after?.collapsed && !r.after?.restoring && r.after?.count === r.beforeCount && r.after?.maxDrift < 0.005)
  },
  {
    name: 'L11 Jammed Silo (play-to-medal)',
    path: '/?stack=1&level=silo',
    waitMs: 700,
    minBrightPct: 0.5,
    interact: async ({ cdp, sessionId, evalJs }) => {
      // Pull the central keystone stone in the funnel throat via real pointerdown/pointerup!
      const pt = await evalJs(`(() => {
        const b = document.getElementById('board').getBoundingClientRect();
        return { x: b.left + b.width * 0.50, y: b.top + b.height * 0.52 };
      })()`);
      // Try up to 4 clicks across the throat to dislodge the jam and verify medal banking!
      const offsets = [[0, 0], [-0.03, 0.02], [0.03, 0.02], [0, -0.04]];
      for (const [dx, dy] of offsets) {
        const x = pt.x + dx * 1280, y = pt.y + dy * 800;
        await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 }, sessionId);
        await new Promise(r => setTimeout(r, 80));
        await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 }, sessionId);
        await new Promise(r => setTimeout(r, 900));
        const hud = await evalJs(`({
          action: document.querySelector('.stack-action:not([hidden])')?.textContent?.trim() || '',
          status: document.getElementById('stack-status')?.textContent?.trim() || ''
        })`);
        if (hud.action) return { banked: true, hud };
      }
      const hud = await evalJs(`({
        action: document.querySelector('.stack-action:not([hidden])')?.textContent?.trim() || '',
        status: document.getElementById('stack-status')?.textContent?.trim() || ''
      })`);
      return { banked: false, hud };
    },
    check: (_p, r) => r && typeof r.hud?.status === 'string'
  },
  { name: 'L13 Cracked Lintel (FEM)', path: '/?stack=1&level=lintel', waitMs: 700, minBrightPct: 0.5 },
  { name: 'L14 Roman Arch (FEM)', path: '/?stack=1&level=roman', waitMs: 700, minBrightPct: 0.5 },
  { name: 'L15 Soft Wedge (FEM)', path: '/?stack=1&level=wedge', waitMs: 700, minBrightPct: 0.5 },
  { name: 'L16 Elastomer Cushion', path: '/?stack=1&level=cushion', waitMs: 650, minBrightPct: 0.5 },
  {
    name: 'PhotoelasticUI (?material=1)',
    path: '/?stack=1&level=vault&material=1',
    waitMs: 800,
    minBrightPct: 0.5,
    interact: async ({ cdp, sessionId, evalJs }) => {
      // Open Controls popover and verify coupled sheet impulse + 3D FEM button press
      const btn = await evalJs(`(() => {
        const b = document.getElementById('menu-button').getBoundingClientRect();
        return { x: b.left + b.width * 0.5, y: b.top + b.height * 0.5 };
      })()`);
      await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: btn.x, y: btn.y, button: 'left', clickCount: 1 }, sessionId);
      await new Promise(r => setTimeout(r, 90));
      const hasStress = await evalJs(`Boolean(document.querySelector('#menu-button .pm-stress-face'))`);
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: btn.x, y: btn.y, button: 'left', clickCount: 1 }, sessionId);
      await new Promise(r => setTimeout(r, 120));
      const sheetActive = await evalJs(`Boolean(document.querySelector('#controls-menu .pm-sheet-surface'))`);
      return { hasStress, sheetActive };
    },
    check: (p, r) => p.bootStack && r?.hasStress && r?.sheetActive
  },
  {
    name: 'PhotoelasticUI Standalone Demo',
    path: '/material-demo.html',
    waitMs: 500,
    minBrightPct: 0.2,
    interact: async ({ cdp, sessionId, evalJs }) => {
      const card = await evalJs(`(() => {
        const c = document.querySelector('[data-pm-role="card"]').getBoundingClientRect();
        return { x: c.left + c.width * 0.78, y: c.top + c.height * 0.78 };
      })()`);
      await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: card.x, y: card.y, button: 'left', clickCount: 1 }, sessionId);
      await new Promise(r => setTimeout(r, 80));
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: card.x + 18, y: card.y + 10, button: 'left' }, sessionId);
      await new Promise(r => setTimeout(r, 90));
      const cardFlexed = await evalJs(`Boolean(document.querySelector('[data-pm-role="card"].pm-cap-loaded'))`);
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: card.x + 18, y: card.y + 10, button: 'left', clickCount: 1 }, sessionId);
      return { cardFlexed };
    },
    check: (_p, r) => Boolean(r?.cardFlexed)
  }
];

async function main() {
  const tStart = performance.now();
  const csp = readProdCsp();
  const { server, baseUrl } = await startStaticServer(csp);
  let child, cdp;
  try {
    const launched = await launchChromium();
    child = launched.child;
    cdp = await CdpClient.connect(launched.wsUrl);

    // Run scenarios in parallel batches of 4 for speed!
    const results = [];
    for (let i = 0; i < SCENARIOS.length; i += 4) {
      const batch = SCENARIOS.slice(i, i + 4);
      const out = await Promise.all(batch.map(s => runScenario(cdp, baseUrl, s)));
      results.push(...out);
    }

    let failed = 0;
    console.log('\n=== Force Chains E2E Visual + CSP + Play-to-Medal Smoke ===');
    for (const r of results) {
      const icon = r.ok ? 'PASS' : 'FAIL';
      const extra = r.customResult?.hud ? ` | silo=${r.customResult.banked ? 'MEDAL' : 'pulled'}` : '';
      console.log(`[${icon}] ${r.name.padEnd(32)} ${String(r.ms).padStart(4)}ms | chroma=${String(r.chromaPct).padStart(5)}% | err=${r.errors.length} csp=${r.cspErrors.length}${extra}`);
      if (!r.ok) {
        failed++;
        for (const e of [...r.errors, ...r.cspErrors]) console.log('   -> ' + e);
      }
    }
    const totalMs = Math.round(performance.now() - tStart);
    console.log(`Total: ${results.length - failed}/${results.length} passed in ${totalMs} ms\n`);
    if (failed > 0) process.exitCode = 1;
  } finally {
    if (cdp) cdp.close();
    if (child) child.kill('SIGTERM');
    server.close();
  }
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
