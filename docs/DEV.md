# Working on Force Chains

Everything here exists because it cost an hour at least once.

## The loop

```bash
node scripts/verify-all.mjs        # unit tests + every e2e gate (about 40 s)
../push.sh                         # push, then prove the deploy landed
```

`push.sh` uses the deploy key under `run0` and then runs
`scripts/verify-deploy.mjs` against `play.jkool.dev`. A push that does not verify
exits non-zero with the reason, so "it is live" is never an assumption.

## Deploy verification

```bash
node scripts/verify-deploy.mjs                          # HEAD vs play.jkool.dev
node scripts/verify-deploy.mjs --host forcechains.jkool.dev --timeout 600
node scripts/verify-deploy.mjs --skip-assets            # stamp and API only
```

Three checks: `build.txt` names the commit; every `?build=` asset the HTML
references hashes byte-for-byte against `dist/`; `/api/records` answers 200 without
`degraded`. The asset check exists because an edge can serve a *previous* file under
a fresh `?build=` query — that produced a "physics bug" that was a stale
`physics-client.js`, and a full rebuild failed to shift it.

## Reading the live data

`/api/records` carries its own diagnostics, so no console and no second credential is
needed to answer "did my score count?":

```bash
curl -s 'https://play.jkool.dev/api/records' | python3 -m json.tool | head -40
```

Per level: `clears`, `worldBest`, `p50`, `p90`, `histogram`, `wrSilhouette`, plus
`recent` (the last accepted clears with score, moves and timestamp) and `filtered`
(rows the plausibility filter refused). If a clear is missing from `recent` and
`filtered` did not move, it never reached D1 — that is a client or transport problem,
not a scoring one.

For per-event detail there is a token-guarded read on the same origin. The token lives
in `~/.config/cloudflare/telemetry-read.env` (0600) and `scripts/telemetry-report.mjs`
picks it up by itself:

```bash
node scripts/telemetry-report.mjs                     # per-level sessions, medals, collapses
node scripts/telemetry-report.mjs --insights          # per build
curl -s -H "Authorization: Bearer $(cut -d= -f2 ~/.config/cloudflare/telemetry-read.env)" \
  'https://play.jkool.dev/api/telemetry?view=recent&level=vault&limit=5' | python3 -m json.tool
curl -s -H "Authorization: Bearer $TOKEN" \
  'https://play.jkool.dev/api/telemetry?view=forensics&limit=20' | python3 -m json.tool
```

`view=recent` (optionally `&level=`) lists the last score-bearing rows with timestamp,
build, tier, score, moves and duration — that is the "did my last game count" query.
`view=forensics` gives recent collapses with their metadata. No session id leaves the
server.

The **D1 REST API itself** still answers 403 / code 7403 to this host's grant, so the
database cannot be queried directly; everything goes through those read views. Rotating
the token means patching the Pages project's `TELEMETRY_READ_TOKEN` env var (the
Cloudflare MCP can do it) and redeploying, because Pages reads env vars at deploy time.

## Records rules worth knowing

`functions/api/records.js` holds `LEVEL_BOUNDS` (per level: type, min, max, minMoves).
A score outside those bounds, or below `minMoves`, is dropped silently but counted in
`filtered`. Unknown duration (`null` or `0`) is accepted; a positive duration under
800 ms is refused as impossibly fast. Both SQL queries and `isPlausibleScore` apply
this rule — they diverged once, and the SQL side silently excluded real records.

## Measuring instead of arguing

- `scripts/balance-probe.mjs` — plays every placeable level with a fixed greedy
  strategy and reports the score in the game's own unit. Its own header says what it
  cannot see (no planning, no human skill). Use it to compare *layouts*, not to judge
  difficulty.
- `scripts/film.mjs` — CDP frame capture for clips: `SETUP=file.js FRAMES=44
  INTERVAL=35 CLIP_EXPR='…' node scripts/film.mjs URL`. Frames land in `OUTDIR`.
- `scripts/telemetry-report.mjs` — aggregate view; needs `TELEMETRY_READ_TOKEN`,
  which this host does not have (see above).

## Placement rules (three zones)

`placementPlan()` in `dist/puzzle-ui.js` is the single source of truth: well above the
surface a release is a **drop**, on the surface it **seats**, inside the pile it looks
for a **pocket** with a wider grace. `?seat=1` forces the old seat-everywhere
behaviour. The ghost in `chamber-renderer.js` consumes the same plan, so it cannot
promise a drop the game turns into a seat.

## Traps

- `dist/*.js` are the deployed artefacts; there is no build step for them. Edit them.
- A commit message with backticks inside `-m "…"` gets command-substituted by the
  shell. Use a file or quote differently.
- Two agents share this tree: `git status` before editing, re-read a file before
  patching it.
- The sandbox scenes (`?wrap=1`, `?planet=N`) are experiments; the game never sees
  their options.
