#!/usr/bin/env node
/* Build-pill probe (U6): does a tab open on an old build learn that a new one shipped?
 *
 * The owner's complaint: nothing polls the stamped build id, so a tab open across a
 * push keeps running old JS indefinitely — a fixed bug still looks broken. This probe
 * serves dist/ from 127.0.0.1 (production CSP from dist/_headers), stamps the page the
 * way deploy.yml does, boots one real vault round at 390x844 and 360x640, then:
 *
 *   - holds the same build for >2 poll periods: no pill (no false positive),
 *   - flips /build.txt to a new SHA ("the push") and waits: the pill appears,
 *   - the pill is inside the viewport, does not clip, does not scroll the page
 *     horizontally, and does not overlap any control (dock, plaque, goal line,
 *     telemetry banner, hint, top tools),
 *   - the game state is byte-identical before/after the pill (pile top, disc count,
 *     round counters, medal, collapsed, running/moving),
 *   - clicking it reloads into the new build, whose stamp names the new SHA and whose
 *     pill is hidden again.
 *
 * Usage: node scripts/probe-build-pill.mjs [baseUrl] [--dist=/path/to/dist]
 *   default: a local 127.0.0.1 server on an OS-assigned port serving ./dist.
 *   --dist points the local server at another tree (used to prove the probe fails
 *   against the build it replaces).
 * Exit 0 = the pill appears and the tab learns a new build; 1 = a regression;
 * 2 = the page never booted a round (nothing measurable).
 */
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const OUT = path.resolve(ROOT, '../artifacts');
const args = process.argv.slice(2);
const ARG_BASE = args.find(a => !a.startsWith('--')) || '';
const DIST = path.resolve((args.find(a => a.startsWith('--dist=')) || `--dist=${path.join(ROOT, 'dist')}`).split('=')[1]);
const VIEWPORTS = [{ w: 390, h: 844 }, { w: 360, h: 640 }];
const POLL_MS = 1000;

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

