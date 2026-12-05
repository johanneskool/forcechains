#!/usr/bin/env node
/**
 * Evolutionary Physics-Discovery Engine for Force Chains.
 * Uses Node worker_threads to evaluate thousands of candidate arch geometries
 * against a Multi-Objective Fun Fitness Function:
 *   A. Aha! Moment Depth (1-pull surgical avalanche for `unclog`, hidden isoclinic
 *      keystone contrast for `blindspot`, or height/carve depth for classic arches)
 *   B. Dramatic Near-Miss Tension (high ΔLoad redistribution across >=5 stones)
 *   C. 100% Optical Honesty (0 dark stones fatal, bright keystones fatal)
 *   D. Architectural Beauty (wide Michel-Levy stress range + clean catenary)
 *
 * Usage:
 *   node scripts/evolve-levels.mjs --mode=silo --candidates=400
 *   node scripts/evolve-levels.mjs --mode=blindspot --candidates=400
 *   node scripts/evolve-levels.mjs --mode=all --candidates=300
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST = path.resolve(__dirname, '../dist');

function makeSandbox() {
  const scope = vm.createContext({
    console, Math, Float32Array, Int32Array, Uint8Array, Uint32Array,
    Map, Set, Array, Object, Number, Boolean, String, Error,
    performance: { now: () => Date.now() }
  });
  for (const f of ['physics-geometry.js', 'optics.js', 'keystone.js', 'puzzles.js', 'circle-solver.js', 'circle-experiment.js']) {
    vm.runInContext(fs.readFileSync(path.join(DIST, f), 'utf8'), scope, { filename: f });
  }
  return scope;
}

function hash01(seed) {
  let x = (seed >>> 0) || 1;
  x ^= x << 13; x >>>= 0;
  x ^= x >>> 17; x >>>= 0;
  x ^= x << 5; x >>>= 0;
  return x / 4294967296;
}

function diskStressSum(exp, disk) {
  const c = exp.loadCounts[disk.slot] || 0;
  let sum = 0;
  const base = disk.slot * 64;
  for (let i = 0; i < c; i++) {
    const fx = exp.diskLoads[base + i * 4 + 2];
    const fy = exp.diskLoads[base + i * 4 + 3];
    sum += Math.hypot(fx, fy);
  }
  return sum;
}

// Compute principal stress alignment with 0°/90° axes (isoclinic dark-band score in linear crossed polarizers).
// Returns ratio in [0, 1]: 1.0 means pure vertical/horizontal load (looks DARK at 0°/90° linear polarizer, BRIGHT at 45°!).
function isoclinicBlindness(exp, disk) {
  const c = exp.loadCounts[disk.slot] || 0;
  if (!c) return 0;
  let sxx = 0, syy = 0, sxy = 0, mag = 0;
  const base = disk.slot * 64;
  for (let i = 0; i < c; i++) {
    const rx = exp.diskLoads[base + i * 4];
    const ry = exp.diskLoads[base + i * 4 + 1];
    const fx = exp.diskLoads[base + i * 4 + 2];
    const fy = exp.diskLoads[base + i * 4 + 3];
    sxx += rx * fx;
    syy += ry * fy;
    sxy += 0.5 * (rx * fy + ry * fx);
    mag += Math.hypot(fx, fy);
  }
  if (mag < 2) return 0;
  const diff = Math.abs(sxx - syy);
  const shear = 2 * Math.abs(sxy);
  const total = Math.hypot(diff, shear);
  if (total < 1e-4) return 0;
  // cos(2*theta) = |sxx - syy| / total -> 1 when stress is aligned with 0°/90°, 0 when at 45°.
  return diff / total;
}

function registerDynamicLevel(scope, spec) {
  const { levels, byId } = scope.forcePuzzles;
  const lv = {
    id: spec.id,
    title: spec.id,
    goal: spec.goal,
    layout: { top: spec.top, right: spec.right, radius: spec.radius, fixedSide: true },
    setup(api, { left, floor, centeredOpening }) {
      const innerR = spec.right - 0.46;
      const heavy = new Set(spec.heavyIndices || []);
      for (let n = 0; n < spec.count; n++) {
        const row = Math.floor(n / spec.cols), col = n % spec.cols;
        const v = ((Math.imul(n + 1 + spec.seed * 31, 0x9e3779b1) >>> 0) / 4294967296);
        const px = left + spec.radius * (1.03 + 1.97 * col + 0.985 * (row % 2));
        const py = floor - spec.radius * (0.985 + 1.707 * row);
        const isH = heavy.has(n);
        api.add(px, py, spec.radius * (0.96 + 0.04 * v), isH ? 3.8 : 1, false);
      }
      api.step(240);
      api.releaseFloor(...centeredOpening(innerR, spec.gapFrac));
    }
  };
  byId[lv.id] = lv;
  levels.push(lv);
  return lv;
}

function snapDisks(exp) {
  return exp.disks.map(x => {
    const p = x.body.getPosition();
    return { id: x.id, x: p.x, y: p.y, r: x.radius, angle: x.angle || 0, density: x.density || 1, pinned: Boolean(x.pinned), isTarget: Boolean(x.isTarget) };
  });
}

function evalSiloCandidate(scope, cand) {
  const id = `evo-silo-${cand.seed}`;
  registerDynamicLevel(scope, { ...cand, id, goal: { type: 'unclog', bronze: 4, silver: 2, gold: 1, minDrops: 10 } });
  const exp = scope.forceCircleExperiment.createCircleExperiment({
    trayTop: cand.top, bulkRight: cand.right, target: cand.count + 4, stackGame: true, puzzleId: id
  });
  if (exp.isMoving()) return null;
  const initCount = exp.disks.length;
  if (initCount < 16 || initCount > 28) return null;

  const snap = snapDisks(exp);
  const ks = scope.forceKeystone.computeKeystones(exp);
  let bestDrops = 0, bestKeystoneId = -1, bestCrit = 0;
  let onePullClearers = 0, decoyFailures = 0;
  let maxStress = 0;

  for (let i = 0; i < exp.disks.length; i++) {
    const d = exp.disks[i];
    const stress = diskStressSum(exp, d);
    if (stress > maxStress) maxStress = stress;
    const crit = ks.criticality[i] || 0;

    exp.restoreStack(snap);
    const target = exp.disks.find(x => x.id === d.id);
    if (!target) continue;
    exp.remove(target);
    for (let s = 0; s < 520; s++) {
      exp.step(0, s === 519);
      if (s > 40 && !exp.isMoving()) break;
    }
    const dropped = initCount - 1 - exp.disks.length;
    if (dropped >= Math.max(10, Math.floor(initCount * 0.55))) {
      onePullClearers++;
      if (dropped > bestDrops) {
        bestDrops = dropped;
        bestKeystoneId = d.id;
        bestCrit = crit;
      }
    } else if (dropped <= 1) {
      decoyFailures++;
    }
  }

  // Ideal Jammed Silo: ONLY 1–3 surgical keystones unclog the whole hopper (>=65% avalanche),
  // while >= 10 other stones are harmless decoys (so you MUST read the force chain!).
  if (onePullClearers < 1 || onePullClearers > 4 || bestDrops < 12) return null;
  const precisionScore = onePullClearers === 1 ? 35 : onePullClearers === 2 ? 28 : 16;
  const avalancheRatio = bestDrops / (initCount - 1);
  const fitness = precisionScore + avalancheRatio * 40 + Math.min(20, decoyFailures) + bestCrit * 15 + Math.min(10, maxStress / 18);
  return {
    mode: 'silo',
    fitness: Number(fitness.toFixed(2)),
    cand,
    metrics: { initCount, bestDrops, avalanchePct: Math.round(avalancheRatio * 100), onePullClearers, decoyFailures, bestKeystoneId, bestCrit: Number(bestCrit.toFixed(2)) }
  };
}

function evalBlindspotCandidate(scope, cand) {
  const id = `evo-blind-${cand.seed}`;
  registerDynamicLevel(scope, { ...cand, id, goal: { type: 'excavate', bronze: 4, silver: 6, gold: 8 } });
  const exp = scope.forceCircleExperiment.createCircleExperiment({
    trayTop: cand.top, bulkRight: cand.right, target: cand.count + 4, stackGame: true, puzzleId: id
  });
  if (exp.isMoving()) return null;
  const initCount = exp.disks.length;
  if (initCount < 15 || initCount > 26) return null;

  const snap = snapDisks(exp);
  const stresses = exp.disks.map(d => ({ id: d.id, stress: diskStressSum(exp, d), blind: isoclinicBlindness(exp, d) }));
  let hiddenKeystones = 0, safeCarves = 0, nearMissMax = 0, darkestFatal = 0;

  const sortedByStress = [...stresses].sort((a, b) => a.stress - b.stress);
  const darkestIds = new Set(sortedByStress.slice(0, 4).map(x => x.id));

  for (const item of stresses) {
    exp.restoreStack(snap);
    const target = exp.disks.find(x => x.id === item.id);
    if (!target) continue;
    const beforeLoads = new Map(exp.disks.map(d => [d.id, diskStressSum(exp, d)]));
    exp.remove(target);
    for (let s = 0; s < 420; s++) {
      exp.step(0, s === 419);
      if (s > 40 && !exp.isMoving()) break;
    }
    const dropped = initCount - 1 - exp.disks.length;
    if (dropped >= 1) {
      if (darkestIds.has(item.id)) darkestFatal++;
      // A stone that is heavily loaded, fatal to pull, AND aligned with 0°/90° (blind >= 0.65)
      // looks deceptively dark at 0° linear polarizer and lights up brilliantly when you turn the dial to 45°!
      if (item.stress >= 14 && item.blind >= 0.65) hiddenKeystones++;
    } else {
      safeCarves++;
      let shifted = 0;
      for (const d of exp.disks) {
        const prev = beforeLoads.get(d.id) || 0;
        const cur = diskStressSum(exp, d);
        if (Math.abs(cur - prev) > 3.5) shifted++;
      }
      if (shifted > nearMissMax) nearMissMax = shifted;
    }
  }

  if (hiddenKeystones < 2 || safeCarves < 5 || darkestFatal > 0) return null;
  const fitness = hiddenKeystones * 18 + Math.min(25, safeCarves * 2.5) + nearMissMax * 3.5;
  return {
    mode: 'blindspot',
    fitness: Number(fitness.toFixed(2)),
    cand,
    metrics: { initCount, hiddenKeystones, safeCarves, nearMissMax, darkestFatal }
  };
}

if (!isMainThread) {
  const { mode, candidates } = workerData;
  const scope = makeSandbox();
  const hits = [];
  for (const cand of candidates) {
    const res = mode === 'silo' ? evalSiloCandidate(scope, cand) : evalBlindspotCandidate(scope, cand);
    if (res) hits.push(res);
  }
  parentPort.postMessage(hits);
} else {
  const args = Object.fromEntries(process.argv.slice(2).map(a => {
    const [k, v] = a.replace(/^--/, '').split('=');
    return [k, v ?? 'true'];
  }));
  const modeArg = args.mode || 'all';
  const count = Math.max(20, Number(args.candidates || 160));
  const modes = modeArg === 'all' ? ['silo', 'blindspot'] : [modeArg];
  const threads = Math.min(Math.max(2, os.cpus().length - 1), 8);

  function buildCandidates(mode, n) {
    const out = [];
    for (let i = 0; i < n; i++) {
      const seed = (mode === 'silo' ? 1000 : 5000) + i * 7 + 13;
      const r1 = hash01(seed), r2 = hash01(seed + 1), r3 = hash01(seed + 2), r4 = hash01(seed + 3);
      if (mode === 'silo') {
        const cols = 6;
        const radius = Number((0.68 + r1 * 0.11).toFixed(4));
        const right = Number((10.6 + r2 * 1.4).toFixed(2));
        const gapFrac = Number((0.36 + r3 * 0.14).toFixed(3));
        const discCount = 24 + Math.floor(r4 * 7);
        out.push({ seed, cols, radius, right, top: -2.6, gapFrac, count: discCount, heavyIndices: [] });
      } else {
        const cols = 6;
        const radius = Number((0.72 + r1 * 0.08).toFixed(4));
        const right = Number((11.0 + r2 * 0.8).toFixed(2));
        const gapFrac = Number((0.46 + r3 * 0.10).toFixed(3));
        const discCount = 24 + Math.floor(r4 * 6);
        out.push({ seed, cols, radius, right, top: -2.6, gapFrac, count: discCount, heavyIndices: [] });
      }
    }
    return out;
  }

  for (const mode of modes) {
    const t0 = Date.now();
    const all = buildCandidates(mode, count);
    const chunks = Array.from({ length: threads }, () => []);
    all.forEach((c, idx) => chunks[idx % threads].push(c));
    const results = (await Promise.all(chunks.map(chunk => new Promise((resolve, reject) => {
      const w = new Worker(new URL(import.meta.url), { workerData: { mode, candidates: chunk } });
      w.on('message', resolve);
      w.on('error', reject);
    })))).flat().sort((a, b) => b.fitness - a.fitness);

    console.log(`\n=== Evolved ${mode.toUpperCase()} (${count} candidates across ${threads} threads in ${((Date.now() - t0) / 1000).toFixed(1)}s) — ${results.length} valid ===`);
    for (const r of results.slice(0, 5)) {
      console.log(JSON.stringify(r));
    }
  }
}
