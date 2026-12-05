#!/usr/bin/env node
/* Pull aggregated anonymous gameplay telemetry from https://play.jkool.dev/api/telemetry
 * Usage: TELEMETRY_READ_TOKEN=<token> node scripts/telemetry-report.mjs
 */
const token = process.env.TELEMETRY_READ_TOKEN;
const endpoint = process.env.TELEMETRY_URL || 'https://play.jkool.dev/api/telemetry';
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
  Collapses: r.collapses,
  Undos: r.undos
})));
