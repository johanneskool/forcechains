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

const DAILY_BOUNDS_BY_TYPE = {
  height:   { type: 'height',   min: 0.4, max: 5.0, minMoves: 1 },
  excavate: { type: 'excavate', min: 1,   max: 16,  minMoves: 1 },
  rescue:   { type: 'rescue',   min: 1,   max: 20,  minMoves: 1 }
};
// Matches the 30-day rotating Daily Arch catalog in dist/daily-puzzles.js (height, excavate, rescue cycle).
const DAILY_CYCLE = ['height', 'excavate', 'rescue'];

function resolveLevelBounds(id) {
  if (LEVEL_BOUNDS[id]) return LEVEL_BOUNDS[id];
  const m = /^daily-(\d{4})-(\d{2})-(\d{2})$/.exec(id || '');
  if (!m) return null;
  const days = Math.floor(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / 86400000);
  const idx = ((days % 30) + 30) % 30;
  return DAILY_BOUNDS_BY_TYPE[DAILY_CYCLE[idx % DAILY_CYCLE.length]];
}

function isPlausibleSilhouette(raw) {
  if (!Array.isArray(raw) || raw.length < 3 || raw.length > 48) return false;
  for (let i = 0; i < raw.length; i++) {
    const item = raw[i];
    if (!Array.isArray(item) || item.length < 3) return false;
    const x = Number(item[0]), y = Number(item[1]), r = Number(item[2]);
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(r)) return false;
    if (x < 0 || x > 18 || y < -3.5 || y > 14.5 || r < 0.25 || r > 1.4) return false;
    for (let j = 0; j < i; j++) {
      const o = raw[j];
      const dx = x - Number(o[0]), dy = y - Number(o[1]);
      const minSep = 0.45 * (r + Number(o[2]));
      if (dx * dx + dy * dy < minSep * minSep) return false;
    }
  }
  return true;
}

export function isPlausibleScore(cfg, val, moves, durationMs) {
  if (!Number.isFinite(val) || val < cfg.min || val > cfg.max) return false;
  const m = Number(moves ?? 0);
  if (!Number.isFinite(m) || m < cfg.minMoves) return false;
  // A missing duration is unknown, not suspicious: early clears (and any client that does
  // not know when the round began) send 0 or nothing, and rejecting those silently threw
  // away real records — the board kept the older, smaller score.
  const dur = Number(durationMs);
  if (Number.isFinite(dur) && dur > 0 && dur < MIN_PLAUSIBLE_DURATION_MS) return false;
  // Physical plausibility: you cannot excavate more discs than moves + 2, nor clear rescue/unclog in < 1 move.
  if (cfg.type === 'excavate' && val > m + 2) return false;
  if ((cfg.type === 'rescue' || cfg.type === 'unclog') && m > 0 && val > m + 2) return false;
  return true;
}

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

// Both reads are exported so the test suite can plan them against a replica of the
// production schema. The legacy leg is the expensive one: it is served by
// `idx_telemetry_type_id (type, id)` (created in functions/api/telemetry.js), and
// without that index SQLite walks the rowid backwards across the whole events
// table — measured on D1 at 26,256 rows read for one cold read before the index.
// The placement rule changed on 2026-12-08 (12:35Z live): a disc is released where
// the hand is and falls with momentum, where before it seated on the surface. Scores
// from the two rules are not comparable — an old record can be unbeatable now — so the
// public board only counts attempts made under the current rules. Move this stamp when
// the physics changes again; the older rows stay in the tables.
// Stored timestamps look like 2026-12-08T12:35:00.123Z, so the bound must carry
// milliseconds too: '...00Z' sorts *after* '...00.123Z' and would exclude the first
// second of the new rules.
export const RULES_SINCE = '2026-12-08T12:35:00.000Z';

// One number, used by the SQL prefilter and by isPlausibleScore. They diverged once: the
// SQL demanded duration_ms >= 800, the client legitimately sends 0 when it does not know
// when the round began, and every such row was deleted before the JavaScript could treat
// it as unknown. A positive duration below this is still refused as impossibly fast.
export const MIN_PLAUSIBLE_DURATION_MS = 800;

export const MIRROR_SCORE_SQL = `
        SELECT level, sid, score, moves, duration_ms, silhouette, created_at
        FROM scores
        WHERE created_at >= '${RULES_SINCE}'
          AND level IS NOT NULL
          AND score IS NOT NULL
          AND (duration_ms IS NULL OR duration_ms <= 0 OR duration_ms >= ${MIN_PLAUSIBLE_DURATION_MS})
        ORDER BY id DESC
        LIMIT 4000
      `;
export const LEGACY_SCORE_SQL = `
        SELECT level, sid, score, moves, duration_ms, silhouette, created_at
        FROM telemetry_events
        WHERE created_at >= '${RULES_SINCE}'
          AND type IN ('medal', 'record')
          AND level IS NOT NULL
          AND score IS NOT NULL
          AND (duration_ms IS NULL OR duration_ms <= 0 OR duration_ms >= ${MIN_PLAUSIBLE_DURATION_MS})
        ORDER BY id DESC
        LIMIT 4000
      `;

