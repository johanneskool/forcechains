/* Cloudflare Pages Function: Cookieless, zero-PII gameplay telemetry collector.
 * Strictly allowlists known gameplay fields; never reads or stores IP, User-Agent, or cookies.
 */
const ALLOWED_TYPES = new Set([
  'session_start', 'level_start', 'medal', 'record', 'collapse', 'restart', 'level_switch', 'signal',
  // One row per benchmark scenario run from /bench.html: p50/p95/worst frame times and the
  // device that produced them, in `meta`.
  'bench'
]);

const ALLOWED_ORIGINS = new Set([
  'https://play.jkool.dev',
  'https://forcechains.jkool.dev'
]);

const ALLOWED_LEVELS = new Set([
  'vault', 'hollow', 'overhang', 'bridges', 'boulders', 'ballast', 'rescue', 'silo',
  'blindspot', 'lintel', 'roman', 'wedge', 'cushion', 'tripod', 'squeeze', 'cathedral'
]);

const DAILY_LEVEL_RE = /^daily-\d{4}-\d{2}-\d{2}$/;
const SID_RE = /^(?:ephemeral|[a-zA-Z0-9_-]{8,24})$/;
const BUILD_RE = /^[a-zA-Z0-9._-]{1,24}$/;

function isValidLevel(v) {
  return typeof v === 'string' && (ALLOWED_LEVELS.has(v) || DAILY_LEVEL_RE.test(v));
}

function isTrustedOrigin(request, env) {
  const origin = request.headers.get('origin') || '';
  const fetchSite = (request.headers.get('sec-fetch-site') || '').toLowerCase();
  if (fetchSite && fetchSite !== 'same-origin') return false;
  if (ALLOWED_ORIGINS.has(origin)) return true;
  if (env?.ALLOW_LOCAL_TELEMETRY === '1' && /^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?$/.test(origin)) {
    return true;
  }
  return false;
}

function timingSafeEqualStr(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const maxLen = Math.max(a.length, b.length);
  let diff = a.length ^ b.length;
  for (let i = 0; i < maxLen; i++) {
    const ca = i < a.length ? a.charCodeAt(i) : 0;
    const cb = i < b.length ? b.charCodeAt(i) : 0;
    diff |= ca ^ cb;
  }
  return diff === 0;
}

export const CREATE_TABLE_SQL = `CREATE TABLE IF NOT EXISTS telemetry_events (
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
)`;

// Medal/record rows are mirrored here as the forward path for /api/records. The
// historical rows in telemetry_events were never backfilled, so the public read
// still has to read both tables; `idx_telemetry_type_id` is what keeps that
// second read off a full table scan (A4).
export const CREATE_SCORES_SQL = `CREATE TABLE IF NOT EXISTS scores (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  level TEXT NOT NULL,
  sid TEXT NOT NULL,
  score REAL,
  moves INTEGER,
  duration_ms INTEGER,
  silhouette TEXT
)`;

// Every index the read paths rely on, in one list so the test suite can build the
// same database the deploy does. `idx_telemetry_type_id` specifically serves
// `WHERE type IN ('medal','record') ORDER BY id DESC` in the /api/records union:
// without it SQLite walks the rowid backwards over the whole table (measured on
// D1 as 26,256 rows read for one cold read, against ~1.1k medal/record rows).
export const SCHEMA_INDEX_SQL = [
  'CREATE INDEX IF NOT EXISTS idx_telemetry_level_type ON telemetry_events(level, type)',
  'CREATE INDEX IF NOT EXISTS idx_telemetry_created ON telemetry_events(created_at)',
  'CREATE INDEX IF NOT EXISTS idx_telemetry_type_id ON telemetry_events(type, id)',
  'CREATE INDEX IF NOT EXISTS idx_scores_level ON scores(level)'
];

let schemaReady = false;
async function ensureSchema(db) {
  if (schemaReady) return;
  await db.prepare(CREATE_TABLE_SQL).run();
  await db.prepare(CREATE_SCORES_SQL).run();
  for (const sql of SCHEMA_INDEX_SQL) await db.prepare(sql).run();
  schemaReady = true;
}

