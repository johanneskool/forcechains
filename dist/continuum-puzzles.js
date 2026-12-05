/* Self-contained 2D Continuum Masonry Puzzle Runner (Luminous Stress-Vision + Physical Fracture). */
(function (root) {
  function createContinuumPuzzleSession(level, callbacks = {}) {
    const fc = root.forceContinuum;
    if (!fc) return null;
    const { createNotchedBeamMesh, createBoxMesh, createContinuumWorld } = fc;

    const cx = 5.77, beamY = 5.55, beamW = 8.4, beamH = 1.02;
    const supY = beamY + beamH * 0.5 + 0.03;
    const supHalfW = 0.34;
    const fractureLimit = level.layout?.fractureLimit ?? 11.5;

    const world = createContinuumWorld({
      left: 0.67, right: 10.87, top: 0.2, floor: 7.75,
      gravity: 11.0, youngs: 520, poisson: 0.34, density: 1.0,
      damping: 0.93, substeps: 14, friction: 0.6
    });

    const beam = world.addBody(createNotchedBeamMesh(cx, beamY, beamW, beamH, 22, 5, 0.36));
    const crown = world.addBody(createBoxMesh(cx, beamY - beamH * 0.5 - 0.36, 0.92, 0.68, 3, 2, {
      density: 7.5, matId: 2, tag: 'crown'
    }));
    // Two heavy brass counterweights sit visibly on the optical bench deck on Frame 1!
    const cwL = world.addBody(createBoxMesh(2.05, 7.38, 0.82, 0.64, 3, 2, {
      density: 8.5, matId: 2, tag: 'cwL'
    }));
    const cwR = world.addBody(createBoxMesh(9.49, 7.38, 0.82, 0.64, 3, 2, {
      density: 8.5, matId: 2, tag: 'cwR'
    }));
    const counterweights = [cwL, cwR];

    const startHalfSpan = 1.75;
    const supports = [
      { x: cx - startHalfSpan, y: supY, halfWidth: supHalfW },
      { x: cx + startHalfSpan, y: supY, halfWidth: supHalfW }
    ];
    world.setSupports(supports);

    // Pre-settle cleanly so the puzzle opens calm and grounded.
    for (let i = 0; i < 45; i++) world.step(1 / 60);

    const undoStack = [];
    const moveSeq = [];
    const femSamples = [];
    let drag = null; // { kind: 'support' | 'cw', index, body, lastDetent, pointerType, wx, wy }
    let fractureStreak = 0;
    let fractured = false;
    let fractureFlash = 0;
    let steadyFrames = 0;
    let bestSpan = 0;
    let bestTier = 0;
    let cwUsed = false;
    let fractureCount = 0;
    let lastNotchTens = 0, lastTopTens = 0;

    function clearSpan() {
      return Math.max(0, (supports[1].x - supports[0].x) - supHalfW * 2);
    }

    function p95FemMs() {
      if (!femSamples.length) return 0;
      const sorted = [...femSamples].sort((a, b) => a - b);
      return Number(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))].toFixed(2));
    }

    function pushUndo() {
      undoStack.push({
        world: world.snapshot(),
        supports: supports.map(s => ({ ...s })),
        fractured,
        bestSpan,
        bestTier,
        cwUsed,
        seqLen: moveSeq.length
      });
      if (undoStack.length > 30) undoStack.shift();
      callbacks.onUndoChange?.(undoStack.length);
    }

    function undo() {
      if (!undoStack.length) return false;
      const snap = undoStack.pop();
      world.restore(snap.world);
      supports[0].x = snap.supports[0].x;
      supports[1].x = snap.supports[1].x;
      world.setSupports(supports);
      fractured = snap.fractured;
      fractureStreak = 0;
      fractureFlash = 0;
      steadyFrames = 0;
      bestSpan = snap.bestSpan;
      bestTier = snap.bestTier;
      cwUsed = snap.cwUsed;
      moveSeq.length = snap.seqLen;
      callbacks.onUndoChange?.(undoStack.length);
      return true;
    }

    function measureStress() {
      const np = world.nodePrincipal;
      const notchTens = beam.fractured ? 0 : (np[beam.notchVertex * 2] || 0);
      let topTens = 0;
      const cols = beam.nx + 1;
      for (let ix = 0; ix < cols; ix++) {
        const ti = beam.vStart + ix;
        if (np[ti * 2] > topTens) topTens = np[ti * 2];
      }
      lastNotchTens = notchTens;
      lastTopTens = topTens;
      return { notchTens, topTens, peak: Math.max(notchTens, topTens) };
    }

    function checkCwOnBeam() {
      for (const cw of counterweights) {
        const c = world.bodyCenter(cw);
        if (c.y < beamY + 0.15 && Math.abs(c.x - cx) > 1.2) {
          cwUsed = true;
        }
      }
    }

    function step() {
      const t0 = performance.now();
      world.step(1 / 60);
      const dtMs = performance.now() - t0;
      femSamples.push(dtMs);
      if (femSamples.length > 90) femSamples.shift();

      if (fractureFlash > 0) fractureFlash = Math.max(0, fractureFlash - 0.04);
      const { notchTens, topTens, peak } = measureStress();
      const ratio = peak / fractureLimit;
      checkCwOnBeam();

      if (!fractured) {
        if (ratio >= 0.72) {
          callbacks.onStressCreak?.(Math.min(1, (ratio - 0.65) / 0.35), 0);
        }
        if (ratio >= 1.0 && !drag) {
          fractureStreak++;
          if (fractureStreak >= 5) {
            fractured = true;
            fractureCount++;
            fractureFlash = 1;
            world.fractureNotchedBeam(beam);
            callbacks.onFracture?.({
              reason: notchTens >= topTens ? 'notch_tension' : 'hogging_tension',
              span: Number(clearSpan().toFixed(2)),
              seq: moveSeq.slice(0, 40),
              cwUsed,
              fractureCount,
              femMs: p95FemMs()
            });
          }
        } else {
          fractureStreak = 0;
        }

        if (!fractured && !drag && ratio < 0.96) {
          steadyFrames++;
          if (steadyFrames === 48) {
            const span = Number(clearSpan().toFixed(2));
            if (span > bestSpan + 0.02) {
              bestSpan = span;
              callbacks.onStableSpan?.(span, {
                cwUsed,
                fractureCount,
                femMs: p95FemMs(),
                silhouette: captureSilhouette()
              });
            }
          }
        } else {
          steadyFrames = 0;
        }
      }
    }

    function onPointerDown(point, pointerType = 'mouse') {
      if (fractured) return false;
      const touchBoost = pointerType === 'touch' ? 0.32 : 0.14;
      // 1. Check brass rail supports first
      for (let i = 0; i < 2; i++) {
        const s = supports[i];
        if (Math.abs(point.x - s.x) <= s.halfWidth + 0.32 + touchBoost &&
            Math.abs(point.y - (s.y + 0.25)) <= 0.55 + touchBoost) {
          pushUndo();
          drag = { kind: 'support', index: i, lastDetent: Math.round(s.x * 4), pointerType, wx: point.x, wy: point.y };
          steadyFrames = 0;
          callbacks.onDetent?.(55);
          return true;
        }
      }
      // 2. Check grabbable brass counterweights (ghost-carried during drag so they never bump the beam!)
      for (let i = 0; i < counterweights.length; i++) {
        const cw = counterweights[i];
        const c = world.bodyCenter(cw);
        if (Math.abs(point.x - c.x) <= 0.58 + touchBoost && Math.abs(point.y - c.y) <= 0.52 + touchBoost) {
          pushUndo();
          world.setBodyRemoved(cw, true);
          const liftY = pointerType === 'touch' ? point.y - 0.55 : point.y;
          drag = { kind: 'cw', index: i, body: cw, pointerType, wx: Math.max(1.2, Math.min(10.35, point.x)), wy: Math.max(1.2, Math.min(7.38, liftY)) };
          steadyFrames = 0;
          callbacks.onLift?.(c.x, true);
          return true;
        }
      }
      return false;
    }

    function onPointerMove(point) {
      if (!drag) return false;
      drag.wx = point.x;
      drag.wy = point.y;
      steadyFrames = 0;
      if (drag.kind === 'support') {
        const minX = drag.index === 0 ? cx - 3.45 : cx + 0.72;
        const maxX = drag.index === 0 ? cx - 0.72 : cx + 3.45;
        const nx = Math.max(minX, Math.min(maxX, point.x));
        supports[drag.index].x = nx;
        world.setSupports(supports);
        const det = Math.round(nx * 4);
        if (det !== drag.lastDetent) {
          drag.lastDetent = det;
          callbacks.onDetent?.(42 + Math.abs(nx - cx) * 8);
        }
        return true;
      }
      if (drag.kind === 'cw') {
        // Touch thumb-offset so the player's finger never covers the counterweight!
        const liftY = drag.pointerType === 'touch' ? point.y - 0.55 : point.y;
        drag.wx = Math.max(1.2, Math.min(10.35, point.x));
        drag.wy = Math.max(1.2, Math.min(7.38, liftY));
        return true;
      }
      return false;
    }

    function onPointerUp() {
      if (!drag) return false;
      if (drag.kind === 'support') {
        moveSeq.push(['sup', drag.index, Math.round(supports[drag.index].x * 100) / 100]);
      } else if (drag.kind === 'cw') {
        // Snap gently above the lintel if released overlapping the beam interior, else drop cleanly at drag point.
        let dropY = drag.wy;
        if (Math.abs(drag.wx - cx) <= beamW * 0.5 + 0.35 && dropY > beamY - beamH * 0.5 - 0.36 && dropY < beamY + beamH * 0.5 + 0.25) {
          dropY = beamY - beamH * 0.5 - 0.36;
        }
        world.setBodyPosition(drag.body, drag.wx, dropY);
        world.setBodyRemoved(drag.body, false);
        const c = world.bodyCenter(drag.body);
        moveSeq.push(['cw', drag.index, Math.round(c.x * 100) / 100, Math.round(c.y * 100) / 100]);
        callbacks.onClink?.(0.35);
      }
      drag = null;
      steadyFrames = 0;
      return true;
    }

    function captureSilhouette() {
      const out = [
        [Math.round(supports[0].x * 100) / 100, Math.round(supY * 100) / 100, 0.34],
        [Math.round(supports[1].x * 100) / 100, Math.round(supY * 100) / 100, 0.34]
      ];
      for (const cw of counterweights) {
        const c = world.bodyCenter(cw);
        out.push([Math.round(c.x * 100) / 100, Math.round(c.y * 100) / 100, 0.42]);
      }
      return out;
    }

    function drawOverlay(ctx, sx, sy, ox, oy, goal) {
      const wx = world.x, wy = world.y;
      ctx.save();
      ctx.setTransform(sx, 0, 0, sy, ox, oy);

      // 1. Machined dark-steel floor deck & brass support rail
      const railY = supY + 0.24;
      ctx.fillStyle = 'rgba(20, 26, 26, 0.88)';
      ctx.fillRect(0.67, 7.72, 10.2, 0.45);
      ctx.strokeStyle = 'rgba(130, 155, 148, 0.35)';
      ctx.lineWidth = 0.04;
      ctx.beginPath();
      ctx.moveTo(1.2, railY); ctx.lineTo(10.34, railY);
      ctx.stroke();

      // 2. Etched Bronze / Silver / Gold span tick marks right on the rail!
      if (goal) {
        const tiers = [
          [goal.bronze, 'rgba(205, 138, 78, 0.65)', 'B'],
          [goal.silver, 'rgba(195, 212, 224, 0.72)', 'S'],
          [goal.gold,   'rgba(246, 204, 104, 0.85)', 'G']
        ];
        ctx.font = '600 0.22px system-ui, sans-serif';
        ctx.textAlign = 'center';
        for (const [val, col, lbl] of tiers) {
          const hs = (val + supHalfW * 2) * 0.5;
          ctx.strokeStyle = col;
          ctx.fillStyle = col;
          ctx.lineWidth = 0.035;
          for (const side of [-1, 1]) {
            const tx = cx + side * hs;
            ctx.beginPath();
            ctx.moveTo(tx, railY - 0.14); ctx.lineTo(tx, railY + 0.14);
            ctx.stroke();
          }
          ctx.fillText(lbl, cx + hs, railY + 0.36);
          ctx.fillText(lbl, cx - hs, railY + 0.36);
        }
      }

      // 3. In-world brass caliper span line between the two supports
      const span = clearSpan();
      const leftEdge = supports[0].x + supHalfW;
      const rightEdge = supports[1].x - supHalfW;
      if (rightEdge > leftEdge) {
        ctx.strokeStyle = 'rgba(235, 198, 118, 0.55)';
        ctx.lineWidth = 0.03;
        ctx.beginPath();
        ctx.moveTo(leftEdge, railY + 0.55); ctx.lineTo(rightEdge, railY + 0.55);
        ctx.stroke();
        ctx.fillStyle = 'rgba(245, 224, 172, 0.88)';
        ctx.font = '600 0.28px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(`${span.toFixed(1)}u`, (leftEdge + rightEdge) * 0.5, railY + 0.86);
      }

      // 4. Machined brass sliding support carriages
      for (let i = 0; i < 2; i++) {
        const s = supports[i];
        const active = drag?.kind === 'support' && drag.index === i;
        ctx.fillStyle = active ? '#e4b760' : '#b88c42';
        ctx.strokeStyle = '#f5d996';
        ctx.lineWidth = 0.035;
        ctx.beginPath();
        ctx.roundRect(s.x - s.halfWidth, s.y, s.halfWidth * 2, 0.44, 0.08);
        ctx.fill();
        ctx.stroke();
        // Grip knurl lines
        ctx.strokeStyle = 'rgba(30, 22, 8, 0.55)';
        ctx.lineWidth = 0.025;
        for (const kx of [-0.12, 0, 0.12]) {
          ctx.beginPath();
          ctx.moveTo(s.x + kx, s.y + 0.1); ctx.lineTo(s.x + kx, s.y + 0.34);
          ctx.stroke();
        }
      }

      // 5. Crisp glass & brass polygon boundary bevels (both intact & fractured halves!)
      for (const body of world.bodies) {
        if (body.removed) continue;
        const isBrass = body.matId === 2;
        ctx.strokeStyle = isBrass ? 'rgba(248, 214, 134, 0.78)' : 'rgba(176, 224, 220, 0.52)';
        ctx.lineWidth = isBrass ? 0.045 : 0.038;
        for (const loop of body.boundaries) {
          if (!loop.length) continue;
          ctx.beginPath();
          ctx.moveTo(wx[loop[0]], wy[loop[0]]);
          for (let k = 1; k < loop.length; k++) ctx.lineTo(wx[loop[k]], wy[loop[k]]);
          ctx.closePath();
          ctx.stroke();
        }
        if (body.tag === 'cwL' || body.tag === 'cwR') {
          const c = world.bodyCenter(body);
          ctx.fillStyle = 'rgba(28, 20, 8, 0.65)';
          ctx.beginPath();
          ctx.arc(c.x, c.y, 0.11, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // 5b. Ghost-carried brass counterweight preview during drag
      if (drag?.kind === 'cw') {
        ctx.save();
        ctx.fillStyle = 'rgba(222, 174, 82, 0.72)';
        ctx.strokeStyle = 'rgba(255, 232, 168, 0.95)';
        ctx.lineWidth = 0.045;
        ctx.beginPath();
        ctx.roundRect(drag.wx - 0.41, drag.wy - 0.32, 0.82, 0.64, 0.06);
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }

      // 6. Subtle glowing tension ring right at the V-notch tip + fracture flash
      const nx = wx[beam.notchVertex], ny = wy[beam.notchVertex];
      const tRatio = Math.min(1.2, Math.max(lastNotchTens, lastTopTens) / fractureLimit);
      if (!fractured && tRatio > 0.35) {
        const g = ctx.createRadialGradient(nx, ny, 0.02, nx, ny, 0.52);
        const alpha = Math.min(0.75, (tRatio - 0.3) * 0.9);
        g.addColorStop(0, tRatio > 0.85 ? `rgba(220, 248, 255, ${alpha})` : `rgba(40, 200, 255, ${alpha * 0.8})`);
        g.addColorStop(1, 'rgba(40, 200, 255, 0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(nx, ny, 0.52, 0, Math.PI * 2);
        ctx.fill();
      }
      if (fractureFlash > 0) {
        const g = ctx.createRadialGradient(nx, ny, 0.05, nx, ny, 1.4);
        g.addColorStop(0, `rgba(235, 252, 255, ${fractureFlash * 0.9})`);
        g.addColorStop(1, 'rgba(80, 220, 255, 0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(nx, ny, 1.4, 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.restore();
    }

    return {
      world, beam, supports, counterweights, fractureLimit,
      step, undo, clearSpan, captureSilhouette, drawOverlay,
      onPointerDown, onPointerMove, onPointerUp,
      get fractured() { return fractured; },
      get dragging() { return Boolean(drag); },
      get undoCount() { return undoStack.length; },
      get moveCount() { return moveSeq.length; },
      get cwUsed() { return cwUsed; },
      get fractureCount() { return fractureCount; },
      get femMs() { return p95FemMs(); },
      get bestSpan() { return bestSpan; }
    };
  }

  const api = { createContinuumPuzzleSession };
  if (typeof module === 'object') module.exports = api;
  else root.forceContinuumPuzzles = api;
})(globalThis);
