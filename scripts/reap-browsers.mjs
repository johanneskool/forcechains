#!/usr/bin/env node
/* Kill test browsers that outlived the run that spawned them.
 *
 * Every headless gate and probe launches chromium with --remote-debugging-port. When a
 * scenario throws, when a node parent is killed, or when a probe is interrupted, the
 * browser tree can survive its parent: I found 57 processes and 29 hours of a GPU process
 * at 288% CPU, which is the NAS fan you can hear from the next room.
 *
 * Deliberately narrow: only processes whose command line contains
 * --remote-debugging-port, and only when they are orphaned (parent is init) or older than
 * --min-age seconds (default 300). Nothing else on this host runs chromium.
 *
 *   node scripts/reap-browsers.mjs            # report only
 *   node scripts/reap-browsers.mjs --kill
 */
import { execSync } from 'node:child_process';

const args = process.argv.slice(2);
const kill = args.includes('--kill');
const minAgeIdx = args.indexOf('--min-age');
const minAge = minAgeIdx >= 0 ? Number(args[minAgeIdx + 1]) || 300 : 300;

const rows = execSync('ps -eo pid,ppid,etimes,args --no-headers', { encoding: 'utf8' })
  .split('\n')
  .map(line => {
    const m = line.trim().match(/^(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/);
    return m ? { pid: Number(m[1]), ppid: Number(m[2]), age: Number(m[3]), cmd: m[4] } : null;
  })
  .filter(Boolean)
  .filter(p => p.cmd.includes('--remote-debugging-port'))
  .filter(p => p.ppid === 1 || p.age >= minAge);

if (!rows.length) {
  console.log('no stray test browsers');
  process.exit(0);
}

for (const p of rows) {
  const label = `${p.pid} age ${p.age}s ppid ${p.ppid}`;
  if (!kill) { console.log(`stray: ${label}`); continue; }
  try { process.kill(p.pid, 'SIGTERM'); console.log(`killed: ${label}`); }
  catch (e) { console.log(`failed: ${label} (${e.code || e.message})`); }
}
console.log(kill ? `reaped ${rows.length}` : `${rows.length} stray (pass --kill)`);
