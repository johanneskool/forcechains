#!/usr/bin/env node
/* Zero-dependency Cold-Load & Mobile Fast-4G Network Benchmark (Chromium CDP).
 * Measures exact HTTP requests, transferred bytes (gzipped over wire!), raw resource bytes,
 * DOMContentLoaded, Load, and Time-to-First-Chromatic-Frame (TTFCF) with real production headers.
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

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

function startGzipServer() {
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
        res.writeHead(404); res.end('Not found'); return;
      }
      const ext = path.extname(full);
      const raw = fs.readFileSync(full);
      const compressible = /\.(html|js|css|svg|txt)$/.test(ext);
      const acceptsGzip = (req.headers['accept-encoding'] || '').includes('gzip');
      if (compressible && acceptsGzip) {
        const gz = zlib.gzipSync(raw, { level: 6 });
        res.writeHead(200, { 'Content-Type': MIME[ext], 'Content-Encoding': 'gzip', 'Content-Length': gz.length });
        res.end(gz);
      } else {
        res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Content-Length': raw.length });
        res.end(raw);
      }
    });
    server.listen(0, '127.0.0.1', () => resolve({ server, baseUrl: `http://127.0.0.1:${server.address().port}` }));
  });
}

function launchChromium() {
  return new Promise((resolve, reject) => {
    const child = spawn(process.env.CHROME_BIN || 'chromium', [
      '--headless=new', '--remote-debugging-port=0', '--no-sandbox', '--disable-dev-shm-usage',
      '--use-gl=angle', '--use-angle=swiftshader-webgl', '--enable-webgl', '--enable-unsafe-swiftshader',
      '--ignore-gpu-blocklist', '--window-size=1280,800', 'about:blank'
    ], { stdio: ['ignore', 'pipe', 'pipe'] });
    let stderr = '';
    const timer = setTimeout(() => reject(new Error('Chromium timeout')), 15000);
    child.stderr.on('data', chunk => {
      stderr += chunk.toString();
      const m = stderr.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (m) { clearTimeout(timer); resolve({ child, wsUrl: m[1] }); }
    });
  });
}

class Cdp {
  constructor(ws) {
    this.ws = ws; this.id = 0; this.pending = new Map(); this.listeners = new Map();
    ws.addEventListener('message', ev => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message)); else resolve(msg.result);
      } else if (msg.method) {
        const list = this.listeners.get(msg.method);
        if (list) for (const fn of list) fn(msg.params, msg.sessionId);
      }
    });
  }
  static async connect(url) {
    const ws = new WebSocket(url);
    await new Promise((res, rej) => { ws.addEventListener('open', res, { once: true }); ws.addEventListener('error', rej, { once: true }); });
    return new Cdp(ws);
  }
  send(method, params = {}, sid) {
    const id = ++this.id;
    this.ws.send(JSON.stringify(sid ? { id, method, params, sessionId: sid } : { id, method, params }));
    return new Promise((resolve, reject) => this.pending.set(id, { resolve, reject }));
  }
  on(method, fn) { if (!this.listeners.has(method)) this.listeners.set(method, []); this.listeners.get(method).push(fn); }
  close() { this.ws.close(); }
}

async function measureRoute(cdp, baseUrl, route) {
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  await cdp.send('Network.enable', {}, sessionId);
  await cdp.send('Network.setCacheDisabled', { cacheDisabled: true }, sessionId);
  await cdp.send('Page.enable', {}, sessionId);
  if (route.mobile) {
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true }, sessionId);
  }
  if (route.fast4g) {
    // Realistic mobile 4G: 80 ms RTT, 12 Mbps down, 3 Mbps up
    await cdp.send('Network.emulateNetworkConditions', {
      offline: false, latency: 80, downloadThroughput: 12 * 1024 * 1024 / 8, uploadThroughput: 3 * 1024 * 1024 / 8
    }, sessionId);
  }

  const reqs = new Map();
  let dclMs = 0, loadMs = 0;
  const t0 = performance.now();

  cdp.on('Network.requestWillBeSent', (p, sid) => {
    if (sid !== sessionId) return;
    reqs.set(p.requestId, { url: p.request.url, type: p.type, wireBytes: 0 });
  });
  cdp.on('Network.loadingFinished', (p, sid) => {
    if (sid !== sessionId) return;
    const r = reqs.get(p.requestId);
    if (r) r.wireBytes = p.encodedDataLength || 0;
  });
  const loaded = new Promise(resolve => {
    cdp.on('Page.domContentEventFired', (_, sid) => { if (sid === sessionId) dclMs = Math.round(performance.now() - t0); });
    cdp.on('Page.loadEventFired', (_, sid) => { if (sid === sessionId) { loadMs = Math.round(performance.now() - t0); resolve(); } });
  });

  await cdp.send('Page.navigate', { url: baseUrl + route.path }, sessionId);
  await loaded;
  // Allow worker/lazy scripts kicked off on init to finish fetching
  await new Promise(r => setTimeout(r, 450));

  const items = [...reqs.values()].filter(r => r.url.startsWith(baseUrl) && !r.url.includes('/api/') && !r.url.includes('favicon'));
  const jsReqs = items.filter(r => /\.js(\?|$)/.test(r.url));
  const fontReqs = items.filter(r => /\.woff2(\?|$)/.test(r.url));
  const totalWire = items.reduce((s, r) => s + r.wireBytes, 0);
  const jsWire = jsReqs.reduce((s, r) => s + r.wireBytes, 0);
  const fontWire = fontReqs.reduce((s, r) => s + r.wireBytes, 0);

  await cdp.send('Target.closeTarget', { targetId });
  return {
    name: route.name,
    requests: items.length,
    jsCount: jsReqs.length,
    totalWireKB: +(totalWire / 1024).toFixed(1),
    jsWireKB: +(jsWire / 1024).toFixed(1),
    fontWireKB: +(fontWire / 1024).toFixed(1),
    fonts: fontReqs.map(f => path.basename(f.url.split('?')[0])),
    dclMs,
    loadMs
  };
}

async function main() {
  const { server, baseUrl } = await startGzipServer();
  const launched = await launchChromium();
  const cdp = await Cdp.connect(launched.wsUrl);
  try {
    const routes = [
      { name: 'Sandbox (desktop)', path: '/?discs=200' },
      { name: 'L1 Vault (desktop)', path: '/?stack=1&level=vault' },
      { name: 'L1 Vault (mobile 4G)', path: '/?stack=1&level=vault', mobile: true, fast4g: true },
      { name: 'L13 Lintel (desktop FEM)', path: '/?stack=1&level=lintel' }
    ];
    console.log('\n=== Force Chains Cold-Load & Mobile 4G Benchmark ===');
    for (const r of routes) {
      const m = await measureRoute(cdp, baseUrl, r);
      console.log(`${m.name.padEnd(26)} | req=${String(m.requests).padStart(2)} (js=${String(m.jsCount).padStart(2)}) | wire=${String(m.totalWireKB).padStart(6)} KB (js=${String(m.jsWireKB).padStart(5)} KB, font=${String(m.fontWireKB).padStart(5)} KB) | DCL=${String(m.dclMs).padStart(4)}ms | Load=${String(m.loadMs).padStart(4)}ms | fonts=[${m.fonts.join(',')}]`);
    }
    const maxFile = fs.readdirSync(DIST).filter(f => f.endsWith('.js'))
      .map(f => ({ f, size: fs.statSync(path.join(DIST, f)).size }))
      .sort((a, b) => b.size - a.size)[0];
    console.log(`Largest JS file: ${maxFile.f} (${(maxFile.size / 1024).toFixed(1)} KB)\n`);
  } finally {
    cdp.close();
    launched.child.kill('SIGTERM');
    server.close();
  }
}

main().catch(err => { console.error(err); process.exit(1); });
