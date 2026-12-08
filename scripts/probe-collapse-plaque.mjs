#!/usr/bin/env node
/* Collapse-plaque layout probe (B3): does the failure plaque stay readable and clear of
 * the Undo / Reset dock on a phone-sized viewport?
 *
 * Triggers a REAL collapse on L1 vault (pulls the most critical disc, same heuristic as
 * scripts/e2e-smoke.mjs), then asserts:
 *   - the plaque is shown with the collapse copy: what broke with a count
 *     ("… 3 discs fell (3 is the limit)") and the gap as numbers
 *     ("You were +0.2; bronze is +0.6 discs."),
 *   - it offers Retry/Levels, not a medal or a Next button,
 *   - neither the plaque nor any child clips its text or exits the viewport,
 *   - the document does not scroll horizontally,
 *   - the plaque does not intersect #undo-button or #reset.
 *
 * Usage: node scripts/probe-collapse-plaque.mjs [baseUrl]
 *   default baseUrl is the live origin; pass http://127.0.0.1:<port> to test a local dist.
 * Exit 0 = layout holds, 1 = a regression, 2 = the collapse never happened.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BASE = process.argv[2] || 'https://play.jkool.dev';
const OUT = path.resolve(__dirname, '../../artifacts');
const VIEWPORTS = [{ w: 390, h: 844 }, { w: 360, h: 640 }];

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

const MEASURE = `(() => {
  const rect = el => { const r = el.getBoundingClientRect(); return { x: +r.x.toFixed(1), y: +r.y.toFixed(1), w: +r.width.toFixed(1), h: +r.height.toFixed(1), right: +r.right.toFixed(1), bottom: +r.bottom.toFixed(1) }; };
  const inter = (a, b) => {
    const w = Math.min(a.right, b.right) - Math.max(a.x, b.x);
    const h = Math.min(a.bottom, b.bottom) - Math.max(a.y, b.y);
    return (w > 0 && h > 0) ? +(w * h).toFixed(1) : 0;
  };
  const vis = el => Boolean(el && !el.hidden && getComputedStyle(el).display !== 'none' && el.getBoundingClientRect().width > 0);
  const act = document.getElementById('stack-action');
  const undo = document.getElementById('undo-button');
  const reset = document.getElementById('reset');
  const pr = vis(act) ? rect(act) : null;
  const ur = vis(undo) ? rect(undo) : null;
  const rr = vis(reset) ? rect(reset) : null;
  const kids = pr ? [...act.children].map(el => {
    const box = rect(el);
    return {
      cls: el.className || el.tagName.toLowerCase(),
      text: (el.textContent || '').trim(),
      clippedH: el.scrollWidth > el.clientWidth + 1,
      clippedV: el.scrollHeight > el.clientHeight + 1,
      inside: box.x >= pr.x - 0.5 && box.right <= pr.right + 0.5 && box.y >= pr.y - 0.5 && box.bottom <= pr.bottom + 0.5
    };
  }) : [];
  return {
    stamp: (document.getElementById('build-stamp')?.textContent || '').trim(),
    hidden: !pr,
    text: pr ? act.textContent.trim() : '',
    rect: pr,
    clippedH: pr ? act.scrollWidth > act.clientWidth + 1 : null,
    clippedV: pr ? act.scrollHeight > act.clientHeight + 1 : null,
    inViewport: pr ? (pr.x >= -0.5 && pr.right <= innerWidth + 0.5 && pr.y >= -0.5 && pr.bottom <= innerHeight + 0.5) : null,
    children: kids,
    overlapUndo: (pr && ur) ? inter(pr, ur) : 0,
    overlapReset: (pr && rr) ? inter(pr, rr) : 0,
    clearAboveUndo: (pr && ur) ? +(ur.y - pr.bottom).toFixed(1) : null,
    docScrollW: document.documentElement.scrollWidth,
    viewportW: innerWidth,
    collapsed: Boolean(typeof stackRound !== 'undefined' && stackRound && stackRound.collapsed)
  };
})()`;

function failures(m) {
  const bad = [];
  if (!m.collapsed) bad.push('stackRound.collapsed never became true');
  if (m.hidden) bad.push('plaque is not visible after the collapse');
  if (!/^Collapsed: .+/.test(m.text)) bad.push(`plaque copy is not a collapse note: ${JSON.stringify(m.text)}`);
  if (!/\d+ discs? fell \(\d+ is the limit\)/.test(m.text)) bad.push(`plaque does not count the failure: ${JSON.stringify(m.text)}`);
  if (!/You were [^;]{1,24}; (bronze|silver|gold) is /.test(m.text)) bad.push(`plaque does not state the gap as numbers: ${JSON.stringify(m.text)}`);
  const labels = m.children.map(c => c.text);
  if (!labels.includes('Retry')) bad.push('plaque offers no Retry');
  if (labels.includes('Next') || labels.includes('Next →')) bad.push('collapse plaque offers a Next button');
  if (m.children.some(c => /action-medal/.test(c.cls))) bad.push('collapse plaque shows a medal badge');
  if (m.clippedH || m.clippedV) bad.push('plaque clips its own text');
  if (m.children.some(c => c.clippedH || c.clippedV)) bad.push('a plaque child clips its text');
  if (m.children.some(c => !c.inside)) bad.push('a plaque child overflows the plaque');
  if (!m.inViewport) bad.push(`plaque leaves the viewport: ${JSON.stringify(m.rect)}`);
  if (m.docScrollW > m.viewportW) bad.push(`document scrolls horizontally (${m.docScrollW} > ${m.viewportW})`);
  if (m.overlapUndo) bad.push(`plaque overlaps Undo by ${m.overlapUndo}px²`);
  if (m.overlapReset) bad.push(`plaque overlaps Reset by ${m.overlapReset}px²`);
  return bad;
}

async function main() {
  const { child, wsUrl } = await launchChromium();
  const cdp = await Cdp.connect(wsUrl);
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

    const [first, ...rest] = VIEWPORTS;
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: first.w, height: first.h, deviceScaleFactor: 1, mobile: true }, sid);
    await cdp.send('Page.navigate', { url: `${BASE}/?stack=1&level=vault` }, sid);
    await sleep(2200);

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

    await click(cdp, sid, target.x, target.y);

    let measured = null;
    for (let i = 0; i < 40; i++) {
      await sleep(150);
      measured = await evalJs(MEASURE);
      if (measured?.collapsed && !measured?.hidden) break;
    }
    if (!measured?.collapsed) {
      console.error('FAIL: the pull did not collapse the vault; nothing to measure');
      process.exitCode = 2;
      return;
    }
    await sleep(400); // let the plaque settle (wrap + fonts) before the final read

    for (const vp of VIEWPORTS) {
      if (vp !== VIEWPORTS[0]) {
        await cdp.send('Emulation.setDeviceMetricsOverride', { width: vp.w, height: vp.h, deviceScaleFactor: 1, mobile: true }, sid);
        await sleep(350);
      }
      const m = await evalJs(MEASURE);
      const bad = failures(m);
      const label = `${vp.w}x${vp.h}`;
      if (bad.length) {
        exitCode = 1;
        console.error(`\nFAIL ${label} @ ${BASE}\n  ` + bad.join('\n  '));
      } else {
        console.log(`ok   ${label}: plaque ${m.rect.w}x${m.rect.h} at y=${m.rect.y}, clear above Undo by ${m.clearAboveUndo}px, ${m.children.length} controls`);
      }
      console.log(`     copy: ${JSON.stringify(m.text)}`);
      console.log(`     build: ${m.stamp}`);
      try {
        fs.mkdirSync(OUT, { recursive: true });
        const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' }, sid);
        fs.writeFileSync(path.join(OUT, `collapse-plaque-${vp.w}.png`), Buffer.from(data, 'base64'));
      } catch { /* screenshots are evidence, not the verdict */ }
    }
    process.exitCode = exitCode;
  } finally {
    cdp.close();
    child.kill('SIGKILL');
  }
}

main().catch(err => { console.error('FAILED:', err.message); process.exit(1); });