// deploy.yml's two substitutions, applied per request so the probe can "push":
// the deployed page and /build.txt are the only things that change.
function startStaticServer() {
  return new Promise(resolve => {
    const csp = readProdCsp();
    const served = { stamp: 'deadbee', build: 'deadbee', hits: 0 };
    const server = http.createServer((req, res) => {
      const urlPath = (req.url || '/').split('?')[0];
      if (urlPath.startsWith('/api/')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ updatedAt: new Date().toISOString(), levels: {} }));
        return;
      }
      if (urlPath === '/build.txt') {
        served.hits += 1;
        res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-cache' });
        res.end(`${served.build}\n`);
        return;
      }
      const rel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
      const full = path.join(DIST, rel);
      if (!full.startsWith(DIST) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) {
        res.writeHead(404); res.end('Not found'); return;
      }
      const headers = { 'Content-Type': MIME[path.extname(full)] || 'application/octet-stream' };
      if (csp) headers['Content-Security-Policy'] = csp;
      let body = fs.readFileSync(full);
      if (rel === 'index.html') {
        body = Buffer.from(body.toString('utf8').replace(
          'id="build-stamp">Build · local dev<',
          `id="build-stamp">Build · ${served.stamp} · 2026-12-08 06:00 UTC<`));
      }
      res.writeHead(200, headers);
      res.end(body);
    });
    server.listen(0, '127.0.0.1', () => {
      resolve({ server, served, baseUrl: `http://127.0.0.1:${server.address().port}` });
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
    banked: typeof levelMedal === 'function' ? levelMedal(currentPuzzle?.id) : null,
    stamp: (document.getElementById('build-stamp')?.textContent || '').trim()
  };
})()`;

// What a player sees: the pill itself, plus every control it must not sit on.
const PILL = `(() => {
  const vis = el => Boolean(el && !el.hidden && getComputedStyle(el).display !== 'none' && el.getBoundingClientRect().width > 0);
  const box = el => { const r = el.getBoundingClientRect();
    return { x: +r.x.toFixed(1), y: +r.y.toFixed(1), w: +r.width.toFixed(1), h: +r.height.toFixed(1),
      right: +r.right.toFixed(1), bottom: +r.bottom.toFixed(1) }; };
  const pill = document.getElementById('build-pill');
  const cs = pill ? getComputedStyle(pill) : null;
  const others = ['#undo-button', '#reset', '#stack-action', '#level-goal', '#telemetry-banner',
    '#hint', '.top-tools', '#levels-menu'].map(sel => {
    const el = document.querySelector(sel);
    return el && vis(el) ? { sel, box: box(el) } : null;
  }).filter(Boolean);
  const pr = pill ? pill.getBoundingClientRect() : null;
  const overlaps = pr ? others.filter(o => !(pr.right <= o.box.x || pr.x >= o.box.right ||
    pr.bottom <= o.box.y || pr.y >= o.box.bottom)).map(o => o.sel) : [];
  return {
    present: Boolean(pill),
    hidden: pill ? pill.hidden : null,
    visible: vis(pill),
    text: pill ? (pill.textContent || '').trim() : '',
    tag: pill ? pill.tagName : '',
    type: pill ? pill.getAttribute('type') : '',
    box: pr ? box(pill) : null,
    font: cs ? cs.fontSize : '',
    bg: cs ? cs.backgroundColor : '',
    clipped: pill ? pill.scrollWidth > pill.clientWidth + 1 || pill.scrollHeight > pill.clientHeight + 1 : null,
    overlaps,
    vw: innerWidth, vh: innerHeight,
    docScrollW: document.documentElement.scrollWidth
  };
})()`;

// Every control the pill could plausibly cover, found generically so a future
// button cannot be added into the corner unnoticed.
const OVERLAP = `(() => {
  const vis = el => { const r = el.getBoundingClientRect(); const cs = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none'; };
  const pill = document.getElementById('build-pill');
  if (!pill || pill.hidden) return { hidden: true };
  const pr = pill.getBoundingClientRect();
  const hits = [];
  for (const el of document.querySelectorAll('button, input, select, textarea, summary, a[href]')) {
    if (el === pill || pill.contains(el) || !vis(el)) continue;
    const r = el.getBoundingClientRect();
    if (pr.right <= r.left || pr.left >= r.right || pr.bottom <= r.top || pr.top >= r.bottom) continue;
    hits.push(el.id || el.tagName.toLowerCase() + '.' + [...el.classList].join('.'));
  }
  return { hidden: false, hits, rect: { x: +pr.x.toFixed(1), y: +pr.y.toFixed(1),
    w: +pr.width.toFixed(1), h: +pr.height.toFixed(1), right: +pr.right.toFixed(1), bottom: +pr.bottom.toFixed(1) },
    vw: innerWidth, vh: innerHeight, docScrollW: document.documentElement.scrollWidth };
})()`;

async function main() {
  let local = null;
  let BASE = ARG_BASE;
  if (!BASE) {
    local = await startStaticServer();
    BASE = local.baseUrl;
  }
  const served = local?.served || {};
  const { child, wsUrl } = await launchChromium();
  const cdp = await Cdp.connect(wsUrl);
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
    try { await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true }, sid); } catch { /* older Chrome */ }

    const shot = async name => {
      const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' }, sid);
      fs.mkdirSync(OUT, { recursive: true });
      const file = path.join(OUT, name);
      fs.writeFileSync(file, Buffer.from(data, 'base64'));
      return file;
    };
    const booted = async (maxMs = 30000) => {
      const t0 = Date.now();
      while (Date.now() - t0 < maxMs) {
        try {
          if (await evalJs('Boolean(typeof experiment !== "undefined" && experiment?.disks?.length && typeof stackRound !== "undefined" && stackRound)')) return true;
        } catch { /* not booted yet */ }
        await sleep(300);
      }
      return false;
    };
    const bootedSandbox = async (maxMs = 30000) => {
      const t0 = Date.now();
      while (Date.now() - t0 < maxMs) {
        try {
          if (await evalJs('Boolean(typeof experiment !== "undefined" && experiment?.disks?.length)')) return true;
        } catch { /* not booted yet */ }
        await sleep(300);
      }
      return false;
    };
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
    const waitPill = async (maxMs) => {
      const t0 = Date.now();
      while (Date.now() - t0 < maxMs) {
        const p = await evalJs(PILL);
        if (p.visible) return p;
        await sleep(120);
      }
      return evalJs(PILL);
    };
    const click = async (x, y) => {
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y }, sid);
      await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 }, sid);
      await sleep(45);
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 }, sid);
    };

    console.log(`origin: ${BASE}  dist: ${path.relative(process.cwd(), DIST) || '.'}`);
    fs.mkdirSync(OUT, { recursive: true });

    for (const vp of VIEWPORTS) {
      const tag = `${vp.w}x${vp.h}`;
      console.log(`\n--- ${tag} ---`);
      // Fresh "deployment": page says deadbee, /build.txt says deadbee.
      served.stamp = 'deadbee';
      served.build = 'deadbee';
      served.hits = 0;
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: vp.w, height: vp.h, deviceScaleFactor: 2, mobile: true }, sid);
      await cdp.send('Page.navigate', { url: `${BASE}/?stack=1&level=vault&buildpoll=${POLL_MS}` }, sid);
      await sleep(1200);
      if (!await booted()) { console.error(`FAIL: the page never booted a vault round at ${tag}`); process.exitCode = 2; return; }
      const s0 = await settle();
      console.log(`boot: ${JSON.stringify(s0)}`);

      const before = await evalJs(PILL);
      note(before.present, `${tag}: #build-pill exists in the shipped markup`);
      note(before.hidden === true && before.visible === false, `${tag}: the pill starts hidden`);
      note(before.tag === 'BUTTON' && before.type === 'button', `${tag}: the pill is a real <button type=button>`);
      note(/reload/i.test(before.text), `${tag}: the pill says what it does (${JSON.stringify(before.text)})`);

      // Same build for 2.4 poll periods: nothing may appear.
      await sleep(POLL_MS * 2.4);
      const same = await evalJs(PILL);
      note(same.visible === false, `${tag}: holding the same build for 2.4 polls shows no pill`);
      const hitsBefore = served.hits;
      note(hitsBefore > 0, `${tag}: the tab actually polled /build.txt (${hitsBefore} requests)`);

      // The push.
      if (!local) {
        console.log('  (no --dist push against a live origin: the reload half is not measurable here)');
        continue;
      }
      served.build = 'feedfac';
      served.stamp = 'feedfac';
      const pill = await waitPill(local ? 6000 : 240000);
      note(pill.visible === true, `${tag}: the pill appears after the new build ships`);
      if (!pill.visible) { const f = await shot(`build-pill-${tag}-missing.png`); console.log(`  screenshot: ${f}`); continue; }

      note(!pill.clipped, `${tag}: no clipped label (${pill.box.w}x${pill.box.h})`);
      note(pill.box.x >= 0 && pill.box.y >= 0 && pill.box.right <= pill.vw && pill.box.bottom <= pill.vh,
        `${tag}: the pill sits inside the viewport (${JSON.stringify(pill.box)} of ${pill.vw}x${pill.vh})`);
      note(pill.docScrollW <= pill.vw + 1, `${tag}: the pill adds no horizontal page scroll (${pill.docScrollW} of ${pill.vw})`);
      note(pill.overlaps.length === 0, `${tag}: no control is covered by the pill (${pill.overlaps.join(', ') || 'none'})`);
      note(pill.bg !== 'rgba(0, 0, 0, 0)', `${tag}: the pill has its own surface (${pill.bg}, ${pill.font})`);

      // Game state must be untouched by the poll itself.
      const s1 = await evalJs(STATE);
      const sameRound = JSON.stringify(s0.round) === JSON.stringify(s1.round);
      note(sameRound, `${tag}: the round is untouched (${JSON.stringify(s1.round)})`);
      note(s0.disks === s1.disks && s0.hand === s1.hand && s0.banked === s1.banked && s0.running === s1.running,
        `${tag}: pile/table state untouched (${s1.disks} discs, ${s1.hand} in hand, banked ${s1.banked}, running ${s1.running})`);
      note(s0.top !== null && s1.top !== null && Math.abs(s0.top - s1.top) <= 0.01,
        `${tag}: pile top unmoved (${s0.top} -> ${s1.top})`);

      const file = await shot(`build-pill-${tag}.png`);
      console.log(`  screenshot: ${file}`);

      // Pressing it must land on the new build, with no pill of its own.
      await click(pill.box.x + pill.box.w / 2, pill.box.y + pill.box.h / 2);
      await sleep(1500);
      if (!await booted()) { console.error(`FAIL: the reload dropped the round at ${tag}`); process.exitCode = 2; return; }
      const after = await evalJs(PILL);
      const s2 = await evalJs(STATE);
      note(/feedfac/.test(s2.stamp), `${tag}: the reloaded page is the new build (${JSON.stringify(s2.stamp)})`);
      note(after.visible === false && after.hidden === true, `${tag}: the new build shows no pill`);
    }
    // The sandbox face (forcechains.jkool.dev) carries the same app.js: one desktop
    // pass proves the pill is a chrome element there too, not a stack-game-only extra.
    console.log('\n--- 1280x900 sandbox ---');
    served.stamp = 'deadbee';
    served.build = 'deadbee';
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false }, sid);
    await cdp.send('Page.navigate', { url: `${BASE}/?buildpoll=${POLL_MS}` }, sid);
    await sleep(1500);
    if (!await bootedSandbox()) { console.error('FAIL: the sandbox never booted'); process.exitCode = 2; return; }
    const sbState = `(() => ({ disks: experiment.disks.filter(d => !d.hidden && !d.pinned).length,
      running: Boolean(experiment.running), moving: Boolean(experiment.isMoving?.()) }))()`;
    // Let the cold pile settle before snapshotting: a 800-disc load culls discs for a
    // second or two, and that is the boot, not the pill.
    const sbSettle = async (maxMs = 20000) => {
      const t0 = Date.now();
      let st = await evalJs(sbState);
      while (Date.now() - t0 < maxMs && (st.running || st.moving)) {
        try { await cdp.send('Page.captureScreenshot', { format: 'png' }, sid); } catch { /* best effort */ }
        await sleep(250);
        st = await evalJs(sbState);
      }
      return st;
    };
    const sb0 = await sbSettle();
    await sleep(POLL_MS * 2.4);
    const sbSame = await evalJs(OVERLAP);
    note(sbSame.hidden === true, '1280x900 sandbox: holding the same build shows no pill');
    if (local) { served.build = 'feedfac'; served.stamp = 'feedfac'; }
    const sbPill = await waitPill(6000);
    note(sbPill.visible === true, '1280x900 sandbox: the pill appears after the new build ships');
    if (sbPill.visible) {
      const o = await evalJs(OVERLAP);
      note(o.hits.length === 0, `1280x900 sandbox: no control is covered (${o.hits.join(', ') || 'none'})`);
      note(o.rect.right <= o.vw && o.rect.bottom <= o.vh && o.docScrollW <= o.vw + 1,
        `1280x900 sandbox: the pill fits (${JSON.stringify(o.rect)})`);
      const sb1 = await evalJs(sbState);
      note(sb0.disks === sb1.disks && sb0.running === sb1.running,
        `1280x900 sandbox: the sim is untouched (${sb0.disks} -> ${sb1.disks} discs, running ${sb0.running} -> ${sb1.running})`);
      console.log(`  screenshot: ${await shot('build-pill-1280x900-sandbox.png')}`);
    }

    if (local) local.server.close();
    if (bad.length) {
      console.log(`\n${bad.length} assertion(s) failed`);
      process.exitCode = 1;
    } else {
      console.log('\nbuild pill OK');
      process.exitCode = 0;
    }
  } finally {
    try { cdp.close(); } catch { /* ignore */ }
    try { child.kill('SIGKILL'); } catch { /* ignore */ }
  }
}

main().catch(err => { console.error('probe crashed:', err.message); process.exitCode = 2; });
