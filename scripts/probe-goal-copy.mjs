#!/usr/bin/env node
/* Failure-copy probe (U1): does the screen ever answer a collapse with reward
 * vocabulary?
 *
 * Drives a real collapse on L1 vault at 390x844 (pull the most critical disc, the
 * same heuristic as scripts/e2e-smoke.mjs and probe-collapse-plaque.mjs) and asserts:
 *   - in play, the line above the board names one tier (Bronze) and not Silver/Gold,
 *   - the Levels popover still carries the full Bronze / Silver / Gold ladder,
 *   - after the collapse, the plaque below the board carries the arithmetic
 *     ("3 discs fell (3 is the limit). You were +0.2; bronze is +0.6 discs."),
 *   - the line above the board keeps the prompt and no longer repeats the gap,
 *   - no visible text on the screen says Silver or Gold,
 *   - the 390px screenshot, run through tesseract when it is installed, contains
 *     neither word either (the check the item asks for is about pixels, not the DOM).
 *
 * Usage: node scripts/probe-goal-copy.mjs [baseUrl]
 *   default is a local 127.0.0.1 server on an OS-assigned port serving dist/ with the
 *   production CSP from dist/_headers; pass https://play.jkool.dev to test live.
 * Exit 0 = the copy holds, 1 = a regression, 2 = the collapse never happened.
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

async function click(cdp, sid, x, y) {
  await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 }, sid);
  await sleep(70);
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 }, sid);
}

const READ = `(() => {
  const vis = el => Boolean(el && !el.hidden && getComputedStyle(el).display !== 'none' && el.getBoundingClientRect().width > 0);
  const goal = document.getElementById('level-goal');
  const act = document.getElementById('stack-action');
  const menu = document.getElementById('levels-menu');
  const active = document.querySelector('.level-node.active .node-goal');
  // innerText honours display:none, so a closed popover does not leak its ladder
  const visible = (document.body.innerText || '').replace(/\\s+/g, ' ').trim();
  return {
    stamp: (document.getElementById('build-stamp')?.textContent || '').trim(),
    goalShown: vis(goal),
    goalText: goal ? (goal.textContent || '').replace(/\\s+/g, ' ').trim() : '',
    actionShown: vis(act),
    actionText: act ? (act.textContent || '').replace(/\\s+/g, ' ').trim() : '',
    menuOpen: vis(menu),
    activeGoal: active ? (active.textContent || '').replace(/\\s+/g, ' ').trim() : '',
    visible,
    collapsed: Boolean(typeof stackRound !== 'undefined' && stackRound && stackRound.collapsed)
  };
})()`;

const REWARD = /silver|gold/i;

function ocr(png) {
  const has = spawnSync('tesseract', ['--version'], { encoding: 'utf8' });
  if (has.error || has.status !== 0) return { available: false, text: '' };
  const out = spawnSync('tesseract', [png, 'stdout'], { encoding: 'utf8' });
  if (out.error || out.status !== 0) return { available: true, text: '', error: out.stderr || out.error?.message };
  return { available: true, text: (out.stdout || '').replace(/\s+/g, ' ').trim() };
}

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
  const note = (ok, msg) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${msg}`); if (!ok) bad.push(msg); };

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
    await cdp.send('Page.navigate', { url: `${BASE}/?stack=1&level=vault` }, sid);
    await sleep(2600);
    fs.mkdirSync(OUT, { recursive: true });

    const shot = async name => {
      const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' }, sid);
      const file = path.join(OUT, name);
      fs.writeFileSync(file, Buffer.from(data, 'base64'));
      return file;
    };

    // 1. In play: one tier, not the ladder.
    const play = await evalJs(READ);
    console.log(`build: ${play.stamp}`);
    console.log(`in play: ${JSON.stringify(play.goalText)}`);
    note(play.goalShown, 'the goal line is visible in play');
    note(/bronze/i.test(play.goalText), 'in play the goal line names Bronze');
    note(!REWARD.test(play.goalText), `in play the goal line names no Silver/Gold: ${JSON.stringify(play.goalText)}`);
    const playShot = await shot('goal-copy-play-390.png');

    // 2. The ladder still exists, in the Levels popover.
    await evalJs(`document.getElementById('levels-button')?.click()`);
    await sleep(350);
    const menu = await evalJs(READ);
    if (!menu.menuOpen) await evalJs(`document.getElementById('levels-menu')?.showPopover?.()`);
    await sleep(250);
    const ladder = await evalJs(READ);
    console.log(`popover: ${JSON.stringify(ladder.activeGoal)}`);
    note(/Bronze/i.test(ladder.activeGoal) && /Silver/i.test(ladder.activeGoal) && /Gold/i.test(ladder.activeGoal),
      'the Levels popover keeps the full Bronze / Silver / Gold ladder');
    await evalJs(`document.getElementById('levels-menu')?.hidePopover?.()`);
    await sleep(250);

    // 3. A real collapse.
    const target = await evalJs(`(() => {
      if (!experiment?.disks?.length) return null;
      const b = document.getElementById('board').getBoundingClientRect();
      const ks = forceKeystone.computeKeystones(experiment);
      let best = null, bestScore = -1;
      for (const d of experiment.disks) {
        if (d.hidden || d.pinned) continue;
        const sc = ks.criticality[d.slot] ?? 0;
        if (sc > bestScore) { bestScore = sc; best = d; }
      }
      if (!best) return null;
      const p = best.body.getPosition();
      return { x: b.left + (offsetX + p.x * scaleX) / ratio, y: b.top + (offsetY + p.y * scale) / ratio, id: best.id, crit: bestScore };
    })()`);
    if (!target) throw new Error('no disc available to trigger a collapse');
    await click(cdp, sid, target.x, target.y);

    let failed = null;
    for (let i = 0; i < 40; i++) {
      await sleep(150);
      failed = await evalJs(READ);
      if (failed?.collapsed) break;
    }
    if (!failed?.collapsed) {
      console.error('FAIL: the pull did not collapse the vault; nothing to measure');
      process.exitCode = 2;
      return;
    }
    await sleep(450);
    failed = await evalJs(READ);
    const collapseShot = await shot('goal-copy-collapse-390.png');

    console.log(`after collapse: ${JSON.stringify(failed.goalText)}`);
    console.log(`plaque: ${JSON.stringify(failed.actionText)}`);
    note(failed.actionShown && /^Collapsed:/.test(failed.actionText), 'the collapse plaque is the visible action, not a medal bar');
    note(/\d+ discs? fell \(\d+ is the limit\)/.test(failed.actionText),
      `the plaque counts the failure: ${JSON.stringify(failed.actionText)}`);
    note(/You were [^;]{1,24}; (bronze|silver|gold) is /.test(failed.actionText),
      'the plaque states what the attempt reached and what the tier needs, as numbers');
    note(!/\bYou: /.test(failed.goalText),
      `the line above the board no longer repeats the gap: ${JSON.stringify(failed.goalText)}`);
    note(!REWARD.test(failed.goalText), `the collapse goal line names no Silver/Gold: ${JSON.stringify(failed.goalText)}`);
    note(!REWARD.test(failed.visible), `no visible text on the collapse screen says Silver or Gold: ${JSON.stringify(failed.visible.slice(0, 200))}`);

    // 4. The pixels, not just the DOM.
    const pixels = ocr(collapseShot);
    if (!pixels.available) {
      console.log('note: tesseract is not installed, so the screenshot was checked as DOM text only');
    } else {
      console.log(`ocr: ${JSON.stringify(pixels.text)}`);
      note(!REWARD.test(pixels.text), 'the 390px screenshot itself contains neither Silver nor Gold (OCR)');
      note(/bronze is/i.test(pixels.text), 'OCR actually read the plaque gap line, so that assertion is not vacuous');
    }
    const playPixels = ocr(playShot);
    if (playPixels.available) {
      console.log(`ocr (in play): ${JSON.stringify(playPixels.text)}`);
      note(!REWARD.test(playPixels.text), 'the in-play 390px screenshot carries no Silver/Gold either (OCR)');
    }

    if (bad.length) {
      exitCode = 1;
      console.error(`\nFAIL @ ${BASE}`);
    } else {
      console.log(`\nok   goal copy holds @ ${BASE} (${collapseShot})`);
    }
    process.exitCode = exitCode;
  } finally {
    cdp.close();
    child.kill('SIGKILL');
    local?.server.close();
  }
}

main().catch(err => { console.error('FAILED:', err.message); process.exit(1); });
