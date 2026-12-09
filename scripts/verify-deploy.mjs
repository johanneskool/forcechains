#!/usr/bin/env node
/* Prove that what is live is what is in this working tree.
 *
 * Three checks, each of which has caught a real incident:
 *   1. build.txt names this commit  (the site is on the new deployment at all)
 *   2. every ?build= asset the HTML references has the bytes from dist/
 *      (an edge can serve a previous file under a fresh build query — that cost an
 *      hour of chasing a "physics" bug that was a stale physics-client.js)
 *   3. /api/records answers 200 and is not degraded
 *
 *   node scripts/verify-deploy.mjs                 # HEAD against play.jkool.dev
 *   node scripts/verify-deploy.mjs --host forcechains.jkool.dev --sha abc1234
 *   node scripts/verify-deploy.mjs --timeout 300 --skip-assets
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
const host = arg('host', 'play.jkool.dev');
const timeoutS = Number(arg('timeout', 420));
const skipAssets = args.includes('--skip-assets');
const sha = arg('sha', execSync('git rev-parse --short HEAD', { cwd: root }).toString().trim());
const base = `https://${host}`;
const t0 = Date.now();
const log = msg => console.log(`[${String(Math.round((Date.now() - t0) / 1000)).padStart(3)}s] ${msg}`);

const bust = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
const failures = [];

// 1. the deployment names this commit
let live = null;
while ((Date.now() - t0) / 1000 < timeoutS) {
  try {
    const res = await fetch(`${base}/build.txt?cb=${bust()}`, { cache: 'no-store' });
    if (res.ok) {
      live = (await res.text()).trim();
      if (live.startsWith(sha)) break;
    }
  } catch { /* the edge is mid-deploy: keep polling */ }
  await new Promise(r => setTimeout(r, 5000));
}
if (!live || !live.startsWith(sha)) {
  failures.push(`build.txt says ${live || '(unreachable)'} after ${Math.round((Date.now() - t0) / 1000)}s, expected ${sha}`);
  log(`FAIL build stamp: live ${live || '?'} vs local ${sha}`);
} else {
  log(`OK   build stamp ${live}`);
}

// 2. the assets are the bytes in dist/, not a previous copy
if (!skipAssets && !failures.length) {
  const html = await (await fetch(`${base}/?cb=${bust()}`, { cache: 'no-store' })).text();
  const refs = [...html.matchAll(/(?:src|href)="([^"?#]+)\?build=([^"&]+)/g)].map(m => m[1]);
  const unique = [...new Set(refs)].filter(ref => !ref.startsWith('http'));
  let checked = 0, stale = [];
  for (const ref of unique) {
    const localFile = path.join(dist, ref.replace(/^\//, ''));
    if (!existsSync(localFile)) { stale.push(`${ref} (not in dist/ — a page references a file that does not exist)`); continue; }
    const res = await fetch(`${base}/${ref.replace(/^\//, '')}?build=${sha}&cb=${bust()}`, { cache: 'no-store' });
    if (!res.ok) { stale.push(`${ref} (HTTP ${res.status})`); continue; }
    const remote = createHash('sha256').update(Buffer.from(await res.arrayBuffer())).digest('hex');
    const local = createHash('sha256').update(readFileSync(localFile)).digest('hex');
    checked++;
    if (remote !== local) stale.push(`${ref} (edge copy differs from dist/)`);
  }
  if (stale.length) {
    failures.push(`stale assets: ${stale.join(', ')}`);
    log(`FAIL ${stale.length}/${checked + stale.length} assets differ`);
    for (const s of stale) log(`     ${s}`);
  } else {
    log(`OK   ${checked} assets match dist/ byte for byte`);
  }
}

// 3. the leaderboard answers and is not degraded
try {
  const res = await fetch(`${base}/api/records?cb=${bust()}`, { cache: 'no-store', headers: { accept: 'application/json' } });
  const body = await res.json();
  const levels = Object.keys(body.levels || {}).length;
  const clears = Object.values(body.levels || {}).reduce((s, l) => s + (Number(l.clears) || 0), 0);
  if (!res.ok) failures.push(`/api/records HTTP ${res.status}`);
  else if (body.degraded) failures.push('/api/records is degraded (D1 read failed, cache not written)');
  else if (!levels) failures.push('/api/records returned no levels');
  else log(`OK   /api/records ${levels} levels, ${clears} clears${body.updatedAt ? `, updated ${body.updatedAt}` : ''}`);
} catch (e) {
  failures.push(`/api/records threw: ${e.message}`);
}

if (failures.length) {
  console.error(`\nDEPLOY NOT VERIFIED (${host}, ${sha})`);
  for (const f of failures) console.error(` - ${f}`);
  process.exit(1);
}
console.log(`\nDEPLOY VERIFIED: ${host} serves ${sha} in ${Math.round((Date.now() - t0) / 1000)}s`);
