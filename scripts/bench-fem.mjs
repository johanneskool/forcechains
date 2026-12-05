#!/usr/bin/env node
// Pass a copy of the reference continuum-fem.js file to compare timing and nodal parity.
import assert from 'node:assert/strict';
import path from 'node:path';
import { createRequire } from 'node:module';
import fem from '../dist/continuum-fem.js';
import continuumPuzzles from '../dist/continuum-puzzles.js';
import puzzles from '../dist/puzzles.js';

const { createContinuumPuzzleSession } = continuumPuzzles;
const { byId } = puzzles;
const require = createRequire(import.meta.url);
const reference = process.argv[2] ? require(path.resolve(process.argv[2])) : null;
const steps = 120;
const reps = 5;

function makeWorld(engine, scenario) {
  if (typeof scenario === 'string') {
    globalThis.forceContinuum = engine;
    return createContinuumPuzzleSession(byId[scenario]).world;
  }
  const { triangles, separated } = scenario;
  const nx = triangles / 20;
  const world = engine.createContinuumWorld({ left: 0, right: 30, top: 0, floor: 12, gravity: 9.8 });
  for (let i = 0; i < 10; i++) {
    const x = separated ? 1 + i * 2.8 : 13 + (i % 3) * .81;
    const y = separated ? 11.59 : 11.59 - Math.floor(i / 3) * .81;
    world.addBody(engine.createBoxMesh(x, y, .8, .8, nx, 1));
  }
  return world;
}

function percentile(samples, p) {
  const values = [...samples].sort((a, b) => a - b);
  return values[Math.floor((values.length - 1) * p)];
}

function sample(world) {
  const timings = [];
  for (let step = 0; step < steps; step++) {
    const start = performance.now();
    world.step(1 / 60);
    timings.push(performance.now() - start);
  }
  return { p50: percentile(timings, .5), p95: percentile(timings, .95) };
}

function checkParity(actual, expected) {
  assert.equal(actual.nodeCount, expected.nodeCount);
  let max = 0;
  for (let step = 0; step < steps; step++) {
    expected.step(1 / 60);
    actual.step(1 / 60);
    for (let i = 0; i < actual.nodeCount; i++) {
      const error = Math.hypot(actual.x[i] - expected.x[i], actual.y[i] - expected.y[i]);
      assert.ok(Number.isFinite(error), `Non-finite displacement at step ${step}, node ${i}`);
      max = Math.max(max, error);
    }
  }
  assert.ok(max < 1e-4, `Maximum nodal drift ${max} exceeds 1e-4`);
  return max;
}

const scenarios = ['lintel', 'roman', 'wedge',
  ...[100, 400, 1000].flatMap(triangles => [{ triangles, separated: false }, { triangles, separated: true }])];
for (const scenario of scenarios) {
  const candidate = makeWorld(fem, scenario);
  const old = reference && makeWorld(reference, scenario);
  const label = typeof scenario === 'string' ? scenario : `${scenario.triangles} ${scenario.separated ? 'separated' : 'contact'}`;
  const maxDrift = old ? checkParity(candidate, old) : null;
  const current = [], baseline = [];
  sample(makeWorld(fem, scenario));
  if (reference) sample(makeWorld(reference, scenario));
  for (let run = 0; run < reps; run++) {
    const measureCurrent = () => current.push(sample(makeWorld(fem, scenario)));
    const measureBaseline = () => { if (reference) baseline.push(sample(makeWorld(reference, scenario))); };
    if (run % 2) { measureCurrent(); measureBaseline(); }
    else { measureBaseline(); measureCurrent(); }
  }
  const summarize = runs => runs.length ? {
    p50: +percentile(runs.map(run => run.p50), .5).toFixed(4),
    p95: +percentile(runs.map(run => run.p95), .5).toFixed(4)
  } : null;
  console.log(JSON.stringify({ scenario: label, triangles: candidate.triCount, runs: reps, steps,
    baselineMs: summarize(baseline), currentMs: summarize(current), maxDrift }));
}
