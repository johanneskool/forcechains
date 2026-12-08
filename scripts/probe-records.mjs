#!/usr/bin/env node
/* /api/records health probe (A1).
 *
 * The leaderboard is the one public read that has failed silently twice: once as
 * `{"levels":{},"degraded":true}` when D1 row reads were exhausted, and once as a
 * one-row body when the freshly mirrored `scores` table held a single row and the
 * `if (!results.length)` legacy fallback therefore stopped applying. Both cases look
 * like a healthy HTTP 200 from the outside, so "the endpoint answered" proves nothing.
 *
 * This probe asserts what the body must satisfy to be believable:
 *   - HTTP 200, JSON object, `degraded` not true,
 *   - at least one level, each with a known `type` and `clears >= 1`,
 *   - finite `worldBest` / `p50` / `p90` inside the level's plausibility bounds,
 *   - `histogram` null below 3 clears, otherwise 8 buckets summing to `clears`,
 *   - `wrSilhouette` null or a bounded array of finite [x, y, r] triples,
 *   - `updatedAt` parseable and not in the future,
 * and optionally fails when the body is thinner than a floor you name.
 *
 * Usage: node scripts/probe-records.mjs [baseUrl] [--min-levels=N] [--min-clears=N] [--json]
 *   baseUrl defaults to https://play.jkool.dev
 *   --min-levels / --min-clears  exit 3 when the body is below the floor (volume regression)
 *   --json                       print the raw body on stdout
 *
 * Exit: 0 healthy, 1 an invariant broke, 2 unreachable, 3 below the requested floor.
 * The body is always written to artifacts/records-<stamp>.json so a run can quote it.
 *
 * Note: the function caches its own body under a fixed key for 60 s and ignores
 * request headers, so a probe can legitimately see a body up to a minute old; the
 * cache-busting query string only defeats proxies that key on the URL.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.resolve(__dirname, '../../artifacts');

const KNOWN_TYPES = new Set(['height', 'excavate', 'rescue', 'span', 'unclog']);
const BOUNDS = {
  height: { min: 0.4, max: 5.0 },
  span: { min: 0.8, max: 5.5 },
  excavate: { min: 1, max: 16 },
  rescue: { min: 1, max: 20 },
  unclog: { min: 1, max: 4 }
};

function arg(name) {
  const hit = process.argv.find(a => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : null;
}
const wantJson = process.argv.includes('--json');
const minLevels = arg('min-levels') === null ? null : Number(arg('min-levels'));
const minClears = arg('min-clears') === null ? null : Number(arg('min-clears'));
const BASE = (process.argv.slice(2).find(a => !a.startsWith('--')) || 'https://play.jkool.dev').replace(/\/+$/, '');

const problems = [];

function check(ok, message) {
  if (!ok) problems.push(message);
  return ok;
}

const url = `${BASE}/api/records?probe=${Date.now()}`;
let res;
try {
  res = await fetch(url, { headers: { 'Cache-Control': 'no-cache', Accept: 'application/json' } });
} catch (err) {
  console.error(`records probe: ${url} unreachable: ${err?.message || err}`);
  process.exit(2);
}

const text = await res.text();
let body = null;
try { body = JSON.parse(text); } catch { /* reported below */ }