export async function onRequestGet(context) {
  const { env } = context;
  const headers = {
    'Content-Type': 'application/json',
    'Cache-Control': 'public, max-age=60, stale-while-revalidate=300'
  };
  // One cache entry per minute. A fixed key relied on the Cache API honouring the
  // response's max-age, and it did not: the same body (identical updatedAt) was still
  // being served seven minutes later, so no player ever saw a new record. Bucketing the
  // key bounds staleness to a minute no matter what the cache does with TTLs.
  const EDGE_CACHE_KEY = `https://forcechains.internal/api/records/${Math.floor(Date.now() / 60000)}`;
  let edgeCache = null;
  try { edgeCache = globalThis.caches?.default || null; } catch { /* No cache API here. */ }
  // ?fresh=1 skips the cache read so a just-recorded clear can be confirmed without
  // waiting out the minute. It costs D1 rows, so it needs the read token; the write side
  // still refreshes the cache for everyone else.
  let requestUrl = null;
  try { requestUrl = new URL(context.request?.url || 'https://play.jkool.dev/api/records'); } catch { /* no URL */ }
  const wantsFresh = requestUrl?.searchParams.get('fresh') === '1';
  let canGoFresh = false;
  if (wantsFresh && env?.TELEMETRY_READ_TOKEN) {
    const auth = context.request?.headers?.get('authorization') || '';
    const expected = `Bearer ${env.TELEMETRY_READ_TOKEN}`;
    canGoFresh = auth.length === expected.length
      && [...auth].every((ch, i) => ch === expected[i]);
  }
  if (edgeCache && !canGoFresh) {
    try {
      const hit = await edgeCache.match(EDGE_CACHE_KEY);
      if (hit) return hit;
    } catch { /* Fall through to D1. */ }
  }
  if (!env?.TELEMETRY_DB) {
    return new Response(JSON.stringify({ updatedAt: new Date().toISOString(), levels: {}, degraded: true }), { headers });
  }
  try {
    // Two bounded sources, always unioned. `scores` is the mirror the write path
    // fills on every medal/record; `telemetry_events` still holds the historical
    // medal/record rows, because the mirror only fills forward and the one-off
    // backfill could not be run from here. Reading `scores` alone collapsed the
    // board to whatever landed after the mirror existed — one mirrored row turned
    // 779 clears into 1 — so both sources are read, each with its own 4000-row
    // LIMIT to keep the D1 row-read budget bounded, and each failure is isolated
    // so one bad table cannot empty a leaderboard the other one still knows.
    let degraded = false;
    const readSource = async (label, sql) => {
      try {
        const res = await env.TELEMETRY_DB.prepare(sql).all();
        return res.results || [];
      } catch (err) {
        degraded = true;
        console.error(`records: ${label} query failed`, err?.message || err);
        return [];
      }
    };
    const [mirrored, legacy] = await Promise.all([
      readSource('scores', MIRROR_SCORE_SQL),
      readSource('telemetry_events', LEGACY_SCORE_SQL)
    ]);

    // Best row per session *within* one source, then union keyed `level|sid` with
    // the mirror winning an overlap: a session present in both tables is one
    // clear, never two, and the mirror is the newer write for that session.
    // Diagnostics that need no extra D1 reads: the last few accepted clears per level, and
    // how many rows the plausibility filter refused. "My score did not count" is answerable
    // from the board itself instead of from a database console.
    const recentByLevel = new Map();
    const filteredByLevel = new Map();
    const foldSessions = (rows) => {
      const out = new Map();
      for (const row of rows) {
        const cfg = resolveLevelBounds(row.level);
        if (!cfg) continue;
        const val = Number(row.score);
        if (!isPlausibleScore(cfg, val, row.moves, row.duration_ms)) {
          filteredByLevel.set(row.level, (filteredByLevel.get(row.level) || 0) + 1);
          continue;
        }
        let validSil = null;
        if (row.silhouette) {
          try {
            const parsed = JSON.parse(row.silhouette);
            if (isPlausibleSilhouette(parsed)) validSil = row.silhouette;
          } catch { /* ignore malformed silhouette */ }
        }
        const key = `${row.level}|${row.sid}`;
        const prev = out.get(key);
        const lower = cfg.type === 'rescue' || cfg.type === 'unclog';
        if (!prev || (lower ? val < prev.val : val > prev.val) || (val === prev.val && !prev.silhouette && validSil)) {
          out.set(key, { level: row.level, val, silhouette: validSil || prev?.silhouette || null, at: row.created_at || null, moves: row.moves ?? null });
        }
        const list = recentByLevel.get(row.level) || [];
        list.push({ score: Number(val.toFixed(2)), moves: row.moves ?? null, at: row.created_at || null });
        recentByLevel.set(row.level, list);
      }
      return out;
    };
    const perSession = foldSessions(legacy);
    for (const [key, entry] of foldSessions(mirrored)) perSession.set(key, entry);

    const grouped = new Map();
    for (const entry of perSession.values()) {
      if (!grouped.has(entry.level)) grouped.set(entry.level, []);
      grouped.get(entry.level).push(entry);
    }

    const levels = {};
    for (const [id, entries] of grouped.entries()) {
      const cfg = resolveLevelBounds(id);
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
        recent: (recentByLevel.get(id) || []).slice(0, 8),
        filtered: filteredByLevel.get(id) || 0,
        wrSilhouette
      };
    }

    const body = { updatedAt: new Date().toISOString(), levels };
    if (degraded) body.degraded = true;
    const payload = JSON.stringify(body);
    // Cache at the edge: /api/records is polled by every client and each miss
    // costs D1 row reads. 60 s is the same TTL the response advertises. Never
    // cache a degraded answer, or one D1 hiccup hides the leaderboard for a minute.
    if (edgeCache && !degraded) {
      try {
        await edgeCache.put(EDGE_CACHE_KEY, new Response(payload, {
          headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=60' }
        }));
      } catch { /* Cache is best-effort. */ }
    }
    return new Response(payload, { headers });
  } catch {
    // Graceful empty response before the tables exist or on a transient D1 error.
    // Marked degraded so a caller (and the probe) can tell "no records" apart from
    // "the read did not happen".
    return new Response(JSON.stringify({ updatedAt: new Date().toISOString(), levels: {}, degraded: true }), { headers });
  }
}
