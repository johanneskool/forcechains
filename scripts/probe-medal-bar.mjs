#!/usr/bin/env node
/* Medal-bar probe (U5): after a win, is there a way to play the level again?
 *
 * The owner's complaint: "After a win it offers Share / WR Ghost / Next but not
 * another attempt — re-playing for silver and gold is the actual loop." So this
 * probe wins one real level (vault, height goal) with one real click-click move,
 * then judges the win bar itself, at 390x844 and 360x640:
 *
 *   - a visible Replay button exists below gold, and it is in front of Next
 *     (reading order: same row -> lower x; earlier row -> earlier anyway),
 *   - exactly one brass control: Replay wears `.action-win`, Next drops to
 *     `.action-secondary` while a tier is still open,
 *   - the bar fits: no clipped text, no horizontal page scroll, the whole bar
 *     inside the viewport, and the wrapped row count is printed,
 *   - pressing Replay really starts a new attempt: the bar is gone, the round's
 *     medal is back to 0, nothing is collapsed, the pile is back at its opening
 *     top, and the banked medal survived (progress is not erased),
 *   - at gold the bar has no Replay and Next keeps the brass (rendered through
 *     the game's own showStackAction at tier 3, not by faking a win),
 *   - no Silver/Gold reward word is added to the bar by the Replay work.
 *
 * Usage: node scripts/probe-medal-bar.mjs [baseUrl] [--level=vault]
 *   default is a local 127.0.0.1 server on an OS-assigned port serving dist/
 *   with the production CSP from dist/_headers; pass https://play.jkool.dev to
 *   judge the live build (it writes one real medal row there, so prefer local).
 * Exit 0 = the bar offers a replay and does what it says, 1 = a regression,
 * 2 = the level never reached a medal.
 */
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DIST = path.join(ROOT, 'dist');
const OUT = path.resolve(ROOT, '../artifacts');
const args = process.argv.slice(2);
const ARG_BASE = args.find(a => !a.startsWith('--')) || '';
const LEVEL = (args.find(a => a.startsWith('--level=')) || '--level=vault').split('=')[1];
const VIEWPORTS = [{ w: 390, h: 844 }, { w: 360, h: 640 }];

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
        // No community data: the WR Ghost button must not appear, so the bar this
        // probe measures is the one a new player sees.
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
      '--window-size=1280,900', '--disable-features=Translate,MediaRouter', 'about:blank'
    ], { stdio: ['ignore', 'pipe', 'pipe'] });
    let stderr = '';
    const timer = setTimeout(() => reject(new Error('Chromium launch timeout:\n' + stderr)), 20000);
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

// The bar as a player sees it: visible buttons in DOM order, their boxes, the
// brass ones, and whether the plaque clips or leaves the screen.
const BAR = `(() => {
  const bar = document.getElementById('stack-action');
  const vis = el => Boolean(el && !el.hidden && getComputedStyle(el).display !== 'none' && el.getBoundingClientRect().width > 0);
  const btns = [...bar.querySelectorAll('button')].filter(vis).map(b => {
    const r = b.getBoundingClientRect();
    return { label: (b.textContent || '').trim(), cls: [...b.classList].join(' '),
      x: +r.x.toFixed(1), y: +r.y.toFixed(1), w: +r.width.toFixed(1), h: +r.height.toFixed(1),
      font: getComputedStyle(b).fontSize, scrollW: b.scrollWidth, clientW: b.clientWidth };
  });
  const r = bar.getBoundingClientRect();
  return {
    shown: vis(bar),
    rect: { x: +r.x.toFixed(1), y: +r.y.toFixed(1), w: +r.width.toFixed(1), h: +r.height.toFixed(1),
      right: +r.right.toFixed(1), bottom: +r.bottom.toFixed(1) },
    btns,
    brass: btns.filter(b => b.cls.includes('action-win')).map(b => b.label),
    text: (bar.textContent || '').replace(/\\s+/g, ' ').trim(),
    clipped: bar.scrollWidth > bar.clientWidth + 1 || bar.scrollHeight > bar.clientHeight + 1,
    btnClipped: btns.filter(b => b.scrollW > b.clientW + 1).map(b => b.label),
    tier: (typeof stackRound !== 'undefined' ? stackRound?.medal : 0) || 0,
    vw: innerWidth, vh: innerHeight,
    docScrollW: document.documentElement.scrollWidth
  };
})()`;