fs.mkdirSync(OUT, { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const file = path.join(OUT, `records-${stamp}.json`);
fs.writeFileSync(file, text);

if (wantJson) console.log(text.trim());

check(res.status === 200, `HTTP ${res.status} (expected 200)`);
if (!check(body && typeof body === 'object' && !Array.isArray(body), 'body is not a JSON object')) {
  console.error('records probe: unusable body\n' + text.slice(0, 400));
  console.error(`saved: ${file}`);
  process.exit(1);
}

check(body.degraded !== true, 'body carries "degraded": true (a D1 read failed on the edge)');

const levels = body.levels && typeof body.levels === 'object' && !Array.isArray(body.levels) ? body.levels : null;
if (!check(levels, '"levels" is missing or not an object')) {
  console.error('records probe: no levels object — the leaderboard is empty\n' + text.slice(0, 400));
  console.error(`saved: ${file}`);
  process.exit(1);
}

const updated = Date.parse(body.updatedAt);
check(Number.isFinite(updated), `"updatedAt" is not a timestamp: ${JSON.stringify(body.updatedAt)}`);
check(!Number.isFinite(updated) || updated <= Date.now() + 5 * 60e3, '"updatedAt" is in the future');

const ids = Object.keys(levels).sort();
check(ids.length >= 1, 'levels is empty');

let totalClears = 0;
for (const id of ids) {
  const lv = levels[id];
  const where = `levels.${id}`;
  if (!check(lv && typeof lv === 'object', `${where} is not an object`)) continue;
  if (!check(KNOWN_TYPES.has(lv.type), `${where}.type ${JSON.stringify(lv.type)} is not one of ${[...KNOWN_TYPES].join('/')}`)) continue;

  const clears = lv.clears;
  const clearsOk = check(Number.isInteger(clears) && clears >= 1, `${where}.clears ${JSON.stringify(clears)} is not an integer >= 1`);
  if (clearsOk) totalClears += clears;

  const bound = BOUNDS[lv.type];
  for (const key of ['worldBest', 'p50', 'p90']) {
    const v = lv[key];
    check(Number.isFinite(v), `${where}.${key} ${JSON.stringify(v)} is not finite`);
    check(!Number.isFinite(v) || (v >= bound.min - 0.01 && v <= bound.max + 0.01),
      `${where}.${key} ${v} is outside the ${lv.type} bounds [${bound.min}, ${bound.max}]`);
  }

  if (lv.histogram === null || lv.histogram === undefined) {
    check(clearsOk && clears < 3, `${where}.histogram is null but clears is ${clears} (>= 3 needs a histogram)`);
  } else {
    const h = lv.histogram;
    const counts = Array.isArray(h?.counts) ? h.counts : null;
    if (check(counts && counts.length === 8, `${where}.histogram.counts is not 8 buckets`)) {
      const sum = counts.reduce((s, c) => s + (Number.isFinite(c) ? c : NaN), 0);
      check(sum === clears, `${where}.histogram sums to ${sum} but clears is ${clears}`);
      check(counts.every(c => Number.isInteger(c) && c >= 0), `${where}.histogram has a non-integer bucket`);
    }
    check(Number.isFinite(h.min) && Number.isFinite(h.max) && h.min <= h.max, `${where}.histogram min/max is not an ordered pair`);
    check(typeof h.lowerIsBetter === 'boolean', `${where}.histogram.lowerIsBetter is not a boolean`);
  }

  if (lv.wrSilhouette === null || lv.wrSilhouette === undefined) {
    // Allowed: not every mirrored row carries a silhouette.
  } else if (check(Array.isArray(lv.wrSilhouette), `${where}.wrSilhouette is not an array`)) {
    const sil = lv.wrSilhouette;
    check(sil.length >= 3 && sil.length <= 48, `${where}.wrSilhouette has ${sil.length} discs (expected 3..48)`);
    check(sil.every(d => Array.isArray(d) && d.length >= 3 && d.slice(0, 3).every(Number.isFinite)),
      `${where}.wrSilhouette has a non-finite [x, y, r] triple`);
  }
}

const levels_ = ids.length;
console.log(`records probe: ${url}`);
console.log(`  updatedAt ${body.updatedAt}  levels ${levels_}  clears ${totalClears}  degraded ${body.degraded === true}  (${text.length} bytes)`);
for (const id of ids) {
  const lv = levels[id];
  console.log(`    ${id.padEnd(16)} ${String(lv.type).padEnd(9)} clears ${String(lv.clears).padStart(4)}  best ${lv.worldBest}  p50 ${lv.p50}`);
}
console.log(`  saved: ${file}`);

if (problems.length) {
  console.error(`\nrecords probe FAILED (${problems.length}):`);
  for (const p of problems) console.error(`  - ${p}`);
  process.exit(1);
}

if (minLevels !== null && levels_ < minLevels) {
  console.error(`\nrecords probe: ${levels_} levels is below the requested floor of ${minLevels}`);
  process.exit(3);
}
if (minClears !== null && totalClears < minClears) {
  console.error(`\nrecords probe: ${totalClears} clears is below the requested floor of ${minClears}`);
  process.exit(3);
}

console.log('records probe OK');