// Retention: Pages Functions has no scheduler, so prune opportunistically from
// the write path and always bound how many rows one request may delete.
const PRUNE_AFTER = '-60 days';
const PRUNE_LIMIT = 2000;
const PRUNE_CHANCE = 0.0025;
// A record must not expire: keep the 25 highest and 25 lowest scores of every level
// (some levels count down), and prune only the rest.
export const KEEP_BEST_SQL = `
           AND id NOT IN (SELECT id FROM (
             SELECT id, ROW_NUMBER() OVER (PARTITION BY level ORDER BY score DESC, id) AS hi,
                        ROW_NUMBER() OVER (PARTITION BY level ORDER BY score ASC, id) AS lo
             FROM scores) WHERE hi <= 25 OR lo <= 25)`;
export async function pruneOldRows(db) {
  if (Math.random() >= PRUNE_CHANCE) return;
  for (const [table, keep] of [['telemetry_events', ''], ['scores', KEEP_BEST_SQL]]) {
    try {
      await db.prepare(
        `DELETE FROM ${table} WHERE id IN (
           SELECT id FROM ${table}
           WHERE created_at < strftime('%Y-%m-%dT%H:%M:%fZ', 'now', ?1)${keep}
           LIMIT ${PRUNE_LIMIT}
         )`
      ).bind(PRUNE_AFTER).run();
    } catch { /* Retention is best-effort. */ }
  }
}

function cleanMeta(v) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const out = {};
  // Collapse forensics plus the frame bench. Every key is named here rather than passed
  // through, so a client cannot smuggle arbitrary text into the store.
  const keys = ['ttfmMs', 'fatalDiskId', 'wasKeystone', 'undoSaved', 'rageRestart', 'returnBucket', 'dialTurns', 'rackDrags', 'undos', 'wrGhost', 'pocketPlace', 'cwUsed', 'fractureCount', 'femMs',
    'scene', 'fps', 'p50ms', 'p95ms', 'worstMs', 'droppedPct', 'cores', 'dpr'];
  for (const k of keys) {
    if (!(k in v)) continue;
    const val = v[k];
    if (typeof val === 'boolean') out[k] = val;
    else if (typeof val === 'number' && Number.isFinite(val)) out[k] = Math.round(val);
    else if (typeof val === 'string') out[k] = val.slice(0, 24);
  }
  if (Array.isArray(v.seq) && v.seq.length && v.seq.length <= 40) {
    const seq = [];
    for (const step of v.seq) {
      if (!Array.isArray(step) || step.length < 2) continue;
      if (step[0] === 'r' && Number.isInteger(step[1]) && step[1] >= 0 && step[1] < 200) {
        seq.push(['r', step[1]]);
      } else if (step[0] === 'p' && step.length >= 4 && Number.isFinite(step[1]) && Number.isFinite(step[2]) && Number.isFinite(step[3])) {
        seq.push(['p', Math.round(step[1] * 100) / 100, Math.round(step[2] * 100) / 100, Math.round(step[3] * 100) / 100, step[4] ? 1 : 0]);
      } else if (step[0] === 'sup' && step.length >= 3 && Number.isInteger(step[1]) && Number.isFinite(step[2])) {
        seq.push(['sup', step[1], Math.round(step[2] * 100) / 100]);
      } else if (step[0] === 'cw' && step.length >= 4 && Number.isInteger(step[1]) && Number.isFinite(step[2]) && Number.isFinite(step[3])) {
        seq.push(['cw', step[1], Math.round(step[2] * 100) / 100, Math.round(step[3] * 100) / 100]);
      }
    }
    if (seq.length) out.seq = seq;
  }
  const s = JSON.stringify(out);
  return s.length > 2 && s.length <= 1600 ? s : null;
}

