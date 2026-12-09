#!/usr/bin/env node
/* Prove that what is live is what is in this working tree, on every host that serves it.
 *
 * Three checks per host, each of which has caught a real incident:
 *   1. build.txt names this commit
 *   2. every ?build= asset the HTML references has the bytes from dist/
 *      (an edge can serve a previous file under a fresh build query — that cost an hour
 *      of chasing a "physics" bug that was a stale physics-client.js)
 *   3. /api/records answers 200 and is not degraded
 *
 *   node scripts/verify-deploy.mjs                       # both hosts
 *   node scripts/verify-deploy.mjs --host play.jkool.dev
 *   node scripts/verify-deploy.mjs --sha abc1234 --timeout 300 --skip-assets
 */
import { execSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist');
const args = process.argv.slice(2);
const arg = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const hosts = (arg('host', 'play.jkool.dev,forcechains.jkool.dev') || '')
  .split(',').map(h => h.trim()).filter(Boolean);
const timeoutS = Number(arg('timeout', 420));
const skipAssets = args.includes('--skip-assets');
const sha = arg('sha', execSync('git rev-parse --short HEAD', { cwd: root }).toString().trim());
const bust = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
const started = Date.now();
const stamp = () => String(Math.round((Date.now() - started) / 1000)).padStart(3);
const log = msg => console.log(`[${stamp()}s] ${msg}`);

async function waitForStamp(base) {
  const deadline = Date.now() + timeoutS * 1000;
  let live = null;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${base}/build.txt?cb=${bust()}`, { cache: 'no-store' });
      if (res.ok) {
        live = (await res.text()).trim();
        if (live.startsWith(sha)) return { ok: true, live };
      }
    } catch { /* the edge is mid-deploy: keep polling */ }
    await new Promise(r => setTimeout(r, 5000));
  }
  return { ok: false, live };
}

async function checkAssets(base, problems) {
  const html = await (await fetch(`${base}/?cb=${bust()}`, { cache: 'no-store' })).text();
  const refs = [...new Set([...html.matchAll(/(?:src|href)="([^"?#]+)\?build=[^"&]+/g)].map(m => m[1]))]
    .filter(ref => !ref.startsWith('http'));
  const stale = [];
  let checked = 0;
  for (const ref of refs) {
    const localFile = path.join(dist, ref.replace(/^\//, ''));
    if (!existsSync(localFile)) { stale.push(`${ref} (referenced but not in dist/)`); continue; }
    const res = await fetch(`${base}/${ref.replace(/^\//, '')}?build=${sha}&cb=${bust()}`, { cache: 'no-store' });
    if (!res.ok) { stale.push(`${ref} (HTTP ${res.status})`); continue; }
    const remote = createHash('sha256').update(Buffer.from(await res.arrayBuffer())).digest('hex');
    const local = createHash('sha256').update(readFileSync(localFile)).digest('hex');
    checked++;
    if (remote !== local) stale.push(`${ref} (edge copy differs from dist/)`);
  }
  if (stale.length) {
    problems.push(`stale assets: ${stale.join(', ')}`);
    log(`FAIL ${stale.length}/${checked + stale.length} assets differ`);
    for (const s of stale) log(`     ${s}`);
  } else {
    log(`OK   ${checked} assets match dist/ byte for byte`);
  }
}

async function checkApi(base, problems) {
  try {
    const res = await fetch(`${base}/api/records?cb=${bust()}`, { cache: 'no-store', headers: { accept: 'application/json' } });
    const body = await res.json();
    const levels = Object.keys(body.levels || {}).length;
    const clears = Object.values(body.levels || {}).reduce((s, l) => s + (Number(l.clears) || 0), 0);
    if (!res.ok) problems.push(`/api/records HTTP ${res.status}`);
    else if (body.degraded) problems.push('/api/records is degraded (D1 read failed)');
    else if (!levels) problems.push('/api/records returned no levels');
    else log(`OK   /api/records ${levels} levels, ${clears} clears`);
  } catch (e) {
    problems.push(`/api/records threw: ${e.message}`);
  }
}

async function verifyHost(host) {
  const base = `https://${host}`;
  const problems = [];
  if (hosts.length > 1) console.log(`\n--- ${host}`);
  const { ok, live } = await waitForStamp(base);
  if (!ok) {
    problems.push(`build.txt says ${live || '(unreachable)'}, expected ${sha}`);
    log(`FAIL build stamp: live ${live || '?'} vs local ${sha}`);
  } else {
    log(`OK   build stamp ${live}`);
  }
  if (ok && !skipAssets) await checkAssets(base, problems);
  if (ok) await checkApi(base, problems);
  for (const p of problems) log(`     ${p}`);
  return problems.length === 0;
}

const failed = [];
for (const host of hosts) {
  if (!(await verifyHost(host))) failed.push(host);
}
if (failed.length) {
  console.error(`\nDEPLOY NOT VERIFIED on: ${failed.join(', ')}`);
  process.exit(1);
}
console.log(`\nDEPLOY VERIFIED: ${hosts.join(' + ')} serve ${sha} in ${Math.round((Date.now() - started) / 1000)}s`);
