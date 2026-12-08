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
 * Usage: node scripts/probe-goal-copy.mjs [baseUrl] [--level=roman] [--width=360]
 *   default is a local 127.0.0.1 server on an OS-assigned port serving dist/ with the
 *   production CSP from dist/_headers; pass https://play.jkool.dev to test live.
 *   --level=roman runs the masonry half (U7/U8): L14's prompt, the tier ladder in
 *   the Levels popover for all four masonry levels, and a real continuum collapse
 *   on L15 — whose tipping span is past the level's gold, so its plaque must say
 *   the tiers were cleared rather than name an unmet one (U9), and must still fit.
 *   --width= sets the viewport (390 default, 360 is the small-phone case).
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
const ARGV = process.argv.slice(2);
const ARG_LEVEL = (ARGV.find(a => a.startsWith('--level=')) || '--level=vault').slice('--level='.length);
const ARG_BASE = ARGV.find(a => !a.startsWith('--')) || '';
const ARG_WIDTH = Number((ARGV.find(a => a.startsWith('--width=')) || '').slice('--width='.length)) || 390;
const VIEWPORT = { w: ARG_WIDTH, h: ARG_WIDTH <= 360 ? 640 : 844 };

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

// --level=roman (U7): the same rule on the masonry side. L14 is the level whose
// prompt still spoke the ladder, and a real buckle on it is not reachable (the
// fracture test wants a springing voussoir at y > 7.15; nothing the player can
// press gets the lowest stone past ~5.9), so the failure line is rendered through
// the production path and a *real* continuum collapse is driven on L15 instead.
async function romanScenario({ cdp, BASE, note }) {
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

  const openLevel = async id => {
    await cdp.send('Page.navigate', { url: `${BASE}/?stack=1&level=${id}` }, sid);
    for (let i = 0; i < 80; i++) {
      await sleep(150);
      const ready = await evalJs(`Boolean(typeof puzzleSession !== 'undefined' && puzzleSession && typeof scale === 'number' && scale > 0 && typeof stackRound !== 'undefined' && stackRound)`);
      if (ready) return true;
    }
    return false;
  };
  const shotClip = async (name, sel) => {
    const rect = await evalJs(`(() => {
      const el = document.querySelector(${JSON.stringify(sel)});
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: Math.max(0, r.left - 2), y: Math.max(0, r.top - 2), width: Math.min(${VIEWPORT.w} - Math.max(0, r.left - 2), r.width + 4), height: r.height + 4 };
    })()`);
    if (!rect) return null;
    const { data } = await cdp.send('Page.captureScreenshot', { format: 'png', clip: { ...rect, scale: 1 } }, sid);
    const file = path.join(OUT, name);
    fs.writeFileSync(file, Buffer.from(data, 'base64'));
    return file;
  };
  const drag = async (from, to) => {
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: from.x, y: from.y, button: 'left', clickCount: 1 }, sid);
    await sleep(70);
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: (from.x + to.x) / 2, y: (from.y + to.y) / 2, button: 'left' }, sid);
    await sleep(70);
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: to.x, y: to.y, button: 'left' }, sid);
    await sleep(70);
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: to.x, y: to.y, button: 'left', clickCount: 1 }, sid);
  };
  const worldToPage = `(wx, wy) => {
    const br = document.getElementById('board').getBoundingClientRect();
    return { x: br.left + (offsetX + wx * scaleX) / ratio, y: br.top + (offsetY + wy * scale) / ratio };
  }`;

  // 1. L14 in play: the prompt names the mechanism, the tier stays with goalSentence.
  if (!await openLevel('roman')) throw new Error('L14 never reached a live continuum session');
  const play = await evalJs(READ);
  console.log(`build: ${play.stamp}`);
  console.log(`L14 in play: ${JSON.stringify(play.goalText)}`);
  note(play.goalShown, 'L14 shows a goal line');
  note(!REWARD.test(play.goalText), `L14 in play names no Silver/Gold: ${JSON.stringify(play.goalText)}`);
  note(/centering blocks/i.test(play.goalText), 'L14 names its mechanism (the centering blocks)');
  note(/bronze 4 removed/i.test(play.goalText), 'L14 still carries the next tier from goalSentence');
  note(!REWARD.test(play.visible), `no visible text on L14 in play says Silver or Gold: ${JSON.stringify(play.visible.slice(0, 200))}`);
  const playClip = await shotClip('goal-copy-roman-play-390.png', '#level-goal');
  if (playClip) {
    const px = ocr(playClip);
    if (!px.available) console.log('note: tesseract is not installed, the goal line was checked as DOM text only');
    else {
      console.log(`ocr (L14 in play): ${JSON.stringify(px.text)}`);
      note(!REWARD.test(px.text), 'the L14 goal-line pixels carry no Silver/Gold (OCR)');
      note(/centering/i.test(px.text), 'OCR read the L14 goal line, so that assertion is not vacuous');
    }
    const full = await cdp.send('Page.captureScreenshot', { format: 'png' }, sid);
    fs.writeFileSync(path.join(OUT, 'goal-copy-roman-play-full-390.png'), Buffer.from(full.data, 'base64'));
  }

  // 2. The Levels popover is where the full ladder lives (U1 moved it there; U8
  //    found that app.js answered the four masonry ids with prose instead, so
  //    L12-L16 showed no silver/gold target anywhere). Every masonry level must
  //    now read the three targets in its own unit, and the screen in play must
  //    still show none of them.
  const LADDERS = {
    lintel: 'Bronze 3 \u00b7 Silver 3.6 \u00b7 Gold 4.6 span',
    roman: 'Bronze 4 \u00b7 Silver 5 \u00b7 Gold 6 \u2014 4 supports out, then a load per tier',
    wedge: 'Bronze 2 \u00b7 Silver 2.8 \u00b7 Gold 3.5 span',
    cushion: 'Bronze +0.6 \u00b7 Silver +1.3 \u00b7 Gold +2 discs'
  };
  for (const id of Object.keys(LADDERS)) {
    if (!await openLevel(id)) throw new Error(`${id} never reached a live session`);
    const inPlay = await evalJs(READ);
    note(!REWARD.test(inPlay.visible), `${id} in play shows no Silver/Gold anywhere on screen: ${JSON.stringify(inPlay.visible.slice(0, 160))}`);
    await evalJs(`document.getElementById('levels-button')?.click()`);
    await sleep(400);
    let open = await evalJs(POP);
    if (!open) {
      await evalJs(`document.getElementById('levels-menu')?.showPopover?.()`);
      await sleep(300);
      open = await evalJs(POP);
    }
    console.log(`${id} popover ladder: ${JSON.stringify(open?.text)} (${open ? `${open.w}x${open.h} px, ${open.lines} line(s), row ${open.rowH} px` : 'no active node'})`);
    note(Boolean(open), `${id}: the Levels popover has an active row to measure`);
    if (open) {
      // Live rows append the world record once a level has five clears, so the
      // ladder is the prefix and a "· WR …" suffix is allowed, nothing else.
      const suffix = open.text.slice(LADDERS[id].length);
      note(open.text.startsWith(LADDERS[id]) && (suffix === '' || /^ \u00b7 WR /.test(suffix)),
        `${id}: the popover carries the ladder in its own unit (${JSON.stringify(open.text)})`);
      note(/Bronze/.test(open.text) && /Silver/.test(open.text) && /Gold/.test(open.text), `${id}: all three tier names are on screen`);
      note(!open.clipped, `${id}: the ladder tag is not clipped horizontally`);
      note(open.lines <= 3, `${id}: the ladder fits in ${open.lines} line(s), not a paragraph`);
      note(open.rowH <= 96, `${id}: the row stays ${open.rowH} px tall (min-height is 44)`);
      note(open.menuScrolls === false, `${id}: the popover itself does not scroll sideways`);
      note(open.pageScroll === false, `${id}: the page does not scroll sideways with the popover open`);
      await evalJs(`document.getElementById('levels-menu')?.hidePopover?.()`);
      await sleep(200);
    }
  }
  if (!await openLevel('roman')) throw new Error('L14 reload failed');

  // 3. Can a real buckle be driven? Tap out the four centering blocks, then drop
  //    both heavy loads onto the crown from the top of the board.
  const geo = await evalJs(`(() => {
    const toPage = ${worldToPage};
    const s = puzzleSession;
    return {
      scaf: s.world.bodies.filter(b => b.tag?.startsWith('scaf') && !b.removed).map(b => toPage(s.world.bodyCenter(b).x, s.world.bodyCenter(b).y)),
      loads: s.world.bodies.filter(b => b.tag?.startsWith('load')).map(b => toPage(s.world.bodyCenter(b).x, s.world.bodyCenter(b).y)),
      crown: toPage(5.77, 0.8)
    };
  })()`);
  for (const pt of geo.scaf) { await click(cdp, sid, pt.x, pt.y); await sleep(500); }
  for (const pt of geo.loads) { await drag(pt, geo.crown); await sleep(1200); }
  let buckled = null, lowestY = 0;
  for (let i = 0; i < 25; i++) {
    await sleep(200);
    const st = await evalJs(`(() => {
      const s = puzzleSession; let low = 0;
      for (const b of s.world.bodies) if (b.tag?.startsWith('v')) { const c = s.world.bodyCenter(b); if (c.y > low) low = c.y; }
      return { frac: Boolean(s.fractured), collapsed: Boolean(stackRound?.collapsed), low: Math.round(low * 100) / 100 };
    })()`);
    if (st.low > lowestY) lowestY = st.low;
    if (st.frac) { buckled = st; break; }
  }
  const afterAttempt = await evalJs(READ);
  console.log(`L14 buckle attempt: ${JSON.stringify({ buckled: Boolean(buckled), maxLowestVoussoirY: lowestY, threshold: 7.15, removed: afterAttempt.visible.match(/(\\d+) removed/)?.[1] || null })}`);
  if (buckled) {
    note(!REWARD.test(afterAttempt.goalText), `a real L14 buckle's goal line names no Silver/Gold: ${JSON.stringify(afterAttempt.goalText)}`);
  } else {
    console.log('not observed: L14 did not buckle (all four centering blocks out and both loads dropped on the crown); the failure line below is rendered through the production path instead');
  }

  // 4. L14's failure line, at the start of a fresh round, through the same calls
  //    a buckle makes (paste copy in app.js's onFracture).
  if (!await openLevel('roman')) throw new Error('L14 reload failed');
  await evalJs(`(() => {
    stackRound.collapsed = true;
    stackCollapseNote = collapseNoteText('arch_buckle', currentPuzzle);
    showStackAction('collapse');
    return true;
  })()`);
  await sleep(300);
  const failed = await evalJs(READ);
  console.log(`L14 failure line: ${JSON.stringify(failed.goalText)}`);
  console.log(`L14 failure plaque: ${JSON.stringify(failed.actionText)}`);
  note(failed.actionShown && /^Collapsed:/.test(failed.actionText), 'the L14 failure screen shows the collapse plaque');
  note(/arch buckled/i.test(failed.actionText), 'the plaque names the mechanism (the arch buckled)');
  note(!REWARD.test(failed.goalText), `L14's failure line names no Silver/Gold: ${JSON.stringify(failed.goalText)}`);
  note(/centering blocks/i.test(failed.goalText), 'the failure line is the mechanism prompt, not the ladder');
  note(!REWARD.test(failed.visible), `no visible text on the L14 failure screen says Silver or Gold: ${JSON.stringify(failed.visible.slice(0, 220))}`);
  const failClip = await shotClip('goal-copy-roman-collapse-390.png', '#level-goal');
  if (failClip) {
    const px = ocr(failClip);
    if (px.available) {
      console.log(`ocr (L14 failure line): ${JSON.stringify(px.text)}`);
      note(!REWARD.test(px.text), 'the L14 failure line pixels carry no Silver/Gold (OCR)');
    }
    const full = await cdp.send('Page.captureScreenshot', { format: 'png' }, sid);
    fs.writeFileSync(path.join(OUT, 'goal-copy-roman-collapse-full-390.png'), Buffer.from(full.data, 'base64'));
  }

  // 5. A real continuum collapse: the Soft Wedge tips when its slab is slid past
  //    the cliff edge. This is the render path (showStackAction('collapse') from
  //    onFracture), driven by the game rather than by hand.
  if (!await openLevel('wedge')) throw new Error('L15 never reached a live continuum session');
  const wedge = await evalJs(`(() => {
    const toPage = ${worldToPage};
    const s = puzzleSession;
    const slab = s.world.bodies.find(b => b.tag === 'slab');
    return { slab: toPage(s.world.bodyCenter(slab).x, s.world.bodyCenter(slab).y), tip: toPage(6.4, 5.54) };
  })()`);
  await drag(wedge.slab, wedge.tip);
  let tipped = null;
  for (let i = 0; i < 50; i++) {
    await sleep(200);
    const st = await evalJs(READ);
    if (st.collapsed) { tipped = st; break; }
  }
  if (!tipped) {
    console.log('FAIL: the Soft Wedge did not tip; no real continuum collapse to measure');
    note(false, 'a real continuum collapse was driven (L15 slab tipped off the edge)');
  } else {
    await sleep(300);
    const t = await evalJs(READ);
    console.log(`L15 collapse goal line: ${JSON.stringify(t.goalText)}`);
    console.log(`L15 collapse plaque: ${JSON.stringify(t.actionText)}`);
    console.log(`L15 collapse screen (verbatim, plaque included): ${JSON.stringify(t.visible.slice(0, 260))}`);
    note(/tipped off the edge/i.test(t.actionText), 'the L15 plaque names the mechanism (the slab tipped off the edge)');
    note(!REWARD.test(t.goalText), `the goal line above a real continuum collapse names no Silver/Gold: ${JSON.stringify(t.goalText)}`);
    note(/stone slab over the abyss/i.test(t.goalText), 'the line above the board is the level prompt alone on a collapse');
    // U9: the tipping span is past the level's gold, so the plaque must not
    // name a tier it already cleared. The check is bound to the measured score,
    // not to a remembered number, so it cannot pass on the wrong state.
    const fact = await evalJs(`(() => {
      const lv = puzzleCatalog.getLevel('wedge');
      const score = Number(stackRound?.continuumScore);
      return { score: Number.isFinite(score) ? +score.toFixed(2) : null, gold: lv?.goal?.gold ?? null };
    })()`);
    const overshot = Number.isFinite(fact.score) && Number.isFinite(fact.gold) && fact.score >= fact.gold;
    if (overshot) {
      note(/every tier was already cleared/i.test(t.actionText),
        `a collapse at ${fact.score} span (gold ${fact.gold}) says the tiers were cleared: ${JSON.stringify(t.actionText)}`);
      note(!/(bronze|silver|gold)/i.test(t.actionText),
        'that plaque names no tier as an unmet target (U1 holds on the overshoot too)');
      const box = await evalJs(`(() => {
        const el = document.getElementById('stack-action');
        const r = el.getBoundingClientRect();
        const n = el.querySelector('.action-note');
        const nr = n ? n.getBoundingClientRect() : null;
        const ur = document.getElementById('undo-button')?.getBoundingClientRect();
        return {
          w: +r.width.toFixed(1), h: +r.height.toFixed(1), right: +r.right.toFixed(1), bottom: +r.bottom.toFixed(1),
          noteClippedH: n ? n.scrollWidth > n.clientWidth + 1 : null,
          noteClippedV: n ? n.scrollHeight > n.clientHeight + 1 : null,
          noteInside: Boolean(nr && nr.left >= r.left - .5 && nr.right <= r.right + .5 && nr.bottom <= r.bottom + .5),
          clearOfDock: ur ? +(ur.y - r.bottom).toFixed(1) : null,
          inViewport: r.left >= -.5 && r.right <= innerWidth + .5 && r.bottom <= innerHeight + .5
        };
      })()`);
      console.log(`L15 overshoot plaque: ${JSON.stringify(box)}`);
      note(box.inViewport && box.noteInside && !box.noteClippedH && !box.noteClippedV,
        'the longer cleared sentence fits the plaque without clipping');
      note(box.clearOfDock === null || box.clearOfDock >= 0, `the plaque still clears the dock by ${box.clearOfDock} px`);
    } else {
      console.log(`note: the wedge tipped at ${fact.score} span, below gold ${fact.gold}; the overshoot copy was not exercised this run`);
    }
    const tipClip = await shotClip('goal-copy-wedge-collapse-390.png', '#level-goal');
    if (tipClip) {
      const px = ocr(tipClip);
      if (px.available) {
        console.log(`ocr (L15 collapse goal line): ${JSON.stringify(px.text)}`);
        note(!REWARD.test(px.text), 'the goal-line pixels above a real continuum collapse carry no Silver/Gold (OCR)');
      }
      const full = await cdp.send('Page.captureScreenshot', { format: 'png' }, sid);
      fs.writeFileSync(path.join(OUT, 'goal-copy-wedge-collapse-full-390.png'), Buffer.from(full.data, 'base64'));
    }
  }
}