function cleanSilhouette(v) {
  if (!Array.isArray(v) || v.length < 3 || v.length > 48) return null;
  const out = [];
  for (let i = 0; i < v.length; i++) {
    const item = v[i];
    if (!Array.isArray(item) || item.length < 3) return null;
    const x = Number(item[0]), y = Number(item[1]), r = Number(item[2]);
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(r)) return null;
    if (x < 0 || x > 18 || y < -3.5 || y > 14.5 || r < 0.25 || r > 1.4) return null;
    // Reject physically impossible overlapping disc clouds (anti-troll WR Ghost guard).
    for (let j = 0; j < out.length; j++) {
      const dx = x - out[j][0], dy = y - out[j][1];
      const minSep = 0.45 * (r + out[j][2]);
      if (dx * dx + dy * dy < minSep * minSep) return null;
    }
    out.push([Math.round(x * 100) / 100, Math.round(y * 100) / 100, Math.round(r * 100) / 100]);
  }
  const s = JSON.stringify(out);
  return s.length <= 1400 ? s : null;
}

function cleanStr(v, max = 32) {
  if (typeof v !== 'string') return null;
  return v.slice(0, max);
}
function cleanNum(v, min = -1e6, max = 1e9) {
  const n = Number(v);
  if (!Number.isFinite(n)) return null;
  return Math.max(min, Math.min(max, n));
}

export async function onRequestPost(context) {
  const { request, env } = context;
  if (!isTrustedOrigin(request, env)) {
    return new Response(null, { status: 403, headers: { 'Cache-Control': 'no-store' } });
  }
  const contentLength = Number(request.headers.get('content-length') || 0);
  if (contentLength > 12288) {
    return new Response(null, { status: 413 });
  }
  let rawText;
  try {
    rawText = await request.text();
  } catch {
    return new Response(null, { status: 400 });
  }
  if (rawText.length > 12288) {
    return new Response(null, { status: 413 });
  }
  let payload;
  try {
    payload = JSON.parse(rawText);
  } catch {
    return new Response(null, { status: 400 });
  }
  const rawEvents = Array.isArray(payload?.events) ? payload.events.slice(0, 25) : [];
  if (!rawEvents.length) return new Response(null, { status: 204 });

  const rows = [];
  for (const ev of rawEvents) {
    if (!ev || !ALLOWED_TYPES.has(ev.type)) continue;
    if (typeof ev.sid !== 'string' || !SID_RE.test(ev.sid)) continue;
    let level = null;
    if (ev.level !== undefined && ev.level !== null) {
      if (!isValidLevel(ev.level)) continue;
      level = ev.level;
    }
    const build = typeof ev.build === 'string' && BUILD_RE.test(ev.build) ? ev.build : null;
    rows.push({
      sid: ev.sid,
      type: ev.type,
      level,
      attempt: cleanNum(ev.attempt, 0, 10000),
      action: cleanStr(ev.action, 24),
      tier: cleanNum(ev.tier, 0, 3),
      reason: cleanStr(ev.reason, 32),
      score: cleanNum(ev.score, -100, 10000),
      moves: cleanNum(ev.moves, 0, 10000),
      dropped: cleanNum(ev.dropped, 0, 1000),
      duration_ms: cleanNum(ev.durationMs, 0, 3600000),
      viewport: ev.viewport === 'mobile' || ev.viewport === 'desktop' ? ev.viewport : null,
      gpu: typeof ev.gpu === 'boolean' ? (ev.gpu ? 1 : 0) : null,
      build,
      silhouette: (ev.type === 'medal' || ev.type === 'record') ? cleanSilhouette(ev.silhouette) : null,
      meta: cleanMeta(ev.meta)
    });
  }
  if (!rows.length) return new Response(null, { status: 204 });

  if (env?.TELEMETRY_DB) {
    try {
      await ensureSchema(env.TELEMETRY_DB);
      const stmt = env.TELEMETRY_DB.prepare(
        `INSERT INTO telemetry_events
          (sid, type, level, attempt, action, tier, reason, score, moves, dropped, duration_ms, viewport, gpu, build, silhouette, meta)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16)`
      );
      const statements = rows.map(r => stmt.bind(
        r.sid, r.type, r.level, r.attempt, r.action, r.tier, r.reason,
        r.score, r.moves, r.dropped, r.duration_ms, r.viewport, r.gpu, r.build, r.silhouette, r.meta
      ));
      // Mirror only the score-bearing rows: /api/records reads this table.
      const scoreStmt = env.TELEMETRY_DB.prepare(
        `INSERT INTO scores (level, sid, score, moves, duration_ms, silhouette)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)`
      );
      for (const r of rows) {
        if ((r.type !== 'medal' && r.type !== 'record') || !r.level || r.score === null) continue;
        statements.push(scoreStmt.bind(r.level, r.sid, r.score, r.moves, r.duration_ms, r.silhouette));
      }
      await env.TELEMETRY_DB.batch(statements);
      await pruneOldRows(env.TELEMETRY_DB);
    } catch {
      // Never fail the player's request on telemetry storage hiccups.
    }
  }
  return new Response(null, {
    status: 204,
    headers: { 'Cache-Control': 'no-store' }
  });
}