const STATE = `(() => {
  const live = experiment.disks.filter(d => !d.hidden && !d.pinned);
  return {
    top: live.length ? +Math.min(...live.map(d => d.body.getPosition().y - d.radius)).toFixed(3) : null,
    disks: live.length,
    hand: stackHand.length,
    round: stackRound ? { start: +stackRound.start.toFixed(3), best: +stackRound.best.toFixed(3),
      placed: stackRound.placed, removed: stackRound.removed, medal: stackRound.medal,
      collapsed: Boolean(stackRound.collapsed) } : null,
    moving: Boolean(experiment.isMoving?.()),
    running: Boolean(experiment.running),
    banked: typeof levelMedal === 'function' ? levelMedal(currentPuzzle?.id) : null
  };
})()`;

// Pick a source disc and a drop point from the game's own geometry, exactly as
// probe-live-write.mjs does: the lowest basin for the drop, an edge disc on the
// top row for the lift.
const STEP = `(() => {
  const m = forceModel;
  const live = experiment.disks.filter(d => !d.hidden && !d.pinned);
  if (!live.length) return null;
  const radii = live.map(d => d.radius).sort((a, b) => a - b);
  const r = radii[Math.floor(radii.length / 2)];
  const right = chamberInnerRight();
  const top = currentPuzzle?.layout?.top ?? -2.2;
  const restAt = x => {
    try {
      const y = m.stackPlacementY(experiment.disks, x, top, r, right, top);
      return Number.isFinite(y) ? y : null;
    } catch { return null; }
  };
  let best = null;
  for (let x = m.chamber.left + r + 0.1; x < right - r; x += 0.1) {
    const y = restAt(x);
    if (y === null) continue;
    if (!best || y < best.y) best = { x, y };
  }
  if (best) {
    for (let x = best.x - 0.1; x <= best.x + 0.1; x += 0.02) {
      const y = restAt(x);
      if (y === null) continue;
      if (y < best.y) best = { x, y };
    }
    best = { x: +best.x.toFixed(2), y: +best.y.toFixed(2) };
  }
  const left = m.chamber.left;
  const ranked = live
    .map(d => ({ id: d.id, x: +d.body.getPosition().x.toFixed(2), y: +d.body.getPosition().y.toFixed(2) }))
    .sort((a, b) => a.y - b.y)
    .slice(0, 6)
    .sort((a, b) => Math.min(a.x - left, right - a.x) - Math.min(b.x - left, right - b.x));
  return { radius: +r.toFixed(3), drop: best, src: ranked[0], sources: ranked };
})()`;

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
    // An unfocused headless page never runs rAF, so the worker never settles and
    // no medal is ever banked (see probe-live-write.mjs).
    try { await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true }, sid); } catch { /* older Chrome */ }

    const click = async (x, y) => {
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y }, sid);
      await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 }, sid);
      await sleep(45);
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 }, sid);
    };
    const toScreen = (wx, wy) => evalJs(`(() => {
      const b = document.getElementById('board').getBoundingClientRect();
      return { x: b.left + (offsetX + ${wx} * scaleX) / ratio, y: b.top + (offsetY + ${wy} * scale) / ratio };
    })()`);
    const settle = async (maxMs = 16000) => {
      const t0 = Date.now();
      let s = await evalJs(STATE);
      while (Date.now() - t0 < maxMs) {
        try { await cdp.send('Page.captureScreenshot', { format: 'png' }, sid); } catch { /* best effort */ }
        s = await evalJs(STATE);
        if (!s.moving && !s.running) return s;
        await sleep(200);
      }
      return s;
    };
    // A cold page can still be executing its first frames: wait for the engines
    // the probe reads instead of assuming a fixed boot time.
    const booted = async (maxMs = 25000) => {
      const t0 = Date.now();
      while (Date.now() - t0 < maxMs) {
        try {
          const ok = await evalJs(`Boolean(typeof experiment !== 'undefined' && experiment?.disks?.length && typeof stackRound !== 'undefined' && stackRound)`);
          if (ok) return true;
        } catch { /* not booted yet */ }
        await sleep(300);
      }
      return false;
    };
    const shot = async name => {
      const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' }, sid);
      fs.mkdirSync(OUT, { recursive: true });
      const file = path.join(OUT, name);
      fs.writeFileSync(file, Buffer.from(data, 'base64'));
      return file;
    };
    const open = async () => {
      await cdp.send('Page.navigate', { url: `${BASE}/?stack=1&level=${encodeURIComponent(LEVEL)}` }, sid);
      await sleep(1200);
      if (!await booted()) throw new Error(`the page never booted a ${LEVEL} round at ${BASE}`);
      return settle();
    };

    console.log(`origin: ${BASE}  level: ${LEVEL}`);
    fs.mkdirSync(OUT, { recursive: true });

    for (const vp of VIEWPORTS) {
      const tag = `${vp.w}x${vp.h}`;
      console.log(`\n--- ${tag} ---`);
      await cdp.send('Emulation.setDeviceMetricsOverride', {
        width: vp.w, height: vp.h, deviceScaleFactor: 2, mobile: true
      }, sid);
      const start = await open();
      if (!start.round) { console.error(`FAIL: no stack round booted at ${tag}; nothing to measure`); process.exitCode = 2; return; }
      console.log(`start: top ${start.top}, ${start.disks} discs, round ${JSON.stringify(start.round)}`);

      const step = await evalJs(STEP);
      if (!step?.src || !step?.drop) { console.error(`FAIL: no usable disc or drop point at ${tag}`); process.exitCode = 2; return; }
      const srcPt = await toScreen(step.src.x, step.src.y);
      await click(srcPt.x, srcPt.y);
      await sleep(600);
      const lifted = await evalJs(STATE);
      note(lifted.hand > 0, `the lift took a disc into the tray (${lifted.hand} in hand)`);
      if (!lifted.hand) { console.error('FAIL: the lift never happened; cannot reach a win'); process.exitCode = 2; return; }
      const dropPt = await toScreen(step.drop.x, step.drop.y - 0.2);
      await click(dropPt.x, dropPt.y);
      const won = await settle();
      console.log(`after the move: ${JSON.stringify(won.round)}`);
      if (!won.round || won.round.medal < 1) {
        console.error(`FAIL: the move did not bank a medal at ${tag}; the bar cannot be judged`);
        process.exitCode = 2;
        return;
      }
      const bar = await evalJs(BAR);
      const file = await shot(`medal-bar-${tag}.png`);
      console.log(`bar: ${JSON.stringify(bar.rect)}  buttons: ${bar.btns.map(b => `${b.label}[${b.cls}]`).join(' | ')}`);
      console.log(`bar text: ${JSON.stringify(bar.text)}`);

      const replay = bar.btns.find(b => b.label === 'Replay');
      const next = bar.btns.find(b => /^Next/.test(b.label));
      note(bar.tier < 3, `the win is below gold (tier ${bar.tier})`);
      note(Boolean(replay), 'the bar offers Replay after a win below gold');
      note(Boolean(next), 'Next is still offered next to it');
      if (replay && next) {
        const before = replay.y < next.y - 1 || (Math.abs(replay.y - next.y) <= 1 && replay.x < next.x);
        note(before, `Replay is in front of Next (Replay ${replay.x},${replay.y} · Next ${next.x},${next.y})`);
      }
      note(bar.brass.length === 1 && bar.brass[0] === 'Replay',
        `exactly one brass control on the win bar, and it is Replay (${bar.brass.join(', ') || 'none'})`);
      note(next ? next.cls.includes('action-secondary') : false, 'Next wears the secondary styling while a tier is open');
      note(!bar.clipped && !bar.btnClipped.length, 'the bar does not clip its own content');
      note(bar.rect.x >= -0.5 && bar.rect.right <= bar.vw + 0.5 && bar.rect.y >= -0.5 && bar.rect.bottom <= bar.vh + 0.5,
        `the bar sits inside the ${tag} viewport (${bar.rect.right} <= ${bar.vw}, top ${bar.rect.y})`);
      note(bar.docScrollW <= bar.vw + 1, 'the extra button adds no horizontal page scroll');
      note(!/gold discs|silver discs/i.test(bar.text), 'the bar states the medal, not a reward ladder');
      const rows = new Set(bar.btns.map(b => Math.round(b.y))).size;
      console.log(`geometry: ${bar.btns.length} visible controls, ${rows} row(s), bar ${bar.rect.w}x${bar.rect.h} px, shot ${file}`);

      // 2. Press it: the bar must go, the round must restart, the banked medal stay.
      if (replay) {
        const bankedBefore = won.banked;
        await click(replay.x + replay.w / 2, replay.y + replay.h / 2);
        await sleep(400);
        const after = await settle();
        const afterBar = await evalJs(BAR);
        console.log(`after Replay: ${JSON.stringify(after.round)}, bar shown: ${afterBar.shown}, banked ${after.banked}`);
        note(!afterBar.shown, 'Replay closes the win bar');
        note(after.round && after.round.medal === 0, 'Replay starts a fresh round (round medal back to 0)');
        note(after.round && !after.round.collapsed, 'Replay does not leave the level collapsed');
        note(after.round && after.round.placed === 0 && after.round.removed === 0, 'Replay resets the move counters');
        note(typeof bankedBefore === 'number' && after.banked === bankedBefore,
          `the earned ${bankedBefore === 1 ? 'bronze' : bankedBefore === 2 ? 'silver' : 'gold'} medal survives the replay (banked ${after.banked})`);
        note(after.disks === start.disks, `the pile is back to ${start.disks} discs (${after.disks})`);
        note(after.top !== null && Math.abs(after.top - start.top) <= 0.05,
          `the board is back at its opening top (${start.top} -> ${after.top})`);

        // 3. The gold branch, rendered through the game's own bar at tier 3.
        const gold = await evalJs(`(() => {
          const saved = stackRound.medal;
          stackRound.medal = 3;
          showStackAction('medal');
          const bar = document.getElementById('stack-action');
          const btns = [...bar.querySelectorAll('button')].map(b => ({ label: b.textContent.trim(), cls: [...b.classList].join(' ') }));
          stackRound.medal = saved;
          showStackAction(null);
          return btns;
        })()`);
        console.log(`at tier 3 the bar would be: ${gold.map(b => `${b.label}[${b.cls}]`).join(' | ')}`);
        note(!gold.some(b => b.label === 'Replay'), 'no Replay once gold is banked — nothing is left to earn');
        const goldNext = gold.find(b => /^Next/.test(b.label));
        note(Boolean(goldNext && goldNext.cls.includes('action-win')), 'at gold, Next keeps the brass');
      }
    }
  } catch (err) {
    const msg = err?.message || String(err);
    console.error('probe error:', msg);
    // 2 is reserved for "the probe never got a level to judge", so a broken
    // boot is not reported as a UI regression.
    exitCode = /never booted/.test(msg) ? 2 : 1;
  } finally {
    try { cdp.close(); } catch { /* already closed */ }
    child.kill('SIGTERM');
    local?.server.close();
  }
  console.log(exitCode === 0 ? '\nmedal bar: ok' : `\nmedal bar: ${bad.length ? `${bad.length} failed assertion(s)` : 'probe error (nothing measured)'}`);
  process.exit(exitCode);
}

await main();
