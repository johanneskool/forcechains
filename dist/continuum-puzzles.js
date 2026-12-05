/* Self-contained 2D Continuum Masonry Puzzle Runner (Luminous Stress-Vision + Physical Fracture). */
(function (root) {
  function createContinuumPuzzleSession(level, callbacks = {}) {
    if (level?.id === 'roman') return createRomanArchSession(level, callbacks);
    if (level?.id === 'wedge') return createSoftWedgeSession(level, callbacks);
    return createLintelSession(level, callbacks);
  }

  function createRomanArchSession(level, callbacks = {}) {
    const fc = root.forceContinuum;
    if (!fc) return null;
    const { createTrapezoidMesh, createBoxMesh, createContinuumWorld } = fc;

    const world = createContinuumWorld({
      left: 0.67, right: 10.87, top: 0.2, floor: 7.75,
      gravity: 8.5, youngs: 640, poisson: 0.34, density: 1.0,
      damping: 0.94, substeps: 16, friction: 0.74, skin: 0.012
    });
    const cx = 5.77, archCy = 7.85, R = 3.25, thick = 0.88, n = 7;
    const spanRad = (120 * Math.PI) / 180;
    const dAng = spanRad / n;
    const voussoirs = [];
    for (let i = 0; i < n; i++) {
      const a = -spanRad * 0.5 + (i + 0.5) * dAng;
      const vx = cx + Math.sin(a) * R;
      const vy = archCy - Math.cos(a) * R;
      const topW = 2 * (R + thick * 0.5) * Math.tan(dAng * 0.5) * 0.985;
      const botW = 2 * (R - thick * 0.5) * Math.tan(dAng * 0.5) * 0.985;
      voussoirs.push(world.addBody(createTrapezoidMesh(vx, vy, topW, botW, thick, a, 3, 2, {
        density: 1.5, matId: 0, tag: 'v' + i
      })));
    }
    // Pinned dark-steel springer abutments resisting horizontal thrust at both ends!
    const endX = Math.sin(spanRad * 0.5) * (R + 0.15);
    const endY = archCy - Math.cos(spanRad * 0.5) * R + 0.35;
    world.addBody(createBoxMesh(cx - endX - 0.65, endY + 0.35, 1.15, 1.55, 2, 2, { pinned: true, matId: 3, tag: 'abutL' }));
    world.addBody(createBoxMesh(cx + endX + 0.65, endY + 0.35, 1.15, 1.55, 2, 2, { pinned: true, matId: 3, tag: 'abutR' }));
    world.setSupports([
      { x: cx - endX + 0.12, y: endY + 0.22, halfWidth: 0.58 },
      { x: cx + endX - 0.12, y: endY + 0.22, halfWidth: 0.58 }
    ]);

    // 4 removable brass centering scaffold blocks tucked cleanly below the arch intrados (zero overlap!).
    const scaffolds = [
      world.addBody(createBoxMesh(cx - 1.72, 7.12, 0.62, 1.05, 2, 2, { density: 2.2, matId: 2, tag: 'scaf0' })),
      world.addBody(createBoxMesh(cx - 0.62, 6.72, 0.68, 1.48, 2, 2, { density: 2.2, matId: 2, tag: 'scaf1' })),
      world.addBody(createBoxMesh(cx + 0.62, 6.72, 0.68, 1.48, 2, 2, { density: 2.2, matId: 2, tag: 'scaf2' })),
      world.addBody(createBoxMesh(cx + 1.72, 7.12, 0.62, 1.05, 2, 2, { density: 2.2, matId: 2, tag: 'scaf3' }))
    ];
    // 2 heavy brass crown load blocks on the outer deck (stack on top of the un-centered arch for Silver & Gold!).
    const loads = [
      world.addBody(createBoxMesh(1.45, 7.36, 0.82, 0.64, 3, 2, { density: 6.5, matId: 2, tag: 'load0' })),
      world.addBody(createBoxMesh(10.09, 7.36, 0.82, 0.64, 3, 2, { density: 6.5, matId: 2, tag: 'load1' }))
    ];
    for (let f = 0; f < 55; f++) world.step(1 / 60);

    const undoStack = [];
    const moveSeq = [];
    const femSamples = [];
    let removedCount = 0, collapsed = false, steadyFrames = 0, bestScore = 0, drag = null;

    function captureSilhouette() {
      return [...voussoirs, ...loads].map(b => {
        const c = world.bodyCenter(b);
        return [Math.round(c.x * 100) / 100, Math.round(c.y * 100) / 100, 0.42];
      });
    }
    function archScore() {
      let onArch = 0;
      if (removedCount >= 4) {
        for (const ld of loads) {
          if (ld.removed) continue;
          const c = world.bodyCenter(ld);
          if (c.y < 5.15 && Math.abs(c.x - cx) < 2.6) onArch++;
        }
      }
      return removedCount + onArch;
    }
    function p95FemMs() {
      if (!femSamples.length) return 0;
      const s = [...femSamples].sort((a, b) => a - b);
      return Number(s[Math.min(s.length - 1, Math.floor(s.length * 0.95))].toFixed(2));
    }
    function pushUndo() {
      undoStack.push({ world: world.snapshot(), removedCount, collapsed, bestScore, seqLen: moveSeq.length });
      if (undoStack.length > 30) undoStack.shift();
      callbacks.onUndoChange?.(undoStack.length);
    }
    function undo() {
      if (!undoStack.length) return false;
      const snap = undoStack.pop();
      world.restore(snap.world);
      removedCount = snap.removedCount;
      collapsed = snap.collapsed;
      bestScore = snap.bestScore;
      drag = null;
      steadyFrames = 0;
      moveSeq.length = snap.seqLen;
      callbacks.onUndoChange?.(undoStack.length);
      return true;
    }
    function step() {
      const t0 = performance.now();
      world.step(1 / 60);
      femSamples.push(performance.now() - t0);
      if (femSamples.length > 90) femSamples.shift();
      if (collapsed) return;
      let lowestV = 0;
      for (const v of voussoirs) {
        const cy = world.bodyCenter(v).y;
        if (cy > lowestV) lowestV = cy;
      }
      if (lowestV > 7.15) {
        collapsed = true;
        callbacks.onFracture?.({
          reason: 'arch_buckle', span: archScore(), seq: moveSeq.slice(0, 40),
          cwUsed: false, fractureCount: 1, femMs: p95FemMs()
        });
        return;
      }
      const sc = archScore();
      if (!drag && sc > bestScore) {
        steadyFrames++;
        if (steadyFrames >= 30) {
          bestScore = sc;
          callbacks.onStableSpan?.(sc, { cwUsed: sc > 4, fractureCount: 0, femMs: p95FemMs(), silhouette: captureSilhouette() });
        }
      } else {
        steadyFrames = 0;
      }
    }
    function onPointerDown(point, pointerType = 'mouse') {
      if (collapsed) return false;
      const boost = pointerType === 'touch' ? 0.28 : 0.12;
      for (let i = 0; i < scaffolds.length; i++) {
        const sc = scaffolds[i];
        if (sc.removed) continue;
        const c = world.bodyCenter(sc);
        if (Math.abs(point.x - c.x) <= 0.45 + boost && Math.abs(point.y - c.y) <= 0.85 + boost) {
          pushUndo();
          world.setBodyRemoved(sc, true);
          removedCount++;
          steadyFrames = 0;
          moveSeq.push(['rm', i]);
          callbacks.onLift?.(c.x, true);
          return true;
        }
      }
      for (let i = 0; i < loads.length; i++) {
        const ld = loads[i];
        const c = world.bodyCenter(ld);
        if (Math.abs(point.x - c.x) <= 0.54 + boost && Math.abs(point.y - c.y) <= 0.48 + boost) {
          pushUndo();
          world.setBodyRemoved(ld, true);
          const ly = pointerType === 'touch' ? point.y - 0.55 : point.y;
          drag = { index: i, body: ld, pointerType, wx: point.x, wy: ly };
          callbacks.onLift?.(c.x, true);
          return true;
        }
      }
      return false;
    }
    function onPointerMove(point) {
      if (!drag) return false;
      steadyFrames = 0;
      const ly = drag.pointerType === 'touch' ? point.y - 0.55 : point.y;
      drag.wx = Math.max(1.2, Math.min(10.3, point.x));
      drag.wy = Math.max(1.2, Math.min(7.36, ly));
      return true;
    }
    function onPointerUp() {
      if (!drag) return false;
      world.setBodyPosition(drag.body, drag.wx, drag.wy);
      world.setBodyRemoved(drag.body, false);
      callbacks.onClink?.(0.35);
      moveSeq.push(['cw', drag.index, Math.round(drag.wx * 100) / 100, Math.round(drag.wy * 100) / 100]);
      drag = null;
      steadyFrames = 0;
      return true;
    }
    function drawOverlay(ctx, sx, sy, ox, oy) {
      const wx = world.x, wy = world.y;
      ctx.save();
      ctx.setTransform(sx, 0, 0, sy, ox, oy);
      ctx.fillStyle = 'rgba(20, 26, 26, 0.88)';
      ctx.fillRect(0.67, 7.72, 10.2, 0.45);
      for (const body of world.bodies) {
        if (body.removed) continue;
        const isBrass = body.matId === 2;
        const isSteel = body.matId === 3;
        ctx.strokeStyle = isBrass ? 'rgba(248, 214, 134, 0.85)' : isSteel ? 'rgba(130, 152, 148, 0.65)' : 'rgba(180, 224, 218, 0.58)';
        ctx.lineWidth = isBrass ? 0.048 : 0.036;
        for (const loop of body.boundaries) {
          if (!loop.length) continue;
          ctx.beginPath();
          ctx.moveTo(wx[loop[0]], wy[loop[0]]);
          for (let k = 1; k < loop.length; k++) ctx.lineTo(wx[loop[k]], wy[loop[k]]);
          ctx.closePath();
          ctx.stroke();
        }
        if (isBrass) {
          const c = world.bodyCenter(body);
          ctx.fillStyle = 'rgba(26, 18, 6, 0.72)';
          ctx.beginPath(); ctx.arc(c.x, c.y, 0.10, 0, Math.PI * 2); ctx.fill();
        }
      }
      if (drag) {
        ctx.fillStyle = 'rgba(222, 174, 82, 0.72)';
        ctx.strokeStyle = '#fff3d0';
        ctx.lineWidth = 0.045;
        ctx.beginPath();
        ctx.roundRect(drag.wx - 0.41, drag.wy - 0.32, 0.82, 0.64, 0.06);
        ctx.fill(); ctx.stroke();
      }
      ctx.restore();
    }
    return {
      world, fractureLimit: 10.0, step, undo, drawOverlay, captureSilhouette,
      onPointerDown, onPointerMove, onPointerUp,
      get fractured() { return collapsed; },
      get dragging() { return Boolean(drag); },
      get undoCount() { return undoStack.length; },
      get moveCount() { return moveSeq.length; },
      get femMs() { return p95FemMs(); }
    };
  }

  function createSoftWedgeSession(level, callbacks = {}) {
    const fc = root.forceContinuum;
    if (!fc) return null;
    const { createBoxMesh, createWedgeMesh, createContinuumWorld } = fc;

    const cliffEdge = 4.25;
    const cliffY = 6.05;
    const world = createContinuumWorld({
      left: 0.67, right: 10.87, top: 0.2, floor: 7.75,
      gravity: 9.8, youngs: 640, poisson: 0.34, density: 1.0,
      damping: 0.95, substeps: 16, friction: 0.68, skin: 0.016
    });
    // Pinned dark-steel cliff ledge on the left
    world.addBody(createBoxMesh(2.46, 6.90, 3.58, 1.70, 3, 2, { pinned: true, matId: 3, tag: 'cliff' }));
    world.setSupports([{ x: 2.46, y: cliffY, halfWidth: 1.79 }]);

    // Stiff translucent glass-stone lintel resting safely on the cliff ledge (+1.2u initial overhang)
    const slab = world.addBody(createBoxMesh(2.65, 5.54, 5.6, 0.86, 16, 4, { density: 1.3, youngs: 650, matId: 0, tag: 'slab' }));
    // Visibly squishy opal-silicone wedge (E = 140) & heavy brass counterweight rest cleanly on the lower deck!
    const wedge = world.addBody(createWedgeMesh(6.95, 7.40, 1.05, 0.62, 4, 3, { density: 1.1, youngs: 140, matId: 0, tag: 'wedge' }));
    const cw = world.addBody(createBoxMesh(5.35, 7.38, 0.88, 0.68, 3, 2, { density: 9.5, youngs: 700, matId: 2, tag: 'cw' }));
    for (let f = 0; f < 45; f++) world.step(1 / 60);

    const undoStack = [], moveSeq = [], femSamples = [];
    let drag = null, collapsed = false, steadyFrames = 0, bestOverhang = 0, cwUsed = false;

    function overhang() {
      let maxX = cliffEdge;
      for (let i = slab.vStart; i < slab.vStart + slab.vCount; i++) {
        if (world.x[i] > maxX) maxX = world.x[i];
      }
      return Math.max(0, maxX - cliffEdge);
    }
    function p95FemMs() {
      if (!femSamples.length) return 0;
      const s = [...femSamples].sort((a, b) => a - b);
      return Number(s[Math.min(s.length - 1, Math.floor(s.length * 0.95))].toFixed(2));
    }
    function pushUndo() {
      undoStack.push({ world: world.snapshot(), collapsed, bestOverhang, cwUsed, seqLen: moveSeq.length });
      if (undoStack.length > 30) undoStack.shift();
      callbacks.onUndoChange?.(undoStack.length);
    }
    function undo() {
      if (!undoStack.length) return false;
      const snap = undoStack.pop();
      world.restore(snap.world);
      collapsed = snap.collapsed;
      bestOverhang = snap.bestOverhang;
      cwUsed = snap.cwUsed;
      steadyFrames = 0;
      moveSeq.length = snap.seqLen;
      callbacks.onUndoChange?.(undoStack.length);
      return true;
    }
    function step() {
      const t0 = performance.now();
      world.step(1 / 60);
      femSamples.push(performance.now() - t0);
      if (femSamples.length > 90) femSamples.shift();
      if (collapsed) return;
      const sc = world.bodyCenter(slab);
      if (sc.y > 6.55) {
        collapsed = true;
        callbacks.onFracture?.({
          reason: 'cantilever_tip', span: Number(overhang().toFixed(2)), seq: moveSeq.slice(0, 40),
          cwUsed, fractureCount: 1, femMs: p95FemMs()
        });
        return;
      }
      if (!drag && moveSeq.length > 0) {
        steadyFrames++;
        if (steadyFrames >= 30) {
          const oh = Number(overhang().toFixed(2));
          if (oh > bestOverhang + 0.03) {
            bestOverhang = oh;
            const sil = [slab, cw, wedge].map(b => {
              const c = world.bodyCenter(b);
              return [Math.round(c.x * 100) / 100, Math.round(c.y * 100) / 100, b === slab ? 0.5 : 0.42];
            });
            callbacks.onStableSpan?.(oh, { cwUsed, fractureCount: 0, femMs: p95FemMs(), silhouette: sil });
          }
        }
      } else {
        steadyFrames = 0;
      }
    }
    function onPointerDown(point, pointerType = 'mouse') {
      if (collapsed) return false;
      const boost = pointerType === 'touch' ? 0.30 : 0.14;
      for (const [kind, body, hw, hh] of [['cw', cw, 0.56, 0.48], ['wedge', wedge, 0.62, 0.46]]) {
        const c = world.bodyCenter(body);
        if (Math.abs(point.x - c.x) <= hw + boost && Math.abs(point.y - c.y) <= hh + boost) {
          pushUndo();
          world.setBodyRemoved(body, true);
          const ly = pointerType === 'touch' ? point.y - 0.55 : point.y;
          drag = { kind, body, pointerType, wx: point.x, wy: ly };
          callbacks.onLift?.(c.x, kind === 'cw');
          return true;
        }
      }
      const sc = world.bodyCenter(slab);
      if (Math.abs(point.x - sc.x) <= 2.95 && Math.abs(point.y - sc.y) <= 0.65 + boost) {
        pushUndo();
        drag = { kind: 'slab', body: slab, startX: point.x, origCx: sc.x, pointerType, wx: point.x, wy: point.y };
        callbacks.onDetent?.(50);
        return true;
      }
      return false;
    }
    function onPointerMove(point) {
      if (!drag) return false;
      steadyFrames = 0;
      if (drag.kind === 'slab') {
        const nx = Math.max(3.1, Math.min(6.4, drag.origCx + (point.x - drag.startX)));
        world.setBodyPosition(slab, nx, 5.54);
        return true;
      }
      const ly = drag.pointerType === 'touch' ? point.y - 0.55 : point.y;
      drag.wx = Math.max(1.1, Math.min(9.9, point.x));
      drag.wy = Math.max(1.2, Math.min(5.6, ly));
      return true;
    }
    function onPointerUp() {
      if (!drag) return false;
      if (drag.kind === 'cw' || drag.kind === 'wedge') {
        if (drag.kind === 'cw') cwUsed = true;
        world.setBodyPosition(drag.body, drag.wx, drag.wy);
        world.setBodyRemoved(drag.body, false);
        callbacks.onClink?.(0.32);
        moveSeq.push([drag.kind, 0, Math.round(drag.wx * 100) / 100, Math.round(drag.wy * 100) / 100]);
      } else {
        moveSeq.push(['sup', 0, Math.round(overhang() * 100) / 100]);
      }
      drag = null;
      steadyFrames = 0;
      return true;
    }
    function drawOverlay(ctx, sx, sy, ox, oy, goal) {
      const wx = world.x, wy = world.y;
      ctx.save();
      ctx.setTransform(sx, 0, 0, sy, ox, oy);
      // Etched overhang Bronze / Silver / Gold markers cleanly below the deck floor!
      if (goal) {
        ctx.font = '600 0.20px "IBM Plex Mono", ui-monospace, monospace';
        ctx.textAlign = 'center';
        const markerY = world.bounds.floor + 0.34;
        for (const [val, col, lbl] of [[goal.bronze, 'rgba(205,138,78,.78)', 'B'], [goal.silver, 'rgba(195,212,224,.82)', 'S'], [goal.gold, 'rgba(246,204,104,.94)', 'G']]) {
          const tx = cliffEdge + val;
          ctx.strokeStyle = col; ctx.fillStyle = col; ctx.lineWidth = 0.035;
          ctx.beginPath(); ctx.moveTo(tx, markerY - 0.14); ctx.lineTo(tx, markerY + 0.14); ctx.stroke();
          ctx.fillText(lbl, tx, markerY + 0.36);
        }
      }
      // Overhang caliper readout (% of slab length) below markers
      const oh = overhang();
      const ohPct = Math.max(0, Math.round((oh / 4.4) * 100));
      ctx.fillStyle = 'rgba(245, 224, 172, 0.92)';
      ctx.font = '600 0.24px "IBM Plex Mono", ui-monospace, monospace';
      ctx.textAlign = 'center';
      ctx.fillText(`${ohPct}% overhang`, cliffEdge + oh * 0.5, world.bounds.floor + 1.08);

      for (const body of world.bodies) {
        if (body.removed) continue;
        const isBrass = body.matId === 2, isSteel = body.matId === 3, isWedge = body.tag === 'wedge';
        ctx.strokeStyle = isBrass ? 'rgba(248,214,134,.85)' : isWedge ? 'rgba(130,238,242,.88)' : isSteel ? 'rgba(130,152,148,.65)' : 'rgba(180,224,218,.58)';
        ctx.lineWidth = isBrass || isWedge ? 0.048 : 0.036;
        for (const loop of body.boundaries) {
          if (!loop.length) continue;
          ctx.beginPath();
          ctx.moveTo(wx[loop[0]], wy[loop[0]]);
          for (let k = 1; k < loop.length; k++) ctx.lineTo(wx[loop[k]], wy[loop[k]]);
          ctx.closePath();
          ctx.stroke();
        }
      }
      if (drag && (drag.kind === 'cw' || drag.kind === 'wedge')) {
        ctx.fillStyle = drag.kind === 'cw' ? 'rgba(222,174,82,.72)' : 'rgba(110,228,236,.65)';
        ctx.strokeStyle = '#fff3d0';
        ctx.lineWidth = 0.04;
        ctx.beginPath();
        ctx.roundRect(drag.wx - 0.45, drag.wy - 0.32, 0.9, 0.64, 0.08);
        ctx.fill(); ctx.stroke();
      }
      ctx.restore();
    }
    return {
      world, fractureLimit: 11.0, step, undo, drawOverlay,
      onPointerDown, onPointerMove, onPointerUp,
      get fractured() { return collapsed; },
      get dragging() { return Boolean(drag); },
      get undoCount() { return undoStack.length; },
      get moveCount() { return moveSeq.length; },
      get femMs() { return p95FemMs(); }
    };
  }

  function createLintelSession(level, callbacks = {}) {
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

    const startHalfSpan = 1.50;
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
          if (fractureStreak >= 16) {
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

        if (!fractured && !drag && moveSeq.length > 0 && ratio < 0.96) {
          steadyFrames++;
          if (steadyFrames >= 24) {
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
        // Gently set onto the top surface of the lintel if released over the beam (no impact shockwave).
        let dropY = drag.wy;
        if (Math.abs(drag.wx - cx) <= beamW * 0.5 + 0.35 && dropY < beamY + beamH * 0.5 + 0.25) {
          dropY = beamY - beamH * 0.5 - 0.35;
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
        const spanPct = Math.max(0, Math.round((span / 5.2) * 100));
        ctx.fillStyle = 'rgba(245, 224, 172, 0.92)';
        ctx.font = '600 0.26px "IBM Plex Mono", ui-monospace, monospace';
        ctx.textAlign = 'center';
        ctx.fillText(`${spanPct}% span`, (leftEdge + rightEdge) * 0.5, railY + 0.86);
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
