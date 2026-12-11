const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..');
const DIST = path.join(ROOT, 'dist');
const FUNCTIONS_API = path.join(ROOT, 'functions', 'api');

let telemetryModPromise = null;
function loadTelemetry() {
  if (!telemetryModPromise) {
    telemetryModPromise = import(pathToFileURL(path.join(FUNCTIONS_API, 'telemetry.js')).href);
  }
  return telemetryModPromise;
}

let recordsModPromise = null;
function loadRecords() {
  if (!recordsModPromise) {
    recordsModPromise = import(pathToFileURL(path.join(FUNCTIONS_API, 'records.js')).href);
  }
  return recordsModPromise;
}

function makeMockDb() {
  const inserted = [];
  return {
    inserted,
    prepare(sql) {
      return {
        async run() { return { success: true }; },
        async all() { return { results: [] }; },
        bind(...args) {
          return { sql, args };
        }
      };
    },
    async batch(stmts) {
      for (const s of stmts) inserted.push(s.args);
      return [];
    }
  };
}

function makePostRequest(body, headers = {}) {
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  return new Request('https://play.jkool.dev/api/telemetry', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...headers
    },
    body: text
  });
}

test('POST /api/telemetry rejects missing Origin, foreign Origin, and cross-site requests with 403 and 0 D1 writes', async () => {
  const { onRequestPost } = await loadTelemetry();
  const cases = [
    {},
    { origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' },
    { origin: 'https://play.jkool.dev', 'sec-fetch-site': 'cross-site' },
    { origin: 'https://play.jkool.dev.evil.example', 'sec-fetch-site': 'same-origin' },
    { origin: 'http://127.0.0.1:4173', 'sec-fetch-site': 'same-origin' }
  ];
  for (const headers of cases) {
    const db = makeMockDb();
    const res = await onRequestPost({
      request: makePostRequest({ events: [{ type: 'session_start', sid: 'abcd1234efgh' }] }, headers),
      env: { TELEMETRY_DB: db }
    });
    assert.equal(res.status, 403, `Expected 403 for headers ${JSON.stringify(headers)}`);
    assert.equal(db.inserted.length, 0);
  }
});

test('POST /api/telemetry rejects oversized payloads (413) and malformed JSON (400)', async () => {
  const { onRequestPost } = await loadTelemetry();
  const okHeaders = { origin: 'https://play.jkool.dev', 'sec-fetch-site': 'same-origin' };

  const bigRes = await onRequestPost({
    request: makePostRequest('{"events":[]}', { ...okHeaders, 'content-length': '20000' }),
    env: { TELEMETRY_DB: makeMockDb() }
  });
  assert.equal(bigRes.status, 413);

  // Oversized body WITHOUT content-length header (chunked transfer bypass check)
  const chunkedBigRes = await onRequestPost({
    request: makePostRequest('{"events":[],"pad":"' + 'a'.repeat(13000) + '"}', okHeaders),
    env: { TELEMETRY_DB: makeMockDb() }
  });
  assert.equal(chunkedBigRes.status, 413);

  const badJsonRes = await onRequestPost({
    request: makePostRequest('{not json', okHeaders),
    env: { TELEMETRY_DB: makeMockDb() }
  });
  assert.equal(badJsonRes.status, 400);
});

test('POST /api/telemetry drops events with invalid level, sid, or type before touching D1', async () => {
  const { onRequestPost } = await loadTelemetry();
  const db = makeMockDb();
  const res = await onRequestPost({
    request: makePostRequest({
      events: [
        { type: 'sql_inject', sid: 'abcd1234efgh', level: 'vault' },
        { type: 'level_start', sid: 'bad', level: 'vault' },
        { type: 'level_start', sid: 'abcd1234efgh', level: '../../etc/passwd' },
        { type: 'level_start', sid: 'abcd1234efgh', level: 'daily-2026-99-999' }
      ]
    }, { origin: 'https://play.jkool.dev', 'sec-fetch-site': 'same-origin' }),
    env: { TELEMETRY_DB: db }
  });
  assert.equal(res.status, 204);
  assert.equal(db.inserted.length, 0);
});

test('POST /api/telemetry accepts valid same-origin canonical and daily events', async () => {
  const { onRequestPost } = await loadTelemetry();
  const db = makeMockDb();
  const res = await onRequestPost({
    request: makePostRequest({
      events: [
        { type: 'session_start', sid: '550e8400-e29b-41', viewport: 'desktop', gpu: true, build: '6c5221d' },
        { type: 'level_start', sid: '550e8400-e29b-41', level: 'vault', build: '6c5221d' },
        { type: 'level_start', sid: '550e8400-e29b-41', level: 'daily-2026-12-06', build: '6c5221d' }
      ]
    }, { origin: 'https://play.jkool.dev', 'sec-fetch-site': 'same-origin' }),
    env: { TELEMETRY_DB: db }
  });
  assert.equal(res.status, 204);
  assert.equal(db.inserted.length, 3);
  assert.equal(db.inserted[0][0], '550e8400-e29b-41');
  assert.equal(db.inserted[1][2], 'vault');
  assert.equal(db.inserted[2][2], 'daily-2026-12-06');
});

test('GET /api/telemetry fails closed (404 unset, 401 wrong/missing/prefix token, 200 exact token)', async () => {
  const { onRequestGet } = await loadTelemetry();
  const db = makeMockDb();

  const unsetRes = await onRequestGet({
    request: new Request('https://play.jkool.dev/api/telemetry'),
    env: { TELEMETRY_DB: db }
  });
  assert.equal(unsetRes.status, 404);

  for (const auth of [null, '', 'Bearer wrong', 'Bearer secret-tok', 'Bearer secret-token-extra']) {
    const headers = auth === null ? {} : { authorization: auth };
    const res = await onRequestGet({
      request: new Request('https://play.jkool.dev/api/telemetry', { headers }),
      env: { TELEMETRY_DB: db, TELEMETRY_READ_TOKEN: 'secret-token' }
    });
    assert.equal(res.status, 401, `Expected 401 for auth=${JSON.stringify(auth)}`);
  }

  const okRes = await onRequestGet({
    request: new Request('https://play.jkool.dev/api/telemetry', {
      headers: { authorization: 'Bearer secret-token' }
    }),
    env: { TELEMETRY_DB: db, TELEMETRY_READ_TOKEN: 'secret-token' }
  });
  assert.equal(okRes.status, 200);
});

test('ALLOWED_LEVELS in functions/api/telemetry.js stays in parity with all puzzles in dist/puzzles.js', () => {
  const puzzlesMod = require(path.join(DIST, 'puzzles.js'));
  const src = fs.readFileSync(path.join(FUNCTIONS_API, 'telemetry.js'), 'utf8');
  const m = src.match(/const ALLOWED_LEVELS\s*=\s*new Set\(\[([\s\S]*?)\]\);/);
  assert.ok(m, 'ALLOWED_LEVELS not found in functions/api/telemetry.js');
  const allowed = new Set([...m[1].matchAll(/'([^']+)'/g)].map(x => x[1]));
  const puzzleIds = new Set(puzzlesMod.levels.map(l => l.id));
  for (const lvl of puzzlesMod.levels) {
    assert.ok(allowed.has(lvl.id), `Missing ALLOWED_LEVELS entry in telemetry.js for puzzle "${lvl.id}"`);
  }
  for (const id of allowed) {
    assert.ok(puzzleIds.has(id), `Stale ALLOWED_LEVELS key "${id}" not in dist/puzzles.js`);
  }
});

test('zero-leak guard: no secrets, tokens, .env files, or source maps in dist/ or functions/', () => {
  const secretPatterns = [
    /BEGIN [A-Z ]*PRIVATE KEY/,
    /\bghp_[A-Za-z0-9]{20,}\b/,
    /\bsk-[A-Za-z0-9]{20,}\b/,
    /TELEMETRY_READ_TOKEN\s*=\s*['"]?[A-Za-z0-9._-]{8,}/,
    /Bearer\s+[A-Za-z0-9._-]{16,}/,
    /sourceMappingURL=/
  ];
  const scanDirs = [DIST, path.join(ROOT, 'functions')];
  const findings = [];
  function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) { walk(full); continue; }
      if (entry.name.startsWith('.env') || entry.name.endsWith('.map') || entry.name.endsWith('.pem')) {
        findings.push(`Disallowed file: ${path.relative(ROOT, full)}`);
        continue;
      }
      if (!/\.(js|mjs|cjs|html|css|txt|json)$/.test(entry.name)) continue;
      const text = fs.readFileSync(full, 'utf8');
      for (const re of secretPatterns) {
        if (re.test(text)) findings.push(`Pattern ${re} matched in ${path.relative(ROOT, full)}`);
      }
    }
  }
  for (const d of scanDirs) walk(d);
  assert.deepEqual(findings, [], 'Secret/leak guard tripped:\n' + findings.join('\n'));
});

