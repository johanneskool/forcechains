// Film a live page: run a setup expression, then capture a frame sequence for a GIF.
// Film a page over CDP: run a setup expression, then capture a frame sequence.
import { spawn } from 'node:child_process';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';

const url = process.argv[2];
const waitMs = Number(process.env.WAIT || 5000);
const frames = Number(process.env.FRAMES || 28);
const interval = Number(process.env.INTERVAL || 90);
const outDir = process.env.OUTDIR || '/tmp/film';
const setupFile = process.env.SETUP;
mkdirSync(outDir, { recursive: true });

const bin = process.env.CHROME_BIN || 'chromium';
const child = spawn(bin, [
  '--headless=new', '--remote-debugging-port=0', '--no-sandbox', '--disable-dev-shm-usage',
  '--use-gl=angle', '--use-angle=swiftshader-webgl', '--enable-unsafe-swiftshader',
  '--enable-webgl', '--ignore-gpu-blocklist', `--window-size=${process.env.WSIZE || '520,900'}`, 'about:blank'
], { stdio: ['ignore', 'pipe', 'pipe'] });

const wsUrl = await new Promise((resolve, reject) => {
  let buf = '';
  const t = setTimeout(() => reject(new Error('launch timeout\n' + buf)), 20000);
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
ws.addEventListener('message', ev => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
});
const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
  const mid = ++id;
  pending.set(mid, m => (m.error ? reject(new Error(method + ': ' + m.error.message)) : resolve(m.result)));
  ws.send(JSON.stringify({ id: mid, method, params, sessionId }));
});

const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
if (process.env.WSIZE) {
  const [w, h] = process.env.WSIZE.split(',').map(Number);
  await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 2, mobile: true }, sessionId);
}
await send('Page.enable', {}, sessionId);
await send('Runtime.enable', {}, sessionId);
await send('Page.navigate', { url }, sessionId);
await new Promise(r => setTimeout(r, waitMs));

if (setupFile) {
  const expr = readFileSync(setupFile, 'utf8');
  const res = await send('Runtime.evaluate', {
    expression: `(async () => { try { return String(await (${expr})); } catch (e) { return 'EVALERR ' + e.message; } })()`,
    returnByValue: true, awaitPromise: true
  }, sessionId);
  console.log('setup:', res.result?.value);
}

// Frame the chamber, not the viewport: the canvas is taller than the window and the pile
// would otherwise be cut off. The clip is in CSS pixels, computed from the page's own
// world-to-pixel transform.
let clip = null;
if (process.env.CLIP_EXPR) {
  const res = await send('Runtime.evaluate', {
    expression: `(() => { const t = (${process.env.CLIP_EXPR}); return JSON.stringify(t); })()`,
    returnByValue: true
  }, sessionId);
  clip = JSON.parse(res.result.value);
  console.log('clip:', clip);
}

for (let f = 0; f < frames; f++) {
  const shot = await send('Page.captureScreenshot', clip
    ? { format: 'png', captureBeyondViewport: true, clip: { ...clip, scale: 1 } }
    : { format: 'png' }, sessionId);
  writeFileSync(`${outDir}/f${String(f).padStart(3, '0')}.png`, Buffer.from(shot.data, 'base64'));
  await new Promise(r => setTimeout(r, interval));
}
console.log('frames:', frames, 'in', outDir);
child.kill();
process.exit(0);
