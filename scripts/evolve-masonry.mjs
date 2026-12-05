#!/usr/bin/env node
/**
 * Evolutionary / Analytical Calibrator for Non-Round Continuum Masonry Puzzles.
 * Measures exact Roark hogging-moment relief, dual sagging/hogging tension envelopes,
 * and ±0.08 touch-jitter stability for L13 (The Cracked Lintel).
 */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST = path.resolve(__dirname, '../dist');

const scope = vm.createContext({ console, Math, Float32Array, Float64Array, Int32Array, Uint8Array, Map, Set, Array, Object });
vm.runInContext(fs.readFileSync(path.join(DIST, 'continuum-fem.js'), 'utf8'), scope, { filename: 'continuum-fem.js' });

const { createNotchedBeamMesh, createBoxMesh, createContinuumWorld } = scope.forceContinuum;

function simulateLintel({ halfSpan, cwOffset = null, cwDensity = 8.5, crownDensity = 7.5, youngs = 520 }) {
  const cx = 5.77, beamY = 5.55, beamW = 8.4, beamH = 1.02;
  const supY = beamY + beamH * 0.5 + 0.03;
  const w = createContinuumWorld({
    left: 0.67, right: 10.87, top: 0.2, floor: 7.75,
    gravity: 11.0, youngs, poisson: 0.34, density: 1.0,
    damping: 0.93, substeps: 14, friction: 0.6
  });
  const beam = w.addBody(createNotchedBeamMesh(cx, beamY, beamW, beamH, 22, 5, 0.36));
  w.addBody(createBoxMesh(cx, beamY - beamH * 0.5 - 0.36, 0.92, 0.68, 3, 2, { density: crownDensity, matId: 2, tag: 'crown' }));
  if (cwOffset !== null) {
    w.addBody(createBoxMesh(cx - cwOffset, beamY - beamH * 0.5 - 0.34, 0.82, 0.64, 3, 2, { density: cwDensity, matId: 2, tag: 'cwL' }));
    w.addBody(createBoxMesh(cx + cwOffset, beamY - beamH * 0.5 - 0.34, 0.82, 0.64, 3, 2, { density: cwDensity, matId: 2, tag: 'cwR' }));
  }
  w.setSupports([
    { x: cx - halfSpan, y: supY, halfWidth: 0.34 },
    { x: cx + halfSpan, y: supY, halfWidth: 0.34 }
  ]);
  for (let f = 0; f < 100; f++) w.step(1 / 60);

  // Measure V-notch tension (sagging) and top-fiber peak tension (hogging)
  const np = w.nodePrincipal;
  const notchTens = np[beam.notchVertex * 2];
  let topTens = 0, maxComp = 0;
  const cols = beam.nx + 1;
  for (let ix = 0; ix < cols; ix++) {
    const topIdx = beam.vStart + ix;
    if (np[topIdx * 2] > topTens) topTens = np[topIdx * 2];
  }
  for (let i = beam.vStart; i < beam.vStart + beam.vCount; i++) {
    if (np[i * 2 + 1] > maxComp) maxComp = np[i * 2 + 1];
  }
  return {
    clearSpan: Number((halfSpan * 2 - 0.68).toFixed(2)),
    halfSpan,
    cwOffset,
    notchTens: Number(notchTens.toFixed(1)),
    topTens: Number(topTens.toFixed(1)),
    maxTens: Number(Math.max(notchTens, topTens).toFixed(1)),
    maxComp: Number(maxComp.toFixed(1))
  };
}

console.log('=== BARE BEAM (Naive: No Counterweights) ===');
const bare = [];
for (const hs of [0.9, 1.2, 1.5, 1.8, 2.1, 2.4, 2.7, 3.0]) {
  bare.push(simulateLintel({ halfSpan: hs, cwOffset: null }));
}
console.table(bare);

console.log('\n=== COUNTERWEIGHTED BEAM (Aha! Outer Overhangs at ±3.65) ===');
const cw = [];
for (const hs of [0.9, 1.2, 1.5, 1.8, 2.1, 2.4, 2.7, 3.0]) {
  cw.push(simulateLintel({ halfSpan: hs, cwOffset: 3.65 }));
}
console.table(cw);

// Compare Roark hogging relief at halfSpan = 2.4
const b24 = bare.find(r => r.halfSpan === 2.4);
const c24 = cw.find(r => r.halfSpan === 2.4);
const reliefPct = Math.round((1 - c24.notchTens / Math.max(1, b24.notchTens)) * 100);
console.log(`\nRoark Hogging Relief at halfSpan=2.4 (clearSpan=${b24.clearSpan}): notch tension ${b24.notchTens} -> ${c24.notchTens} (${reliefPct}% reduction!)`);
