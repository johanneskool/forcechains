/* A4: the public records read must not scan the events table.
 *
 * Measured on live D1 before this test existed: one cold GET /api/records bills
 * 26,256 rows read (two queries — `scores`, then `telemetry_events WHERE type IN
 * ('medal','record') ORDER BY id DESC LIMIT 4000`), i.e. the whole events table,
 * walked backwards from the newest id because no index covered a bare `type`
 * filter. A busy day of that is ~9M rows read, over the 5M/day allowance that
 * emptied the leaderboard on 7 dec. D1 cannot be queried from this host (no
 * d1.read scope), so the invariant is pinned the way SQLite can be checked
 * locally: build the exact schema the deploy builds, insert a realistic row mix,
 * and hold the query plan to an index search instead of a table scan.
 */
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { DatabaseSync } = require('node:sqlite');

const ROOT = path.resolve(__dirname, '..');
const FUNCTIONS_API = path.join(ROOT, 'functions', 'api');

let modsPromise = null;
function loadMods() {
  if (!modsPromise) {
    modsPromise = Promise.all([
      import(pathToFileURL(path.join(FUNCTIONS_API, 'telemetry.js')).href),
      import(pathToFileURL(path.join(FUNCTIONS_API, 'records.js')).href)
    ]).then(([telemetry, records]) => ({ telemetry, records }));
  }
  return modsPromise;
}

const ROW_MIX = {
  collapse: 4000,
  session_start: 600,
  level_start: 300,
  signal: 80,
  medal: 400,
  record: 120
};

function buildReplica(schema, { withTypeIndex = true } = {}) {
  const db = new DatabaseSync(':memory:');
  db.exec(schema.CREATE_TABLE_SQL);
  db.exec(schema.CREATE_SCORES_SQL);
  for (const sql of schema.SCHEMA_INDEX_SQL) {
    if (!withTypeIndex && sql.includes('idx_telemetry_type_id')) continue;
    db.exec(sql);
  }
  const ins = db.prepare(`INSERT INTO telemetry_events
    (sid, type, level, score, moves, duration_ms, dropped, viewport, gpu, build)
    VALUES (?,?,?,?,?,?,?,?,?,?)`);
  db.exec('BEGIN');
  let n = 0;
  for (const [type, count] of Object.entries(ROW_MIX)) {
    for (let i = 0; i < count; i++) {
      n++;
      const scoring = type === 'medal' || type === 'record';
      ins.run(`s${String(n).padStart(6, '0')}`, type, scoring ? 'vault' : null,
        scoring ? 1 + (i % 300) / 100 : null, scoring ? 3 : null,
        scoring ? 1200 : null, type === 'collapse' ? 3 : null, '390x844', 1, 'abc123');
    }
  }
  db.exec('COMMIT');
  return db;
}

function plan(db, sql) {
  return db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all().map(r => r.detail);
}

test('the legacy records leg is served by idx_telemetry_type_id, not a table scan', async () => {
  const { telemetry, records } = await loadMods();
  const db = buildReplica(telemetry);
  const details = plan(db, records.LEGACY_SCORE_SQL);
  assert.ok(
    details.some(line => /SEARCH telemetry_events USING (COVERING )?INDEX idx_telemetry_type_id/.test(line)),
    `expected an index search on idx_telemetry_type_id, got: ${JSON.stringify(details)}`
  );
  assert.ok(
    !details.some(line => /^SCAN telemetry_events/.test(line)),
    `expected no table scan of telemetry_events, got: ${JSON.stringify(details)}`
  );

  // Same rows the old shape returned: every medal/record row that survived the
  // plausibility filters downstream is still read (the index changes the access
  // path, not the result set).
  const rows = db.prepare(records.LEGACY_SCORE_SQL).all();
  assert.equal(rows.length, ROW_MIX.medal + ROW_MIX.record);
  assert.ok(rows.every(r => r.level === 'vault' && Number.isFinite(r.score)));
});

test('without the index the same query scans the whole table (the assertion is not vacuous)', async () => {
  const { telemetry, records } = await loadMods();
  const db = buildReplica(telemetry, { withTypeIndex: false });
  const details = plan(db, records.LEGACY_SCORE_SQL);
  assert.ok(
    details.some(line => /^SCAN telemetry_events/.test(line)),
    `expected the pre-A4 full scan, got: ${JSON.stringify(details)}`
  );
  assert.ok(!details.some(line => /idx_telemetry_type_id/.test(line)));
});

test('schema/telemetry.sql documents the schema the deploy applies and the index the read needs', async () => {
  const { telemetry } = await loadMods();
  const doc = fs.readFileSync(path.join(ROOT, 'schema', 'telemetry.sql'), 'utf8');
  assert.match(doc, /CREATE INDEX IF NOT EXISTS idx_telemetry_type_id ON telemetry_events\(type, id\)/);

  // Column parity: the doc file had already drifted (silhouette/meta were added to
  // the live CREATE TABLE and not to the file), which is what made a faithful
  // replica impossible to build from schema/ alone.
  const live = new DatabaseSync(':memory:');
  live.exec(telemetry.CREATE_TABLE_SQL);
  live.exec(telemetry.CREATE_SCORES_SQL);
  const documented = new DatabaseSync(':memory:');
  documented.exec(doc);
  for (const table of ['telemetry_events', 'scores']) {
    const cols = db => db.prepare(`PRAGMA table_info(${table})`).all().map(c => c.name);
    assert.deepEqual(cols(documented), cols(live), `${table} columns in schema/telemetry.sql must match functions/api/telemetry.js`);
  }
});
