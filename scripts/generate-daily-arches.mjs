#!/usr/bin/env node
/* Generative Physics Lab: synthesizes & verifies 30 deterministic Daily Arch puzzle specs.
 * Every spec is proven to settle cleanly, maintain optical honesty, and have real keystones.
 */
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const scope = vm.createContext({ globalThis: {} });
scope.globalThis = scope;
for (const f of ['physics-geometry.js', 'puzzles.js', 'circle-solver.js', 'circle-experiment.js', 'keystone.js']) {
  vm.runInContext(fs.readFileSync(path.join(root, 'dist', f), 'utf8'), scope);
}

const { chamber, centeredOpening } = scope.forceModel;

function buildSpecLevel(spec) {
  return {
    id: spec.id,
    num: 0,
    title: spec.title,
    branch: 'daily',
    parents: [],
    next: null,
    goal: spec.goal,
    prompt: spec.prompt,
    layout: { top: -2.6, right: spec.right, radius: spec.radius, fixedSide: true },
    setup(api, { left, floor }) {
      const innerR = spec.right - .46;
      const cols = spec.cols;
      const r = spec.radius;
      const heavy = new Set(spec.heavyIndices || []);
      for (let n = 0; n < spec.target; n++) {
        const row = Math.floor(n / cols), col = n % cols;
        const v = ((Math.imul(n + 1 + spec.seed * 31, 0x9e3779b1) >>> 0) / 4294967296);
        const px = left + r * (1.03 + 1.97 * col + .985 * (row % 2));
        const py = floor - r * (.985 + 1.707 * row);
        api.add(px, py, r * (.96 + .04 * v), heavy.has(n) ? 3.8 : 1, false);
      }
      api.step(235);
      if (spec.twin) {
        const span = innerR - left;
        const g1L = left + span * .14, g1R = g1L + span * spec.opening;
        const g2R = innerR - span * .14, g2L = g2R - span * spec.opening;
        api.releaseFloor2(g1L, g1R, g2L, g2R);
      } else {
        api.releaseFloor(...centeredOpening(innerR, spec.opening));
      }
      if (spec.goal.type === 'rescue') {
        api.settle(600);
        api.pickRescueTarget();
      }
    }
  };
}

