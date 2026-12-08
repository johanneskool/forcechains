/* Plays one real puzzle on a given origin and reports what actually happened.
 *
 * Purpose: prove the live telemetry write path end to end. A medal on play.jkool.dev
 * that is visible in /api/records afterwards means the browser POSTed to
 * /api/telemetry and D1 accepted the row into `scores`; a 204 on the POST alone
 * proves nothing, because the collector swallows storage errors by design.
 *
 * The interaction is the two-click one a player uses: click a disc (it joins the
 * 3-slot tray), click where it should land. Coordinates come from the game's own
 * projection and from stackPlacementY(), so nothing is hard-coded per level.
 *
 * usage:
 *   node scripts/probe-live-write.mjs                                  # local dist/ on :8123
 *   node scripts/probe-live-write.mjs https://play.jkool.dev           # live write path
 *   node scripts/probe-live-write.mjs https://play.jkool.dev 2 vault   # 2 attempts
 *
 * env overrides (for reproducing a specific placement):
 *   SRC_ID=<disc id>  DROP_X=<world x>  DROP_OFF=<spawn height above the resting point>
 *
 * Headless caveat: an unfocused headless page never runs rAF, so the physics worker
 * stays `running` forever and updateStackRound() never scores. Focus emulation plus
 * one forced frame per poll is what makes the round settle — without it the board
 * looks correct and no medal is ever banked.
 *
 * Exit code is 0 only when a medal was banked.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';

const origin = process.argv[2] || 'http://127.0.0.1:8123';
const attempts = Number(process.argv[3] || 3);
const levelId = process.argv[4] || 'vault';
const bin = process.env.CHROME_BIN || 'chromium';
const profile = `/tmp/probe-live-write-${process.pid}`;

const child = spawn(bin, [
  '--headless=new', `--user-data-dir=${profile}`, '--remote-debugging-port=0',
  '--no-sandbox', '--disable-dev-shm-usage', '--use-gl=angle',
  '--use-angle=swiftshader-webgl', '--enable-unsafe-swiftshader', '--enable-webgl',
  '--ignore-gpu-blocklist', '--window-size=1280,900',
  '--disable-features=Translate,MediaRouter', 'about:blank'
], { stdio: ['ignore', 'pipe', 'pipe'] });

const wsUrl = await new Promise((resolve, reject) => {
  let buf = '';
  const t = setTimeout(() => reject(new Error('launch timeout\n' + buf)), 25000);
  child.stderr.on('data', c => {
    buf += c.toString();
    const m = buf.match(/DevTools listening on (ws:\/\/\S+)/);
    if (m) { clearTimeout(t); resolve(m[1]); }
  });
});

const ws = new WebSocket(wsUrl);
await new Promise(r => ws.addEventListener('open', r, { once: true }));
let id = 0;
const pending = new Map();
const netLog = [];
const exceptions = [];
ws.addEventListener('message', ev => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); return; }
  const url = msg.params?.response?.url || msg.params?.request?.url || '';
  if (/\/api\/telemetry/.test(url)) {
    if (msg.method === 'Network.requestWillBeSent') {
      netLog.push({ kind: 'request', method: msg.params.request.method, url, postDataLen: (msg.params.request.postData || '').length });
    } else if (msg.method === 'Network.responseReceived') {
      netLog.push({ kind: 'response', url, status: msg.params.response.status });
    }
  }
  if (msg.method === 'Runtime.exceptionThrown') {
    const det = msg.params?.exceptionDetails;
    exceptions.push((det?.exception?.description || det?.text || '').slice(0, 200));
  }
});

const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
  const mid = ++id;
  pending.set(mid, m => (m.error ? reject(new Error(method + ': ' + m.error.message)) : resolve(m.result)));
  ws.send(JSON.stringify({ id: mid, method, params, sessionId }));
});

const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
for (const domain of ['Page', 'Runtime', 'Network']) await send(`${domain}.enable`, {}, sessionId);
try { await send('Emulation.setFocusEmulationEnabled', { enabled: true }, sessionId); } catch { /* Older Chrome. */ }
try { await send('Page.bringToFront', {}, sessionId); } catch { /* Not supported headless. */ }

