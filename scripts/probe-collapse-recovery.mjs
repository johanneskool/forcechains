#!/usr/bin/env node
/* Collapse recovery probe (U2): a failure screen must offer exactly ONE primary
 * action, and pressing it must leave a playable pile that stays playable.
 *
 * Two real collapses on L1 vault, because they break differently:
 *   pull  — pull the most critical disc (keystone hold), same heuristic as
 *           scripts/probe-collapse-plaque.mjs;
 *   drop  — lift a bottom disc and drop it hard onto the tip (the owner's repro),
 *           which culls discs as the pile runs out through the gap.
 *
 * For each: counts the primaries on the collapse screen (a plaque button carrying
 * `.action-win`, plus the dock Undo while it still carries the 22px #d9ac57 brass
 * halo), presses the primary, and requires
 *   - no collapse flag and no plaque after the press,
 *   - every disc the level started with visible again and the hand empty,
 *   - and the recovered pile still intact 3 s later (a recovery that lasts one
 *     frame is what the old Undo did).
 *
 * Usage: node scripts/probe-collapse-recovery.mjs [baseUrl] [pull|drop|both]
 *   default baseUrl is the live origin; pass http://127.0.0.1:<port> for a local dist.
 * Exit 0 = one primary and a playable pile, 1 = a regression, 2 = a collapse never happened.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BASE = process.argv[2] || 'https://play.jkool.dev';
const MODES = (process.argv[3] || 'both') === 'both' ? ['pull', 'drop'] : [process.argv[3]];
const OUT = path.resolve(__dirname, '../../artifacts');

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
    return new Promise((res, rej) => this.pending.set(id, { resolve: res, reject: err => rej(new Error(`${method}: ${err.message}`)) }));
  }
  close() { this.ws.close(); }
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

/* One measurement, used before and after the press. `primaries` is a list so a
 * failure names the offending controls instead of only counting them. */
const MEASURE = `(() => {
  const act = document.getElementById('stack-action');
  const undo = document.getElementById('undo-button');
  const vis = el => Boolean(el && !el.hidden && getComputedStyle(el).display !== 'none' && el.getBoundingClientRect().width > 0);
  const plaqueUp = vis(act);
  const undoGlowing = vis(undo) && !undo.disabled && /217, 172, 87/.test(getComputedStyle(undo).boxShadow || '');
  const primaries = [];
  if (plaqueUp) {
    for (const b of act.querySelectorAll('button')) {
      if (!vis(b)) continue;
      const brass = /217, 172, 87|230, 186, 100/.test(getComputedStyle(b).boxShadow + getComputedStyle(b).borderColor)
        || b.classList.contains('action-win');
      if (brass) primaries.push('plaque:' + (b.textContent || '').trim() + ':' + b.className);
    }
  }
  if (undoGlowing) primaries.push('undo-glow');
  const retry = plaqueUp ? [...act.querySelectorAll('button')].find(b => (b.textContent || '').trim() === 'Retry') : null;
  const r = retry ? retry.getBoundingClientRect() : null;
  const u = vis(undo) ? undo.getBoundingClientRect() : null;
  return {
    stamp: (document.getElementById('build-stamp')?.textContent || '').trim(),
    collapsed: Boolean(typeof stackRound !== 'undefined' && stackRound && stackRound.collapsed),
    note: typeof stackCollapseNote !== 'undefined' ? stackCollapseNote : '',
    plaqueUp,
    plaque: plaqueUp ? act.textContent.trim() : '',
    collapsedClass: document.querySelector('.experiment')?.classList.contains('is-collapsed') || false,
    undoDisabled: Boolean(undo?.disabled),
    undoGlowing,
    primaries,
    hand: typeof stackHand !== 'undefined' ? stackHand.length : -1,
    initial: typeof stackRound !== 'undefined' && stackRound ? stackRound.initial : -1,
    visible: typeof experiment !== 'undefined' && experiment?.disks ? experiment.disks.filter(d => !d.hidden && !d.pinned).length : -1,
    retryAt: r ? { x: +(r.x + r.width / 2).toFixed(1), y: +(r.y + r.height / 2).toFixed(1) } : null,
    undoAt: u ? { x: +(u.x + u.width / 2).toFixed(1), y: +(u.y + u.height / 2).toFixed(1) } : null
  };
})()`;

