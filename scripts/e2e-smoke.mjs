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
    stackGame: Boolean(document.querySelector('.stack-game')),
    photoelasticResources: performance.getEntriesByType('resource').filter(e => /ui-material|ui-sheet|photoelastic-solid/.test(e.name)).length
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
    check: (p, r) => Boolean(r?.labelVisible && p.photoelasticResources === 0)
  },
  {
    name: 'Sandbox log disc slider',
    path: '/?discs=200',
    waitMs: 650,
    minBrightPct: 1.0,
    interact: async ({ evalJs }) => {
      // The slider is log-mapped: half travel should not mean half the discs.
      const before = await evalJs(`({ discs: experiment.disks.length, pos: Number(document.getElementById('disc-scale').value) })`);
      await evalJs(`(() => {
        const el = document.getElementById('disc-scale');
        el.value = '1000';
        el.dispatchEvent(new Event('input', { bubbles: true }));
        return true;
      })()`);
      // The tray rebuild runs in the physics worker: poll instead of guessing.
      let after = null;
      for (let i = 0; i < 25; i++) {
        await new Promise(r => setTimeout(r, 200));
        after = await evalJs(`({
          discs: targetDiscs,
          live: experiment.disks.length,
          label: document.getElementById('disc-scale-value')?.value || '',
          aria: document.getElementById('disc-scale')?.getAttribute('aria-valuetext') || '',
          url: location.search
        })`);
        if (after?.discs === 3000 && after.live > before.discs) break;
      }
      return { before, after };
    },
    check: (p, r) => Boolean(
      r?.before?.discs > 0 &&
      r.after?.discs === 3000 &&
      r.after?.live > r.before.discs &&
      /3,000/.test(r.after?.label || '') &&
      /3,000 discs/.test(r.after?.aria || '') &&
      /discs=3000/.test(r.after?.url || '') &&
      p.photoelasticResources === 0)
  },
  {
    name: 'Tap cue on pull levels only',
    path: '/?stack=1&level=hollow',
    waitMs: 700,
    minBrightPct: 0.5,
    interact: async ({ evalJs }) => {
      const pull = await evalJs(`({ cue: document.querySelector('.experiment')?.dataset.cue ?? null, type: currentPuzzle?.goal?.type })`);
      // Same page, a build level: the cue must not appear.
      await evalJs(`selectPuzzle('vault')`);
      await new Promise(r => setTimeout(r, 900));
      const build = await evalJs(`({ cue: document.querySelector('.experiment')?.dataset.cue ?? null, type: currentPuzzle?.goal?.type })`);
      return { pull, build };
    },
    check: (_p, r) => Boolean(r?.pull?.type === 'excavate' && r.pull.cue === 'pull' &&
      r?.build?.type === 'height' && !r.build.cue)
  },
  {
    name: 'L1 Vault (desktop)',
    path: '/?stack=1&level=vault',
    waitMs: 650,
    minBrightPct: 0.5,
    interact: async ({ cdp, sessionId, evalJs }) => {
      const ui = await evalJs(`(() => {
        const noDead = !document.getElementById('stack-stats') && !document.getElementById('stack-mode');
        const helpEmpty = (document.getElementById('stack-help')?.textContent?.trim() || '') === '';
        const menuLbl = document.querySelector('#menu-button .btn-label')?.textContent?.trim() || '';
        const quickLbl = document.querySelector('#quick-mode .btn-label')?.textContent?.trim() || '';
        const btns = ['#menu-button', '#levels-button', '#quick-mode', '#undo-button']
          .map(sel => {
            const el = document.querySelector(sel);
            const r = el?.getBoundingClientRect();
            return el && r ? { sel, w: r.width, h: r.height, left: r.left, right: r.right, top: r.top, bottom: r.bottom } : null;
          }).filter(Boolean);
        const topBar = btns.filter(b => ['#menu-button', '#levels-button', '#quick-mode'].includes(b.sel)).sort((a, b) => a.left - b.left);
        let overlap = false;
        for (let i = 1; i < topBar.length; i++) {
          if (topBar[i - 1].right > topBar[i].left + 1) overlap = true;
        }
        const allMinSize = btns.every(b => b.w >= 40 && b.h >= 38);
        const noHOverflow = document.documentElement.scrollWidth <= window.innerWidth;
        return { noDead, helpEmpty, menuLbl, quickLbl, overlap, allMinSize, noHOverflow };
      })()`);
      // Open & close Levels popover
      const lvlPt = await evalJs(`(() => { const r = document.getElementById('levels-button').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
      await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: lvlPt.x, y: lvlPt.y, button: 'left', clickCount: 1 }, sessionId);
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: lvlPt.x, y: lvlPt.y, button: 'left', clickCount: 1 }, sessionId);
      await new Promise(r => setTimeout(r, 120));
      const lvlPop = await evalJs(`(() => {
        const menu = document.getElementById('levels-menu');
        const r = menu.getBoundingClientRect();
        const nodes = document.querySelectorAll('#levels-menu .level-node:not(.daily-node)').length;
        const daily = document.querySelectorAll('#levels-menu .daily-node').length;
        const cr = document.getElementById('levels-close').getBoundingClientRect();
        return { open: menu.matches(':popover-open'), inView: r.right <= window.innerWidth && r.bottom <= window.innerHeight, nodes, daily, cx: cr.left + cr.width / 2, cy: cr.top + cr.height / 2 };
      })()`);
      await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: lvlPop.cx, y: lvlPop.cy, button: 'left', clickCount: 1 }, sessionId);
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: lvlPop.cx, y: lvlPop.cy, button: 'left', clickCount: 1 }, sessionId);
      await new Promise(r => setTimeout(r, 80));
      // Open Optics controls popover and exercise Lens + Keystones + Polariscope
      const menuPt = await evalJs(`(() => { const r = document.getElementById('menu-button').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
      await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: menuPt.x, y: menuPt.y, button: 'left', clickCount: 1 }, sessionId);
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: menuPt.x, y: menuPt.y, button: 'left', clickCount: 1 }, sessionId);
      await new Promise(r => setTimeout(r, 120));
      const menuTest = await evalJs(`(() => {
        const disc = document.getElementById('disc-scale');
        const press = document.getElementById('pressure');
        const sound = document.getElementById('sound');
        const before = sound.getAttribute('aria-pressed');
        sound.click();
        const toggled = sound.getAttribute('aria-pressed') !== before;
        sound.click();
        const gone = ['lens', 'paths', 'keystones', 'friction', 'optics-plane', 'optics-circular',
          'grain-mixed', 'grain-uniform', 'pusher-side', 'pusher-top', 'tempo', 'floor', 'drop',
          'stack-filter-angle', 'telemetry-toggle'].filter(id => document.getElementById(id));
        document.getElementById('controls-menu').hidePopover?.();
        return { disc: Boolean(disc), discAria: disc?.getAttribute('aria-valuetext') || '', press: Boolean(press), toggled, gone };
      })()`);
      return { ui, lvlPop, menuTest };
    },
    check: (p, r) => Boolean(p.bootStack && p.stackGame && p.photoelasticResources === 0 &&
      r?.ui?.noDead && r.ui.helpEmpty && r.ui.menuLbl === 'Options' && r.ui.quickLbl === 'Sandbox' &&
      !r.ui.overlap && r.ui.allMinSize && r.ui.noHOverflow &&
      r?.lvlPop?.open && r.lvlPop.inView && r.lvlPop.nodes === 8 && r.lvlPop.daily === 0 &&
      r?.menuTest?.disc && /\d+ discs/.test(r.menuTest.discAria || '') && r.menuTest.press && r.menuTest.toggled && r.menuTest.gone.length === 0)
  },
  {
    name: 'L1 Vault (mobile 390x844)',
    path: '/?stack=1&level=vault',
    width: 390,
    height: 844,
    waitMs: 650,
    minBrightPct: 0.5,
    interact: async ({ evalJs }) => evalJs(`(() => {
      const topBar = ['#menu-button', '#levels-button', '#quick-mode']
        .map(sel => {
          const el = document.querySelector(sel);
          const r = el?.getBoundingClientRect();
          return el && r ? { sel, w: r.width, h: r.height, left: r.left, right: r.right } : null;
        }).filter(Boolean).sort((a, b) => a.left - b.left);
      let overlap = false;
      for (let i = 1; i < topBar.length; i++) {
        if (topBar[i - 1].right > topBar[i].left + 1) overlap = true;
      }
      const menuLblVisible = getComputedStyle(document.querySelector('#menu-button .btn-label')).display !== 'none';
      const quickLblVisible = getComputedStyle(document.querySelector('#quick-mode .btn-label')).display !== 'none';
      const noHOverflow = document.documentElement.scrollWidth <= window.innerWidth;
      const lvlBtn = document.getElementById('levels-button');
      const lvlTitle = lvlBtn.querySelector('.lvl-title');
      const lvlRect = lvlBtn.getBoundingClientRect();
      const menuRect = document.getElementById('menu-button').getBoundingClientRect();
      const lvlNotClipped = lvlTitle ? lvlTitle.scrollWidth <= lvlTitle.clientWidth + 1 : true;
      const lvlAvailW = menuRect.left - lvlRect.left;
      return { overlap, menuLblVisible, quickLblVisible, noHOverflow, lvlW: lvlRect.width, lvlAvailW, lvlNotClipped, allMinH: topBar.every(b => b.h >= 40 && b.w >= 40) };
    })()`),
    check: (p, r) => Boolean(p.bootStack && p.stackGame && r && !r.overlap && r.menuLblVisible && r.quickLblVisible && r.noHOverflow && r.allMinH && r.lvlNotClipped && r.lvlAvailW >= 230)
  },
  {
    name: 'L1 Vault Worker Collapse->Retry',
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
        return { threaded: Boolean(experiment.threaded), count: experiment.disks.length, sx, sy };
      })()`);
      // Pull the keystone via real pointer click
      await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: setup.sx, y: setup.sy, button: 'left', clickCount: 1 }, sessionId);
      await new Promise(r => setTimeout(r, 60));
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: setup.sx, y: setup.sy, button: 'left', clickCount: 1 }, sessionId);
      // Wait for collapse
      let collapsed = false;
      for (let i = 0; i < 25; i++) {
        await new Promise(r => setTimeout(r, 120));
        const st = await evalJs(`({ collapsed: Boolean(stackRound?.collapsed) })`);
        if (st?.collapsed) { collapsed = true; break; }
      }
      // U2: a collapse must offer exactly one primary (the plaque's Retry). The dock Undo
      // is disabled there — restoring the snapshot leaves the fallen discs culled, so the
      // round re-collapses and the button was a dead end. Retry is the way out.
      const aria = await evalJs(`(() => {
        const act = document.getElementById('stack-action');
        const undo = document.getElementById('undo-button');
        const retry = act ? [...act.querySelectorAll('button')].find(b => (b.textContent || '').trim() === 'Retry') : null;
        const r = retry ? retry.getBoundingClientRect() : null;
        return {
          plaqueUp: Boolean(act && !act.hidden && r),
          undoDisabled: Boolean(undo?.disabled),
          primaries: act ? [...act.querySelectorAll('button.action-win')].filter(b => b.offsetWidth > 0).length + (undo && !undo.disabled && /217, 172, 87/.test(getComputedStyle(undo).boxShadow || '') ? 1 : 0) : 0,
          retryAt: r ? { x: r.x + r.width / 2, y: r.y + r.height / 2 } : null
        };
      })()`);
      const clickAt = async pt => {
        await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: pt.x, y: pt.y, button: 'left', clickCount: 1 }, sessionId);
        await new Promise(r => setTimeout(r, 60));
        await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: pt.x, y: pt.y, button: 'left', clickCount: 1 }, sessionId);
      };
      let retryClicked = false;
      if (aria?.retryAt) { await clickAt(aria.retryAt); retryClicked = true; }
      // The rebuilt pile has to stay whole: a recover that decays is the old bug.
      let after = null;
      for (let i = 0; i < 15; i++) {
        await new Promise(r => setTimeout(r, 120));
        after = await evalJs(`({
          count: experiment.disks.filter(d => !d.hidden && !d.pinned).length,
          collapsed: Boolean(stackRound?.collapsed),
          plaqueUp: Boolean(document.getElementById('stack-action') && !document.getElementById('stack-action').hidden),
          undoDisabled: Boolean(document.getElementById('undo-button')?.disabled)
        })`);
      }
      return { threaded: setup.threaded, collapsed, beforeCount: setup.count, undoDisabled: aria?.undoDisabled, primaries: aria?.primaries, retryClicked, after };
    },
    check: (_p, r) => Boolean(r && r.threaded && r.collapsed && r.retryClicked &&
      r.undoDisabled === true && r.primaries === 1 &&
      r.after && !r.after.collapsed && !r.after.plaqueUp && r.after.count === r.beforeCount)
  },
  {
    name: 'L11 Jammed Silo (play-to-medal)',
    path: '/?stack=1&level=silo',
    waitMs: 700,
    minBrightPct: 0.5,
    interact: async ({ cdp, sessionId, evalJs }) => {
      let target = null;
      for (let i = 0; i < 30; i++) {
        target = await evalJs(`(() => {
          if (!experiment?.disks?.length || typeof scale !== 'number' || scale <= 0) return null;
          const b = document.getElementById('board').getBoundingClientRect();
          const d = experiment.disks.find(x => x.id === 23 && !x.hidden);
          if (!d) return null;
          const p = d.body.getPosition();
          return {
            x: b.left + (offsetX + p.x * scaleX) / ratio,
            y: b.top + (offsetY + p.y * scale) / ratio
          };
        })()`);
        if (target) break;
        await new Promise(r => setTimeout(r, 100));
      }
      if (!target) return { banked: false, medal: 0, hud: { action: '' } };
      await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: target.x, y: target.y, button: 'left', clickCount: 1 }, sessionId);
      await new Promise(r => setTimeout(r, 60));
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: target.x, y: target.y, button: 'left', clickCount: 1 }, sessionId);
      for (let i = 0; i < 40; i++) {
        await new Promise(r => setTimeout(r, 150));
        const st = await evalJs(`({
          medal: stackRound?.medal || 0,
          action: document.querySelector('#stack-action:not([hidden])')?.textContent?.trim() || ''
        })`);
        if (st && st.medal >= 1 && st.action) {
          return { banked: true, medal: st.medal, hud: { action: st.action } };
        }
      }
      const st = await evalJs(`({
        medal: stackRound?.medal || 0,
        action: document.querySelector('#stack-action:not([hidden])')?.textContent?.trim() || ''
      })`);
      return { banked: false, medal: st?.medal || 0, hud: { action: st?.action || '' } };
    },
    check: (_p, r) => Boolean(r && r.banked && r.medal >= 1 && /Gold|Silver|Bronze/i.test(r.hud?.action || ''))
  },
  {
    name: 'L13 Cracked Lintel (FEM + Speed/KB)',
    path: '/?stack=1&level=lintel',
    waitMs: 700,
    minBrightPct: 0.5,
    interact: async ({ cdp, sessionId, evalJs }) => {
      for (let i = 0; i < 30; i++) {
        const ready = await evalJs(`Boolean(typeof puzzleSession !== 'undefined' && puzzleSession?.engine === 'continuum')`);
        if (ready) break;
        await new Promise(r => setTimeout(r, 100));
      }
      const ui = await evalJs(`(() => {
        const el = id => document.getElementById(id);
        const shown = id => { const n = el(id); if (!n) return false; const r = n.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
        const goal = el('level-goal');
        document.getElementById('board').focus();
        return {
          goalShown: Boolean(goal && !goal.hidden && (goal.textContent || '').trim().length > 20),
          goalText: (goal?.textContent || '').trim(),
          soundExists: Boolean(el('sound')),
          discHiddenOnStack: (() => {
            const n = el('disc-scale');
            const wrap = n && n.closest('.stack-hide');
            return Boolean(wrap && getComputedStyle(wrap).display === 'none');
          })(),
          removed: ['lens', 'keystones', 'stack-filter-angle', 'tempo', 'paths', 'friction'].filter(id => el(id)),
          initScore: puzzleSession.score
        };
      })()`);
      const sendKey = async key => {
        await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key, code: key }, sessionId);
        await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code: key }, sessionId);
        await new Promise(r => setTimeout(r, 40));
      };
      await sendKey('ArrowRight');
      await sendKey('Enter');
      await sendKey('ArrowLeft');
      await sendKey('Enter');
      const afterKb = await evalJs(`({ score: puzzleSession.score, moveCount: puzzleSession.moveCount, undoDisabled: document.getElementById('undo-button').disabled })`);
      await sendKey('z');
      const afterUndo = await evalJs(`({ score: puzzleSession.score, moveCount: puzzleSession.moveCount })`);
      return { ui, afterKb, afterUndo };
    },
    check: (_p, r) => Boolean(r?.ui?.goalShown && /bronze/i.test(r.ui.goalText) && r.ui.soundExists && r.ui.discHiddenOnStack &&
      r.ui.removed.length === 0 &&
      r.afterKb?.moveCount >= 1 && r.afterKb.score > r.ui.initScore && !r.afterKb.undoDisabled &&
      r.afterUndo?.moveCount === 0 && r.afterUndo.score === r.ui.initScore)
  },
  {
    name: 'L14 Roman Arch (FEM)',
    path: '/?stack=1&level=roman',
    waitMs: 700,
    minBrightPct: 0.5,
    interact: async ({ cdp, sessionId, evalJs }) => {
      let scafPts = null;
      for (let i = 0; i < 30; i++) {
        scafPts = await evalJs(`(() => {
          if (typeof puzzleSession === 'undefined' || !puzzleSession || puzzleSession.engine !== 'continuum' || typeof scale !== 'number' || scale <= 0) return null;
          const b = document.getElementById('board');
          const br = b.getBoundingClientRect();
          const scafs = puzzleSession.world.bodies.filter(body => body.tag?.startsWith('scaf') && !body.removed);
          if (scafs.length !== 4) return null;
          return {
            sameSize: opticalLayer.width === b.width && opticalLayer.height === b.height,
            pts: scafs.map(body => {
              const c = puzzleSession.world.bodyCenter(body);
              return {
                x: br.left + (offsetX + c.x * scaleX) / ratio,
                y: br.top + (offsetY + c.y * scale) / ratio
              };
            })
          };
        })()`);
        if (scafPts) break;
        await new Promise(r => setTimeout(r, 100));
      }
      if (!scafPts) return { scafCount: 0 };
      for (const pt of scafPts.pts) {
        await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: pt.x, y: pt.y, button: 'left', clickCount: 1 }, sessionId);
        await new Promise(r => setTimeout(r, 40));
        await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: pt.x, y: pt.y, button: 'left', clickCount: 1 }, sessionId);
        await new Promise(r => setTimeout(r, 60));
      }
      let won = null;
      for (let i = 0; i < 40; i++) {
        await new Promise(r => setTimeout(r, 150));
        const st = await evalJs(`({
          medal: stackRound?.medal || 0,
          removed: stackRound?.removed || 0,
          fractured: Boolean(puzzleSession?.fractured),
          helpText: document.getElementById('stack-help')?.textContent?.trim() || '',
          actionText: document.querySelector('#stack-action:not([hidden])')?.textContent?.trim() || ''
        })`);
        if (st && st.medal >= 1 && !st.fractured && st.actionText) {
          won = st;
          break;
        }
      }
      if (!won) return { scafCount: scafPts.pts.length, sameSize: scafPts.sameSize, medal: 0 };

      const dragWorldPt = async (fromW, toW) => {
        const pts = await evalJs(`((fx, fy, tx, ty) => {
          const br = document.getElementById('board').getBoundingClientRect();
          return {
            fx: br.left + (offsetX + fx * scaleX) / ratio,
            fy: br.top + (offsetY + fy * scale) / ratio,
            tx: br.left + (offsetX + tx * scaleX) / ratio,
            ty: br.top + (offsetY + ty * scale) / ratio
          };
        })(${fromW.x}, ${fromW.y}, ${toW.x}, ${toW.y})`);
        await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: pts.fx, y: pts.fy, button: 'left', clickCount: 1 }, sessionId);
        await new Promise(r => setTimeout(r, 40));
        await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: pts.tx, y: pts.ty, button: 'left' }, sessionId);
        await new Promise(r => setTimeout(r, 40));
        await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: pts.tx, y: pts.ty, button: 'left', clickCount: 1 }, sessionId);
      };
      const clickUndo = async () => {
        const pt = await evalJs(`(() => {
          const r = document.getElementById('undo-button').getBoundingClientRect();
          return { x: r.left + r.width * 0.5, y: r.top + r.height * 0.5 };
        })()`);
        await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: pt.x, y: pt.y, button: 'left', clickCount: 1 }, sessionId);
        await new Promise(r => setTimeout(r, 40));
        await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: pt.x, y: pt.y, button: 'left', clickCount: 1 }, sessionId);
        await new Promise(r => setTimeout(r, 80));
      };
      const waitMedal = async (targetMedal) => {
        for (let i = 0; i < 40; i++) {
          await new Promise(r => setTimeout(r, 120));
          const st = await evalJs(`({
            medal: stackRound?.medal || 0,
            removed: stackRound?.removed || 0,
            continuumScore: stackRound?.continuumScore ?? null,
            fractured: Boolean(puzzleSession?.fractured)
          })`);
          if (st && st.medal >= targetMedal && !st.fractured) return st;
        }
        return null;
      };
      const readHud = () => evalJs(`({
        medal: stackRound?.medal || 0,
        removed: stackRound?.removed || 0,
        continuumScore: stackRound?.continuumScore ?? null,
        fractured: Boolean(puzzleSession?.fractured),
        collapsed: Boolean(stackRound?.collapsed),
        actionHidden: Boolean(document.getElementById('stack-action')?.hidden),
        actionText: document.querySelector('#stack-action:not([hidden])')?.textContent?.trim() || ''
      })`);

      // Achieve Silver (load0) and Gold (load1), then test Gold -> Undo -> Silver.
      // B4: the ghost seat is drawn at y 4.05, whose 0.64-deep footprint (3.73..4.37)
      // sits inside the arch extrados (crown top y 4.16). A load dropped exactly there is
      // placed *interpenetrating* the wedge, and the solver is a coin flip: lift it clear
      // (settles y 3.5-4.3, scores) or tunnel it through the crown (lands on the floor at
      // y 7.34 and takes the already-seated load with it - measured 2 of 4 runs). So the
      // drop point follows the load's own center (its spawn y 7.36 minus the same 3.31
      // offset) but stops above the extrados instead of inside it, and a placement that
      // still fails to score is retried once from wherever the body actually settled.
      const seatY = 3.55; // 0.29 above the crown extrados, body bottom clears it
      const readLoadCenter = tag => evalJs(`(() => {
        const b = puzzleSession.world.bodies.find(x => x.tag === '${tag}');
        return b ? puzzleSession.world.bodyCenter(b) : null;
      })()`);
      const seatLoad = async (tag, slotX, targetMedal) => {
        const trail = [];
        for (let attempt = 1; attempt <= 2; attempt++) {
          const c = await readLoadCenter(tag);
          if (!c) { trail.push({ attempt, error: 'body missing' }); break; }
          const to = { x: slotX, y: Math.min(c.y - 3.31, seatY) };
          await dragWorldPt(c, to);
          const st = await waitMedal(targetMedal);
          trail.push({ attempt, from: c, to, settled: await readLoadCenter(tag), medal: st?.medal ?? 0, score: st?.continuumScore ?? null });
          if (st) return { st, trail };
        }
        if (process.env.E2E_DEBUG) console.log(`   [L14] ${tag} not seated:`, JSON.stringify(trail));
        return { st: null, trail };
      };

      const silver = await seatLoad('load0', 5.77 - 0.9, 2);
      const silverSt = silver.st;
      if (!silverSt) return { ...won, scafCount: scafPts.pts.length, sameSize: scafPts.sameSize, pngWidth: 0, seatTrail: silver.trail };
      const gold = await seatLoad('load1', 5.77 + 0.9, 3);
      const goldSt = gold.st;
      if (!goldSt) return { ...won, scafCount: scafPts.pts.length, sameSize: scafPts.sameSize, pngWidth: 0, seatTrail: [...silver.trail, ...gold.trail] };

      await clickUndo();
      const goldToSilver = await readHud();

      // The plaque can be rebuilt by a late collapse check after Undo; wait for
      // the Share affordance instead of measuring one frame too early.
      for (let i = 0; i < 12; i++) {
        const state = await evalJs(`({
          has: Boolean([...document.querySelectorAll('#stack-action button')].find(b => b.textContent.trim() === 'Share')),
          collapsed: Boolean(stackRound && stackRound.collapsed)
        })`);
        if (state && state.has) break;
        // Undo can re-settle the pile into a collapse, which replaces the medal
        // plaque with the collapse one; step it back before measuring.
        if (state && state.collapsed) {
          await evalJs(`(() => {
            const u = document.getElementById('undo-button');
            if (u && !u.disabled) u.click();
            return true;
          })()`);
        }
        await new Promise(r => setTimeout(r, 150));
      }
      const sharePt = await evalJs(`(() => {
        window.__e2eCapturedPngBlob = null;
        window.__e2eShareMethod = '';
        const origCreateObj = URL.createObjectURL.bind(URL);
        URL.createObjectURL = (obj) => {
          if (obj instanceof Blob && obj.type === 'image/png') {
            window.__e2eCapturedPngBlob = obj;
            window.__e2eShareMethod = 'download';
          }
          return origCreateObj(obj);
        };
        const origClick = HTMLAnchorElement.prototype.click;
        HTMLAnchorElement.prototype.click = function () {
          if (this.download && this.download.startsWith('force-chains-')) return;
          return origClick.call(this);
        };
        if (navigator.clipboard && typeof navigator.clipboard.write === 'function') {
          const origWrite = navigator.clipboard.write.bind(navigator.clipboard);
          navigator.clipboard.write = async (items) => {
            try {
              const item = items && items[0];
              if (item && typeof item.getType === 'function') {
                const png = await item.getType('image/png');
                if (png) {
                  window.__e2eCapturedPngBlob = png;
                  window.__e2eShareMethod = 'clipboard';
                  return;
                }
              }
            } catch {}
            return origWrite(items);
          };
        }
        if (typeof navigator.share === 'function') {
          navigator.share = async (data) => {
            if (data?.files?.[0]) {
              window.__e2eCapturedPngBlob = data.files[0];
              window.__e2eShareMethod = 'share';
            }
          };
        }
        const btn = [...document.querySelectorAll('#stack-action button')].find(b => b.textContent.trim() === 'Share');
        if (!btn) return null;
        const r = btn.getBoundingClientRect();
        return { x: r.left + r.width * 0.5, y: r.top + r.height * 0.5 };
      })()`);
      if (!sharePt) {
        const dbgBtns = await evalJs(`[...document.querySelectorAll('#stack-action button')].map(b => b.textContent.trim())`);
        return { ...won, scafCount: scafPts.pts.length, sameSize: scafPts.sameSize, goldToSilver, pngWidth: 0, dbgBtns, dbgCollapsed: await evalJs(`Boolean(stackRound && stackRound.collapsed)`) };
      }

      await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: sharePt.x, y: sharePt.y, button: 'left', clickCount: 1 }, sessionId);
      await new Promise(r => setTimeout(r, 40));
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: sharePt.x, y: sharePt.y, button: 'left', clickCount: 1 }, sessionId);

      let shareRes = null;
      for (let i = 0; i < 35; i++) {
        await new Promise(r => setTimeout(r, 150));
        shareRes = await evalJs(`(async () => {
          const btn = [...document.querySelectorAll('#stack-action button')].find(b => /Share|Saved|Shared/.test(b.textContent));
          const txt = btn?.textContent?.trim() || '';
          const blob = window.__e2eCapturedPngBlob;
          if (!blob || !/^(Saved|Shared) ✓$/.test(txt)) return null;
          const bytes = new Uint8Array(await blob.arrayBuffer());
          let bin = '';
          for (let k = 0; k < bytes.length; k += 8192) {
            bin += String.fromCharCode(...bytes.subarray(k, k + 8192));
          }
          return { shareBtnText: txt, shareMethod: window.__e2eShareMethod, pngB64: btoa(bin) };
        })()`);
        if (shareRes) break;
      }
      if (!shareRes?.pngB64) {
        const dbg = await evalJs(`({ btns: [...document.querySelectorAll('#stack-action button')].map(b => b.textContent.trim()), blob: Boolean(window.__e2eCapturedPngBlob), method: window.__e2eShareMethod })`);
        return { ...won, scafCount: scafPts.pts.length, sameSize: scafPts.sameSize, goldToSilver, pngWidth: 0, dbg };
      }

      // Silver -> Undo -> Bronze, then arch_buckle collapse -> Undo
      await clickUndo();
      const silverToBronze = await readHud();
      const load0Deck = await evalJs(`(() => {
        const b = puzzleSession.world.bodies.find(x => x.tag === 'load0');
        return b ? puzzleSession.world.bodyCenter(b) : null;
      })()`);
      let collapseUndo = null;
      if (load0Deck) {
        await dragWorldPt(load0Deck, { x: 5.77, y: 4.6 });
        let buckled = false;
        for (let i = 0; i < 40; i++) {
          await new Promise(r => setTimeout(r, 100));
          const st = await evalJs(`Boolean(puzzleSession?.fractured)`);
          if (st) { buckled = true; break; }
        }
        if (buckled) {
          // U2, continuum side: here Undo really does rewind the fracture, so it keeps the
          // brass and Retry steps back to secondary — one primary either way. Wait for the
          // plaque first: `fractured` is set before the collapse handler paints the bar.
          for (let i = 0; i < 20; i++) {
            const up = await evalJs(`(() => { const a = document.getElementById('stack-action'); return Boolean(a && !a.hidden && a.offsetWidth > 0); })()`);
            if (up) break;
            await new Promise(r => setTimeout(r, 100));
          }
          const collapsePrimaries = await evalJs(`(() => {
            const act = document.getElementById('stack-action');
            const undo = document.getElementById('undo-button');
            const vis = el => Boolean(el && !el.hidden && getComputedStyle(el).display !== 'none' && el.getBoundingClientRect().width > 0);
            let n = 0;
            if (vis(act)) for (const b of act.querySelectorAll('button')) { if (vis(b) && b.classList.contains('action-win')) n++; }
            if (vis(undo) && !undo.disabled && /217, 172, 87/.test(getComputedStyle(undo).boxShadow || '')) n++;
            const retry = [...document.querySelectorAll('#stack-action button')].find(b => b.textContent.trim() === 'Retry');
            return { count: n, undoDisabled: Boolean(undo?.disabled), retryBrass: Boolean(retry && retry.classList.contains('action-win')) };
          })()`);
          if (process.env.E2E_DEBUG) console.log('   [L14] collapse primary:', JSON.stringify(collapsePrimaries));
          await clickUndo();
          collapseUndo = { ...(await readHud()), ...collapsePrimaries };
        }
      }

      const pngBuf = Buffer.from(shareRes.pngB64, 'base64');
      const isPng = pngBuf.length > 32 && pngBuf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
      const pngWidth = isPng ? pngBuf.readUInt32BE(16) : 0;
      const pngHeight = isPng ? pngBuf.readUInt32BE(20) : 0;
      const shareStats = isPng ? measurePngBrightPct(pngBuf) : { brightPct: 0, chromaPct: 0 };
      return {
        ...won,
        scafCount: scafPts.pts.length,
        sameSize: scafPts.sameSize,
        goldToSilver,
        silverToBronze,
        collapseUndo,
        shareBtnText: shareRes.shareBtnText,
        shareMethod: shareRes.shareMethod,
        pngWidth,
        pngHeight,
        shareBrightPct: shareStats.brightPct,
        shareChromaPct: shareStats.chromaPct
      };
    },
    check: (_p, r) => Boolean(r && r.sameSize && r.scafCount === 4 && r.medal >= 1 && r.removed >= 4 && !r.fractured &&
      r.helpText === '' &&
      r.goldToSilver?.removed === 5 && r.goldToSilver?.continuumScore === 5 && r.goldToSilver?.medal === 2 && !r.goldToSilver?.actionHidden &&
      /Silver/i.test(r.goldToSilver?.actionText || '') &&
      r.silverToBronze?.removed === 4 && r.silverToBronze?.medal === 1 && !r.silverToBronze?.actionHidden &&
      /Bronze/i.test(r.silverToBronze?.actionText || '') &&
      r.collapseUndo && !r.collapseUndo.fractured && !r.collapseUndo.collapsed && r.collapseUndo.medal === 1 &&
      r.collapseUndo.removed === 4 && !r.collapseUndo.actionHidden &&
      r.collapseUndo.count === 1 && r.collapseUndo.undoDisabled === false && r.collapseUndo.retryBrass === true &&
      r.pngWidth === 1200 && r.pngHeight === 675 &&
      (r.shareChromaPct ?? 0) >= 1.0 && (r.shareBrightPct ?? 0) >= 2.0 &&
      /^(Saved|Shared) ✓$/.test(r.shareBtnText || ''))
  },
  {
    name: 'L15 Soft Wedge (FEM)',
    path: '/?stack=1&level=wedge',
    waitMs: 700,
    minBrightPct: 0.5,
    interact: async ({ cdp, sessionId, evalJs }) => {
      const init = await evalJs(`(() => {
        const b = document.getElementById('board');
        const br = b?.getBoundingClientRect();
        const slab = puzzleSession?.world?.bodies?.find(x => x.tag === 'slab');
        const c = slab ? puzzleSession.world.bodyCenter(slab) : null;
        return {
          sameSize: Boolean(b && typeof opticalLayer !== 'undefined' && opticalLayer.width === b.width && opticalLayer.height === b.height),
          initScore: puzzleSession?.score ?? 99,
          initMedal: stackRound?.medal ?? -1,
          sx: c && br ? br.left + (offsetX + c.x * scaleX) / ratio : 0,
          sy: c && br ? br.top + (offsetY + c.y * scale) / ratio : 0,
          dx: c && br ? br.left + (offsetX + (c.x + 1.0) * scaleX) / ratio : 0
        };
      })()`);
      await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: init.sx, y: init.sy, button: 'left', clickCount: 1 }, sessionId);
      await new Promise(r => setTimeout(r, 40));
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: init.dx, y: init.sy, button: 'left' }, sessionId);
      await new Promise(r => setTimeout(r, 40));
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: init.dx, y: init.sy, button: 'left', clickCount: 1 }, sessionId);
      await new Promise(r => setTimeout(r, 120));
      const undoPt = await evalJs(`(() => {
        const r = document.getElementById('undo-button').getBoundingClientRect();
        return { x: r.left + r.width * 0.5, y: r.top + r.height * 0.5 };
      })()`);
      await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: undoPt.x, y: undoPt.y, button: 'left', clickCount: 1 }, sessionId);
      await new Promise(r => setTimeout(r, 40));
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: undoPt.x, y: undoPt.y, button: 'left', clickCount: 1 }, sessionId);
      await new Promise(r => setTimeout(r, 80));
      const afterUndo = await evalJs(`({
        medal: stackRound?.medal ?? -1,
        actionHidden: Boolean(document.getElementById('stack-action')?.hidden)
      })`);
      return { ...init, afterUndo };
    },
    check: (_p, r) => Boolean(r?.sameSize && r.initScore < 2.0 && r.initMedal === 0 &&
      r.afterUndo?.medal === 0 && r.afterUndo?.actionHidden)
  },
  {
    name: 'Waterfall (/?waterfall=1)',
    path: '/?waterfall=1',
    waitMs: 850,
    minChromaPct: 0.5,
    interact: async ({ evalJs }) => evalJs(`({
      bootWaterfall: document.documentElement.classList.contains('boot-waterfall'),
      disks: experiment?.disks?.length || 0,
      scaleVal: typeof scale === 'number' ? scale : 0,
      trayTopVal: typeof trayTop === 'number' ? trayTop : 99
    })`),
    check: (p, r) => Boolean(r?.bootWaterfall && !p.stackGame && r.disks > 100 && r.scaleVal > 50 && r.trayTopVal < 0)
  },
  {
    name: 'Share URL (?level=roman#ghost)',
    path: '/?level=roman#ghost=' + Buffer.from(JSON.stringify({
      l: 'roman', v: 4, s: [[5.77, 2.6, 0.48], [4.5, 5.4, 0.42], [5.8, 4.9, 0.42]]
    })).toString('base64url'),
    waitMs: 750,
    minChromaPct: 0.5,
    interact: async ({ evalJs }) => evalJs(`(() => {
      const b = document.getElementById('board');
      const c2d = b.getContext('2d');
      const rx = Math.round(offsetX + 5.77 * scaleX);
      const ry = Math.round(offsetY + (2.6 + 0.48) * scale);
      const ex = Math.round(offsetX + 2.0 * scaleX);
      const ey = Math.round(offsetY + 2.0 * scale);
      const ringPx = c2d.getImageData(rx, ry, 1, 1).data;
      const bgPx = c2d.getImageData(ex, ey, 1, 1).data;
      return {
        puzzleId: currentPuzzle?.id || null,
        hasContinuum: Boolean(typeof puzzleSession !== 'undefined' && puzzleSession?.engine === 'continuum'),
        friendGhostLevel: friendGhost?.level || null,
        friendGhostScore: friendGhost?.score ?? null,
        helpText: document.getElementById('stack-help')?.textContent?.trim() || '',
        ringAlpha: ringPx[3],
        ringRed: ringPx[0],
        ringBlue: ringPx[2],
        bgAlpha: bgPx[3]
      };
    })()`),
    check: (p, r) => Boolean(p.bootStack && p.stackGame && r?.hasContinuum &&
      r?.puzzleId === 'roman' && r?.friendGhostLevel === 'roman' && r?.friendGhostScore === 4 &&
      /Challenging a friend's/.test(r?.helpText || '') && r.ringAlpha > 30 && r.ringRed > r.ringBlue && r.bgAlpha === 0)
  },
  {
    name: 'Vault #ghost= & Wordless L1-L16',
    path: '/?stack=1&level=vault#ghost=' + Buffer.from(JSON.stringify({
      l: 'vault', v: 1.4, s: [[3.5, 6.2, 0.72], [5.8, 5.1, 0.72], [8.1, 6.2, 0.72]]
    })).toString('base64url'),
    waitMs: 900,
    minBrightPct: 0.5,
    interact: async ({ cdp, sessionId, evalJs }) => {
      const ghostSurvived = await evalJs(`({
        settledRound: Boolean(stackRound),
        help: document.getElementById('stack-help')?.textContent?.trim() || ''
      })`);
      // Check all 16 campaign levels have empty idle #stack-help when no #ghost=
      await evalJs(`friendGhost = null;`);
      const nonEmptyLevels = [];
      const levelIds = await evalJs(`forcePuzzles.levels.map(l => l.id)`);
      for (const id of levelIds) {
        await evalJs(`selectPuzzle(${JSON.stringify(id)})`);
        for (let i = 0; i < 25; i++) {
          const ready = await evalJs(`Boolean(puzzleSession && (puzzleSession.engine !== 'continuum' || puzzleSession.world))`);
          if (ready) break;
          await new Promise(r => setTimeout(r, 60));
        }
        await new Promise(r => setTimeout(r, 120));
        const txt = await evalJs(`document.getElementById('stack-help')?.textContent?.trim() || ''`);
        if (txt !== '') nonEmptyLevels.push({ id, txt });
      }
      // Verify tripod pinned-bolt transient help auto-clears after ~2.2s.
      // The help is a 2.2 s transient written on pointerdown, and the click is projected from
      // world coordinates, so a layout pass or a stale projection makes the click miss the bolt
      // with `#stack-help` simply staying empty. Arm a MutationObserver before the click so a
      // write that is cleared again is still recorded, and report the reason (no pinned disc,
      // pointerdown never reached the board, click missed the bolt, help not written) instead of
      // a bare empty string.
      await evalJs(`(() => {
        window.__pinHelp = { start: performance.now(), log: [], downs: [] };
        const el = document.getElementById('stack-help');
        const mo = new MutationObserver(() => window.__pinHelp.log.push({
          t: Math.round(performance.now() - window.__pinHelp.start),
          text: (el.textContent || '').trim()
        }));
        mo.observe(el, { childList: true, characterData: true, subtree: true });
        window.__pinHelp.stop = () => mo.disconnect();
        window.__pinHelpDown = ev => window.__pinHelp.downs.push({
          x: Math.round(ev.clientX), y: Math.round(ev.clientY), trusted: ev.isTrusted
        });
        document.getElementById('board').addEventListener('pointerdown', window.__pinHelpDown, true);
        return true;
      })()`);
      await evalJs(`selectPuzzle('tripod')`);
      // The threaded experiment builds the level in a worker, so `experiment.disks` is briefly
      // the previous level's (or empty). Wait for the pinned body itself, then for the board's
      // layout and that body to hold still for two frames (web fonts land late under load).
      const pinProbe = await evalJs(`(async () => {
        const frame = () => new Promise(r => requestAnimationFrame(() => r()));
        if (document.fonts?.ready) { try { await document.fonts.ready; } catch {} }
        let sig = '', stable = 0, frames = 0, pins = 0, firstPinAt = null, disksAtStart = null;
        const t0 = performance.now();
        for (; frames < 240; frames++) {
          await frame();
          const r = document.getElementById('board').getBoundingClientRect();
          const pin = experiment?.disks?.find(d => d.pinned);
          const p = pin ? pin.body.getPosition() : null;
          if (disksAtStart === null) disksAtStart = experiment?.disks?.length ?? null;
          if (!p) { sig = ''; stable = 0; continue; }
          if (firstPinAt === null) firstPinAt = Math.round(performance.now() - t0);
          pins++;
          const next = [r.left, r.top, r.width, r.height, offsetX, offsetY, scaleX, scale, ratio,
            p.x.toFixed(4), p.y.toFixed(4)].join('|');
          stable = next === sig ? stable + 1 : 0;
          sig = next;
          if (stable >= 2) break;
        }
        const b = document.getElementById('board').getBoundingClientRect();
        const pin = experiment?.disks?.find(d => d.pinned);
        if (!pin) return { ok: false, reason: 'no-pinned-disc', frames, pins, firstPinAt, disksAtStart,
          puzzle: currentPuzzle?.id || null, disks: experiment?.disks?.length ?? null,
          engine: puzzleSession?.engine || null, session: Boolean(puzzleSession) };
        const p = pin.body.getPosition();
        const point = { x: b.left + (offsetX + p.x * scaleX) / ratio, y: b.top + (offsetY + p.y * scale) / ratio };
        const world = {
          x: ((point.x - b.left) * ratio - offsetX) / scaleX,
          y: ((point.y - b.top) * ratio - offsetY) / scale
        };
        const hit = pick(world, 0);
        const top = document.elementFromPoint(point.x, point.y);
        return {
          ok: true, frames, pins, firstPinAt, disksAtStart, point: { x: Math.round(point.x), y: Math.round(point.y) },
          hitId: hit ? hit.id : null, hitPinned: Boolean(hit?.pinned),
          dist: +Math.hypot(world.x - p.x, world.y - p.y).toFixed(3),
          radius: +Number(pin.radius).toFixed(3),
          topEl: top ? (top.id || top.className || top.tagName) : null
        };
      })()`);
      let pinShown = '', pinCleared = 'not-cleared', pinReason = '', pinPollMissed = false, pinLog = [], pinDowns = [];
      if (pinProbe?.ok) {
        await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: pinProbe.point.x, y: pinProbe.point.y, button: 'left', clickCount: 1 }, sessionId);
        await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: pinProbe.point.x, y: pinProbe.point.y, button: 'left', clickCount: 1 }, sessionId);
        await new Promise(r => setTimeout(r, 60));
        const at60 = await evalJs(`({
          polled: document.getElementById('stack-help')?.textContent?.trim() || '',
          log: window.__pinHelp.log, downs: window.__pinHelp.downs
        })`);
        await new Promise(r => setTimeout(r, 2400));
        const rest = await evalJs(`({
          log: window.__pinHelp.log, downs: window.__pinHelp.downs,
          now: document.getElementById('stack-help')?.textContent?.trim() || ''
        })`);
        pinLog = (rest?.log || []).map(e => ({ t: e.t, text: e.text.slice(0, 48) }));
        pinDowns = rest?.downs || [];
        const written = (rest?.log || []).filter(e => e.text !== '');
        pinShown = written.length ? written[0].text : '';
        pinCleared = rest?.now ?? 'not-cleared';
        pinPollMissed = Boolean(pinShown && at60 && at60.polled !== '' && written[0].t > 60);
        if (!pinShown) {
          if (pinDowns.length === 0) pinReason = 'no-pointerdown-on-board';
          else if (!pinProbe.hitPinned) pinReason = 'click-missed-bolt';
          else pinReason = 'help-not-written-despite-hit';
        }
        await evalJs(`window.__pinHelp.stop(); document.getElementById('board').removeEventListener('pointerdown', window.__pinHelpDown, true); true`);
      } else {
        pinReason = pinProbe?.reason || 'projection-failed';
      }
      return { ghostSurvived, nonEmptyLevels, pinShown, pinCleared, pinReason, pinPollMissed, pinProbe, pinDowns, pinLog };
    },
    check: (_p, r) => Boolean(r?.ghostSurvived?.settledRound &&
      /Challenging a friend's \+1\.4 arch/.test(r.ghostSurvived.help) &&
      Array.isArray(r.nonEmptyLevels) && r.nonEmptyLevels.length === 0 &&
      /Fixed steel bolt/.test(r.pinShown) && r.pinCleared === '')
  },
  {
    name: 'Narrow 390px .stack-action Wrap',
    path: '/?stack=1&level=silo',
    width: 390,
    height: 844,
    waitMs: 700,
    minBrightPct: 0.5,
    interact: async ({ evalJs }) => evalJs(`(() => {
      // Simulate a worst-case 4-item medal plaque (Bronze · Top 10% + WR Ghost + Share + Next) at 390px
      const act = document.getElementById('stack-action');
      globalRecords.silo = { clears: 10, worldBest: 1, p90: 2, p50: 3, wrSilhouette: [[5, 5, 0.7]] };
      stackRound = { ...(stackRound || {}), medal: 1, removed: 2 };
      showStackAction('medal');
      const r = act.getBoundingClientRect();
      const btns = [...act.children].map(el => el.getBoundingClientRect());
      const fitsWidth = act.scrollWidth <= act.clientWidth + 1 && r.left >= 0 && r.right <= window.innerWidth;
      const childrenFit = btns.every(b => b.left >= r.left - 1 && b.right <= r.right + 1);
      return { fitsWidth, childrenFit, childCount: btns.length };
    })()`),
    check: (_p, r) => Boolean(r?.fitsWidth && r.childrenFit && r.childCount >= 4)
  },
  {
    name: 'PhotoelasticUI Dial (?material=1)',
    path: '/?stack=1&level=blindspot&material=1',
    waitMs: 800,
    minChromaPct: 0.5,
    interact: async ({ cdp, sessionId, evalJs }) => {
      for (let i = 0; i < 25; i++) {
        const ready = await evalJs(`typeof PhotoelasticUI !== 'undefined' && Boolean(document.querySelector('#controls-menu .pm-sheet-surface'))`);
        if (ready) break;
        await new Promise(r => setTimeout(r, 100));
      }
      const before = await evalJs(`(() => {
        const dial = document.getElementById('polarizer-dial');
        if (!dial) return null;
        const r = dial.getBoundingClientRect();
        return {
          start: Number(filterAngle.value), dark: filters.baseline,
          position: getComputedStyle(dial).position,
          inViewport: r.width > 0 && r.height > 0 && r.left >= 0 && r.top >= 0 && r.right <= window.innerWidth && r.bottom <= window.innerHeight,
          cx: r.left + r.width * 0.5,
          cy: r.top + r.height * 0.5
        };
      })()`);
      if (!before) return null;
      await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: before.cx, y: before.cy, button: 'left', clickCount: 1 }, sessionId);
      await new Promise(r => setTimeout(r, 90));
      const hasFace = await evalJs(`Boolean(document.querySelector('#polarizer-dial .pm-stress-face'))`);
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: before.cx, y: before.cy, button: 'left', clickCount: 1 }, sessionId);
      const tapped = await evalJs('({ angle: Number(filterAngle.value), baseline: filters.baseline })');
      const restored = await evalJs(`(() => {
        document.getElementById('polarizer-dial').click();
        return Number(filterAngle.value);
      })()`);
      return { ...before, hasFace, tapped, restored };
    },
    check: (p, r) => Boolean(p.bootStack && p.photoelasticResources >= 3 && r?.position === 'fixed' && r?.hasFace && r?.inViewport &&
      r.start === 0 && r.dark < .001 && r.tapped.angle === 45 && r.tapped.baseline < .001 && r.restored === 0)
  },
  // The elastomer deformation lives behind a solver flag that reaches the shader as a
  // uniform. A uniform written to a program that is not bound looks exactly like a
  // shader that ignores it, so assert what actually landed rather than eyeballing pixels.
  {
    name: 'Deform uniform reaches the bound program (cushion)',
    path: '/?stack=1&level=cushion',
    waitMs: 900,
    minBrightPct: 0.5,
    interact: async ({ evalJs }) => {
      await evalJs(`window.__deform = null; window.__deformProbe = (r) => { window.__deform = r; }; true`);
      for (let i = 0; i < 24; i++) {
        const ready = await evalJs(`Boolean(window.__deform && window.__deform.read !== null)`);
        if (ready) break;
        // Force a frame rather than waiting for one: a resize can be coalesced away
        // when the page is busy, and the case then fails on timing rather than code.
        await evalJs(`(typeof requestFrame === 'function' ? requestFrame(true) : window.dispatchEvent(new Event('resize')), true)`);
        await new Promise(r => setTimeout(r, 120));
      }
      return evalJs('window.__deform');
    },
    check: (p, r) => Boolean(r && r.found === true && r.read === 1)
  },
  {
    name: 'Deform uniform is off where the level is rigid (vault)',
    path: '/?stack=1&level=vault',
    waitMs: 900,
    minBrightPct: 0.5,
    interact: async ({ evalJs }) => {
      await evalJs(`window.__deform = null; window.__deformProbe = (r) => { window.__deform = r; }; true`);
      for (let i = 0; i < 12; i++) {
        const ready = await evalJs(`Boolean(window.__deform && window.__deform.read !== null)`);
        if (ready) break;
        // Force a frame rather than waiting for one: a resize can be coalesced away
        // when the page is busy, and the case then fails on timing rather than code.
        await evalJs(`(typeof requestFrame === 'function' ? requestFrame(true) : window.dispatchEvent(new Event('resize')), true)`);
        await new Promise(r => setTimeout(r, 120));
      }
      // A settled rigid level may not draw another frame at all, so the shader probe
      // can stay silent. The property that always holds is the flag it is driven by.
      return evalJs(`({ probe: window.__deform, realistic: Boolean(experiment.realisticDisks) })`);
    },
    check: (p, r) => Boolean(r && r.realistic === false && (!r.probe || r.probe.read !== 1))
  },
  // A disc released high must fall from where the hand let go. The seat-on-the-heap
  // assist, and the bounding-box predicate that made it fire everywhere, both show up
  // here as a disc appearing on the surface instead of in the air.
  {
    name: 'Free drop from height lands in the air, not on the heap',
    path: '/?stack=1&level=vault',
    waitMs: 900,
    minBrightPct: 0.5,
    interact: async ({ cdp, sessionId, evalJs }) => {
      const worldToClient = (fromW, toW) => evalJs(`((fx, fy, tx, ty) => {
        const br = document.getElementById('board').getBoundingClientRect();
        return {
          fx: br.left + (offsetX + fx * scaleX) / ratio, fy: br.top + (offsetY + fy * scale) / ratio,
          tx: br.left + (offsetX + tx * scaleX) / ratio, ty: br.top + (offsetY + ty * scale) / ratio
        };
      })(${fromW.x}, ${fromW.y}, ${toW.x}, ${toW.y})`);
      const drag = async (fromW, toW) => {
        const pts = await worldToClient(fromW, toW);
        await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: pts.fx, y: pts.fy, button: 'left', clickCount: 1 }, sessionId);
        await new Promise(r => setTimeout(r, 50));
        await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: pts.tx, y: pts.ty, button: 'left' }, sessionId);
        await new Promise(r => setTimeout(r, 50));
        await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: pts.tx, y: pts.ty, button: 'left', clickCount: 1 }, sessionId);
        await new Promise(r => setTimeout(r, 120));
      };
      // take a disc out of the pile so the hand is not empty
      const victim = await evalJs(`(() => {
        const d = experiment.disks.find(x => !x.hidden && !x.pinned);
        const p = d.body.getPosition();
        return { x: p.x, y: p.y };
      })()`);
      await drag({ x: victim.x, y: victim.y }, { x: victim.x, y: victim.y - 3 });
      const hand = await evalJs('stackHand.length');
      const slot = await evalJs('stackRackSlots[0] ? { x: stackRackSlots[0].cx, y: stackRackSlots[0].cy } : null');
      if (!slot) return { hand, error: 'no rack slot' };
      const target = await evalJs(`(() => {
        const r = currentPuzzle.layout.radius;
        let top = Infinity;
        for (const d of experiment.disks) { if (!d.hidden && !d.pinned) top = Math.min(top, d.body.getPosition().y - d.radius); }
        return { x: 5.9, y: top - 3 * r, r, top };
      })()`);
      const before = await evalJs('experiment.disks.filter(d => !d.hidden).length');
      await drag(slot, { x: target.x, y: target.y });
      const after = await evalJs(`(() => {
        const ds = experiment.disks.filter(d => !d.hidden);
        let high = Infinity, highY = null;
        for (const d of ds) { const p = d.body.getPosition(); if (p.y < high) { high = p.y; highY = p.y; } }
        return { count: ds.length, highestY: highY };
      })()`);
      return { hand, before, after, target };
    },
    check: (p, r) => Boolean(r && r.hand > 0 && r.after
      && r.after.count > r.before
      && Math.abs(r.after.highestY - r.target.y) < 0.9)
  },
  {
    // The bench is a mode of the game, so a regression there is a regression in the game.
    // This exercises the reporting load (no sampling, no navigation): the table must render
    // from whatever is in sessionStorage, including nothing.
    name: 'Frame bench reports',
    path: '/?bench=5',
    waitMs: 900,
    // The overlay is deliberately near-monochrome; this scenario asserts the DOM, not pixels.
    minChromaPct: 0,
    interact: async ({ evalJs }) => {
      const out = await evalJs(`(() => {
        const o = document.querySelector('.bench-overlay');
        if (!o) return null;
        return { rows: o.querySelectorAll('tbody tr').length, head: o.querySelector('h2')?.textContent || '', json: (o.querySelector('pre')?.textContent || '').slice(0, 2) };
      })()`);
      return out;
    },
    check: (p, r) => Boolean(r && /^\[/.test(r.json || '') && typeof r.head === 'string')
  },
  { name: 'L16 Elastomer Cushion', path: '/?stack=1&level=cushion', waitMs: 650, minBrightPct: 0.5 },
  {
    name: 'PhotoelasticUI (?material=1)',
    path: '/?stack=1&level=vault&material=1',
    waitMs: 800,
    minBrightPct: 0.5,
    interact: async ({ cdp, sessionId, evalJs }) => {
      for (let i = 0; i < 25; i++) {
        const ready = await evalJs(`typeof PhotoelasticUI !== 'undefined' && Boolean(document.querySelector('#controls-menu .pm-sheet-surface'))`);
        if (ready) break;
        await new Promise(r => setTimeout(r, 100));
      }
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
    check: (p, r) => p.bootStack && p.photoelasticResources >= 3 && r?.hasStress && r?.sheetActive
  },
  {
    name: 'Continuum Lab (2D FEM)',
    path: '/continuum.html',
    waitMs: 900,
    minBrightPct: 0.2,
    interact: async ({ evalJs }) => {
      const caption = await evalJs(`document.getElementById('preset-caption')?.textContent || ''`);
      await evalJs(`(() => { document.querySelector('[data-preset="arch"]').click(); return true; })()`);
      await new Promise(r => setTimeout(r, 600));
      const pressed = await evalJs(`[document.querySelector('[data-preset="brazilian"]')?.getAttribute('aria-pressed'), document.querySelector('[data-preset="arch"]')?.getAttribute('aria-pressed')]`);
      return { caption, pressed };
    },
    check: (p, r) => Boolean(r?.caption) && r?.pressed?.[0] === 'false' && r?.pressed?.[1] === 'true'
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
    const ONLY = process.env.ONLY || '';
    // Concurrency knob: the scenarios run in one process against one CDP session, so the
    // ceiling is CPU (swiftshader WebGL), not process count. Measure before raising it.
    const BATCH = Math.max(1, Math.min(12, Number(process.env.BATCH || 4)));
    const SCEN = ONLY ? SCENARIOS.filter(s => s.name.includes(ONLY)) : SCENARIOS;
    for (let i = 0; i < SCEN.length; i += BATCH) {
      const batch = SCEN.slice(i, i + BATCH);
      const out = await Promise.all(batch.map(s => runScenario(cdp, baseUrl, s)));
      results.push(...out);
    }

    let failed = 0;
    console.log('\n=== Force Chains E2E Visual + CSP + Play-to-Medal Smoke ===');
    for (const r of results) {
      const icon = r.ok ? 'PASS' : 'FAIL';
      const extra = r.customResult?.hud ? ` | silo=${r.customResult.banked ? 'MEDAL' : 'pulled'}`
        : r.customResult?.pngWidth ? ` | share=${r.customResult.pngWidth}x${r.customResult.pngHeight} chroma=${r.customResult.shareChromaPct}%`
        : r.customResult?.pinProbe ? ` | pin=${r.customResult.pinShown ? `shown@${r.customResult.pinLog?.[0]?.t ?? '?'}ms` : `MISS:${r.customResult.pinReason}`} body@${r.customResult.pinProbe.firstPinAt}ms d0=${r.customResult.pinProbe.disksAtStart}`
        : '';
      console.log(`[${icon}] ${r.name.padEnd(32)} ${String(r.ms).padStart(4)}ms | chroma=${String(r.chromaPct).padStart(5)}% | err=${r.errors.length} csp=${r.cspErrors.length}${extra}`);
      if (!r.ok) {
        failed++;
        for (const e of [...r.errors, ...r.cspErrors]) console.log('   -> ' + e);
        if (!r.errors.length && !r.cspErrors.length && r.customResult) {
          console.log('   -> customResult:', JSON.stringify(r.customResult));
        }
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