export async function onRequestGet(context) {
  const { request, env } = context;
  if (!env?.TELEMETRY_READ_TOKEN) {
    return new Response(JSON.stringify({ error: 'Read endpoint not configured' }), {
      status: 404,
      headers: { 'Content-Type': 'application/json' }
    });
  }
  const auth = request.headers.get('authorization') || '';
  if (!timingSafeEqualStr(auth, `Bearer ${env.TELEMETRY_READ_TOKEN}`)) {
    return new Response(JSON.stringify({ error: 'Unauthorized' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }
    });
  }
  if (!env?.TELEMETRY_DB) {
    return new Response(JSON.stringify({ error: 'TELEMETRY_DB not bound' }), {
      status: 503,
      headers: { 'Content-Type': 'application/json' }
    });
  }
  await ensureSchema(env.TELEMETRY_DB);
  const url = new URL(request.url);
  const byLevel = await env.TELEMETRY_DB.prepare(`
    SELECT
      level,
      COUNT(DISTINCT sid) AS sessions,
      SUM(CASE WHEN type = 'level_start' THEN 1 ELSE 0 END) AS starts,
      SUM(CASE WHEN type = 'collapse' THEN 1 ELSE 0 END) AS collapses,
      SUM(CASE WHEN type = 'medal' AND tier = 1 THEN 1 ELSE 0 END) AS bronze,
      SUM(CASE WHEN type = 'medal' AND tier = 2 THEN 1 ELSE 0 END) AS silver,
      SUM(CASE WHEN type = 'medal' AND tier = 3 THEN 1 ELSE 0 END) AS gold,
      SUM(CASE WHEN type = 'record' THEN 1 ELSE 0 END) AS records,
      SUM(CASE WHEN meta IS NOT NULL THEN CAST(json_extract(meta, '$.undos') AS INTEGER) ELSE 0 END) AS undos
    FROM telemetry_events
    WHERE level IS NOT NULL
    GROUP BY level
    ORDER BY starts DESC
  `).all();

  // The last score-bearing rows, optionally for one level: "what did my last few games
  // actually record" without a database console. No sid leaves the server.
  if (url.searchParams.get('view') === 'bench') {
    // Rows written by /bench.html: one per scene per device, in `meta`.
    const { results } = await env.TELEMETRY_DB.prepare(
      `SELECT created_at, level, meta FROM telemetry_events WHERE type = 'bench' ORDER BY id DESC LIMIT 60`
    ).all();
    const runs = (results || []).map(row => {
      let meta = null;
      try { meta = JSON.parse(row.meta || 'null'); } catch { /* keep null */ }
      return { at: row.created_at, scene: (meta && meta.scene) || row.level, ...(meta || {}) };
    });
    return new Response(JSON.stringify({ runs }, null, 2), {
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }
    });
  }
  if (url.searchParams.get('view') === 'recent') {
    const limit = Math.max(1, Math.min(50, Number(url.searchParams.get('limit') || 10)));
    const level = url.searchParams.get('level');
    const base = `SELECT created_at, build, level, type, tier, score, moves, duration_ms
      FROM telemetry_events
      WHERE type IN ('medal','record') AND level IS NOT NULL AND score IS NOT NULL`;
    const rows = level
      ? await env.TELEMETRY_DB.prepare(`${base} AND level = ? ORDER BY id DESC LIMIT ?`).bind(level, limit).all()
      : await env.TELEMETRY_DB.prepare(`${base} ORDER BY id DESC LIMIT ?`).bind(limit).all();
    return new Response(JSON.stringify({ generatedAt: new Date().toISOString(), recent: rows.results }), {
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }
    });
  }

  if (url.searchParams.get('view') === 'forensics') {
    const limit = Math.max(1, Math.min(100, Number(url.searchParams.get('limit') || 40)));
    const rows = await env.TELEMETRY_DB.prepare(`
      SELECT id, created_at, build, level, reason, dropped, moves, meta
      FROM telemetry_events
      WHERE type = 'collapse' AND meta IS NOT NULL AND level IS NOT NULL
      ORDER BY id DESC
      LIMIT ?
    `).bind(limit).all();
    return new Response(JSON.stringify({ generatedAt: new Date().toISOString(), collapses: rows.results }), {
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }
    });
  }

  if (url.searchParams.get('view') !== 'insights') {
    return new Response(JSON.stringify({ generatedAt: new Date().toISOString(), levels: byLevel.results }), {
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }
    });
  }

  const byBuild = await env.TELEMETRY_DB.prepare(`
    SELECT
      build,
      COUNT(DISTINCT sid) AS sessions,
      SUM(CASE WHEN type = 'medal' THEN 1 ELSE 0 END) AS medals,
      SUM(CASE WHEN type = 'collapse' THEN 1 ELSE 0 END) AS collapses,
      SUM(CASE WHEN type = 'signal' AND action = 'dial_turn' THEN 1 ELSE 0 END) AS dial_turns,
      SUM(CASE WHEN type = 'signal' AND action = 'rack_drag' THEN 1 ELSE 0 END) AS rack_drags,
      SUM(CASE WHEN type = 'signal' AND action = 'rage_restart' THEN 1 ELSE 0 END) AS rage_restarts
    FROM telemetry_events
    WHERE build IS NOT NULL
    GROUP BY build
    ORDER BY MAX(id) DESC
    LIMIT 10
  `).all();

  const collapseReasons = await env.TELEMETRY_DB.prepare(`
    SELECT level, reason, COUNT(*) AS count
    FROM telemetry_events
    WHERE type = 'collapse' AND level IS NOT NULL
    GROUP BY level, reason
    ORDER BY count DESC
    LIMIT 30
  `).all();

  const viewports = await env.TELEMETRY_DB.prepare(`
    SELECT viewport, COUNT(DISTINCT sid) AS sessions
    FROM telemetry_events
    WHERE type = 'session_start' AND viewport IS NOT NULL
    GROUP BY viewport
  `).all();

  const anomalies = [];
  for (const lv of byLevel.results || []) {
    if (lv.starts >= 5 && lv.bronze === 0) anomalies.push({ level: lv.level, flag: 'ZERO_BRONZE', starts: lv.starts });
    if (lv.starts >= 8 && lv.gold === 0) anomalies.push({ level: lv.level, flag: 'ZERO_GOLD', starts: lv.starts });
    if (lv.starts >= 5 && lv.collapses / lv.starts > 1.5) anomalies.push({ level: lv.level, flag: 'HIGH_COLLAPSE_RATE', ratio: Number((lv.collapses / lv.starts).toFixed(2)) });
  }

  return new Response(JSON.stringify({
    generatedAt: new Date().toISOString(),
    levels: byLevel.results,
    builds: byBuild.results,
    collapseReasons: collapseReasons.results,
    viewports: viewports.results,
    anomalies
  }), {
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }
  });
}
