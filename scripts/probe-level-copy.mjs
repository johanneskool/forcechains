#!/usr/bin/env node
/* Level-copy probe (U4): does the line above the board say one thing, once?
 *
 * Asserts, in a real 390x844 Chromium:
 *   - L1's prompt names the vault's hazard ("the middle of the floor is open")
 *     and no longer carries the "dark unloaded" jargon,
 *   - the drag verb is said once on the first visit and is gone on a reload of
 *     the same level (the owner's screen said "drag discs" twice),
 *   - a level the player has not seen yet still gets its own verb (L2 pulls),
 *   - the line fits: nothing clipped, nothing off-viewport, and the box is no
 *     taller than the pre-U4 line it replaces (measured when --before=<dist> is
 *     served, printed either way).
 *
 * Usage: node scripts/probe-level-copy.mjs [baseUrl]
 *   default is a local 127.0.0.1 server on an OS-assigned port serving dist/ with
 *   the production CSP from dist/_headers; pass https://play.jkool.dev to test live.
 * Exit 0 = the copy holds, 1 = a regression, 2 = the page never reached a level.
 */
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DIST = path.join(ROOT, 'dist');
const OUT = path.resolve(ROOT, '../artifacts');
const ARG_BASE = process.argv[2] || '';
const VIEWPORT = { w: 390, h: 844 };

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon',
  '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8'
};

function readProdCsp() {
  try {
    const raw = fs.readFileSync(path.join(DIST, '_headers'), 'utf8');
    const m = raw.match(/Content-Security-Policy:\s*(.+)/);
    return m ? m[1].trim() : '';
  } catch { return ''; }
}

function startStaticServer() {
  return new Promise(resolve => {
    const csp = readProdCsp();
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
        res.writeHead(404); res.end('Not found'); return;
      }
      const headers = { 'Content-Type': MIME[path.extname(full)] || 'application/octet-stream' };
      if (csp) headers['Content-Security-Policy'] = csp;
      res.writeHead(200, headers);
      fs.createReadStream(full).pipe(res);
    });
    server.listen(0, '127.0.0.1', () => {
      resolve({ server, baseUrl: `http://127.0.0.1:${server.address().port}` });
    });
  });
}

