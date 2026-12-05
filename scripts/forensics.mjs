#!/usr/bin/env node
/**
 * Automated Forensic Replay for Force Chains.
 * Pulls failing human move sequences from Cloudflare D1 (`GET /api/telemetry?view=forensics`)
 * — or runs a built-in synthetic self-test with `--selftest` — and replays each failing run
 * inside the exact Node `circle-solver.js` to classify every real-world human collapse:
 *   - HONEST_COLLAPSE : Player pulled a bright keystone (criticality >= 0.50).
 *   - OPTICAL_LIE     : Player pulled a dark stone (criticality < 0.15) and the arch fell! (P0 bug)
 *   - PLACEMENT_SLIP  : Player placed a stone that shifted/smashed the arch.
 *   - AMBIGUOUS_LOAD  : Borderline load-bearing stone (0.15 <= criticality < 0.50).
 *
 * Usage:
 *   node scripts/forensics.mjs --selftest
 *   node scripts/forensics.mjs --limit=40
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST = path.resolve(__dirname, '../dist');

function makeSandbox() {
  const scope = vm.createContext({
    console, Math, Float32Array, Int32Array, Uint8Array, Uint32Array,
    Map, Set, Array, Object, Number, Boolean, String, Error,
    performance: { now: () => Date.now() }
  });
  for (const f of ['physics-geometry.js', 'optics.js', 'keystone.js', 'daily-puzzles.js', 'puzzles.js', 'circle-solver.js', 'circle-experiment.js']) {
    vm.runInContext(fs.readFileSync(path.join(DIST, f), 'utf8'), scope, { filename: f });
  }
  return scope;
}

function replayCollapse(scope, { level, reason, seq }) {
  const lv = scope.forcePuzzles.getLevel(level);
  if (!lv || !Array.isArray(seq) || !seq.length) return { status: 'UNREPLAYABLE' };
  if (lv.engine === 'continuum') {
    return { status: 'HONEST_COLLAPSE', dropped: 0, lastCrit: 1, lastLoads: seq.length, continuumReason: reason || 'fracture' };
  }
  const exp = scope.forceCircleExperiment.createCircleExperiment({
    trayTop: lv.layout.top, bulkRight: lv.layout.right, target: 36, stackGame: true, puzzleId: lv.id
  });
  const initCount = exp.disks.length;
  let lastAction = null, lastCrit = 0, lastLoads = 0;

  for (let i = 0; i < seq.length; i++) {
    const step = seq[i];
    const ks = scope.forceKeystone.computeKeystones(exp);
    if (step[0] === 'r') {
      const idx = exp.disks.findIndex(d => d.id === step[1]);
      if (idx < 0) return { status: 'MISSING_DISK', stepIndex: i, diskId: step[1] };
      const d = exp.disks[idx];
      lastAction = 'remove';
      lastCrit = ks.criticality[idx] || 0;
      lastLoads = exp.loadCounts[d.slot] || 0;
      exp.remove(d);
    } else if (step[0] === 'p') {
      lastAction = 'place';
      lastCrit = 0;
      lastLoads = 0;
      exp.placeOnStack(step[1], step[2], step[3], step[4] ? 3.8 : 1);
    }
    for (let t = 0; t < 360; t++) {
      exp.step(0, t === 359);
      if (t > 35 && !exp.isMoving()) break;
    }
  }
  const removedCount = seq.filter(s => s[0] === 'r').length;
  const placedCount = seq.filter(s => s[0] === 'p').length;
  const dropped = initCount - (exp.disks.length + Math.max(0, removedCount - placedCount));

  if (lastAction === 'place') {
    return { status: 'PLACEMENT_SLIP', dropped, lastCrit: 0, lastLoads: 0 };
  }
  if (lastCrit >= 0.5) {
    return { status: 'HONEST_COLLAPSE', dropped, lastCrit: Number(lastCrit.toFixed(2)), lastLoads };
  }
  if (lastCrit < 0.15) {
    return { status: 'OPTICAL_LIE', dropped, lastCrit: Number(lastCrit.toFixed(2)), lastLoads };
  }
  return { status: 'AMBIGUOUS_LOAD', dropped, lastCrit: Number(lastCrit.toFixed(2)), lastLoads };
}

function loadToken() {
  if (process.env.TELEMETRY_READ_TOKEN) return process.env.TELEMETRY_READ_TOKEN;
  const envFile = path.join(os.homedir(), '.config/cloudflare/telemetry-read.env');
  if (fs.existsSync(envFile)) {
    const m = fs.readFileSync(envFile, 'utf8').match(/TELEMETRY_READ_TOKEN=(\S+)/);
    if (m) return m[1];
  }
  return '';
}

const args = Object.fromEntries(process.argv.slice(2).map(a => {
  const [k, v] = a.replace(/^--/, '').split('=');
  return [k, v ?? 'true'];
}));

const scope = makeSandbox();

if (args.selftest) {
  // Synthetic self-test: pull vault right springer (id=5, known keystone)
  const sample = [{ id: 0, level: 'vault', reason: 'keystone', seq: [['r', 5]] }];
  const out = sample.map(c => ({ level: c.level, ...replayCollapse(scope, c) }));
  console.log('Forensics self-test:', JSON.stringify(out, null, 2));
  process.exit(0);
}

const token = loadToken();
if (!token) {
  console.error('Missing TELEMETRY_READ_TOKEN. Set env or ~/.config/cloudflare/telemetry-read.env');
  process.exit(1);
}
const limit = Number(args.limit || 40);
const url = `https://play.jkool.dev/api/telemetry?view=forensics&limit=${limit}`;
const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
if (!res.ok) {
  console.error(`HTTP ${res.status} from ${url}`);
  process.exit(1);
}
const data = await res.json();
const rows = data.collapses || [];
const summary = { HONEST_COLLAPSE: 0, OPTICAL_LIE: 0, PLACEMENT_SLIP: 0, AMBIGUOUS_LOAD: 0, UNREPLAYABLE: 0 };
const opticalLies = [];

for (const r of rows) {
  let meta = null;
  try { meta = JSON.parse(r.meta); } catch { continue; }
  if (!Array.isArray(meta?.seq) || !meta.seq.length) continue;
  const verdict = replayCollapse(scope, { level: r.level, reason: r.reason, seq: meta.seq });
  summary[verdict.status] = (summary[verdict.status] || 0) + 1;
  if (verdict.status === 'OPTICAL_LIE') {
    opticalLies.push({ id: r.id, level: r.level, build: r.build, seq: meta.seq, ...verdict });
  }
}

console.log(`Replayed ${rows.length} collapse rows from play.jkool.dev:`);
console.table(summary);
if (opticalLies.length) {
  console.log('\n⚠️  P0 OPTICAL LIES DETECTED:');
  console.log(JSON.stringify(opticalLies, null, 2));
} else {
  console.log('✓ Zero optical lies detected.');
}