async function main() {
  const { child, wsUrl } = await launchChromium();
  const cdp = await Cdp.connect(wsUrl);
  const failures = [];
  let exitCode = 0;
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
    // Headless pages do not run rAF unless focused (see probe-live-write.mjs); keep the
    // physics and the round honest so a "recovered" pile is really settled.
    await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true }, sid);
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true }, sid);

    const frame = () => evalJs('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r(1))))');
    const click = async (x, y) => {
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y }, sid);
      await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 }, sid);
      await sleep(70);
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 }, sid);
      await sleep(120);
      await frame();
    };

    for (const mode of MODES) {
      await cdp.send('Page.navigate', { url: `${BASE}/?stack=1&level=vault` }, sid);
      await sleep(2400);
      await frame();
      console.log(`\n[${mode}] ${BASE}`);

      if (mode === 'pull') {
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
          return { x: b.left + (offsetX + p.x * scaleX) / ratio, y: b.top + (offsetY + p.y * scale) / ratio, id: best.id };
        })()`);
        if (!target) throw new Error('no disc available to trigger a collapse');
        console.log(`  click target ${JSON.stringify(target)}`);
        await click(target.x, target.y);
      } else {
        const geom = await evalJs(`(() => {
          const b = document.getElementById('board').getBoundingClientRect();
          const s = (wx, wy) => ({ x: b.left + (offsetX + wx * scaleX) / ratio, y: b.top + (offsetY + wy * scale) / ratio });
          const live = experiment.disks.filter(d => !d.hidden && !d.pinned);
          let low = null, tip = Infinity, tipX = null;
          for (const d of live) {
            const p = d.body.getPosition();
            if (!low || p.y > low.body.getPosition().y) low = d;
            if (p.y - d.radius < tip) { tip = p.y - d.radius; tipX = p.x; }
          }
          const lp = low.body.getPosition();
          return { src: s(lp.x, lp.y), drop: s(tipX, tip - 1.6) };
        })()`);
        await click(geom.src.x, geom.src.y);   // lift a bottom disc
        await sleep(400);
        for (let i = 0; i < 4; i++) { await click(geom.drop.x, geom.drop.y); await frame(); }
      }

      let collapsed = null;
      for (let i = 0; i < 60; i++) {
        await sleep(150);
        await frame();
        collapsed = await evalJs(MEASURE);
        if (collapsed?.collapsed && collapsed?.plaqueUp) break;
      }
      if (!collapsed?.collapsed) {
        console.error(`FAIL [${mode}]: the ${mode} did not collapse the vault; nothing to measure`);
        failures.push(`${mode}: no collapse`);
        exitCode = 2;
        continue;
      }
      await sleep(400);
      collapsed = await evalJs(MEASURE);
      console.log(`  build ${collapsed.stamp}`);
      console.log(`  collapse: ${JSON.stringify(collapsed.note || collapsed.plaque)}`);
      console.log(`  ${collapsed.primaries.length} primary -> ${JSON.stringify(collapsed.primaries)}`);
      console.log(`  undo disabled=${collapsed.undoDisabled} glow=${collapsed.undoGlowing} collapsedClass=${collapsed.collapsedClass}`);
      console.log(`  discs visible=${collapsed.visible}/${collapsed.initial} hand=${collapsed.hand}`);

      const bad = [];
      if (collapsed.primaries.length !== 1) {
        bad.push(`collapse screen has ${collapsed.primaries.length} primaries: ${JSON.stringify(collapsed.primaries)}`);
      }
      if (!collapsed.collapsedClass) bad.push('.experiment lost its is-collapsed class while collapsed');

      // The single primary has to be an actual way out. Press the plaque's Retry when it
      // carries the brass, else the dock Undo — and hold whichever was pressed to account.
      const pressPlaque = collapsed.primaries.some(p => p.startsWith('plaque:Retry'));
      const at = pressPlaque ? collapsed.retryAt : collapsed.undoAt;
      if (!at) {
        bad.push('no pressable primary (neither a brass Retry nor a glowing Undo)');
      } else {
        if (process.env.PROBE_SCREENSHOT) {
          try {
            fs.mkdirSync(OUT, { recursive: true });
            const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' }, sid);
            fs.writeFileSync(path.join(OUT, `collapse-recovery-${mode}-before.png`), Buffer.from(data, 'base64'));
          } catch { /* evidence only */ }
        }
        await click(at.x, at.y);
        let after = null, recoveredAt = -1;
        const t0 = Date.now();
        for (let i = 0; i < 50; i++) {
          await sleep(150);
          after = await evalJs(MEASURE);
          if (!after.collapsed && !after.plaqueUp) { recoveredAt = Date.now() - t0; break; }
        }
        console.log(`  pressed ${pressPlaque ? 'plaque Retry' : 'the glowing Undo'} -> collapsed=${after.collapsed} plaqueUp=${after.plaqueUp} visible=${after.visible}/${after.initial} hand=${after.hand} (+${recoveredAt} ms)`);
        if (after.plaqueUp) console.log(`  plaque now: ${JSON.stringify(after.plaque)}`);
        if (after.collapsed) bad.push(`still collapsed after the primary action (${recoveredAt < 0 ? '>7.5 s' : 'at first read'})`);
        if (after.plaqueUp) bad.push('the failure plaque is still up after the primary action');
        if (after.visible !== after.initial) bad.push(`pile not whole: ${after.visible} of ${after.initial} discs visible`);
        if (after.hand !== 0) bad.push(`hand not reset: ${after.hand} discs still lifted`);

        // A recovery that only holds for 150 ms is not a recovery: the old Undo restored
        // the bodies and then lost them again to the cull.
        if (!bad.length) {
          for (let i = 0; i < 20; i++) {
            await sleep(150);
            const later = await evalJs(MEASURE);
            if (later.collapsed || later.plaqueUp || later.visible !== later.initial) {
              bad.push(`recovered pile did not stay playable: collapsed=${later.collapsed} plaqueUp=${later.plaqueUp} visible=${later.visible}/${later.initial} after ${(i + 1) * 150} ms`);
              break;
            }
          }
        }
      }
      if (bad.length) {
        exitCode = exitCode === 2 ? 2 : 1;
        console.error(`  FAIL [${mode}]\n    ` + bad.join('\n    '));
        failures.push(`${mode}: ${bad.join('; ')}`);
      } else {
        console.log('  ok: one primary, and it leaves a playable pile');
      }
    }

    if (failures.length && exitCode === 0) exitCode = 1;
    process.exitCode = exitCode;
  } finally {
    cdp.close();
    child.kill('SIGKILL');
  }
}

main().catch(err => { console.error('FAILED:', err.message); process.exit(1); });
