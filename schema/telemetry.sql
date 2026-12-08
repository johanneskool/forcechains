-- Cloudflare D1 schema for cookieless, zero-PII gameplay telemetry (Force Chains Puzzles)
-- The live schema is applied by `ensureSchema()` in functions/api/telemetry.js on the
-- first telemetry write after a deploy; this file documents it and is what the test
-- suite builds, so the two must stay in step.
CREATE TABLE IF NOT EXISTS telemetry_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  sid TEXT NOT NULL,
  type TEXT NOT NULL,
  level TEXT,
  attempt INTEGER,
  action TEXT,
  tier INTEGER,
  reason TEXT,
  score REAL,
  moves INTEGER,
  dropped INTEGER,
  duration_ms INTEGER,
  viewport TEXT,
  gpu INTEGER,
  build TEXT,
  silhouette TEXT,
  meta TEXT
);
CREATE INDEX IF NOT EXISTS idx_telemetry_level_type ON telemetry_events(level, type);
CREATE INDEX IF NOT EXISTS idx_telemetry_created ON telemetry_events(created_at);
-- Serves the /api/records union's legacy leg (`type IN ('medal','record')` newest
-- first). Without it that query scans every row in the table: 26,256 rows read per
-- cold public read on 8 dec 2026, against ~1.1k medal/record rows.
CREATE INDEX IF NOT EXISTS idx_telemetry_type_id ON telemetry_events(type, id);

-- Medal/record rows are mirrored into `scores` for the public read, which unions
-- both tables with one bounded LIMIT per source; the historical rows in
-- telemetry_events are not backfilled and must still be counted.
CREATE TABLE IF NOT EXISTS scores (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  level TEXT NOT NULL,
  sid TEXT NOT NULL,
  score REAL,
  moves INTEGER,
  duration_ms INTEGER,
  silhouette TEXT
);
CREATE INDEX IF NOT EXISTS idx_scores_level ON scores(level);
