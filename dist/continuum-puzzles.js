/* Self-contained 2D Continuum Masonry Puzzle Runner (Luminous Stress-Vision + Physical Fracture). */
(function (root) {
  const FIXED_DT = 1 / 60;

  function createContinuumSessionBase(level, world, callbacks = {}, config = {}) {
    const undoStack = [];
    const moveSeq = [];
    const femSamples = [];
    const steadyTarget = config.steadyTarget ?? 30;
    let currentSpeed = 1;
    let accumulator = 0;
    let steadyFrames = 0;
    let idleFrames = 0;
    let fractureStreak = 0;
    let fractured = false;
    let fractureFlash = 0;
    let bestScore = 0;
    let drag = null;
    let kbIndex = -1;
    let kbGrabbed = false;
    const kbCarry = { kind: '', index: 0, body: null, wx: 0, wy: 0 };

    function p95FemMs() {
      if (!femSamples.length) return 0;
      const s = [...femSamples].sort((a, b) => a - b);
      return Number(s[Math.min(s.length - 1, Math.floor(s.length * 0.95))].toFixed(2));
    }

    function pushUndo(extra) {
      undoStack.push({
        world: world.snapshot(),
        fractured,
        bestScore,
        seqLen: moveSeq.length,
        extra: extra !== undefined ? extra : (config.captureExtra ? config.captureExtra() : null)
      });
      if (undoStack.length > 30) undoStack.shift();
      callbacks.onUndoChange?.(undoStack.length);
    }

    function undo() {
      if (!undoStack.length) return false;
      const snap = undoStack.pop();
      world.restore(snap.world);
      fractured = snap.fractured;
      fractureStreak = 0;
      fractureFlash = 0;
      steadyFrames = 0;
      idleFrames = 0;
      accumulator = 0;
      bestScore = snap.bestScore;
      drag = null;
      kbGrabbed = false;
      moveSeq.length = snap.seqLen;
      config.restoreExtra?.(snap.extra);
      callbacks.onUndoChange?.(undoStack.length);
      return true;
    }

    function isSettled() {
      const velLim = fractured ? 0.01 : 0.0025;
      return !drag && !kbGrabbed && fractureStreak === 0 && fractureFlash <= 0 &&
        idleFrames >= steadyTarget && (world.maxSpeedSq ?? 0) < velLim;
    }

    const api = {
      get world() { return world; },
      get moveSeq() { return moveSeq; },
      get steadyTarget() { return steadyTarget; },
      get steadyFrames() { return steadyFrames; },
      set steadyFrames(v) { steadyFrames = v; },
      get fractureStreak() { return fractureStreak; },
      set fractureStreak(v) { fractureStreak = v; },
      get fractured() { return fractured; },
      set fractured(v) { fractured = Boolean(v); },
      get fractureFlash() { return fractureFlash; },
      set fractureFlash(v) { fractureFlash = v; },
      get bestScore() { return bestScore; },
      set bestScore(v) { bestScore = v; },
      get drag() { return drag; },
      set drag(v) { drag = v; },
      get kbIndex() { return kbIndex; },
      get kbGrabbed() { return kbGrabbed; },
      get kbCarry() { return kbCarry; },
      p95FemMs,
      pushUndo,
      undo,
      resetIdle() { steadyFrames = 0; idleFrames = 0; }
    };

    function stepFixedTick() {
      const t0 = performance.now();
      world.step(FIXED_DT);
      femSamples.push(performance.now() - t0);
      if (femSamples.length > 90) femSamples.shift();
      if (fractureFlash > 0) fractureFlash = Math.max(0, fractureFlash - 0.04);
      config.onTick?.(api);
      const velLim = fractured ? 0.01 : 0.0025;
      if (!drag && !kbGrabbed && fractureStreak === 0 && fractureFlash <= 0 && (world.maxSpeedSq ?? 0) < velLim) {
        idleFrames++;
        if (idleFrames >= steadyTarget) accumulator = 0;
      } else {
        idleFrames = 0;
      }
    }

    function step(dt, speed) {
      if (dt === undefined) {
        stepFixedTick();
        return !isSettled();
      }
      const mult = Math.max(0.25, Math.min(2, Number(speed) || currentSpeed || 1));
      accumulator = Math.min(4 * FIXED_DT, accumulator + Math.min(0.05, Math.max(0, dt)) * mult);
      let steps = 0;
      while (accumulator + 1e-12 >= FIXED_DT && steps < 4) {
        stepFixedTick();
        accumulator = Math.max(0, accumulator - FIXED_DT);
        steps++;
      }
      return !isSettled();
    }

    function setSpeed(speed) {
      currentSpeed = Math.max(0.25, Math.min(2, Number(speed) || 1));
    }

    function keyDown(evt) {
      if (fractured || drag || !config.getTargets) return false;
      const key = evt?.key;
      const targets = config.getTargets();
      if (!targets.length) return false;

      if (!kbGrabbed) {
        if (key === 'ArrowLeft' || key === 'ArrowUp') {
          kbIndex = kbIndex <= 0 ? targets.length - 1 : kbIndex - 1;
          return true;
        }
        if (key === 'ArrowRight' || key === 'ArrowDown') {
          kbIndex = (kbIndex + 1) % targets.length;
          return true;
        }
        if (key === 'Escape') {
          if (kbIndex >= 0) { kbIndex = -1; return true; }
          return false;
        }
        if (key === 'Enter' || key === ' ') {
          if (kbIndex < 0 || kbIndex >= targets.length) kbIndex = 0;
          const target = targets[kbIndex];
          if (!target) return false;
          if (config.onKeyActivate?.(target, api)) {
            const rem = config.getTargets();
            kbIndex = rem.length ? Math.min(kbIndex, rem.length - 1) : -1;
            steadyFrames = 0;
            idleFrames = 0;
            return true;
          }
          if (config.onKeyGrab?.(target, kbCarry, api)) {
            kbGrabbed = true;
            steadyFrames = 0;
            idleFrames = 0;
            return true;
          }
        }
        return false;
      }

      const stepSize = evt?.shiftKey ? 0.12 : 0.28;
      if (key === 'ArrowLeft' || key === 'ArrowRight' || key === 'ArrowUp' || key === 'ArrowDown') {
        const dx = key === 'ArrowRight' ? stepSize : key === 'ArrowLeft' ? -stepSize : 0;
        const dy = key === 'ArrowDown' ? stepSize : key === 'ArrowUp' ? -stepSize : 0;
        if (config.onKeyMove?.(kbCarry, dx, dy, api)) {
          steadyFrames = 0;
          idleFrames = 0;
          return true;
        }
        return false;
      }
      if (key === 'Enter' || key === ' ') {
        config.onKeyCommit?.(kbCarry, api);
        kbGrabbed = false;
        steadyFrames = 0;
        idleFrames = 0;
        return true;
      }
      if (key === 'Escape') {
        kbGrabbed = false;
        undo();
        return true;
      }
      return false;
    }

    function drawBaseOverlay(ctx, sx, sy, ox, oy, extra = {}) {
      const wx = world.x, wy = world.y;
      ctx.save();
      ctx.setTransform(sx, 0, 0, sy, ox, oy);
      extra.beforeBodies?.(ctx);

      ctx.fillStyle = 'rgba(20, 26, 26, 0.88)';
      ctx.fillRect(0.67, 7.72, 10.2, 0.45);

      for (const body of world.bodies) {
        if (body.removed) continue;
        const isBrass = body.matId === 2;
        const isSteel = body.matId === 3;
        const isWedge = body.tag === 'wedge';
        ctx.strokeStyle = isBrass ? 'rgba(248, 214, 134, 0.85)'
          : isWedge ? 'rgba(130, 238, 242, 0.88)'
          : isSteel ? 'rgba(130, 152, 148, 0.65)'
          : 'rgba(180, 224, 218, 0.58)';
        ctx.lineWidth = isBrass || isWedge ? 0.048 : 0.036;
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
          if (body.tag?.startsWith('scaf')) {
            // Removable centering block cue: subtle dashed lift-out cross instead of heavy ballast dot.
            ctx.strokeStyle = 'rgba(255, 224, 152, 0.72)';
            ctx.lineWidth = 0.032;
            ctx.beginPath();
            ctx.moveTo(c.x - 0.13, c.y - 0.13); ctx.lineTo(c.x + 0.13, c.y + 0.13);
            ctx.moveTo(c.x + 0.13, c.y - 0.13); ctx.lineTo(c.x - 0.13, c.y + 0.13);
            ctx.stroke();
          } else {
            ctx.fillStyle = 'rgba(26, 18, 6, 0.72)';
            ctx.beginPath();
            ctx.arc(c.x, c.y, 0.10, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }

      if (!fractured && kbIndex >= 0 && !drag && config.getTargets) {
        const targets = config.getTargets();
        const focused = targets[kbIndex];
        if (focused) {
          ctx.save();
          ctx.strokeStyle = kbGrabbed ? '#fff2c4' : 'rgba(248, 214, 134, 0.92)';
          ctx.lineWidth = 0.05;
          ctx.setLineDash(kbGrabbed ? [] : [0.12, 0.09]);
          if (focused.kind === 'support' && extra.supports?.[focused.index]) {
            const s = extra.supports[focused.index];
            ctx.strokeRect(s.x - s.halfWidth - 0.06, s.y - 0.06, s.halfWidth * 2 + 0.12, 0.56);
          } else if (kbGrabbed && kbCarry.body && kbCarry.kind !== 'slab') {
            ctx.fillStyle = kbCarry.kind === 'wedge' ? 'rgba(110, 228, 236, 0.65)' : 'rgba(222, 174, 82, 0.72)';
            ctx.beginPath();
            ctx.roundRect(kbCarry.wx - 0.41, kbCarry.wy - 0.32, 0.82, 0.64, 0.06);
            ctx.fill();
            ctx.stroke();
          } else if (focused.body) {
            const c = world.bodyCenter(focused.body);
            ctx.beginPath();
            ctx.arc(c.x, c.y, focused.kind === 'slab' ? 0.65 : 0.55, 0, Math.PI * 2);
            ctx.stroke();
          }
          ctx.restore();
        }
      }

      extra.afterBodies?.(ctx);
      ctx.restore();
    }

    const sessionBase = {
      engine: 'continuum',
      level,
      world,
      api,
      step,
      setSpeed,
      isSettled,
      undo,
      canUndo: () => undoStack.length > 0,
      keyDown,
      pointerLeave() {
        if (!drag) return;
        this.pointerUp?.();
        drag = null;
      },
      dispose: () => { drag = null; kbGrabbed = false; kbIndex = -1; },
      drawBaseOverlay,
      get fractured() { return fractured; },
      get collapsed() { return fractured; },
      get dragging() { return Boolean(drag); },
      get undoCount() { return undoStack.length; },
      get moveCount() { return moveSeq.length; },
      get bestScore() { return bestScore; },
      get femMs() { return p95FemMs(); }
    };
    sessionBase.exportSession = specific => Object.defineProperties({}, {
      ...Object.getOwnPropertyDescriptors(sessionBase),
      ...Object.getOwnPropertyDescriptors(specific)
    });
    return sessionBase;
  }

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
    const endX = Math.sin(spanRad * 0.5) * (R + 0.15);
    const endY = archCy - Math.cos(spanRad * 0.5) * R + 0.35;
    world.addBody(createBoxMesh(cx - endX - 0.65, endY + 0.35, 1.15, 1.55, 2, 2, { pinned: true, matId: 3, tag: 'abutL' }));
    world.addBody(createBoxMesh(cx + endX + 0.65, endY + 0.35, 1.15, 1.55, 2, 2, { pinned: true, matId: 3, tag: 'abutR' }));
    world.setSupports([
      { x: cx - endX + 0.12, y: endY + 0.22, halfWidth: 0.58 },
      { x: cx + endX - 0.12, y: endY + 0.22, halfWidth: 0.58 }
    ]);

    const scaffolds = [
      world.addBody(createBoxMesh(cx - 1.72, 7.12, 0.62, 1.05, 2, 2, { density: 2.2, matId: 2, tag: 'scaf0' })),
      world.addBody(createBoxMesh(cx - 0.62, 6.72, 0.68, 1.48, 2, 2, { density: 2.2, matId: 2, tag: 'scaf1' })),
      world.addBody(createBoxMesh(cx + 0.62, 6.72, 0.68, 1.48, 2, 2, { density: 2.2, matId: 2, tag: 'scaf2' })),
      world.addBody(createBoxMesh(cx + 1.72, 7.12, 0.62, 1.05, 2, 2, { density: 2.2, matId: 2, tag: 'scaf3' }))
    ];
    const loads = [
      world.addBody(createBoxMesh(1.45, 7.36, 0.82, 0.64, 3, 2, { density: 6.5, matId: 2, tag: 'load0' })),
      world.addBody(createBoxMesh(10.09, 7.36, 0.82, 0.64, 3, 2, { density: 6.5, matId: 2, tag: 'load1' }))
    ];
    for (let f = 0; f < 55; f++) world.step(FIXED_DT);

    let removedCount = 0;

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

    const base = createContinuumSessionBase(level, world, callbacks, {
      steadyTarget: 30,
      captureExtra: () => ({ removedCount }),
      restoreExtra: extra => {
        removedCount = extra ? extra.removedCount : 0;
        callbacks.onProgress?.(removedCount, archScore());
      },
      onTick(b) {
        if (b.fractured) return;
        let lowestV = 0;
        for (const v of voussoirs) {
          const cy = world.bodyCenter(v).y;
          if (cy > lowestV) lowestV = cy;
        }
        if (lowestV > 7.15) {
          b.fractured = true;
          callbacks.onFracture?.({
            reason: 'arch_buckle', span: archScore(), seq: b.moveSeq.slice(0, 40),
            cwUsed: false, fractureCount: 1, femMs: b.p95FemMs()
          });
          return;
        }
        const sc = archScore();
        if (!b.drag && !b.kbGrabbed && sc > b.bestScore) {
          b.steadyFrames++;
          if (b.steadyFrames >= b.steadyTarget) {
            b.bestScore = sc;
            callbacks.onStableSpan?.(sc, { cwUsed: sc > 4, fractureCount: 0, femMs: b.p95FemMs(), silhouette: captureSilhouette() });
          }
        } else {
          b.steadyFrames = 0;
        }
      },
      getTargets() {
        const list = [];
        for (let i = 0; i < scaffolds.length; i++) {
          if (!scaffolds[i].removed) list.push({ kind: 'scaf', index: i, body: scaffolds[i] });
        }
        for (let i = 0; i < loads.length; i++) {
          list.push({ kind: 'load', index: i, body: loads[i] });
        }
        return list;
      },
      onKeyActivate(target, b) {
        if (target.kind !== 'scaf' || target.body.removed) return false;
        const c = world.bodyCenter(target.body);
        b.pushUndo();
        world.setBodyRemoved(target.body, true);
        removedCount++;
        callbacks.onProgress?.(removedCount, archScore());
        b.moveSeq.push(['rm', target.index]);
        callbacks.onLift?.(c.x, true);
        return true;
      },
      onKeyGrab(target, carry, b) {
        if (target.kind !== 'load') return false;
        const c = world.bodyCenter(target.body);
        b.pushUndo();
        world.setBodyRemoved(target.body, true);
        carry.kind = 'load';
        carry.index = target.index;
        carry.body = target.body;
        carry.wx = Math.max(1.2, Math.min(10.3, c.x));
        carry.wy = Math.max(1.2, Math.min(7.36, c.y));
        callbacks.onLift?.(c.x, true);
        return true;
      },
      onKeyMove(carry, dx, dy) {
        carry.wx = Math.max(1.2, Math.min(10.3, carry.wx + dx));
        carry.wy = Math.max(1.2, Math.min(7.36, carry.wy + dy));
        return true;
      },
      onKeyCommit(carry, b) {
        world.setBodyPosition(carry.body, carry.wx, carry.wy);
        world.setBodyRemoved(carry.body, false);
        callbacks.onClink?.(0.35);
        b.moveSeq.push(['cw', carry.index, Math.round(carry.wx * 100) / 100, Math.round(carry.wy * 100) / 100]);
      }
    });

    const bApi = base.api;
    function onPointerDown(point, pointerType = 'mouse') {
      if (bApi.fractured) return false;
      const boost = pointerType === 'touch' ? 0.28 : 0.12;
      for (let i = 0; i < scaffolds.length; i++) {
        const sc = scaffolds[i];
        if (sc.removed) continue;
        const c = world.bodyCenter(sc);
        if (Math.abs(point.x - c.x) <= 0.45 + boost && Math.abs(point.y - c.y) <= 0.85 + boost) {
          bApi.pushUndo();
          world.setBodyRemoved(sc, true);
          removedCount++;
          callbacks.onProgress?.(removedCount, archScore());
          bApi.resetIdle();
          bApi.moveSeq.push(['rm', i]);
          callbacks.onLift?.(c.x, true);
          return true;
        }
      }
      for (let i = 0; i < loads.length; i++) {
        const ld = loads[i];
        const c = world.bodyCenter(ld);
        if (Math.abs(point.x - c.x) <= 0.54 + boost && Math.abs(point.y - c.y) <= 0.48 + boost) {
          bApi.pushUndo();
          world.setBodyRemoved(ld, true);
          const ly = pointerType === 'touch' ? point.y - 0.55 : point.y;
          bApi.drag = { index: i, body: ld, pointerType, wx: point.x, wy: ly };
          bApi.resetIdle();
          callbacks.onLift?.(c.x, true);
          return true;
        }
      }
      return false;
    }
    function onPointerMove(point) {
      const drag = bApi.drag;
      if (!drag) return false;
      bApi.resetIdle();
      const ly = drag.pointerType === 'touch' ? point.y - 0.55 : point.y;
      drag.wx = Math.max(1.2, Math.min(10.3, point.x));
      drag.wy = Math.max(1.2, Math.min(7.36, ly));
      return true;
    }
    function onPointerUp() {
      const drag = bApi.drag;
      if (!drag) return false;
      world.setBodyPosition(drag.body, drag.wx, drag.wy);
      world.setBodyRemoved(drag.body, false);
      callbacks.onClink?.(0.35);
      bApi.moveSeq.push(['cw', drag.index, Math.round(drag.wx * 100) / 100, Math.round(drag.wy * 100) / 100]);
      bApi.drag = null;
      bApi.resetIdle();
      return true;
    }

    function drawOverlay(ctx, sx, sy, ox, oy) {
      base.drawBaseOverlay(ctx, sx, sy, ox, oy, {
        beforeBodies(c) {
          // Crown-load target seats above the arch extrados once centering blocks are cleared
          if (removedCount >= 4 && !bApi.fractured) {
            const draggingLoad = Boolean(bApi.drag || (bApi.kbGrabbed && bApi.kbCarry.kind === 'load'));
            c.save();
            c.setLineDash([0.14, 0.10]);
            c.lineWidth = draggingLoad ? 0.045 : 0.032;
            for (const sxPos of [cx - 0.9, cx + 0.9]) {
              const occupied = loads.some(ld => !ld.removed && Math.abs(world.bodyCenter(ld).x - sxPos) < 0.72 && world.bodyCenter(ld).y < 5.0);
              if (occupied) continue;
              c.strokeStyle = draggingLoad ? 'rgba(255, 224, 140, 0.85)' : 'rgba(240, 201, 117, 0.48)';
              c.fillStyle = draggingLoad ? 'rgba(255, 214, 110, 0.10)' : 'rgba(240, 201, 117, 0.04)';
              c.beginPath();
              c.roundRect(sxPos - 0.41, 4.05 - 0.32, 0.82, 0.64, 0.06);
              c.fill();
              c.stroke();
            }
            c.restore();
          }
          // Right-jaw GOAL calibration pips (4 Bronze, 1 Silver, 1 Gold) matching rigid excavate puzzles
          const px = 11.08, pipR = 0.13, pitch = 0.48, baseY = 6.90;
          const sc = archScore();
          c.save();
          c.font = '600 0.19px "IBM Plex Mono", ui-monospace, monospace';
          c.textAlign = 'center';
          c.textBaseline = 'bottom';
          c.fillStyle = 'rgba(176, 196, 184, 0.68)';
          c.fillText('GOAL', px, baseY - 5 * pitch - pipR - 0.16);
          for (let i = 0; i < 6; i++) {
            const nIdx = i + 1;
            const py = baseY - i * pitch;
            const lit = sc >= nIdx;
            const col = nIdx > 5 ? '#ffd264' : nIdx > 4 ? '#d4dfe6' : '#d98a54';
            c.beginPath();
            c.arc(px, py, pipR, 0, Math.PI * 2);
            if (lit) {
              c.fillStyle = col;
              c.fill();
            } else {
              c.fillStyle = '#141916';
              c.fill();
              c.strokeStyle = 'rgba(146, 158, 146, 0.45)';
              c.lineWidth = 0.025;
              c.stroke();
            }
          }
          c.restore();
        },
        afterBodies(c) {
          const drag = bApi.drag;
          if (drag) {
            c.fillStyle = 'rgba(222, 174, 82, 0.72)';
            c.strokeStyle = '#fff3d0';
            c.lineWidth = 0.045;
            c.beginPath();
            c.roundRect(drag.wx - 0.41, drag.wy - 0.32, 0.82, 0.64, 0.06);
            c.fill();
            c.stroke();
          }
        }
      });
    }

    return base.exportSession({
      fractureLimit: 10.0,
      opticalGain: 1.65,
      drawOverlay,
      captureSilhouette,
      pointerDown: onPointerDown,
      pointerMove: onPointerMove,
      pointerUp: onPointerUp,
      onPointerDown,
      onPointerMove,
      onPointerUp,
      get removed() { return removedCount; },
      get score() { return archScore(); }
    });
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
    world.addBody(createBoxMesh(2.46, 6.90, 3.58, 1.70, 3, 2, { pinned: true, matId: 3, tag: 'cliff' }));
    world.setSupports([{ x: 2.46, y: cliffY, halfWidth: 1.79 }]);

    const slab = world.addBody(createBoxMesh(3.25, 5.54, 4.4, 0.86, 16, 4, { density: 1.3, youngs: 650, matId: 0, tag: 'slab' }));
    const wedge = world.addBody(createWedgeMesh(6.95, 7.40, 1.05, 0.62, 4, 3, { density: 1.1, youngs: 140, matId: 0, tag: 'wedge' }));
    const cw = world.addBody(createBoxMesh(5.35, 7.38, 0.88, 0.68, 3, 2, { density: 9.5, youngs: 700, matId: 2, tag: 'cw' }));
    for (let f = 0; f < 45; f++) world.step(FIXED_DT);

    let cwUsed = false;

    function captureSilhouette() {
      return [slab, cw, wedge].map(b => {
        const c = world.bodyCenter(b);
        return [Math.round(c.x * 100) / 100, Math.round(c.y * 100) / 100, b === slab ? 0.5 : 0.42];
      });
    }
    function overhang() {
      let maxX = cliffEdge;
      for (let i = slab.vStart; i < slab.vStart + slab.vCount; i++) {
        if (world.x[i] > maxX) maxX = world.x[i];
      }
      return Math.max(0, maxX - cliffEdge);
    }

    const base = createContinuumSessionBase(level, world, callbacks, {
      steadyTarget: 30,
      captureExtra: () => ({ cwUsed }),
      restoreExtra: extra => { if (extra) cwUsed = extra.cwUsed; },
      onTick(b) {
        if (b.fractured) return;
        const sc = world.bodyCenter(slab);
        if (sc.y > 6.55) {
          b.fractured = true;
          callbacks.onFracture?.({
            reason: 'cantilever_tip', span: Number(overhang().toFixed(2)), seq: b.moveSeq.slice(0, 40),
            cwUsed, fractureCount: 1, femMs: b.p95FemMs(), silhouette: captureSilhouette()
          });
          return;
        }
        if (!b.drag && !b.kbGrabbed && b.moveSeq.length > 0) {
          b.steadyFrames++;
          if (b.steadyFrames >= b.steadyTarget) {
            const oh = Number(overhang().toFixed(2));
            if (oh > b.bestScore + 0.03) {
              b.bestScore = oh;
              callbacks.onStableSpan?.(oh, { cwUsed, fractureCount: 0, femMs: b.p95FemMs(), silhouette: captureSilhouette() });
            }
          }
        } else {
          b.steadyFrames = 0;
        }
      },
      getTargets: () => [
        { kind: 'slab', index: 0, body: slab },
        { kind: 'cw', index: 0, body: cw },
        { kind: 'wedge', index: 0, body: wedge }
      ],
      onKeyGrab(target, carry, b) {
        const c = world.bodyCenter(target.body);
        b.pushUndo();
        carry.kind = target.kind;
        carry.index = 0;
        carry.body = target.body;
        if (target.kind === 'slab') {
          carry.wx = c.x;
          carry.wy = 5.54;
          callbacks.onDetent?.(50);
        } else {
          world.setBodyRemoved(target.body, true);
          carry.wx = Math.max(1.1, Math.min(9.9, c.x));
          carry.wy = Math.max(1.2, Math.min(5.6, c.y));
          callbacks.onLift?.(c.x, target.kind === 'cw');
        }
        return true;
      },
      onKeyMove(carry, dx, dy) {
        if (carry.kind === 'slab') {
          if (!dx) return false;
          carry.wx = Math.max(3.1, Math.min(6.4, carry.wx + dx));
          world.setBodyPosition(slab, carry.wx, 5.54);
          callbacks.onDetent?.(46);
          return true;
        }
        carry.wx = Math.max(1.1, Math.min(9.9, carry.wx + dx));
        carry.wy = Math.max(1.2, Math.min(5.6, carry.wy + dy));
        return true;
      },
      onKeyCommit(carry, b) {
        if (carry.kind === 'slab') {
          b.moveSeq.push(['sup', 0, Math.round(overhang() * 100) / 100]);
        } else {
          if (carry.kind === 'cw') cwUsed = true;
          world.setBodyPosition(carry.body, carry.wx, carry.wy);
          world.setBodyRemoved(carry.body, false);
          callbacks.onClink?.(0.32);
          b.moveSeq.push([carry.kind, 0, Math.round(carry.wx * 100) / 100, Math.round(carry.wy * 100) / 100]);
        }
      }
    });

    const bApi = base.api;
    function onPointerDown(point, pointerType = 'mouse') {
      if (bApi.fractured) return false;
      const boost = pointerType === 'touch' ? 0.30 : 0.14;
      for (const [kind, body, hw, hh] of [['cw', cw, 0.56, 0.48], ['wedge', wedge, 0.62, 0.46]]) {
        const c = world.bodyCenter(body);
        if (Math.abs(point.x - c.x) <= hw + boost && Math.abs(point.y - c.y) <= hh + boost) {
          bApi.pushUndo();
          world.setBodyRemoved(body, true);
          const ly = pointerType === 'touch' ? point.y - 0.55 : point.y;
          bApi.drag = { kind, body, pointerType, wx: point.x, wy: ly };
          bApi.resetIdle();
          callbacks.onLift?.(c.x, kind === 'cw');
          return true;
        }
      }
      const sc = world.bodyCenter(slab);
      if (Math.abs(point.x - sc.x) <= 2.95 && Math.abs(point.y - sc.y) <= 0.65 + boost) {
        bApi.pushUndo();
        bApi.drag = { kind: 'slab', body: slab, startX: point.x, origCx: sc.x, pointerType, wx: point.x, wy: point.y };
        bApi.resetIdle();
        callbacks.onDetent?.(50);
        return true;
      }
      return false;
    }
    function onPointerMove(point) {
      const drag = bApi.drag;
      if (!drag) return false;
      bApi.resetIdle();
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
      const drag = bApi.drag;
      if (!drag) return false;
      if (drag.kind === 'cw' || drag.kind === 'wedge') {
        if (drag.kind === 'cw') cwUsed = true;
        world.setBodyPosition(drag.body, drag.wx, drag.wy);
        world.setBodyRemoved(drag.body, false);
        callbacks.onClink?.(0.32);
        bApi.moveSeq.push([drag.kind, 0, Math.round(drag.wx * 100) / 100, Math.round(drag.wy * 100) / 100]);
      } else {
        bApi.moveSeq.push(['sup', 0, Math.round(overhang() * 100) / 100]);
      }
      bApi.drag = null;
      bApi.resetIdle();
      return true;
    }

    function drawOverlay(ctx, sx, sy, ox, oy, goal) {
      base.drawBaseOverlay(ctx, sx, sy, ox, oy, {
        beforeBodies(c) {
          if (goal) {
            c.font = '600 0.20px "IBM Plex Mono", ui-monospace, monospace';
            c.textAlign = 'center';
            const markerY = world.bounds.floor + 0.34;
            for (const [val, col, lbl] of [[goal.bronze, 'rgba(205,138,78,.78)', 'B'], [goal.silver, 'rgba(195,212,224,.82)', 'S'], [goal.gold, 'rgba(246,204,104,.94)', 'G']]) {
              const tx = cliffEdge + val;
              c.strokeStyle = col; c.fillStyle = col; c.lineWidth = 0.035;
              c.beginPath(); c.moveTo(tx, markerY - 0.14); c.lineTo(tx, markerY + 0.14); c.stroke();
              c.fillText(lbl, tx, markerY + 0.36);
            }
          }
          const oh = overhang();
          const ohPct = Math.max(0, Math.round((oh / 4.4) * 100));
          c.fillStyle = 'rgba(245, 224, 172, 0.92)';
          c.font = '600 0.24px "IBM Plex Mono", ui-monospace, monospace';
          c.textAlign = 'center';
          c.fillText(`${ohPct}% overhang`, cliffEdge + oh * 0.5, world.bounds.floor + 1.08);
        },
        afterBodies(c) {
          // Diegetic slide chevrons on slab ends before first move
          if (bApi.moveSeq.length === 0 && !bApi.fractured) {
            const sc = world.bodyCenter(slab);
            c.save();
            c.fillStyle = 'rgba(245, 224, 172, 0.78)';
            c.font = '700 0.42px system-ui, sans-serif';
            c.textAlign = 'center';
            c.textBaseline = 'middle';
            c.fillText('‹', sc.x - 2.38, sc.y);
            c.fillText('›', sc.x + 2.38, sc.y);
            c.restore();
          }
          const drag = bApi.drag;
          const activeCarry = (drag && (drag.kind === 'cw' || drag.kind === 'wedge'))
            ? drag
            : (bApi.kbGrabbed && (bApi.kbCarry.kind === 'cw' || bApi.kbCarry.kind === 'wedge'))
            ? bApi.kbCarry : null;
          if (activeCarry) {
            // Drop plumb-line guide beneath carried block
            c.save();
            c.strokeStyle = activeCarry.kind === 'cw' ? 'rgba(242, 192, 92, 0.42)' : 'rgba(130, 238, 242, 0.42)';
            c.lineWidth = 0.025;
            c.setLineDash([0.1, 0.1]);
            c.beginPath();
            c.moveTo(activeCarry.wx, activeCarry.wy + 0.32);
            c.lineTo(activeCarry.wx, activeCarry.wx <= cliffEdge ? cliffY : 7.72);
            c.stroke();
            c.restore();
          }
          if (drag && (drag.kind === 'cw' || drag.kind === 'wedge')) {
            c.fillStyle = drag.kind === 'cw' ? 'rgba(222,174,82,.72)' : 'rgba(110,228,236,.65)';
            c.strokeStyle = '#fff3d0';
            c.lineWidth = 0.04;
            c.beginPath();
            c.roundRect(drag.wx - 0.45, drag.wy - 0.32, 0.9, 0.64, 0.08);
            c.fill(); c.stroke();
          }
        }
      });
    }

    return base.exportSession({
      fractureLimit: 11.0,
      opticalGain: 1.65,
      captureSilhouette,
      drawOverlay,
      pointerDown: onPointerDown,
      pointerMove: onPointerMove,
      pointerUp: onPointerUp,
      onPointerDown,
      onPointerMove,
      onPointerUp,
      get score() { return Number(overhang().toFixed(2)); }
    });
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
    world.addBody(createBoxMesh(cx, beamY - beamH * 0.5 - 0.36, 0.92, 0.68, 3, 2, {
      density: 7.5, matId: 2, tag: 'crown'
    }));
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

    for (let i = 0; i < 45; i++) world.step(FIXED_DT);

    let cwUsed = false;
    let fractureCount = 0;
    let lastNotchTens = 0, lastTopTens = 0;
    measureStress();

    function clearSpan() {
      return Math.max(0, (supports[1].x - supports[0].x) - supHalfW * 2);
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

    const base = createContinuumSessionBase(level, world, callbacks, {
      steadyTarget: 24,
      captureExtra: () => ({
        supports: supports.map(s => ({ ...s })),
        cwUsed
      }),
      restoreExtra(extra) {
        if (extra) {
          supports[0].x = extra.supports[0].x;
          supports[1].x = extra.supports[1].x;
          world.setSupports(supports);
          cwUsed = extra.cwUsed;
        }
      },
      onTick(b) {
        const { notchTens, topTens, peak } = measureStress();
        const ratio = peak / fractureLimit;
        checkCwOnBeam();
        if (b.fractured) return;

        if (ratio >= 0.72) {
          callbacks.onStressCreak?.(Math.min(1, (ratio - 0.65) / 0.35), 0);
        }
        if (ratio >= 1.0 && !b.drag && !b.kbGrabbed) {
          b.fractureStreak++;
          if (b.fractureStreak >= 16) {
            b.fractured = true;
            fractureCount++;
            b.fractureFlash = 1;
            world.fractureNotchedBeam(beam);
            callbacks.onFracture?.({
              reason: notchTens >= topTens ? 'notch_tension' : 'hogging_tension',
              span: Number(clearSpan().toFixed(2)),
              seq: b.moveSeq.slice(0, 40),
              cwUsed,
              fractureCount,
              femMs: b.p95FemMs()
            });
          }
        } else {
          b.fractureStreak = 0;
        }

        if (!b.fractured && !b.drag && !b.kbGrabbed && b.moveSeq.length > 0 && ratio < 0.96) {
          b.steadyFrames++;
          if (b.steadyFrames >= b.steadyTarget) {
            const span = Number(clearSpan().toFixed(2));
            if (span > b.bestScore + 0.02) {
              b.bestScore = span;
              callbacks.onStableSpan?.(span, {
                cwUsed,
                fractureCount,
                femMs: b.p95FemMs(),
                silhouette: captureSilhouette()
              });
            }
          }
        } else {
          b.steadyFrames = 0;
        }
      },
      getTargets: () => [
        { kind: 'support', index: 0 },
        { kind: 'support', index: 1 },
        { kind: 'cw', index: 0, body: cwL },
        { kind: 'cw', index: 1, body: cwR }
      ],
      onKeyGrab(target, carry, b) {
        b.pushUndo();
        carry.kind = target.kind;
        carry.index = target.index;
        if (target.kind === 'support') {
          carry.body = null;
          carry.wx = supports[target.index].x;
          carry.wy = supY;
          callbacks.onDetent?.(55);
        } else {
          const c = world.bodyCenter(target.body);
          world.setBodyRemoved(target.body, true);
          carry.body = target.body;
          carry.wx = Math.max(1.2, Math.min(10.35, c.x));
          carry.wy = Math.max(1.2, Math.min(7.38, c.y));
          callbacks.onLift?.(c.x, true);
        }
        return true;
      },
      onKeyMove(carry, dx, dy) {
        if (carry.kind === 'support') {
          if (!dx) return false;
          const minX = carry.index === 0 ? cx - 3.45 : cx + 0.72;
          const maxX = carry.index === 0 ? cx - 0.72 : cx + 3.45;
          const nx = Math.max(minX, Math.min(maxX, supports[carry.index].x + dx));
          supports[carry.index].x = nx;
          carry.wx = nx;
          world.setSupports(supports);
          callbacks.onDetent?.(42 + Math.abs(nx - cx) * 8);
          return true;
        }
        carry.wx = Math.max(1.2, Math.min(10.35, carry.wx + dx));
        carry.wy = Math.max(1.2, Math.min(7.38, carry.wy + dy));
        return true;
      },
      onKeyCommit(carry, b) {
        if (carry.kind === 'support') {
          b.moveSeq.push(['sup', carry.index, Math.round(supports[carry.index].x * 100) / 100]);
        } else {
          let dropY = carry.wy;
          if (Math.abs(carry.wx - cx) <= beamW * 0.5 + 0.35 && dropY < beamY + beamH * 0.5 + 0.25) {
            dropY = beamY - beamH * 0.5 - 0.35;
          }
          world.setBodyPosition(carry.body, carry.wx, dropY);
          world.setBodyRemoved(carry.body, false);
          const c = world.bodyCenter(carry.body);
          b.moveSeq.push(['cw', carry.index, Math.round(c.x * 100) / 100, Math.round(c.y * 100) / 100]);
          callbacks.onClink?.(0.35);
        }
      }
    });

    const bApi = base.api;
    function onPointerDown(point, pointerType = 'mouse') {
      if (bApi.fractured) return false;
      const touchBoost = pointerType === 'touch' ? 0.32 : 0.14;
      for (let i = 0; i < 2; i++) {
        const s = supports[i];
        if (Math.abs(point.x - s.x) <= s.halfWidth + 0.32 + touchBoost &&
            Math.abs(point.y - (s.y + 0.25)) <= 0.55 + touchBoost) {
          bApi.pushUndo();
          bApi.drag = { kind: 'support', index: i, lastDetent: Math.round(s.x * 4), pointerType, wx: point.x, wy: point.y };
          bApi.resetIdle();
          callbacks.onDetent?.(55);
          return true;
        }
      }
      for (let i = 0; i < counterweights.length; i++) {
        const cw = counterweights[i];
        const c = world.bodyCenter(cw);
        if (Math.abs(point.x - c.x) <= 0.58 + touchBoost && Math.abs(point.y - c.y) <= 0.52 + touchBoost) {
          bApi.pushUndo();
          world.setBodyRemoved(cw, true);
          const liftY = pointerType === 'touch' ? point.y - 0.55 : point.y;
          bApi.drag = { kind: 'cw', index: i, body: cw, pointerType, wx: Math.max(1.2, Math.min(10.35, point.x)), wy: Math.max(1.2, Math.min(7.38, liftY)) };
          bApi.resetIdle();
          callbacks.onLift?.(c.x, true);
          return true;
        }
      }
      return false;
    }

    function onPointerMove(point) {
      const drag = bApi.drag;
      if (!drag) return false;
      drag.wx = point.x;
      drag.wy = point.y;
      bApi.resetIdle();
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
        const liftY = drag.pointerType === 'touch' ? point.y - 0.55 : point.y;
        drag.wx = Math.max(1.2, Math.min(10.35, point.x));
        drag.wy = Math.max(1.2, Math.min(7.38, liftY));
        return true;
      }
      return false;
    }

    function onPointerUp() {
      const drag = bApi.drag;
      if (!drag) return false;
      if (drag.kind === 'support') {
        bApi.moveSeq.push(['sup', drag.index, Math.round(supports[drag.index].x * 100) / 100]);
      } else if (drag.kind === 'cw') {
        let dropY = drag.wy;
        if (Math.abs(drag.wx - cx) <= beamW * 0.5 + 0.35 && dropY < beamY + beamH * 0.5 + 0.25) {
          dropY = beamY - beamH * 0.5 - 0.35;
        }
        world.setBodyPosition(drag.body, drag.wx, dropY);
        world.setBodyRemoved(drag.body, false);
        const c = world.bodyCenter(drag.body);
        bApi.moveSeq.push(['cw', drag.index, Math.round(c.x * 100) / 100, Math.round(c.y * 100) / 100]);
        callbacks.onClink?.(0.35);
      }
      bApi.drag = null;
      bApi.resetIdle();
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
      const tRatio = Math.min(1.2, Math.max(lastNotchTens, lastTopTens) / fractureLimit);
      base.drawBaseOverlay(ctx, sx, sy, ox, oy, {
        supports,
        beforeBodies(c) {
          const railY = supY + 0.24;
          c.strokeStyle = 'rgba(130, 155, 148, 0.35)';
          c.lineWidth = 0.04;
          c.beginPath();
          c.moveTo(1.2, railY); c.lineTo(10.34, railY);
          c.stroke();

          if (goal) {
            const tiers = [
              [goal.bronze, 'rgba(205, 138, 78, 0.65)', 'B'],
              [goal.silver, 'rgba(195, 212, 224, 0.72)', 'S'],
              [goal.gold, 'rgba(246, 204, 104, 0.85)', 'G']
            ];
            c.font = '600 0.22px system-ui, sans-serif';
            c.textAlign = 'center';
            for (const [val, col, lbl] of tiers) {
              const hs = (val + supHalfW * 2) * 0.5;
              c.strokeStyle = col;
              c.fillStyle = col;
              c.lineWidth = 0.035;
              for (const side of [-1, 1]) {
                const tx = cx + side * hs;
                c.beginPath();
                c.moveTo(tx, railY - 0.14); c.lineTo(tx, railY + 0.14);
                c.stroke();
              }
              c.fillText(lbl, cx + hs, railY + 0.36);
              c.fillText(lbl, cx - hs, railY + 0.36);
            }
          }

          const span = clearSpan();
          const leftEdge = supports[0].x + supHalfW;
          const rightEdge = supports[1].x - supHalfW;
          if (rightEdge > leftEdge) {
            c.strokeStyle = 'rgba(235, 198, 118, 0.55)';
            c.lineWidth = 0.03;
            c.beginPath();
            c.moveTo(leftEdge, railY + 0.55); c.lineTo(rightEdge, railY + 0.55);
            c.stroke();
            const spanPct = Math.max(0, Math.round((span / 5.2) * 100));
            c.fillStyle = 'rgba(245, 224, 172, 0.92)';
            c.font = '600 0.26px "IBM Plex Mono", ui-monospace, monospace';
            c.textAlign = 'center';
            c.fillText(`${spanPct}% span`, (leftEdge + rightEdge) * 0.5, railY + 0.86);
          }

          for (let i = 0; i < 2; i++) {
            const s = supports[i];
            const active = bApi.drag?.kind === 'support' && bApi.drag.index === i;
            c.fillStyle = active ? '#e4b760' : '#b88c42';
            c.strokeStyle = '#f5d996';
            c.lineWidth = 0.035;
            c.beginPath();
            c.roundRect(s.x - s.halfWidth, s.y, s.halfWidth * 2, 0.44, 0.08);
            c.fill();
            c.stroke();
            c.strokeStyle = 'rgba(30, 22, 8, 0.55)';
            c.lineWidth = 0.025;
            for (const kx of [-0.12, 0, 0.12]) {
              c.beginPath();
              c.moveTo(s.x + kx, s.y + 0.1); c.lineTo(s.x + kx, s.y + 0.34);
              c.stroke();
            }
          }
          // Outward slide chevrons beside supports before first move
          if (bApi.moveSeq.length === 0 && !bApi.fractured) {
            c.save();
            c.fillStyle = 'rgba(245, 224, 172, 0.78)';
            c.font = '700 0.38px system-ui, sans-serif';
            c.textAlign = 'center';
            c.textBaseline = 'middle';
            c.fillText('‹', supports[0].x - 0.56, supY + 0.22);
            c.fillText('›', supports[1].x + 0.56, supY + 0.22);
            c.restore();
          }

          // Dashed counterweight landing pads on outer beam wings when dragging cw or tension > 0.65
          const showPads = !bApi.fractured && (bApi.drag?.kind === 'cw' || (bApi.kbGrabbed && bApi.kbCarry.kind === 'cw') || tRatio > 0.65);
          if (showPads) {
            const padY = beamY - beamH * 0.5 - 0.35;
            c.save();
            c.setLineDash([0.14, 0.10]);
            c.lineWidth = 0.036;
            c.strokeStyle = 'rgba(248, 214, 134, 0.76)';
            c.fillStyle = 'rgba(248, 214, 134, 0.08)';
            for (const pxPos of [cx - 3.65, cx + 3.65]) {
              const occupied = counterweights.some(cw => {
                if (cw.removed) return false;
                const cc = world.bodyCenter(cw);
                return Math.abs(cc.x - pxPos) < 0.75 && cc.y < beamY;
              });
              if (occupied) continue;
              c.beginPath();
              c.roundRect(pxPos - 0.41, padY - 0.32, 0.82, 0.64, 0.06);
              c.fill();
              c.stroke();
            }
            c.restore();
          }

          // Right-edge continuous vertical fracture-margin gauge (peak / fractureLimit)
          const gx = 11.02, gTop = 2.6, gBot = 6.8, gH = gBot - gTop, gW = 0.14;
          const norm = Math.max(0, Math.min(1, tRatio));
          const fillH = norm * gH;
          c.save();
          c.fillStyle = 'rgba(18, 24, 22, 0.82)';
          c.strokeStyle = 'rgba(130, 155, 148, 0.42)';
          c.lineWidth = 0.025;
          c.beginPath();
          c.roundRect(gx - gW * 0.5, gTop, gW, gH, 0.04);
          c.fill();
          c.stroke();
          if (fillH > 0.02) {
            c.fillStyle = norm >= 0.85 ? 'rgba(220, 248, 255, 0.92)'
              : norm >= 0.72 ? 'rgba(64, 216, 255, 0.88)'
              : 'rgba(120, 200, 194, 0.62)';
            c.beginPath();
            c.roundRect(gx - gW * 0.38, gBot - fillH, gW * 0.76, fillH, 0.03);
            c.fill();
          }
          // 0.72 warning tick & 1.0 fracture limit tick
          c.strokeStyle = 'rgba(255, 210, 100, 0.7)';
          c.lineWidth = 0.025;
          const warnY = gBot - 0.72 * gH;
          c.beginPath();
          c.moveTo(gx - gW * 0.8, warnY); c.lineTo(gx + gW * 0.8, warnY);
          c.stroke();
          c.strokeStyle = 'rgba(220, 248, 255, 0.85)';
          c.beginPath();
          c.moveTo(gx - gW * 0.9, gTop); c.lineTo(gx + gW * 0.9, gTop);
          c.stroke();
          c.restore();
        },
        afterBodies(c) {
          const drag = bApi.drag;
          if (drag?.kind === 'cw') {
            c.save();
            c.fillStyle = 'rgba(222, 174, 82, 0.72)';
            c.strokeStyle = 'rgba(255, 232, 168, 0.95)';
            c.lineWidth = 0.045;
            c.beginPath();
            c.roundRect(drag.wx - 0.41, drag.wy - 0.32, 0.82, 0.64, 0.06);
            c.fill();
            c.stroke();
            c.restore();
          }
          const nx = wx[beam.notchVertex], ny = wy[beam.notchVertex];
          if (!bApi.fractured && tRatio > 0.35) {
            const g = c.createRadialGradient(nx, ny, 0.02, nx, ny, 0.52);
            const alpha = Math.min(0.75, (tRatio - 0.3) * 0.9);
            g.addColorStop(0, tRatio > 0.85 ? `rgba(220, 248, 255, ${alpha})` : `rgba(40, 200, 255, ${alpha * 0.8})`);
            g.addColorStop(1, 'rgba(40, 200, 255, 0)');
            c.fillStyle = g;
            c.beginPath();
            c.arc(nx, ny, 0.52, 0, Math.PI * 2);
            c.fill();
          }
          if (bApi.fractureFlash > 0) {
            const g = c.createRadialGradient(nx, ny, 0.05, nx, ny, 1.4);
            g.addColorStop(0, `rgba(235, 252, 255, ${bApi.fractureFlash * 0.9})`);
            g.addColorStop(1, 'rgba(80, 220, 255, 0)');
            c.fillStyle = g;
            c.beginPath();
            c.arc(nx, ny, 1.4, 0, Math.PI * 2);
            c.fill();
          }
        }
      });
    }

    return base.exportSession({
      beam,
      supports,
      counterweights,
      fractureLimit,
      opticalGain: 1,
      clearSpan,
      captureSilhouette,
      drawOverlay,
      pointerDown: onPointerDown,
      pointerMove: onPointerMove,
      pointerUp: onPointerUp,
      onPointerDown,
      onPointerMove,
      onPointerUp,
      get cwUsed() { return cwUsed; },
      get fractureCount() { return fractureCount; },
      get bestSpan() { return base.bestScore; },
      get score() { return Number(clearSpan().toFixed(2)); }
    });
  }

  const api = { createContinuumPuzzleSession };
  if (typeof module === 'object') module.exports = api;
  else root.forceContinuumPuzzles = api;
})(globalThis);
