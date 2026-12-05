# Force Chains

An interactive, zero-dependency photoelastic polariscope simulator in vanilla JavaScript, WebGL 2, Web Workers, and Web Audio.

Drag polycarbonate discs, squeeze the side plate, open the floor shutter, and watch hidden granular force chains light up through stress-induced birefringence (CIE 1931 Michel–Lévy interference colors).

**Live:** <https://forcechains.jkool.dev/>

## Highlights

- **Contact materials:** Polycarbonate discs, rubber-lined boundaries, and a glass back plate. The glass backing control sets how strongly discs press against the back plate.

- **Zero dependencies, zero build step:** Pure static files in `dist/`.
- **Threaded granular physics (`circle-solver.js` + `physics-worker.js`):** 2D PGS disc solver with spatial hashing, island sleeping, rotational friction, and double-buffered snapshots running off the main thread.
- **GPU photoelastic optics (`gpu-optics.js` + `optics.js`):** WebGL 2 circular (λ/4) and plane polariscope rendering with Michel–Lévy lookup table and automatic 2D canvas fallback.
- **Physical acoustic synthesis (`audio.js`):** Modal polycarbonate clinks, stick-slip force-chain snaps, and stereo granular cascade synthesized via Web Audio.

## Local development

Serve `dist/` with any static HTTP server:

```bash
python3 -m http.server 8080 --directory dist
```

## Tests

Requires Node.js (uses `node:test`):

```bash
node --test tests/*.test.cjs
```
