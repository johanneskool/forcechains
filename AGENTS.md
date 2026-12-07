# Force Chains (`krachtketens`) — Agent Rules

Multiple agents work in this repository. Follow these invariants on every change.

## 1. Adversarial & API Boundaries (Client Is Untrusted)
- **Never trust browser input.** Every `functions/api/*` write endpoint must enforce:
  - `Origin` allowlist (`https://play.jkool.dev`, `https://forcechains.jkool.dev`) and `Sec-Fetch-Site: same-origin`.
  - Strict payload size caps (`content-length`), schema allowlists (`ALLOWED_TYPES`, `ALLOWED_LEVELS`, valid `sid`/`build`), and bounded batch sizes before touching D1.
- **Fail closed on private reads.** Endpoints guarded by `TELEMETRY_READ_TOKEN` must return `404` if the secret is unset, `401` on mismatch, and use constant-time comparison.
- **Cache & bound public reads.** Public `GET` endpoints (`/api/records`) must set `Cache-Control` and bounded SQL `LIMIT`s.
- **Zero PII.** Never log, store, or transmit IP addresses, User-Agents, cookies, or personal identifiers in `functions/api/*` or `dist/telemetry.js`.
- **Bound untrusted client inputs.** Any parser reading `location.hash`, `location.search`, `localStorage`, or `postMessage` must enforce explicit length/array bounds and `Number.isFinite` validation, and render user-derived text via `textContent` (never `innerHTML`).

## 2. Zero-Leak & Strict-CSP Invariants
- **Strict CSP (`dist/_headers`):** Never weaken `default-src 'none'`, `script-src 'self'`, `style-src 'self'`, `frame-ancestors 'none'`, or `X-Content-Type-Options: nosniff`. Never add inline `style="..."` or inline `<script>` in `dist/`.
- **No secrets or artifacts in `dist/`:** Never commit or emit tokens, `.env` files, private keys, source maps, or home/private IPs.
- **Local servers on loopback only:** Always bind local dev/preview servers to `127.0.0.1`, never `0.0.0.0`.
- **Telemetry scope:** Telemetry runs only on `play.jkool.dev` (never `forcechains.jkool.dev`), honors DNT/GPC, and remains enabled for the owner unless explicitly asked to opt out.

## 3. Parity & Multi-Agent Hygiene
- **Check before editing:** Run `git status` / `git diff` first — another agent may have in-flight edits in `dist/` or `tests/`. Never overwrite or revert another agent's work without checking.
- **Never stage `.sites-checkout/`** or temporary scratch files.
- **Puzzle parity:** Whenever adding or renaming a level in `dist/puzzles.js`, update both `LEVEL_BOUNDS` in `functions/api/records.js` and `ALLOWED_LEVELS` in `functions/api/telemetry.js`.
- **Telemetry economy:** Never write a per-action row. `move` is not an `ALLOWED_TYPES` entry; per-attempt counts (`moves`, `undos`, `ttfmMs`) ride on `collapse`/`medal`/`record`, and every medal/record row is mirrored into `scores`, which is the only table `/api/records` may read. A public GET must never scan `telemetry_events`.
- **Control surface:** The simulator exposes only controls a first-time visitor needs (sound, pressure, disc count, filter angle, the demo scenes). Physics knobs belong in level/layout data or defaults, not in the UI; do not reintroduce toggles for polariscope type, polarized-view off, friction, grain mix, drag mode, press axis, or speed.
- **Pre-push gate:** Run `node scripts/verify-all.mjs` (or at minimum `node --test tests/*.test.cjs`) before every commit/push. When adding a new endpoint or subdomain, run `node scripts/security-audit.mjs --live --local` after deploy.