// --level=rescue (U10): L3 is the only level whose bronze is words, not a
// number (goal.bronze is the sentinel 99). The popover must still call that row
// Bronze so a player scanning for their first target finds one, and in play U1's
// rule still holds: one tier on the line, and no Silver/Gold beside a failure.
async function rescueScenario({ cdp, BASE, note }) {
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
  await cdp.send('Page.navigate', { url: `${BASE}/?stack=1&level=rescue` }, sid);
  let ready = false;
  for (let i = 0; i < 80; i++) {
    await sleep(150);
    ready = await evalJs(`Boolean(typeof puzzleSession !== 'undefined' && puzzleSession && typeof stackRound !== 'undefined' && stackRound)`);
    if (ready) break;
  }
  if (!ready) throw new Error('L3 rescue never reached a live session');

  const play = await evalJs(READ);
  // "gold disc" is the amber target on the board, not a medal (same strip the
  // unit test applies); everything else on the play line must name one tier.
  const playLine = String(play.goalText || '').replace(/\bgold disc\b/gi, '');
  console.log(`build: ${play.stamp}`);
  console.log(`L3 in play: ${JSON.stringify(play.goalText)}`);
  note(play.goalShown, 'L3 shows a goal line');
  note(/bronze/i.test(playLine), `in play L3 names its bronze target: ${JSON.stringify(play.goalText)}`);
  note(!REWARD.test(playLine), `in play L3 names no Silver/Gold beside the prompt: ${JSON.stringify(play.goalText)}`);

  await evalJs(`document.getElementById('levels-button')?.click()`);
  await sleep(400);
  let open = await evalJs(POP);
  if (!open) {
    await evalJs(`document.getElementById('levels-menu')?.showPopover?.()`);
    await sleep(300);
    open = await evalJs(POP);
  }
  console.log(`L3 popover ladder: ${JSON.stringify(open?.text)} (${open ? `${open.w}x${open.h} px, ${open.lines} line(s), row ${open.rowH} px` : 'no active node'})`);
  note(Boolean(open), 'L3: the Levels popover has an active row to measure');
  if (open) {
    const WANT = 'Bronze: free the amber disc \u00b7 Silver \u22644 \u00b7 Gold \u22642 pulls';
    const suffix = open.text.slice(WANT.length);
    note(open.text.startsWith(WANT) && (suffix === '' || /^ \u00b7 WR /.test(suffix)),
      `L3: the popover labels the amber-disc bronze and keeps the harder pulls ladder: ${JSON.stringify(open.text)}`);
    note(/Bronze/.test(open.text) && /Silver/.test(open.text) && /Gold/.test(open.text),
      'L3: all three tier names are on screen');
    note(open.lines <= 3, `L3: the ladder fits in ${open.lines} line(s)`);
    note(!open.clipped, 'L3: the ladder tag is not clipped horizontally');
    note(open.menuScrolls === false, 'L3: the popover does not scroll sideways');
    note(open.pageScroll === false, 'L3: the page does not scroll sideways with the popover open');
    const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' }, sid);
    fs.writeFileSync(path.join(OUT, `goal-copy-rescue-popover-${VIEWPORT.w}.png`), Buffer.from(data, 'base64'));
    await evalJs(`document.getElementById('levels-menu')?.hidePopover?.()`);
  }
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

// One popover row, measured: what it says and whether it fits its box.
const POP = `(() => {
  const active = document.querySelector('.level-node.active .node-goal');
  const row = document.querySelector('.level-node.active');
  const menu = document.getElementById('levels-menu');
  if (!active || !row) return null;
  const r = active.getBoundingClientRect();
  const rr = row.getBoundingClientRect();
  const cs = getComputedStyle(active);
  const line = parseFloat(cs.lineHeight) || (parseFloat(cs.fontSize) * 1.25) || 12;
  return {
    text: (active.textContent || '').replace(/\\s+/g, ' ').trim(),
    w: Math.round(r.width * 10) / 10,
    h: Math.round(r.height * 10) / 10,
    lines: Math.max(1, Math.round(r.height / line)),
    clipped: r.right > rr.right + 1 || active.scrollWidth > active.clientWidth + 1,
    rowH: Math.round(rr.height * 10) / 10,
    menuScrolls: menu ? menu.scrollWidth > menu.clientWidth + 1 : null,
    pageScroll: document.documentElement.scrollWidth > innerWidth + 1
  };
})()`;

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
    if (ARG_LEVEL === 'roman') {
      await romanScenario({ cdp, BASE, note });
      if (bad.length) {
        exitCode = 1;
        console.error(`\nFAIL @ ${BASE}`);
      } else {
        console.log(`\nok   masonry goal copy holds @ ${BASE}`);
      }
      process.exitCode = exitCode;
      return;
    }
    if (ARG_LEVEL === 'rescue') {
      await rescueScenario({ cdp, BASE, note });
      if (bad.length) {
        exitCode = 1;
        console.error(`\nFAIL @ ${BASE}`);
      } else {
        console.log(`\nok   rescue goal copy holds @ ${BASE}`);
      }
      process.exitCode = exitCode;
      return;
    }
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
