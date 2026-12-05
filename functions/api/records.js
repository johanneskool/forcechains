/* Cloudflare Pages Function: Edge-cached global records & Zachtronics-style distributions per level.
 * Strictly anonymous, sanity-bounded against physically impossible/spoofed scores, deduplicated per session.
 */
const LEVEL_BOUNDS = {
  vault:     { type: 'height',   min: 0.4, max: 4.5, minMoves: 1 },
  hollow:    { type: 'excavate', min: 1,   max: 16,  minMoves: 1 },
  rescue:    { type: 'rescue',   min: 1,   max: 20,  minMoves: 1 },
  overhang:  { type: 'height',   min: 0.4, max: 5.0, minMoves: 1 },
  bridges:   { type: 'height',   min: 0.4, max: 5.0, minMoves: 1 },
  boulders:  { type: 'height',   min: 0.4, max: 5.0, minMoves: 1 },
  ballast:   { type: 'height',   min: 0.4, max: 5.5, minMoves: 1 },
  tripod:    { type: 'height',   min: 0.4, max: 5.5, minMoves: 1 },
  squeeze:   { type: 'excavate', min: 1,   max: 11,  minMoves: 1 },
  cathedral: { type: 'height',   min: 0.4, max: 6.0, minMoves: 1 }
};

function percentile(sorted, p) {
  if (!sorted.length) return null;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor((sorted.length - 1) * p)));
  return sorted[idx];
}

function buildHistogram(values, lowerIsBetter, buckets = 8) {
  if (values.length < 3) return null;
  const min = values[0], max = values[values.length - 1];
  const span = Math.max(0.2, max - min);
  const counts = new Array(buckets).fill(0);
  for (const v of values) {
    const t = Math.max(0, Math.min(0.9999, (v - min) / span));
    counts[Math.floor(t * buckets)]++;
  }
  return { min: Number(min.toFixed(2)), max: Number(max.toFixed(2)), counts, lowerIsBetter };
}

export async function onRequestGet(context) {
  const { env } = context;
  const headers = {
    'Content-Type': 'application/json',
    'Cache-Control': 'public, max-age=60, stale-while-revalidate=300'
  };
  if (!env?.TELEMETRY_DB) {
    return new Response(JSON.stringify({ updatedAt: new Date().toISOString(), levels: {} }), { headers });
  }
  try {
    // Pull each session's single best verified score per level (medal or record events only).
    const res = await env.TELEMETRY_DB.prepare(`
      SELECT
        level,
        sid,
        MAX(score) AS max_score,
        MIN(score) AS min_score,
        MAX(moves) AS max_moves,
        MAX(duration_ms) AS max_dur
      FROM telemetry_events
      WHERE type IN ('medal', 'record')
        AND level IS NOT NULL
        AND score IS NOT NULL
        AND (duration_ms IS NULL OR duration_ms >= 800)
      GROUP BY level, sid
    `).all();

    const grouped = new Map();
    for (const row of res.results || []) {
      const cfg = LEVEL_BOUNDS[row.level];
      if (!cfg) continue;
      if ((row.max_moves ?? 0) < cfg.minMoves) continue;
      const val = cfg.type === 'rescue' ? Number(row.min_score) : Number(row.max_score);
      if (!Number.isFinite(val) || val < cfg.min || val > cfg.max) continue;
      if (!grouped.has(row.level)) grouped.set(row.level, []);
      grouped.get(row.level).push(val);
    }

    const levels = {};
    for (const [id, vals] of grouped.entries()) {
      const cfg = LEVEL_BOUNDS[id];
      const lowerIsBetter = cfg.type === 'rescue';
      vals.sort((a, b) => a - b);
      const worldBest = lowerIsBetter ? vals[0] : vals[vals.length - 1];
      const p50 = percentile(vals, 0.5);
      const p90 = percentile(vals, lowerIsBetter ? 0.1 : 0.9);
      levels[id] = {
        type: cfg.type,
        clears: vals.length,
        worldBest: Number(worldBest.toFixed(cfg.type === 'height' ? 2 : 0)),
        p50: Number(p50.toFixed(cfg.type === 'height' ? 2 : 0)),
        p90: Number(p90.toFixed(cfg.type === 'height' ? 2 : 0)),
        histogram: buildHistogram(vals, lowerIsBetter, 8)
      };
    }

    return new Response(JSON.stringify({ updatedAt: new Date().toISOString(), levels }), { headers });
  } catch {
    // Graceful empty response before table exists or on transient D1 error.
    return new Response(JSON.stringify({ updatedAt: new Date().toISOString(), levels: {} }), { headers });
  }
}
