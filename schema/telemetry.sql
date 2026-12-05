-- Cloudflare D1 schema for cookieless, zero-PII gameplay telemetry (Force Chains Puzzles)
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
  build TEXT
);
CREATE INDEX IF NOT EXISTS idx_telemetry_level_type ON telemetry_events(level, type);
CREATE INDEX IF NOT EXISTS idx_telemetry_created ON telemetry_events(created_at);
