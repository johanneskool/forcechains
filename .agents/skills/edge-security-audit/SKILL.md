---
name: edge-security-audit
description: >-
  Audits public exposure, DNS records, HTTP security headers, API auth/origin gates,
  suspicious client IPs, and local listening sockets for jkool.dev and the Force Chains
  codebase. Use when investigating bot traffic, checking for leaks, or shipping a new
  API endpoint or subdomain.
---

# Edge & Host Security Audit

## 1. Run Automated Exposure Checks
Run the zero-dependency auditor from the repo root:
```bash
node scripts/security-audit.mjs --live --local
```
Verify:
- All `jkool.dev` hosts resolve strictly to Cloudflare proxy IPs (no origin/home IP leak).
- `/.git/HEAD` and `/.env` return `403`/`404` on every host.
- `GET /api/telemetry` without token returns `401`; cross-origin `POST /api/telemetry` returns `403`.
- Local `ss -tln`/`ss -uln` shows no unexpected non-loopback listeners (dev servers must bind `127.0.0.1`).

## 2. Triage Suspicious Client IPs (Before Blocking)
1. Identify this machine's public IP (`https://api64.ipify.org`) so owner traffic is never misclassified.
2. Check reverse DNS + ASN/org (`ipinfo.io` / RDAP) to separate:
   - **Real players:** residential / mobile carrier pools.
   - **Background noise:** VPS/scanner ASNs (e.g., `AS48090`, `*.scan.leakix.org`, cloud ranges).
3. Prefer structural defenses (WAF rate limits, Origin gates, Zero Trust Access on private subdomains like `mail.jkool.dev`) over chasing individual IPs.

## 3. Pre-Ship 3-Question Threat Model
Before shipping any new endpoint, subdomain, or daemon, answer:
1. **What is exposed?** (Measure with `ss`, DoH, `curl` — never guess.)
2. **What can an untrusted caller make me do?** (Read secrets, corrupt shared state, burn D1/compute quota.)
3. **What is the blast radius?** (Enforce allowlists, size caps, rate limits, or Cloudflare Access.)
