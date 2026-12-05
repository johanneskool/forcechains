#!/usr/bin/env node
/* Pull aggregated anonymous gameplay telemetry from https://play.jkool.dev/api/telemetry
 * Usage: TELEMETRY_READ_TOKEN=<token> node scripts/telemetry-report.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

let token = process.env.TELEMETRY_READ_TOKEN || '';
if (!token) {
  const envFile = path.join(os.homedir(), '.config/cloudflare/telemetry-read.env');
  if (fs.existsSync(envFile)) {
    const m = fs.readFileSync(envFile, 'utf8').match(/TELEMETRY_READ_TOKEN=(\S+)/);
    if (m) token = m[1];
  }
}
const insights = process.argv.includes('--insights');
const baseUrl = process.env.TELEMETRY_URL || 'https://play.jkool.dev/api/telemetry';
const endpoint = insights ? `${baseUrl}${baseUrl.includes('?') ? '&' : '?'}view=insights` : baseUrl;
if (!token) {
  console.error('Set TELEMETRY_READ_TOKEN in your environment to query live telemetry.');
  process.exit(1);
}
const res = await fetch(endpoint, { headers: { Authorization: `Bearer ${token}` } });
if (!res.ok) {
  console.error(`Telemetry request failed: HTTP ${res.status} ${await res.text()}`);
  process.exit(1);
}
const data = await res.json();
console.log(`Force Chains Puzzles — Live Telemetry (${data.generatedAt})\n`);
if (!data.levels?.length) {
  console.log('No events recorded yet.');
  process.exit(0);
}
console.table(data.levels.map(r => ({
  Level: r.level,
  Sessions: r.sessions,
  Starts: r.starts,
  Bronze: r.bronze,
  Silver: r.silver,
  Gold: r.gold,
  Records: r.records ?? 0,
  Collapses: r.collapses,
  Undos: r.undos
})));
if (insights) {
  if (data.builds?.length) { console.log('\nBuilds:'); console.table(data.builds); }
  if (data.viewports?.length) { console.log('\nViewports:'); console.table(data.viewports); }
  if (data.collapseReasons?.length) { console.log('\nTop Collapse Reasons:'); console.table(data.collapseReasons.slice(0, 12)); }
  if (data.anomalies?.length) { console.log('\nDetected Anomalies:'); console.table(data.anomalies); }
}