const evaluate = async expression => {
  const res = await send('Runtime.evaluate', {
    expression: `(() => { try { return JSON.stringify(${expression}); } catch (e) { return 'EVALERR ' + e.message; } })()`,
    returnByValue: true, awaitPromise: true
  }, sessionId);
  const value = res?.result?.value;
  if (typeof value !== 'string') return null;
  if (value.startsWith('EVALERR')) throw new Error(value);
  return JSON.parse(value);
};
const sleep = ms => new Promise(r => setTimeout(r, ms));

const click = async (x, y) => {
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y }, sessionId);
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 }, sessionId);
  await sleep(45);
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 }, sessionId);
};

// World -> viewport, using the same projection the renderer uses.
const toScreen = (wx, wy) => evaluate(`(() => {
  const b = document.getElementById('board').getBoundingClientRect();
  return { x: b.left + (offsetX + ${wx} * scaleX) / ratio, y: b.top + (offsetY + ${wy} * scale) / ratio };
})()`);

const state = () => evaluate(`(() => {
  const live = experiment.disks.filter(d => !d.hidden && !d.pinned);
  return {
    top: Math.min(...live.map(d => d.body.getPosition().y - d.radius)),
    round: stackRound ? {
      start: +stackRound.start.toFixed(3), best: +stackRound.best.toFixed(3),
      placed: stackRound.placed, removed: stackRound.removed,
      medal: stackRound.medal, collapsed: Boolean(stackRound.collapsed)
    } : null,
    hand: stackHand.length,
    disks: live.length,
    highest: live.map(d => [d.id, +d.body.getPosition().x.toFixed(2), +d.body.getPosition().y.toFixed(2)])
      .sort((a, b) => a[2] - b[2]).slice(0, 5),
    moving: Boolean(experiment.isMoving?.()),
    running: Boolean(experiment.running),
    action: document.querySelector('#stack-action:not([hidden])')?.textContent?.trim() || ''
  };
})()`);

// Wait for a scoreable quiet state: the worker has stopped stepping and the
// round has been evaluated. A screenshot is the cheapest way to force a frame.
const settle = async (maxMs = 15000) => {
  const t0 = Date.now();
  let s = await state();
  while (Date.now() - t0 < maxMs) {
    try { await send('Page.captureScreenshot', { format: 'png' }, sessionId); } catch { /* Best effort. */ }
    s = await state();
    if (!s.moving && !s.running) return s;
    await sleep(200);
  }
  return s;
};

// Pick the source disc and the drop point from live geometry: the game's own
// stackPlacementY() says where a disc of the hand's radius would come to rest, so
// take the x with the highest resting point and drop just above it. The source is
// the lowest disc in the pile, so removing it cannot lower the measured top.
const chooseStep = () => evaluate(`(() => {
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
  // Two passes: 0.1 to find the basin, then 0.02 around it. A coarse grid lands
  // 0.1 off a disc's apex, which is exactly enough for the disc to roll off.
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
  // Source discs, best first. Lifting from the bottom of a pile is what collapses
  // it, so prefer the highest discs and, among them, the ones hugging a wall: a
  // top-row disc at the edge is the one a player reaches for.
  const left = m.chamber.left, rightEdge = right;
  const ranked = live
    .map(d => ({ id: d.id, x: +d.body.getPosition().x.toFixed(2), y: +d.body.getPosition().y.toFixed(2) }))
    .sort((a, b) => a.y - b.y)
    .slice(0, 6)
    .sort((a, b) => Math.min(a.x - left, rightEdge - a.x) - Math.min(b.x - left, rightEdge - b.x));
  return { radius: +r.toFixed(3), drop: best, src: ranked[0], sources: ranked, sourceCount: live.length };
})()`);