function testCandidate(spec) {
  const lv = buildSpecLevel(spec);
  scope.forcePuzzles.byId[lv.id] = lv;
  try {
    const exp = scope.forceCircleExperiment.createCircleExperiment({
      trayTop: lv.layout.top, bulkRight: lv.layout.right, target: 36, capacity: 128,
      pathsEnabled: true, stackGame: true, puzzleId: lv.id
    });
    if (exp.isMoving()) return null;
    const dyn = exp.disks.filter(d => !d.pinned);
    if (dyn.length < 13 || dyn.length > 32) return null;
    const ks = scope.forceKeystone.computeKeystones(exp);
    const ranked = exp.disks.map((d, idx) => ({ id: d.id, pinned: d.pinned, isTarget: d.isTarget, c: ks.criticality[idx] || 0, l: exp.loadCounts[d.slot] || 0, y: d.body.getPosition().y })).filter(d => !d.pinned);
    const allDark = ranked.filter(d => d.c < 0.15 && !d.isTarget);
    const darkest = [...ranked].sort((a, b) => a.c - b.c || a.l - b.l || a.y - b.y).slice(0, 3);
    const brightest = [...ranked].sort((a, b) => b.c - a.c || b.l - a.l).slice(0, 2);

    const testPull = id => {
      const e2 = scope.forceCircleExperiment.createCircleExperiment({
        trayTop: lv.layout.top, bulkRight: lv.layout.right, target: 36, capacity: 128,
        pathsEnabled: true, stackGame: true, puzzleId: lv.id
      });
      const d = e2.disks.find(x => x.id === id);
      if (!d) return 99;
      const before = e2.disks.length;
      e2.removeMany([d]);
      for (let i = 0; i < 420; i++) e2.step(0, i === 419);
      return (before - 1) - e2.disks.length;
    };

    const safeDark = darkest.filter(d => testPull(d.id) === 0).length;
    const fatalBright = brightest.filter(d => testPull(d.id) >= 3).length;
    if (safeDark < 3 || fatalBright < 1) return null;
    // Strict Optical Honesty Gate: ZERO dark stones (crit < 0.15) may cause >=2 drops.
    if (allDark.some(d => testPull(d.id) >= 2)) return null;

    if (spec.goal.type === 'rescue') {
      const target = dyn.find(d => d.isTarget);
      if (!target || exp.loadCounts[target.slot] < 2) return null;
    }
    if (spec.goal.type === 'excavate') {
      // Fast single-instance zero-drop + intact-bridge verification using restoreStack on failed pulls.
      let removed = 0;
      const snapDisks = e => e.disks.map(x => {
        const p = x.body.getPosition();
        return { id: x.id, x: p.x, y: p.y, r: x.radius, angle: x.angle || 0, density: x.density || 1, pinned: Boolean(x.pinned), isTarget: Boolean(x.isTarget) };
      });
      for (let stepN = 0; stepN < 7; stepN++) {
        const saved = snapDisks(exp);
        const cands = exp.disks.map(d => ({ id: d.id, y: d.body.getPosition().y, l: exp.loadCounts[d.slot] || 0 }))
          .sort((a, b) => a.l - b.l || a.y - b.y).slice(0, 4);
        let okStep = false;
        for (const c of cands) {
          const dd = exp.disks.find(x => x.id === c.id);
          if (!dd) continue;
          exp.removeMany([dd]);
          for (let i = 0; i < 180; i++) exp.step(0, i === 179);
          const dropped = (saved.length - 1) - exp.disks.length;
          const gate = exp.stackGate;
          const overGap = exp.disks.filter(x => { const p = x.body.getPosition(); return gate ? (p.x > gate[0] && p.x < gate[1]) : true; }).length;
          if (dropped === 0 && overGap >= 1) { removed++; okStep = true; break; }
          exp.restoreStack(saved);
        }
        if (!okStep) break;
      }
      if (removed < 5) return null;
      const gold = Math.min(7, removed);
      spec.goal = { type: 'excavate', bronze: Math.max(3, gold - 3), silver: Math.max(4, gold - 1), gold };
      spec.prompt = `Daily Carve: zero drops while keeping a bridge intact. ${spec.goal.bronze} Bronze · ${spec.goal.silver} Silver · ${spec.goal.gold} Gold.`;
    }
    return { ...spec, verifiedDyn: dyn.length, safeDark, fatalBright };
  } finally {
    delete scope.forcePuzzles.byId[lv.id];
  }
}

const ARCH_NAMES = [
  'Dawn Vault', 'Brass Span', 'Keystone Drift', 'Twin Viaduct', 'Amber Crown',
  'Slate Bridge', 'Counterweight', 'Narrow Arch', 'Catenary Study', 'Hollow Rib',
  'Glass Buttress', 'Twin Pier', 'Silent Keystone', 'Heavy Crown', 'Deep Span',
  'Polarized Vault', 'Cantilever', 'Double Keystone', 'Vesper Arch', 'Stone Lattice',
  'Ochre Bridge', 'Equilibrium', 'High Saddle', 'Split Span', 'Quiet Crown',
  'Load Path', 'Granular Vault', 'Iron Abutment', 'Meridian Arch', 'Solstice Span'
];

