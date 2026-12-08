# Force Chains

An interactive, zero-dependency photoelastic polariscope simulator and puzzle game in vanilla JavaScript, WebGL 2, Web Workers, and Web Audio.

Drag polycarbonate discs, squeeze the side press, open the floor shutter, and watch hidden granular force chains light up through stress-induced birefringence (CIE 1931 Michel–Lévy interference colors).

- **Puzzles (16 levels + Daily Arch):** <https://play.jkool.dev/>
- **Disc sandbox:** <https://forcechains.jkool.dev/> — a free tray of polycarbonate discs (800 on a desktop, 400 on a compact screen; the logarithmic slider spans 40–3,000), pressure and filter-angle controls, the side-push and top-push arch scenes, and the Waterfall.
- **Continuum Lab (2D FEM):** <https://forcechains.jkool.dev/continuum>

## Highlights

- **Zero dependencies, zero build step:** Pure static files in `dist/` with self-hosted `.woff2` typography and strict CSP (`default-src 'none'`).
- **Threaded granular physics (`circle-solver.js` + `physics-worker.js`):** 2D PSOR + Cone-MPE disc solver with Verlet neighbor lists, island sleeping, rotational friction, and double-buffered snapshots running off the main thread.
- **GPU photoelastic optics (`gpu-optics.js` + `optics.js`):** WebGL 2 circular (λ/4) and plane polariscope rendering with force-dependent 2D Hertzian contact footprints, CIE 1931 Michel–Lévy lookup table, and 2D canvas fallback.
- **Deformable 2D FEM engine (`continuum-fem.js` + `continuum-puzzles.js`):** Real-time 2D corotated elasticity (XPBD) where stress fringes emerge directly from mesh deformation—powering both the standalone Continuum Lab and masonry puzzles (Cracked Lintel, Roman Arch, Soft Wedge).
- **Physical acoustic synthesis (`audio.js`):** Modal polycarbonate clinks, stick-slip force-chain snaps, stress creaks, and stereo granular cascade synthesized via Web Audio.

## Local development

Serve `dist/` on loopback with any static HTTP server:

```bash
python3 -m http.server 8080 --bind 127.0.0.1 --directory dist
```

## Verification & Tests

Requires Node.js (`node:test`) and Chromium (for E2E smoke):

```bash
# Unit, physics, static-lint, and API-security suites
node --test tests/*.test.cjs

# Full gate (all test suites + headless Chromium E2E visual/CSP smoke)
node scripts/verify-all.mjs
```

See [AGENTS.md](./AGENTS.md) for architecture details, CSP/security invariants, and operations scripts.