const forceSrcId = process.env.SRC_ID ? Number(process.env.SRC_ID) : null;
const forceDropX = process.env.DROP_X ? Number(process.env.DROP_X) : null;
// Small margins only: a disc dropped from high up bounces off the apex and rolls
// into the pile, which measures as a *lower* top than before the move.
const dropOff = process.env.DROP_OFF ? Number(process.env.DROP_OFF) : 0.2;

const restingY = x => evaluate(`(() => {
  const live = experiment.disks.filter(d => !d.hidden && !d.pinned);
  const radii = live.map(d => d.radius).sort((a, b) => a - b);
  const r = radii[Math.floor(radii.length / 2)];
  const top = currentPuzzle?.layout?.top ?? -2.2;
  try { return forceModel.stackPlacementY(experiment.disks, ${x}, top, r, chamberInnerRight(), top); }
  catch { return null; }
})()`);

await send('Page.navigate', { url: `${origin}/?stack=1&level=${encodeURIComponent(levelId)}` }, sessionId);
await sleep(4500);
const start = await settle();
const transcript = {
  origin, level: levelId, live: /^https:\/\/play\.jkool\.dev$/.test(origin),
  start,
  attempts: []
};

for (let i = 0; i < attempts; i++) {
  if (i > 0) {
    // A collapsed round is dead: reload instead of undoing into a half-wrecked pile.
    await send('Page.navigate', { url: `${origin}/?stack=1&level=${encodeURIComponent(levelId)}` }, sessionId);
    await sleep(3500);
    await settle();
  }
  let step = await chooseStep();
  if (!step) { transcript.attempts.push({ i, error: 'level never became scoreable' }); break; }
  step.src = step.sources[Math.min(i, step.sources.length - 1)];
  if (forceSrcId !== null) {
    const forced = await evaluate(`(() => {
      const d = experiment.disks.find(x => x.id === ${forceSrcId});
      if (!d || d.hidden) return null;
      const p = d.body.getPosition();
      return { id: d.id, x: +p.x.toFixed(2), y: +p.y.toFixed(2) };
    })()`);
    if (forced) step.src = forced;
  }
  if (forceDropX !== null) {
    const y = await restingY(forceDropX);
    step.drop = { x: forceDropX, y: y === null ? step.drop?.y : +Number(y).toFixed(2) };
  }
  if (!step.drop || !step.src) { transcript.attempts.push({ i, error: 'no usable disc or drop point', step }); break; }
  if (step.drop.y > start.top + 0.05) {
    transcript.attempts.push({ i, error: 'no resting point above the current top', step });
    break;
  }

  const srcPt = await toScreen(step.src.x, step.src.y);
  await click(srcPt.x, srcPt.y);
  await sleep(600);
  const lifted = await state();
  if (!lifted.hand) { transcript.attempts.push({ i, error: 'lift failed', step, lifted }); continue; }

  // Spawn just above the resting point: spawning level with it resolves the
  // overlap by shoving the disc down into the pile instead of onto it.
  const dropPt = await toScreen(step.drop.x, step.drop.y - dropOff);
  await click(dropPt.x, dropPt.y);
  const settled = await settle();
  transcript.attempts.push({ i, step, lifted: { hand: lifted.hand, round: lifted.round }, result: settled });

  if (settled.round && settled.round.medal >= 1) { transcript.won = true; break; }
  // Nothing else to do here: the next iteration reloads the level.
}

transcript.end = await settle();
transcript.medal = transcript.end?.round?.medal ?? 0;
transcript.hud = transcript.end?.action || '';

if (transcript.live) {
  // Batches flush at 25 events, after 10 s, or on pagehide. Leave the page while
  // the browser is still alive so the beacon actually goes out.
  await sleep(11000);
  await send('Page.navigate', { url: 'about:blank' }, sessionId);
  await sleep(3000);
}
transcript.network = netLog;
transcript.exceptions = exceptions;
console.log(JSON.stringify(transcript, null, 2));

try { ws.close(); } catch { /* Already closed. */ }
child.kill('SIGTERM');
try { fs.rmSync(profile, { recursive: true, force: true }); } catch { /* Temp dir. */ }
process.exit(transcript.medal >= 1 ? 0 : 1);