const verified = [];
let seed = 101;
while (verified.length < 30 && seed < 500) {
  const idx = verified.length;
  const mode = idx % 3 === 0 ? 'height' : idx % 3 === 1 ? 'excavate' : 'rescue';
  const twin = mode === 'height' && idx % 6 === 3;
  const right = twin ? 13.8 : 11.33;
  const cols = twin ? 8 : 6;
  const radius = twin ? .75 : (mode === 'excavate' ? .77 + (seed % 3) * .01 : .73 + (seed % 4) * .012);
  const target = twin ? 32 : (mode === 'excavate' ? 27 + (seed % 2) : 23 + (seed % 4));
  const opening = twin ? .24 : (mode === 'excavate' ? .48 + (seed % 3) * .02 : .50 + (seed % 3) * .02);
  const heavyIndices = mode === 'height' && idx % 2 === 0 ? [target - 4] : [];
  const spec = {
    id: `daily-spec-${idx + 1}`,
    title: ARCH_NAMES[idx],
    seed,
    right,
    cols,
    radius,
    target,
    opening,
    twin,
    heavyIndices,
    goal: mode === 'height'
      ? { type: 'height', bronze: .6, silver: 1.2, gold: 1.7 }
      : mode === 'excavate'
      ? { type: 'excavate', bronze: 4, silver: 6, gold: 8 }
      : { type: 'rescue', bronze: 99, silver: 4, gold: 2 },
    prompt: mode === 'height'
      ? 'Daily Arch: build higher without collapse. +0.6 Bronze · +1.2 Silver · +1.7 Gold.'
      : mode === 'rescue'
      ? 'Daily Rescue: unload stones above the amber crystal, then extract it. ≤4 Silver · ≤2 Gold.'
      : 'Daily Carve: zero drops while keeping a bridge intact.'
  };
  const ok = testCandidate(spec);
  if (ok) {
    verified.push({
      title: ok.title, seed: ok.seed, right: ok.right, cols: ok.cols, radius: ok.radius,
      target: ok.target, opening: ok.opening, twin: ok.twin, heavyIndices: ok.heavyIndices,
      goal: ok.goal, prompt: ok.prompt
    });
    process.stdout.write(`✓ [${verified.length}/30] ${ok.title} (${ok.goal.type}, dyn=${ok.verifiedDyn}, safeDark=${ok.safeDark}/3)\n`);
  }
  seed++;
}

const outPath = path.join(root, 'dist', 'daily-puzzles.js');
const content = `/* Solver-verified 30-day rotating Daily Arch catalog (generated by scripts/generate-daily-arches.mjs). */
(function (root) {
  const DAILY_SPECS = ${JSON.stringify(verified, null, 2)};

  function todayUtcKey(date = new Date()) {
    return 'daily-' + date.toISOString().slice(0, 10);
  }

  function dayIndex(key) {
    const m = /^daily-(\\d{4})-(\\d{2})-(\\d{2})$/.exec(key || '');
    const days = m
      ? Math.floor(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / 86400000)
      : Math.floor(Date.now() / 86400000);
    return ((days % DAILY_SPECS.length) + DAILY_SPECS.length) % DAILY_SPECS.length;
  }

  function getDailyPuzzle(key = todayUtcKey()) {
    const id = /^daily-\\d{4}-\\d{2}-\\d{2}$/.test(key) ? key : todayUtcKey();
    const spec = DAILY_SPECS[dayIndex(id)];
    const dateLabel = id.slice(6);
    return {
      id,
      num: '★',
      isDaily: true,
      dateLabel,
      title: 'Daily · ' + spec.title,
      branch: 'daily',
      parents: [],
      next: 'vault',
      goal: spec.goal,
      prompt: spec.prompt,
      layout: { top: -2.6, right: spec.right, radius: spec.radius, fixedSide: true },
      setup(api, { left, floor, centeredOpening }) {
        const innerR = spec.right - .46;
        const heavy = new Set(spec.heavyIndices || []);
        for (let n = 0; n < spec.target; n++) {
          const row = Math.floor(n / spec.cols), col = n % spec.cols;
          const v = ((Math.imul(n + 1 + spec.seed * 31, 0x9e3779b1) >>> 0) / 4294967296);
          const px = left + spec.radius * (1.03 + 1.97 * col + .985 * (row % 2));
          const py = floor - spec.radius * (.985 + 1.707 * row);
          api.add(px, py, spec.radius * (.96 + .04 * v), heavy.has(n) ? 3.8 : 1, false);
        }
        api.step(235);
        if (spec.twin) {
          const span = innerR - left;
          const g1L = left + span * .14, g1R = g1L + span * spec.opening;
          const g2R = innerR - span * .14, g2L = g2R - span * spec.opening;
          api.releaseFloor2(g1L, g1R, g2L, g2R);
        } else {
          api.releaseFloor(...centeredOpening(innerR, spec.opening));
        }
        if (spec.goal.type === 'rescue') {
          api.settle(600);
          api.pickRescueTarget();
        }
      }
    };
  }

  const api = { DAILY_SPECS, todayUtcKey, getDailyPuzzle };
  if (typeof module === 'object') module.exports = api;
  else root.forceDailyPuzzles = api;
})(globalThis);
`;
fs.writeFileSync(outPath, content);
console.log(`\nWrote ${verified.length} verified Daily Arches to dist/daily-puzzles.js`);