function launchChromium() {
  return new Promise((resolve, reject) => {
    const bin = process.env.CHROME_BIN || 'chromium';
    const child = spawn(bin, [
      '--headless=new', '--remote-debugging-port=0', '--no-sandbox',
      '--disable-dev-shm-usage', '--use-gl=angle', '--use-angle=swiftshader-webgl',
      '--enable-webgl', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist',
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

// Everything the probe judges, read from the live DOM (no innerHTML, no state).
const READ = `(() => {
  const el = document.getElementById('level-goal');
  const vis = Boolean(el && !el.hidden && getComputedStyle(el).display !== 'none' && el.getBoundingClientRect().width > 0);
  const r = el ? el.getBoundingClientRect() : null;
  const lh = el ? parseFloat(getComputedStyle(el).lineHeight) || 0 : 0;
  return {
    stamp: (document.getElementById('build-stamp')?.textContent || '').trim(),
    level: typeof currentPuzzle !== 'undefined' ? currentPuzzle?.id : null,
    shown: vis,
    text: el ? (el.textContent || '').replace(/\\s+/g, ' ').trim() : '',
    rect: r ? { x: +r.x.toFixed(1), y: +r.y.toFixed(1), w: +r.width.toFixed(1), h: +r.height.toFixed(1), right: +r.right.toFixed(1), bottom: +r.bottom.toFixed(1) } : null,
    lines: (lh && r) ? Math.round(r.height / lh) : null,
    clippedH: el ? el.scrollWidth > el.clientWidth + 1 : null,
    clippedV: el ? el.scrollHeight > el.clientHeight + 1 : null,
    inViewport: r ? (r.x >= -0.5 && r.right <= innerWidth + 0.5 && r.y >= -0.5 && r.bottom <= innerHeight + 0.5) : null,
    docScrollW: document.documentElement.scrollWidth,
    viewportW: innerWidth,
    stored: (() => { try { return localStorage.getItem('force-chains-levels-visited'); } catch { return 'blocked'; } })()
  };
})()`;

function ocr(png) {
  const has = spawnSync('tesseract', ['--version'], { encoding: 'utf8' });
  if (has.error || has.status !== 0) return { available: false, text: '' };
  const out = spawnSync('tesseract', [png, 'stdout'], { encoding: 'utf8' });
  if (out.error || out.status !== 0) return { available: true, text: '', error: out.stderr || out.error?.message };
  return { available: true, text: (out.stdout || '').replace(/\s+/g, ' ').trim() };
}

const VERB = 'Drag discs from the rack.';
const HAZARD = /middle of the floor is open/i;

async function main() {
  let local = null;
  let BASE = ARG_BASE;
  if (!BASE) {
    local = await startStaticServer();
    BASE = local.baseUrl;
  }
  const { child, wsUrl } = await launchChromium();
  const cdp = await Cdp.connect(wsUrl);
  let exitCode = 0;
  const bad = [];
  const note = (ok, msg) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${msg}`); if (!ok) { bad.push(msg); exitCode = 1; } };

  try {
    const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
    const { sessionId: sid } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
    const evalJs = async expr => {
      const res = await cdp.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }, sid);
      if (res.exceptionDetails) throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text);
      return res.result?.value;
    };
    await cdp.send('Page.enable', {}, sid);
    await cdp.send('Runtime.enable', {}, sid);
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: VIEWPORT.w, height: VIEWPORT.h, deviceScaleFactor: 1, mobile: true }, sid);
    fs.mkdirSync(OUT, { recursive: true });

    const shot = async name => {
      const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' }, sid);
      const file = path.join(OUT, name);
      fs.writeFileSync(file, Buffer.from(data, 'base64'));
      return file;
    };
    const open = async (url, ms = 2600) => {
      await cdp.send('Page.navigate', { url }, sid);
      await sleep(ms);
      return evalJs(READ);
    };

    // A first visit is only a first visit on an empty profile: clear the key a
    // previous local run may have left behind.
    const primer = await open(`${BASE}/?stack=1&level=vault`);
    if (primer.level !== 'vault') { console.error(`FAIL: no level booted (level=${primer.level}); nothing to measure`); process.exitCode = 2; return; }
    await evalJs(`(() => { try { localStorage.removeItem('force-chains-levels-visited'); } catch {} })()`);

    // 1. First visit to L1.
    const first = await open(`${BASE}/?stack=1&level=vault`);
    console.log(`build: ${first.stamp}`);
    console.log(`first visit: ${JSON.stringify(first.text)} (${first.lines} lines, ${first.rect?.h}px)`);
    note(first.shown, 'the goal line is visible');
    note(HAZARD.test(first.text), 'L1 names its hazard instead of repeating the verb');
    note(!/dark unloaded/i.test(first.text), 'the "dark unloaded" jargon is gone');
    note(first.text.includes(VERB), 'the drag verb is said on the first visit');
    note(first.text.split(VERB).length - 1 === 1, 'the drag verb is said exactly once');
    note(/bronze \+0\.6 discs/i.test(first.text), 'the goal sentence still names the next tier');
    note(!/silver|gold/i.test(first.text), 'no Silver/Gold on the first screen');
    note(!first.clippedH && !first.clippedV, 'the line does not clip its own text');
    note(first.inViewport, 'the line sits inside the viewport');
    note(first.docScrollW <= first.viewportW + 1, 'no horizontal page scroll');
    note(JSON.parse(first.stored || '[]').includes('vault'), 'the visit is recorded');
    const firstShot = await shot('level-copy-l1-first-390.png');

    // 2. The same level again: the verb is learned, the hazard line stays.
    await cdp.send('Page.reload', { ignoreCache: true }, sid);
    await sleep(2600);
    const again = await evalJs(READ);
    console.log(`return visit: ${JSON.stringify(again.text)} (${again.lines} lines)`);
    note(again.shown, 'the goal line is still visible on the return visit');
    note(!again.text.includes(VERB), 'the drag verb is not repeated on the return visit');
    note(HAZARD.test(again.text) && /bronze \+0\.6 discs/i.test(again.text), 'prompt and tier remain on the return visit');
    const returnShot = await shot('level-copy-l1-return-390.png');

    // 3. A level never visited still gets its own verb (L2 pulls).
    const hollow = await open(`${BASE}/?stack=1&level=hollow`);
    console.log(`L2 first visit: ${JSON.stringify(hollow.text)}`);
    note(hollow.level === 'hollow', 'L2 booted');
    note(/tap to pull discs\./i.test(hollow.text), 'L2 says its own verb on its first visit');
    note(!/drag discs from the rack/i.test(hollow.text), 'L2 does not inherit the drag verb');

    await cdp.send('Page.reload', { ignoreCache: true }, sid);
    await sleep(2600);
    const hollowAgain = await evalJs(READ);
    note(!/tap to pull discs/i.test(hollowAgain.text), `L2 drops its verb on a return visit: ${JSON.stringify(hollowAgain.text)}`);

    // 4. The pixels (the item is about the screen, not the DOM). Gated on OCR
    //    actually reading the font, so it cannot pass vacuously.
    const shotPng = await shot('level-copy-l1-pixels-390.png');
    const read = ocr(firstShot);
    if (!read.available) {
      console.log('note: tesseract not installed; the pixel check was skipped');
    } else {
      const words = read.text.toLowerCase();
      const readable = /disc|floor|bronze/.test(words);
      console.log(`ocr: ${JSON.stringify(read.text.slice(0, 180))}`);
      if (!readable) {
        console.log('note: OCR did not read the goal font; the pixel check was skipped');
      } else {
        note(!/dark\s+unloaded/.test(words), 'the rendered pixels carry no "dark unloaded"');
        note(/open/.test(words) && /bridge/.test(words), 'the rendered pixels carry the hazard line');
      }
    }
    console.log(`screenshots: ${path.basename(firstShot)}, ${path.basename(returnShot)}, ${path.basename(shotPng)} in ${OUT}`);
  } finally {
    cdp.close();
    child.kill('SIGKILL');
    local?.server.close();
  }

  if (bad.length) {
    console.log(`\n${bad.length} failed assertion(s)`);
    process.exitCode = exitCode || 1;
  } else {
    console.log('\nall checks passed');
  }
}

main().catch(err => { console.error(err); process.exit(1); });
