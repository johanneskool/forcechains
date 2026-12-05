# Force Chains (`krachtketens`) — Agent Rules

Multiple agents work in this repository. Follow these invariants on every change.

## 1. Adversarial & API Boundaries (Client Is Untrusted)
- **Never trust browser input.** Every `functions/api/*` write endpoint must enforce:
  - `Origin` allowlist (`https://play.jkool.dev`, `https://forcechains.jkool.dev`) and `Sec-Fetch-Site: same-origin`.
  - Strict payload size caps (`content-length`), schema allowlists (`ALLOWED_TYPES`, `ALLOWED_LEVELS`, valid `sid`/`build`), and bounded batch sizes before touching D1.
- **Fail closed on private reads.** Endpoints guarded by `TELEMETRY_READ_TOKEN` must return `404` if the secret is unset, `401` on mismatch, and use constant-time comparison.
- **Cache & bound public reads.** Public `GET` endpoints (`/api/records`) must set `Cache-Control` and bounded SQL `LIMIT`s.
- **Zero PII.** Never log, store, or transmit IP addresses, User-Agents, cookies, or personal identifiers in `functions/api/*` or `dist/telemetry.js`.

## 2. Zero-Leak & Strict-CSP Invariants
- **Strict CSP (`dist/_headers`):** Never weaken `default-src 'none'`, `script-src 'self'`, `style-src 'self'`, `frame-ancestors 'none'`, or `X-Content-Type-Options: nosniff`. Never add inline `style="..."` or inline `<script>` in `dist/`.
- **No secrets or artifacts in `dist/`:** Never commit or emit tokens, `.env` files, private keys, source maps, or home/private IPs.
- **Local servers on loopback only:** Always bind local dev/preview servers to `127.0.0.1`, never `0.0.0.0`.
- **Telemetry scope:** Telemetry runs only on `play.jkool.dev` (never `forcechains.jkool.dev`), honors DNT/GPC, and remains enabled for the owner unless explicitly asked to opt out.

## 3. Parity & Multi-Agent Hygiene
- **Check before editing:** Run `git status` / `git diff` first — another agent may have in-flight edits in `dist/` or `tests/`. Never overwrite or revert another agent's work without checking.
- **Never stage `.sites-checkout/`** or temporary scratch files.
- **Puzzle parity:** Whenever adding or renaming a level in `dist/puzzles.js`, update both `LEVEL_BOUNDS` in `functions/api/records.js` and `ALLOWED_LEVELS` in `functions/api/telemetry.js`.
- **Pre-push gate:** Run `node --test tests/*.test.cjs` before every commit/push. When adding a new endpoint or subdomain, run `node scripts/security-audit.mjs --live --local` after deploy.