test('security headers invariant: dist/_headers preserves strict CSP and hardening headers', () => {
  const headersText = fs.readFileSync(path.join(DIST, '_headers'), 'utf8');
  for (const required of [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self'",
    "frame-ancestors 'none'",
    'X-Content-Type-Options: nosniff',
    'Referrer-Policy: no-referrer'
  ]) {
    assert.ok(headersText.includes(required), `Missing required security header directive in dist/_headers: ${required}`);
  }
});

test('structural guard: every functions/api/*.js route enforces boundary invariants', () => {
  const files = fs.readdirSync(FUNCTIONS_API).filter(f => f.endsWith('.js'));
  assert.ok(files.length > 0, 'Expected at least one API route in functions/api/');
  for (const f of files) {
    const src = fs.readFileSync(path.join(FUNCTIONS_API, f), 'utf8');
    if (/export\s+(?:async\s+)?function\s+onRequest(?:Post|Put|Patch|Delete)\b/.test(src)) {
      assert.ok(/origin/i.test(src), `${f} exports a write handler without an Origin check`);
      assert.ok(/413/.test(src), `${f} exports a write handler without a 413 body-size cap`);
    }
    if (/export\s+(?:async\s+)?function\s+onRequestGet\b/.test(src)) {
      assert.ok(/Cache-Control/.test(src), `${f} exports a GET handler without Cache-Control`);
    }
  }
});

