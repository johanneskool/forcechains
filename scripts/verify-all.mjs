#!/usr/bin/env node
/* One-command full verification gate:
 *  1. All unit, physics, static-lint, and API-security tests (node --test tests/*.test.cjs)
 *  2. Headless Chromium E2E Visual + Chromatic Stress + CSP + Play-to-Medal smoke (scripts/e2e-smoke.mjs)
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const t0 = performance.now();

const testFiles = fs.readdirSync(path.join(ROOT, 'tests'))
  .filter(f => f.endsWith('.test.cjs'))
  .sort()
  .map(f => path.join('tests', f));

console.log(`\n[1/2] Running ${testFiles.length} test suites...`);
const r1 = spawnSync(process.execPath, ['--test', ...testFiles], { cwd: ROOT, stdio: 'inherit' });
if (r1.status !== 0) process.exit(r1.status || 1);

console.log('\n[2/2] Running Headless Chromium E2E Visual + CSP + Play-to-Medal smoke...');
// A developer's focused ONLY filter must never narrow the full gate.
const r2 = spawnSync(process.execPath, ['scripts/e2e-smoke.mjs'], { cwd: ROOT, stdio: 'inherit', env: { ...process.env, ONLY: '' } });
if (r2.status !== 0) process.exit(r2.status || 1);

console.log(`ALL GATES PASSED in ${((performance.now() - t0) / 1000).toFixed(1)} s.\n`);