## 4. Architecture & Module Map (Zero-Build, Vanilla JS)
- **Live hosts:** `https://play.jkool.dev/` (primary 16-level Puzzle Game + 30-day Daily Arch) and `https://forcechains.jkool.dev/` (1,000-disc Sandbox, Arches, Waterfall, plus `/continuum.html` 2D FEM Lab).
- **Boot & App Shell (`dist/`):**
  - `boot.js`: Synchronous pre-paint script in `<head>` setting `.boot-stack` / `.boot-waterfall` to prevent Sandbox HUD FOUC.
  - `app.js`: Core orchestration, input/gestures, state, and lazy-loading of heavy engines.
  - `chamber-renderer.js`: 2D canvas drawing for the optical bench, jaws, height ruler, 3-slot staging rack (vertical desktop / horizontal mobile), and move/goal calibration pips.
  - `puzzle-ui.js`: Puzzle Tree (`#levels-menu`, 4-branch SVG connectors), Victory/Collapse bar (`showStackAction`, including the collapse reason note), `#level-goal` (level prompt + goal sentence + interaction verb), CSP-safe Zachtronics histogram, and medal/record formatting.
  - `share-card.js`: Client-side `1200×675` photoelastic PNG postcard generator (`forceShareCard`) + Web Share / clipboard / download + Daily countdown.
- **Physics & Optics (`dist/`):**
  - Rigid granular engine: `circle-solver.js` (Cryer PSOR + Cone-MPE), `circle-experiment.js`, `physics-geometry.js`, `physics-snapshot.js`, `physics-worker.js`, `physics-client.js`, `keystone.js`, `paths.js`.
  - Photoelastic optics: `optics.js` (CIE 1931 Michel–Lévy LUT + hoisted 2D Hertzian contact footprint `hertzFootprintSq`) and `gpu-optics.js` (WebGL2 atlas/direct + continuum Stress-Vision shader).
  - Deformable 2D FEM engine: `continuum-fem.js` (2D Corotated XPBD + per-body Young's modulus + inversion barrier), `continuum-puzzles.js` (L12–L14: Cracked Lintel, Roman Arch, Soft Wedge), and standalone `continuum.html` + `continuum-lab.js` + `continuum.css`.
  - Audio & Puzzles: `audio.js` (Web Audio modal synth), `puzzles.js` (16 levels across 4 branches), `daily-puzzles.js` (30-day deterministic catalog), `telemetry.js`.
- **Edge API (`functions/api/` + `schema/`):**
  - `records.js`: Global World Records, percentiles, Zachtronics histograms, WR silhouettes (`LEVEL_BOUNDS` must stay in parity with `dist/puzzles.js`).
  - `telemetry.js`: Anonymous D1 gameplay telemetry (`play.jkool.dev` only; `ALLOWED_LEVELS` must stay in parity with `dist/puzzles.js`).
- **Fonts & Assets:** Self-hosted Latin `.woff2` fonts in `dist/fonts/` (`Newsreader`, `IBM Plex Sans`, `IBM Plex Mono`) with `font-src 'self'` and immutable caching in `dist/_headers`.

## 5. Verification & Operations Cheatsheet
| Command | Purpose |
| :--- | :--- |
| `node scripts/verify-all.mjs` | **Primary pre-push gate:** runs all 10 `tests/*.test.cjs` suites + headless Chromium E2E visual/CSP/medal smoke. |
| `node --test tests/*.test.cjs` | Fast unit, physics, static-lint (CSP/parity/bare-call), and API-security suite. |
| `node scripts/e2e-smoke.mjs` | Headless Chromium desktop + mobile visual, chromatic stress, CSP, and play-to-medal checks. |
| `node scripts/security-audit.mjs --live --local` | Adversarial CSP, header, origin, and auth boundary audit. |
| `node scripts/forensics.mjs --limit=40` | Replays real D1 collapse sequences in Node to catch optical lies or placement slips. |
| `node scripts/telemetry-report.mjs` | Summarizes live D1 funnel, medal rates, and viewport split (`~/.config/cloudflare/telemetry-read.env`). |
| `node scripts/bench-load.mjs` | Measures cold/warm load timing and asset payload budgets. |
