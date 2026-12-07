-- One-off backfill: mirror existing medal/record rows into `scores` so
-- /api/records can stop scanning telemetry_events (D1 row-read budget).
-- Safe to re-run: it only inserts rows that are not already mirrored.
INSERT INTO scores (created_at, level, sid, score, moves, duration_ms, silhouette)
SELECT e.created_at, e.level, e.sid, e.score, e.moves, e.duration_ms, e.silhouette
FROM telemetry_events e
WHERE e.type IN ('medal', 'record')
  AND e.level IS NOT NULL
  AND e.score IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM scores s
    WHERE s.level = e.level AND s.sid = e.sid
      AND s.score IS e.score AND s.created_at = e.created_at
  );