test('structural guard: no dangerous dynamic code execution sinks in dist/*.js', () => {
  const files = fs.readdirSync(DIST).filter(f => f.endsWith('.js'));
  const hits = [];
  for (const f of files) {
    const src = fs.readFileSync(path.join(DIST, f), 'utf8');
    if (/\beval\s*\(/.test(src)) hits.push(`${f}: eval()`);
    if (/\bnew\s+Function\s*\(/.test(src)) hits.push(`${f}: new Function()`);
    if (/\bdocument\.write\s*\(/.test(src)) hits.push(`${f}: document.write()`);
  }
  assert.deepEqual(hits, [], 'Dangerous sinks found in dist/:\n' + hits.join('\n'));
});

test('records API scores daily-* rescue/excavate/height accurately and rejects forged WR & troll silhouettes', async () => {
  const { onRequestGet } = await loadRecords();
  const { DAILY_SPECS, getDailyPuzzle } = require('../dist/daily-puzzles.js');
  // Pick a real rescue daily date and verify parity with DAILY_SPECS
  let rescueKey = null;
  for (let d = 1; d <= 10; d++) {
    const key = `daily-2026-12-${String(d).padStart(2, '0')}`;
    if (getDailyPuzzle(key).goal.type === 'rescue') { rescueKey = key; break; }
  }
  assert.ok(rescueKey, 'Expected a rescue Daily Arch in Dec 1–10');
  assert.equal(DAILY_SPECS.length, 30);

  const validArch = JSON.stringify([[3.0, 9.0, 0.72], [4.5, 9.0, 0.72], [3.75, 7.7, 0.72]]);
  const trollOverlap = JSON.stringify([[5.0, 5.0, 0.7], [5.05, 5.05, 0.7], [5.1, 5.1, 0.7]]);
  const trollOob = JSON.stringify([[99.0, 5.0, 0.7], [4.5, 9.0, 0.7], [3.75, 7.7, 0.7]]);

  const mockRows = [
    // Rescue daily: lower is better (2 moves beats 5 moves!)
    { level: rescueKey, sid: 'sess_aaaa1111', score: 5, moves: 5, duration_ms: 4000, silhouette: validArch },
    { level: rescueKey, sid: 'sess_bbbb2222', score: 2, moves: 2, duration_ms: 3500, silhouette: validArch },
    // Hollow excavate: forged score=15 in 1 move must be dropped; overlapping troll silhouette must be stripped
    { level: 'hollow', sid: 'sess_cheat111', score: 15, moves: 1, duration_ms: 5000, silhouette: trollOverlap },
    { level: 'hollow', sid: 'sess_troll222', score: 6, moves: 6, duration_ms: 5000, silhouette: trollOob },
    { level: 'hollow', sid: 'sess_legit333', score: 5, moves: 5, duration_ms: 5000, silhouette: validArch }
  ];
  const db = {
    prepare() {
      return { async all() { return { results: mockRows }; } };
    }
  };
  const res = await onRequestGet({ env: { TELEMETRY_DB: db } });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.levels[rescueKey].type, 'rescue');
  assert.equal(body.levels[rescueKey].worldBest, 2, 'rescue Daily Arch must rank lower-is-better');
  assert.equal(body.levels.hollow.worldBest, 6, 'forged 15-in-1-move excavate score must be rejected');
  assert.equal(body.levels.hollow.wrSilhouette, null, 'out-of-bounds troll silhouette must be stripped');
});

test('records API unions scores with the legacy telemetry rows, scores winning per level|sid', async () => {
  const { onRequestGet } = await loadRecords();
  const scoresRows = [
    { level: 'vault', sid: 'sess_shared01', score: 3.0, moves: 4, duration_ms: 5000, silhouette: null }
  ];
  const legacyRows = [
    // Same session, older and worse: the mirror must win the key, and the session
    // must stay one clear rather than two.
    { level: 'vault', sid: 'sess_shared01', score: 3.4, moves: 5, duration_ms: 5000, silhouette: null },
    // Funnel-only sessions: these are the clears a `scores`-only read deletes.
    { level: 'hollow', sid: 'sess_legacy01', score: 5, moves: 5, duration_ms: 5000, silhouette: null },
    { level: 'silo', sid: 'sess_legacy02', score: 2, moves: 2, duration_ms: 5000, silhouette: null }
  ];
  const unionDb = {
    prepare(sql) {
      return { async all() { return { results: sql.includes('telemetry_events') ? legacyRows : scoresRows }; } };
    }
  };
  const res = await onRequestGet({ env: { TELEMETRY_DB: unionDb } });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.degraded, undefined, 'two readable sources are not degraded');
  assert.equal(body.levels.vault.clears, 1, 'a session in both tables is one clear, not two');
  assert.equal(body.levels.vault.worldBest, 3, 'the mirrored row wins its level|sid key');
  assert.equal(body.levels.hollow.clears, 1, 'legacy-only excavate sessions must still be served');
  assert.equal(body.levels.silo.clears, 1, 'legacy-only unclog sessions must still be served');

  // One broken table must not empty the other one, and it must mark the answer
  // degraded so the 60 s edge cache does not freeze a half board.
  const halfDb = {
    prepare(sql) {
      if (!sql.includes('telemetry_events')) throw new Error('D1_ERROR: scores unavailable');
      return { async all() { return { results: legacyRows }; } };
    }
  };
  const half = await (await onRequestGet({ env: { TELEMETRY_DB: halfDb } })).json();
  assert.equal(half.degraded, true);
  assert.equal(half.levels.hollow.clears, 1, 'the surviving source still serves its levels');
});

test('POST /api/telemetry strips overlapping or out-of-bounds troll silhouettes before D1 write', async () => {
  const { onRequestPost } = await loadTelemetry();
  const db = makeMockDb();
  const trollOverlap = [[5.0, 5.0, 0.7], [5.05, 5.05, 0.7], [5.1, 5.1, 0.7]];
  const req = makePostRequest({
    events: [{
      sid: 'sess_troll999',
      type: 'medal',
      level: 'vault',
      score: 1.4,
      moves: 3,
      durationMs: 4000,
      silhouette: trollOverlap
    }]
  }, { origin: 'https://play.jkool.dev', 'sec-fetch-site': 'same-origin' });
  const res = await onRequestPost({ request: req, env: { TELEMETRY_DB: db } });
  assert.equal(res.status, 204);
  // One funnel row plus one mirrored row for /api/records.
  assert.equal(db.inserted.length, 2);
  // silhouette is the 14th bind arg (index 13)
  assert.equal(db.inserted[0][13], null, 'overlapping troll silhouette must be stripped to null');
  // scores row: (level, sid, score, moves, duration_ms, silhouette)
  assert.equal(db.inserted[1][5], null, 'score mirror must not carry the troll silhouette either');
});
