/* Cloudflare Pages Function: Edge-cached global records & Zachtronics-style distributions per level.
 * Strictly anonymous, sanity-bounded against physically impossible/spoofed scores, deduplicated per session.
 */
const LEVEL_BOUNDS = {
  vault:     { type: 'height',   min: 0.4, max: 4.5, minMoves: 1 },
  hollow:    { type: 'excavate', min: 1,   max: 16,  minMoves: 1 },
  rescue:    { type: 'rescue',   min: 1,   max: 20,  minMoves: 1 },
  overhang:  { type: 'height',   min: 0.4, max: 4.7, minMoves: 1 },
  bridges:   { type: 'height',   min: 0.4, max: 4.7, minMoves: 1 },
  boulders:  { type: 'height',   min: 0.4, max: 4.6, minMoves: 1 },
  ballast:   { type: 'height',   min: 0.4, max: 4.4, minMoves: 1 },
  tripod:    { type: 'height',   min: 0.4, max: 4.8, minMoves: 1 },
  squeeze:   { type: 'excavate', min: 1,   max: 11,  minMoves: 1 },
  silo:      { type: 'unclog',   min: 1,   max: 4,   minMoves: 1 },
  blindspot: { type: 'excavate', min: 1,   max: 16,  minMoves: 1 },
  lintel:    { type: 'span',     min: 1.5, max: 5.5, minMoves: 1 },
  roman:     { type: 'excavate', min: 1,   max: 6,   minMoves: 1 },
  wedge:     { type: 'span',     min: 0.8, max: 4.5, minMoves: 1 },
  cushion:   { type: 'height',   min: 0.4, max: 4.8, minMoves: 1 },
  cathedral: { type: 'height',   min: 0.4, max: 5.0, minMoves: 1 }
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
    // Pull verified medal/record rows; deduplicate per (level, sid) keeping best score + its silhouette.
    const res = await env.TELEMETRY_DB.prepare(`
      SELECT level, sid, score, moves, duration_ms, silhouette
      FROM telemetry_events
      WHERE type IN ('medal', 'record')
        AND level IS NOT NULL
        AND score IS NOT NULL
        AND (duration_ms IS NULL OR duration_ms >= 800)
      ORDER BY id DESC
      LIMIT 4000
    `).all();

    const perSession = new Map();
    for (const row of res.results || []) {
      const isDaily = /^daily-\d{4}-\d{2}-\d{2}$/.test(row.level);
      const cfg = LEVEL_BOUNDS[row.level] || (isDaily ? { type: 'height', min: 0.4, max: 16, minMoves: 1 } : null);
      if (!cfg) continue;
      if ((row.moves ?? 0) < cfg.minMoves) continue;
      const val = Number(row.score);
      if (!Number.isFinite(val) || val < cfg.min || val > cfg.max) continue;
      const key = `${row.level}|${row.sid}`;
      const prev = perSession.get(key);
      const lower = cfg.type === 'rescue' || cfg.type === 'unclog';
      if (!prev || (lower ? val < prev.val : val > prev.val) || (val === prev.val && !prev.silhouette && row.silhouette)) {
        perSession.set(key, { level: row.level, val, silhouette: row.silhouette || prev?.silhouette || null });
      }
    }

    const grouped = new Map();
    for (const entry of perSession.values()) {
      if (!grouped.has(entry.level)) grouped.set(entry.level, []);
      grouped.get(entry.level).push(entry);
    }

    const levels = {};
    for (const [id, entries] of grouped.entries()) {
      const isDaily = /^daily-\d{4}-\d{2}-\d{2}$/.test(id);
      const cfg = LEVEL_BOUNDS[id] || (isDaily ? { type: 'height', min: 0.4, max: 16, minMoves: 1 } : null);
      if (!cfg) continue;
      const lowerIsBetter = cfg.type === 'rescue' || cfg.type === 'unclog';
      entries.sort((a, b) => a.val - b.val);
      const vals = entries.map(e => e.val);
      const bestEntry = lowerIsBetter ? entries[0] : entries[entries.length - 1];
      const p50 = percentile(vals, 0.5);
      const p90 = percentile(vals, lowerIsBetter ? 0.1 : 0.9);
      let wrSilhouette = null;
      if (bestEntry.silhouette) {
        try { wrSilhouette = JSON.parse(bestEntry.silhouette); } catch { /* ignore */ }
      }
      const decimals = (cfg.type === 'height' || cfg.type === 'span') ? 2 : 0;
      levels[id] = {
        type: cfg.type,
        clears: vals.length,
        worldBest: Number(bestEntry.val.toFixed(decimals)),
        p50: Number(p50.toFixed(decimals)),
        p90: Number(p90.toFixed(decimals)),
        histogram: buildHistogram(vals, lowerIsBetter, 8),
        wrSilhouette
      };
    }

    return new Response(JSON.stringify({ updatedAt: new Date().toISOString(), levels }), { headers });
  } catch {
    // Graceful empty response before table exists or on transient D1 error.
    return new Response(JSON.stringify({ updatedAt: new Date().toISOString(), levels: {} }), { headers });
  }
}
