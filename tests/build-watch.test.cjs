const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const DIST = path.join(ROOT, 'dist');

// U6: a tab open across a push keeps running the JS it loaded. The fix is a tiny
// stamped /build.txt polled by app.js. The three pieces (placeholder, deploy step,
// cache policy) are worthless alone, so each is pinned here; the browser behaviour
// is measured by scripts/probe-build-pill.mjs.

test('dist/build.txt is the committed placeholder deploy.yml overwrites', () => {
  const file = path.join(DIST, 'build.txt');
  assert.ok(fs.existsSync(file), 'dist/build.txt must ship with the site');
  assert.equal(fs.readFileSync(file, 'utf8'), 'dev\n', 'build.txt placeholder drifted from the one deploy.yml rewrites');
});

test("deploy.yml stamps build.txt with the same short SHA it prints on the page", () => {
  const wf = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'deploy.yml'), 'utf8');
  const lines = wf.split('\n').map(l => l.trim());
  const guard = lines.find(l => l.startsWith('[ "$(cat dist/build.txt)"'));
  const sedLines = lines.filter(l => l.startsWith('sed -i'));
  const write = lines.find(l => l.startsWith("printf '%s\\n' \"${SHA}\" > dist/build.txt"));
  const grep = lines.find(l => l.startsWith("grep -q 'id=\"build-stamp\">Build · local dev<'"));
  assert.ok(grep, 'deploy.yml must still guard the build-stamp placeholder');
  assert.ok(guard, 'deploy.yml must guard the build.txt placeholder');
  assert.ok(write, 'deploy.yml must write the deployed SHA into dist/build.txt');
  assert.ok(sedLines.length >= 2, 'deploy.yml must still stamp the page and the asset query');

  // Run the workflow's own lines against a scratch dist: they must transform the
  // shipped files, not match nothing.
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-buildtxt-'));
  try {
    fs.mkdirSync(path.join(scratch, 'dist'));
    fs.copyFileSync(path.join(DIST, 'index.html'), path.join(scratch, 'dist', 'index.html'));
    fs.copyFileSync(path.join(DIST, 'build.txt'), path.join(scratch, 'dist', 'build.txt'));
    const script = `set -euo pipefail\nSHA=deadbee\nGITHUB_SHA=deadbee0000000000000000000000000000000000\nSTAMP="2026-12-08 07:00 UTC"\n${[grep, guard, ...sedLines, write].join('\n')}`;
    execFileSync('bash', ['-c', script], { cwd: scratch });
    assert.equal(fs.readFileSync(path.join(scratch, 'dist', 'build.txt'), 'utf8'), 'deadbee\n',
      'deploy.yml did not write the short SHA into build.txt');
    assert.match(fs.readFileSync(path.join(scratch, 'dist', 'index.html'), 'utf8'),
      /id="build-stamp">Build · deadbee · 2026-12-08 07:00 UTC</,
      'page stamp and build.txt disagree about the build');
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
});

test('deploy.yml refuses to ship a stale or missing build.txt', () => {
  const wf = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'deploy.yml'), 'utf8');
  const guard = wf.split('\n').map(l => l.trim()).find(l => l.startsWith('[ "$(cat dist/build.txt)"'));
  assert.ok(guard, 'guard line not found');
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-buildtxt-guard-'));
  try {
    fs.mkdirSync(path.join(scratch, 'dist'));
    assert.throws(() => execFileSync('bash', ['-c', `set -euo pipefail\n${guard}`], { cwd: scratch, stdio: 'pipe' }),
      'a missing build.txt must fail the deploy');
    fs.writeFileSync(path.join(scratch, 'dist', 'build.txt'), 'deadbee\n');
    assert.throws(() => execFileSync('bash', ['-c', `set -euo pipefail\n${guard}`], { cwd: scratch, stdio: 'pipe' }),
      'an already-stamped build.txt must fail the deploy');
    fs.writeFileSync(path.join(scratch, 'dist', 'build.txt'), 'dev\n');
    execFileSync('bash', ['-c', `set -euo pipefail\n${guard}`], { cwd: scratch, stdio: 'pipe' });
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
});

test('build.txt is never edge-cached and never immutable', () => {
  const headers = fs.readFileSync(path.join(DIST, '_headers'), 'utf8');
  assert.match(headers, /^\/build\.txt\n\s+Cache-Control: no-cache$/m,
    '/build.txt needs Cache-Control: no-cache or a stale tab polls a stale answer');
  assert.ok(!/^\*\.txt$/m.test(headers), 'no wildcard txt cache rule may cover build.txt');
});

test('the app only polls the same origin, bounded, and only when a build was stamped', () => {
  const src = fs.readFileSync(path.join(DIST, 'app.js'), 'utf8');
  const start = src.indexOf('function watchForNewBuild()');
  assert.ok(start > 0, 'app.js lost watchForNewBuild()');
  const fn = src.slice(start, src.indexOf('watchForNewBuild();', start));
  assert.match(fn, /fetch\('\/build\.txt'/, 'the poll must read the stamped /build.txt');
  assert.match(fn, /cache: 'no-store'/, 'the poll must bypass the HTTP cache');
  assert.match(fn, /credentials: 'omit'/, 'the poll must send no credentials');
  assert.ok(!/XMLHttpRequest|WebSocket|EventSource/.test(fn), 'the poll must stay a plain same-origin GET');
  assert.ok(!/https?:\/\//.test(fn), 'the poll must not reach a third-party origin');
  assert.match(fn, /if \(!pill \|\| !shipped\) return;/, 'an unstamped local build must not poll');
  assert.match(fn, /Math\.min\(600000, Math\.max\(1000, asked\)\)/, 'the probe hook must be clamped to 1s..10min');
  assert.match(fn, /180000/, 'the default period must stay minutes, not seconds');
  assert.match(fn, /visibilityState === 'hidden'/, 'a backgrounded tab must not poll');
  assert.match(fn, /clearInterval\(timer\)/, 'polling must stop once the pill is shown');
  assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML/.test(fn), 'the pill must not be built from HTML strings');
  assert.ok(!/stackRound|experiment\.|stackHand/.test(fn), 'the watcher must never touch game state');
});

test('the pill is shipped hidden, as a button, with its label in markup', () => {
  const html = fs.readFileSync(path.join(DIST, 'index.html'), 'utf8');
  const pills = html.match(/<button[^>]*id="build-pill"[^>]*>[^<]*<\/button>/g) || [];
  assert.equal(pills.length, 1, 'dist/index.html must carry exactly one #build-pill button');
  assert.match(pills[0], /type="button"/, 'the pill must be a type=button so it cannot submit anything');
  assert.match(pills[0], /\bhidden\b/, 'the pill must ship hidden');
  assert.match(pills[0], />Updated — reload</, 'the pill must say what it does');
  assert.ok(html.indexOf('</main>') < html.indexOf('id="build-pill"'), 'the pill must live outside the game shell');
});

test('the new poll did not widen the CSP', () => {
  const headers = fs.readFileSync(path.join(DIST, '_headers'), 'utf8');
  const csp = (headers.match(/Content-Security-Policy:\s*(.+)/) || [])[1] || '';
  assert.match(csp, /default-src 'none'/);
  assert.match(csp, /connect-src 'self';/);
  assert.ok(!/unsafe-inline|unsafe-eval|\*/.test(csp), 'the CSP must stay strict; a same-origin fetch needs no relaxation');
});
