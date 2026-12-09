/* Force Chains Canvas2D Renderer: Optical Bench Chamber, Actuators, Shutters, Glass Sprites, Overlays & paintBoard. */
function roundedRect(x, y, w, h, radius, fill, stroke) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.stroke();
  }
}

function plateHandle(position) {
  const css = ratio / scale;
  const size = 40 * css;
  if (pusherAxis === 'y') {
    return { x: (chamber.left + trayRight) / 2, y: position + size * .26, size };
  }
  const minimumY = trayTop + topToolsOffset * css;
  return {
    x: Math.max(chamber.left + size * .65, Math.min(position - size * .18, trayRight - size * .42)),
    y: Math.min(chamber.floor - size * .75, Math.max(minimumY, trayTop + (chamber.floor - trayTop) * .55)),
    size
  };
}

function drawActuator(plateX, handle, stanchionX) {
  const level = Number(pressure.value) / 100;
  const start = plateX + pistonHalfWidth, end = stanchionX;
  const span = end - start;
  if (span <= .05) return;
  const y = handle.y, radius = Math.min(handle.size * .18, .28);
  // Central dark leadscrew rod + live amber load-cell bar (visible even when pile is jammed).
  roundedRect(start - .03, y - radius * .36, span + .06, radius * .72, radius * .22, '#2d332c', '#575d52');
  if (directVise && span > .15) {
    ctx.beginPath();
    const pitch = Math.max(.09, radius * .48);
    for (let tx = start + pitch; tx < end - pitch * .5; tx += pitch) {
      ctx.moveTo(tx, y - radius * .30);
      ctx.lineTo(tx - pitch * .32, y + radius * .30);
    }
    ctx.strokeStyle = '#757d6e99';
    ctx.lineWidth = Math.max(.016, radius * .09);
    ctx.stroke();
  }
  if (level > .01) {
    const loadW = Math.max(.04, span * level);
    roundedRect(end - loadW, y - radius * .22, loadW, radius * .44, radius * .15,
      `hsl(${44 - level * 14} ${72 + 20 * level}% ${52 + 12 * level}% / ${.38 + .5 * level})`);
  }
  // End mounting collars at piston back and outer stanchion.
  const collarW = Math.min(.10, span * .12);
  roundedRect(start, y - radius * .92, collarW, radius * 1.84, radius * .2, '#626758', '#989b87');
  roundedRect(end - collarW, y - radius * .92, collarW, radius * 1.84, radius * .2, '#626758', '#989b87');

  // Continuous helical tension spring spanning the full bay from piston to stanchion.
  const springStart = start + collarW * .85, springEnd = end - collarW * .85;
  const springSpan = springEnd - springStart;
  if (springSpan <= .04) return;
  const turns = Math.min(11, Math.max(3, Math.floor(springSpan / (radius * .95))));
  const step = springSpan / turns;
  const wireWidth = Math.max(.028, radius * .22);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  // Back coil pass for subtle 3D depth.
  ctx.beginPath();
  for (let turn = 0; turn < turns; turn++) {
    ctx.moveTo(springStart + (turn + .25) * step, y - radius);
    ctx.lineTo(springStart + (turn + .75) * step, y + radius);
  }
  ctx.strokeStyle = `hsl(${46 - level * 14} ${18 + 38 * level}% ${28 + 10 * level}%)`;
  ctx.lineWidth = wireWidth * 1.05;
  ctx.stroke();
  // Front coil pass warming into amber as side pressure rises.
  ctx.beginPath();
  ctx.moveTo(springStart, y);
  for (let turn = 0; turn < turns; turn++) {
    ctx.lineTo(springStart + (turn + .25) * step, y - radius);
    ctx.moveTo(springStart + (turn + .75) * step, y + radius);
    ctx.lineTo(springStart + (turn + 1) * step, turn + 1 === turns ? y : y - radius);
  }
  ctx.strokeStyle = `hsl(${54 - level * 20} ${24 + 68 * level}% ${50 + 18 * level}%)`;
  ctx.lineWidth = wireWidth;
  ctx.stroke();
}

function drawTopActuator(plateY, handle) {
  const level = Math.max(Number(pressure.value) / 100, directVise ? Math.min(1, (experiment.plateLoad ?? 0) / 100) : 0);
  const start = trayTop, end = plateY - pistonHalfWidth;
  const span = end - start;
  if (span <= .08) return;
  const x = handle.x, radius = Math.min(handle.size * .18, .26);
  roundedRect(x - radius * .36, start, radius * .72, span + .03, radius * .22, '#2d332c', '#575d52');
  if (directVise && span > .15) {
    ctx.beginPath();
    const pitch = Math.max(.10, radius * .50);
    for (let ty = start + pitch; ty < end - pitch * .5; ty += pitch) {
      ctx.moveTo(x - radius * .30, ty);
      ctx.lineTo(x + radius * .30, ty - pitch * .32);
    }
    ctx.strokeStyle = '#757d6e99';
    ctx.lineWidth = Math.max(.016, radius * .09);
    ctx.stroke();
  }
  if (level > .01) {
    const loadH = Math.max(.04, span * level);
    roundedRect(x - radius * .22, start, radius * .44, loadH, radius * .15,
      `hsl(${44 - level * 14} ${72 + 20 * level}% ${52 + 12 * level}% / ${.38 + .5 * level})`);
  }
  const collarH = Math.min(.10, span * .12);
  roundedRect(x - radius * .92, start, radius * 1.84, collarH, radius * .2, '#626758', '#989b87');
  roundedRect(x - radius * .92, end - collarH, radius * 1.84, collarH, radius * .2, '#626758', '#989b87');
  const springStart = start + collarH * .85, springEnd = end - collarH * .85;
  const springSpan = springEnd - springStart;
  if (springSpan <= .05) return;
  const turns = Math.min(9, Math.max(3, Math.floor(springSpan / (radius * 1.05))));
  const step = springSpan / turns;
  const wireWidth = Math.max(.026, radius * .20);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.beginPath();
  for (let turn = 0; turn < turns; turn++) {
    ctx.moveTo(x - radius, springStart + (turn + .25) * step);
    ctx.lineTo(x + radius, springStart + (turn + .75) * step);
  }
  ctx.strokeStyle = `hsl(${46 - level * 14} ${18 + 38 * level}% ${28 + 10 * level}%)`;
  ctx.lineWidth = wireWidth * 1.05;
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(x, springStart);
  for (let turn = 0; turn < turns; turn++) {
    ctx.lineTo(x - radius, springStart + (turn + .25) * step);
    ctx.moveTo(x + radius, springStart + (turn + .75) * step);
    ctx.lineTo(turn + 1 === turns ? x : x - radius, springStart + (turn + 1) * step);
  }
  ctx.strokeStyle = `hsl(${54 - level * 20} ${24 + 68 * level}% ${50 + 18 * level}%)`;
  ctx.lineWidth = wireWidth;
  ctx.stroke();
}

function drawShutter(now, jawWidth) {
  const progress = floorOpenedAt === null ? 0 : reduceMotion.matches ? 1 :
    Math.max(0, Math.min(1, (now - floorOpenedAt) / 270));
  const open = progress < 1 ? 1 - (1 - progress) ** 3 : 1;
  const innerRight = chamberInnerRight();
  const width = innerRight - chamber.left;
  const lip = Math.max(.12, 5 * ratio / scale);
  // Subtle recessed floor rail tracks under the left/right stanchions.
  roundedRect(chamber.left - jawWidth, chamber.floor - .01, jawWidth + .06, lip + .04, .03, '#2d322b', '#696f62');
  const rightRailW = stackGame ? jawWidth + .06 : housingRight - innerRight + .06;
  roundedRect(innerRight - .06, chamber.floor - .01, rightRailW, lip + .04, .03, '#2d322b', '#696f62');
  if (archGate && archGate2) {
    // Twin-span viaduct: left abutment, central masonry pier, right abutment.
    const [g1L, g1R] = archGate;
    const [g2L, g2R] = archGate2;
    if (g1L > chamber.left + .05) {
      roundedRect(chamber.left, chamber.floor, g1L - chamber.left, lip + .03, .03, '#4c5347', '#9c9e89');
    }
    if (g2L > g1R + .05) {
      roundedRect(g1R, chamber.floor, g2L - g1R, lip + .04, .03, '#575e50', '#b2b49d');
    }
    if (innerRight > g2R + .05) {
      roundedRect(g2R, chamber.floor, innerRight - g2R, lip + .03, .03, '#4c5347', '#9c9e89');
    }
  } else if (archGate) {
    // Draw solid machined masonry abutments on left/right + sliding central arch trapdoor.
    const [gL, gR] = archGate;
    const gateW = Math.max(0, Math.min(innerRight, gR) - Math.max(chamber.left, gL));
    if (open < 1 && gateW > .05) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(gL, chamber.floor - .02, gateW, lip * 2);
      ctx.clip();
      const seg = gateW / 8;
      for (let i = 0; i < 8; i++) {
        const shift = (i < 4 ? -1 : 1) * open * gateW * .56;
        roundedRect(gL + i * seg + shift, chamber.floor, seg - .016, lip,
          .025, i % 2 ? '#444a40' : '#53594c', '#8b8e7b');
      }
      ctx.restore();
    }
    // Solid left & right corner abutments anchoring the catenary arch (omitted on 100%-open-floor puzzles).
    if (gL > chamber.left + .05) {
      roundedRect(chamber.left, chamber.floor, gL - chamber.left, lip + .03, .03, '#4c5347', '#9c9e89');
    }
    if (innerRight > gR + .05) {
      roundedRect(gR, chamber.floor, innerRight - gR, lip + .03, .03, '#4c5347', '#9c9e89');
    }
  } else {
    ctx.save();
    ctx.beginPath();
    ctx.rect(chamber.left, chamber.floor - .02, width, lip * 2);
    ctx.clip();
    const segment = width / 14;
    for (let i = 0; i < 14; i++) {
      const shift = (i < 7 ? -1 : 1) * open * width * .54;
      roundedRect(chamber.left + i * segment + shift, chamber.floor, segment - .018, lip,
        .028, i % 2 ? '#444a40' : '#53594c', '#8b8e7b');
    }
    ctx.restore();
  }
}

function drawRubberSide(face, outward) {
  const width = .12;
  roundedRect(face + Math.min(0, width * outward), trayTop, width, chamber.floor - trayTop,
    .035, '#252925', '#535d54');
}

function drawChamber(now) {
  if (!gpuScene && !trayPattern) {
    const tile = document.createElement('canvas');
    tile.width = tile.height = 64;
    const g = tile.getContext('2d');
    g.strokeStyle = 'rgba(116, 152, 144, 0.20)';
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(0, .5); g.lineTo(64, .5);
    g.moveTo(.5, 0); g.lineTo(.5, 64);
    g.stroke();
    g.strokeStyle = 'rgba(116, 152, 144, 0.08)';
    for (let k = 16; k < 64; k += 16) {
      g.beginPath();
      g.moveTo(0, k + .5); g.lineTo(64, k + .5);
      g.moveTo(k + .5, 0); g.lineTo(k + .5, 64);
      g.stroke();
    }
    trayPattern = ctx.createPattern(tile, 'repeat');
    trayPattern.setTransform(new DOMMatrix().scale(1 / 64));
  }
  const innerRight = chamberInnerRight();
  if (!gpuScene) {
    const bx0 = stackGame ? -offsetX / scaleX : chamber.left;
    const bx1 = stackGame ? (board.width - offsetX) / scaleX : innerRight;
    const by0 = stackGame ? -offsetY / scale : trayTop;
    const by1 = stackGame ? (board.height - offsetY) / scale : chamber.floor;
    const cx = (bx0 + bx1) / 2, cy = by0 + (by1 - by0) * .56;
    const rad = Math.max(bx1 - bx0, by1 - by0) * .72;
    const bg = ctx.createRadialGradient(cx, cy, .2, cx, cy, rad);
    const bright = lens ? filters.baseline * .58 : .5;
    bg.addColorStop(0, `rgb(${Math.round(44 + 78 * bright)}, ${Math.round(62 + 74 * bright)}, ${Math.round(60 + 68 * bright)})`);
    bg.addColorStop(1, `rgb(${Math.round(20 + 54 * bright)}, ${Math.round(28 + 58 * bright)}, ${Math.round(28 + 54 * bright)})`);
    ctx.fillStyle = bg;
    ctx.fillRect(bx0, by0, bx1 - bx0, by1 - by0);
    ctx.fillStyle = trayPattern;
    ctx.fillRect(bx0, by0, bx1 - bx0, by1 - by0);
  }
  const jawWidth = Math.max(.14, 10 * ratio / scale);
  if (waterfall) {
    const right = trayRight - .46;
    drawRubberSide(chamber.left, -1);
    drawRubberSide(right, 1);
    lastDrainOpening = experiment.drainOpening;
    const inset = (right - chamber.left) * (1 - (lastDrainOpening || .74)) / 2;
    const lip = Math.max(.11, 4 * ratio / scale);
    if (inset > 0) {
      const paint = ctx.createLinearGradient(0, chamber.floor, 0, chamber.floor + lip);
      paint.addColorStop(0, '#acaa91');
      paint.addColorStop(.35, '#5e6657');
      paint.addColorStop(1, '#252e27');
      ctx.lineWidth = .026;
      roundedRect(chamber.left, chamber.floor, inset, lip, .04, paint, '#838671');
      roundedRect(right - inset, chamber.floor, inset, lip, .04, paint, '#838671');
    }
    return;
  }
  // A torus has no press: nothing to draw and nothing to drag.
  if (experiment.wrapX) return;
  const stanchionX = housingRight - jawWidth;
  ctx.lineWidth = .026;
  const position = experiment.piston.getPosition()[pusherAxis];
  lastPistonPosition = position;
  if (pusherAxis === 'y') {
    const handle = plateHandle(position);
    drawShutter(now, jawWidth);
    const trayHeight = chamber.floor - trayTop;
    roundedRect(chamber.left - jawWidth, trayTop, jawWidth, trayHeight, .04, '#5e6455', '#838671');
    roundedRect(trayRight, trayTop, jawWidth, trayHeight, .04, '#5e6455', '#838671');
    const width = trayRight - chamber.left;
    ctx.fillStyle = '#0e120fc0';
    ctx.fillRect(chamber.left, trayTop, width, Math.max(0, position - pistonHalfWidth - trayTop));
    drawTopActuator(position, handle);
    const paint = ctx.createLinearGradient(0, position - pistonHalfWidth, 0, position + pistonHalfWidth);
    paint.addColorStop(0, '#373f34');
    paint.addColorStop(.79, '#676b55');
    paint.addColorStop(1, '#9d997a');
    roundedRect(chamber.left, position - pistonHalfWidth, width, 2 * pistonHalfWidth, .09, paint, '#838671');
    drawRubberSide(chamber.left, -1);
    drawRubberSide(trayRight, 1);
    roundedRect(chamber.left, position + pistonHalfWidth - .12, width, .12, .035, '#252925', '#535d54');
    drawPlateHandle(handle);
    return;
  }
  if (stackGame) {
    const rightWall = position - pistonHalfWidth;
    const worldLeft = -offsetX / scaleX;
    const worldRight = (board.width - offsetX) / scaleX;
    const worldTop = -offsetY / scale;
    const worldBottom = (board.height - offsetY) / scale;
    const css = ratio / scale;
    const jawW = Math.max(.34, 14 * css);
    const deckH = Math.max(.42, 18 * css);
    const lip = Math.max(.12, 5 * css);

    ctx.save();
    // 1. Recessed drop-chute cutout shadow ONLY beneath the open floor gap(s) in the full-screen optical bench.
    const drawCutout = (x0, x1) => {
      if (x1 - x0 <= .05) return;
      const chute = ctx.createLinearGradient(0, chamber.floor, 0, worldBottom);
      chute.addColorStop(0, 'rgba(6, 10, 9, 0.42)');
      chute.addColorStop(.55, 'rgba(5, 8, 7, 0.58)');
      chute.addColorStop(1, 'rgba(3, 5, 4, 0.78)');
      ctx.fillStyle = chute;
      ctx.fillRect(x0, chamber.floor, x1 - x0, Math.max(0, worldBottom - chamber.floor));
      ctx.strokeStyle = 'rgba(148, 168, 156, 0.25)';
      ctx.lineWidth = Math.max(.018, 1.1 * css);
      ctx.beginPath();
      ctx.moveTo(x0, chamber.floor); ctx.lineTo(x0, worldBottom);
      ctx.moveTo(x1, chamber.floor); ctx.lineTo(x1, worldBottom);
      ctx.stroke();
    };
    if (archGate && archGate2) {
      drawCutout(archGate[0], archGate[1]);
      drawCutout(archGate2[0], archGate2[1]);
    } else if (archGate) {
      drawCutout(archGate[0], archGate[1]);
    } else {
      drawCutout(chamber.left, rightWall);
    }

    // 2. Machined horizontal bench floor-deck beams & central masonry pier anchoring the abutments.
    const drawDeckBeam = (x0, x1) => {
      const w = x1 - x0;
      if (w <= .04) return;
      const g = ctx.createLinearGradient(0, chamber.floor, 0, chamber.floor + deckH);
      g.addColorStop(0, '#5a6152');
      g.addColorStop(.28, '#363c33');
      g.addColorStop(1, '#1d221e');
      roundedRect(x0, chamber.floor, w, deckH, .04, g, '#888c79');
      // Subtle recessed rail channel + hex bolts along the deck beam.
      ctx.fillStyle = '#151916';
      ctx.fillRect(x0 + .08, chamber.floor + deckH * .52, Math.max(0, w - .16), deckH * .22);
      const boltStep = 1.6;
      ctx.fillStyle = '#9aa08c';
      for (let bx = x0 + .55; bx < x1 - .35; bx += boltStep) {
        ctx.beginPath();
        ctx.arc(bx, chamber.floor + deckH * .63, Math.max(.04, 2 * css), 0, Math.PI * 2);
        ctx.fill();
      }
    };
    if (archGate && archGate2) {
      drawDeckBeam(worldLeft, archGate[0]);
      drawDeckBeam(archGate[1], archGate2[0]);
      drawDeckBeam(archGate2[1], worldRight);
    } else if (archGate) {
      drawDeckBeam(worldLeft, archGate[0]);
      drawDeckBeam(archGate[1], worldRight);
    } else {
      drawDeckBeam(worldLeft, chamber.left);
      drawDeckBeam(rightWall, worldRight);
    }

    // 3. In-game machined retaining fixtures (threaded brass leadscrews + collars) holding the fixed puzzle width!
    const drawLeadscrew = (x0, x1, cy, heavy = false) => {
      const len = x1 - x0;
      if (len <= .08) return;
      const r = heavy ? .19 : .125;
      const shaft = ctx.createLinearGradient(0, cy - r, 0, cy + r);
      shaft.addColorStop(0, '#5d4a26');
      shaft.addColorStop(.28, '#d4af64');
      shaft.addColorStop(.55, '#9d7d3d');
      shaft.addColorStop(1, '#3e3117');
      ctx.fillStyle = shaft;
      ctx.fillRect(x0, cy - r, len, r * 2);
      // Crisp diagonal leadscrew thread pitch lines.
      ctx.strokeStyle = 'rgba(32, 24, 10, 0.55)';
      ctx.lineWidth = Math.max(.018, 1 * css);
      const pitch = heavy ? .22 : .18;
      ctx.beginPath();
      for (let tx = x0 + .06; tx < x1 - .06; tx += pitch) {
        ctx.moveTo(tx, cy - r);
        ctx.lineTo(tx + pitch * .45, cy + r);
      }
      ctx.stroke();
      // Subtle top specular highlight along the brass shaft.
      ctx.strokeStyle = 'rgba(255, 236, 178, 0.34)';
      ctx.lineWidth = Math.max(.014, .8 * css);
      ctx.beginPath();
      ctx.moveTo(x0, cy - r * .55);
      ctx.lineTo(x1, cy - r * .55);
      ctx.stroke();
    };
    const drawCollar = (x, cy, side, heavy = false) => {
      const cw = heavy ? .42 : .30;
      const ch = heavy ? .68 : .50;
      const cx = side === 'left' ? x - cw : x;
      const g = ctx.createLinearGradient(0, cy - ch * .5, 0, cy + ch * .5);
      g.addColorStop(0, '#62695b');
      g.addColorStop(.5, '#3b4137');
      g.addColorStop(1, '#232822');
      roundedRect(cx, cy - ch * .5, cw, ch, .04, g, '#8e937f');
      // Mounting hex bolts on collar
      ctx.fillStyle = '#c8c4a4';
      const br = Math.max(.032, 1.6 * css);
      for (const dy of [-ch * .3, ch * .3]) {
        ctx.beginPath();
        ctx.arc(cx + cw * .5, cy + dy, br, 0, Math.PI * 2);
        ctx.fill();
      }
    };

    const jawTop = Math.max(worldTop, trayTop);
    const jawH = chamber.floor - jawTop + deckH;
    const screwYs = [
      jawTop + (chamber.floor - jawTop) * .30,
      jawTop + (chamber.floor - jawTop) * .76
    ];
    // Left retaining jaw leadscrews (extending from left viewport edge to left jaw)
    const leftBack = chamber.left - jawW;
    if (leftBack - worldLeft > .12) {
      for (const sy of screwYs) {
        drawLeadscrew(worldLeft, leftBack, sy, false);
        drawCollar(leftBack, sy, 'left', false);
      }
    }
    // Right retaining jaw leadscrews (or heavy hydraulic vise ram on #9 The Squeeze)
    const rightBack = rightWall + jawW;
    if (worldRight - rightBack > .12) {
      if (currentPuzzle?.layout.lockedVise) {
        const midY = (jawTop + chamber.floor) * .56;
        drawLeadscrew(rightBack, worldRight, midY, true);
        drawCollar(rightBack, midY, 'right', true);
      } else {
        for (const sy of screwYs) {
          drawLeadscrew(rightBack, worldRight, sy, false);
          drawCollar(rightBack, sy, 'right', false);
        }
      }
    }

    // 4. Heavy machined anodized steel retaining jaws + rubber friction liners + abutment caps.
    drawShutter(now, jawW);
    const jawGradL = ctx.createLinearGradient(chamber.left - jawW, 0, chamber.left, 0);
    jawGradL.addColorStop(0, '#3a4136');
    jawGradL.addColorStop(.55, '#596152');
    jawGradL.addColorStop(1, '#787e6c');
    roundedRect(chamber.left - jawW, jawTop, jawW, jawH, .045, jawGradL, '#969b86');

    const jawGradR = ctx.createLinearGradient(rightWall, 0, rightWall + jawW, 0);
    jawGradR.addColorStop(0, '#787e6c');
    jawGradR.addColorStop(.45, '#596152');
    jawGradR.addColorStop(1, '#3a4136');
    roundedRect(rightWall, jawTop, jawW, jawH, .045, jawGradR, '#969b86');

    drawRubberSide(chamber.left, -1);
    drawRubberSide(rightWall, 1);

    // Subtle etched vernier calibration ticks on the outer faces of both jaws.
    ctx.strokeStyle = 'rgba(214, 224, 206, 0.30)';
    ctx.lineWidth = Math.max(.015, 1 * css);
    ctx.beginPath();
    const vStart = Math.ceil(jawTop * 2) / 2;
    for (let vy = vStart; vy <= chamber.floor - .1; vy += .5) {
      const major = Math.abs(vy - Math.round(vy)) < .01;
      const len = major ? jawW * .44 : jawW * .24;
      ctx.moveTo(chamber.left - jawW + .02, vy);
      ctx.lineTo(chamber.left - jawW + .02 + len, vy);
      ctx.moveTo(rightWall + jawW - .02, vy);
      ctx.lineTo(rightWall + jawW - .02 - len, vy);
    }
    ctx.stroke();

    // Machined end-cap corner brackets at the top & bottom of the retaining jaws.
    const arm = Math.min(.48, (rightWall - chamber.left) * .07);
    const thick = Math.max(.05, 2 * css);
    const bxL = chamber.left - jawW - .02;
    const bxR = rightWall + jawW + .02;
    const byT = jawTop - .02;
    const byB = chamber.floor + lip + .04;
    ctx.strokeStyle = '#aeb49e';
    ctx.lineWidth = thick;
    ctx.lineCap = 'square';
    ctx.beginPath();
    ctx.moveTo(bxL, byT + arm); ctx.lineTo(bxL, byT); ctx.lineTo(bxL + arm, byT);
    ctx.moveTo(bxR - arm, byT); ctx.lineTo(bxR, byT); ctx.lineTo(bxR, byT + arm);
    ctx.moveTo(bxL, byB - arm); ctx.lineTo(bxL, byB); ctx.lineTo(bxL + arm, byB);
    ctx.moveTo(bxR - arm, byB); ctx.lineTo(bxR, byB); ctx.lineTo(bxR, byB - arm);
    ctx.stroke();

    // 5. Minimal held-disc staging slot: hidden at t=0 when empty, revealed with 3-socket capacity frame once a disc is in hand!
    stackRackSlots.length = 0;
    const availRight = worldRight - (rightWall + jawW);
    if (canPlaceInPuzzle() && stackHand.length > 0) {
      const mobileRack = availRight <= 1.85;
      const slotCount = MAX_STACK_HAND;
      const socketR = mobileRack ? .44 : .58;
      const slotPitch = mobileRack ? 1.12 : 1.44;
      const rackW = mobileRack ? slotPitch * slotCount + .38 : 1.42;
      const rackH = mobileRack ? 1.12 : slotPitch * slotCount + .38;
      const rackX = mobileRack
        ? (chamber.left + rightWall) * .5 - rackW * .5
        : rightWall + jawW + .42;
      const rackY = mobileRack
        ? jawTop + .18
        : jawTop + (chamber.floor - jawTop) * .52 - rackH * .5;
      const rg = ctx.createLinearGradient(rackX, rackY, rackX + rackW, rackY);
      rg.addColorStop(0, '#1e2520e8');
      rg.addColorStop(.5, '#151b17e8');
      rg.addColorStop(1, '#1c221ee8');
      roundedRect(rackX, rackY, rackW, rackH, .14, rg, '#c89e52cc');
      if (!mobileRack) {
        ctx.fillStyle = '#50574a';
        ctx.fillRect(rightWall + jawW, rackY + rackH * .5 - .09, rackX - (rightWall + jawW) + .04, .18);
      }
      for (let s = 0; s < slotCount; s++) {
        const cx = mobileRack ? rackX + .19 + slotPitch * (s + .5) : rackX + rackW * .5;
        const cy = mobileRack ? rackY + rackH * .5 : rackY + .19 + slotPitch * (s + .5);
        const item = stackHand[s];
        const sg = ctx.createRadialGradient(cx, cy, .05, cx, cy, socketR);
        sg.addColorStop(0, item ? (s === 0 ? 'rgba(130, 198, 174, 0.24)' : 'rgba(92, 130, 118, 0.14)') : 'rgba(20, 28, 24, 0.35)');
        sg.addColorStop(1, 'rgba(10, 14, 12, 0.88)');
        ctx.fillStyle = sg;
        ctx.beginPath();
        ctx.arc(cx, cy, socketR, 0, Math.PI * 2);
        ctx.fill();
        ctx.save();
        ctx.strokeStyle = !item ? 'rgba(146, 158, 146, 0.32)'
          : s === 0 ? 'rgba(232, 192, 110, 0.88)' : 'rgba(218, 184, 108, 0.44)';
        ctx.lineWidth = Math.max(.024, 1.3 * css);
        ctx.stroke();
        ctx.restore();
        if (!item) continue;
        stackRackSlots.push({ index: s, cx, cy, r: socketR });
        const sr = Math.min(socketR * .86, item.radius * (mobileRack ? .56 : .68));
        const dg = ctx.createRadialGradient(cx - sr * .32, cy - sr * .32, sr * .08, cx, cy, sr);
        if (item.heavy) {
          dg.addColorStop(0, '#fff0b8');
          dg.addColorStop(.45, '#d4a348');
          dg.addColorStop(1, '#5c4114');
        } else if (item.soft) {
          dg.addColorStop(0, '#dcf8f2');
          dg.addColorStop(.52, '#6cb0a6');
          dg.addColorStop(1, '#2b524d');
        } else {
          dg.addColorStop(0, '#c8e4de');
          dg.addColorStop(.52, '#5c7c77');
          dg.addColorStop(1, '#263634');
        }
        ctx.fillStyle = dg;
        ctx.beginPath();
        ctx.arc(cx, cy, sr, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = item.heavy ? '#f7d382' : item.soft ? '#a8ebe0' : 'rgba(206, 232, 224, 0.65)';
        ctx.lineWidth = Math.max(.024, 1.2 * css);
        ctx.stroke();
      }
    }

    // 5b. Chute Flush Gauge inside open chute for Unclog (The Jammed Silo)
    if (stackRound && currentPuzzle?.goal.type === 'unclog' && archGate && !archGate2) {
      const minDrops = currentPuzzle.goal.minDrops || 8;
      let dynCount = 0;
      for (const d of experiment.disks) if (!d.hidden && !d.pinned) dynCount++;
      const dropped = Math.max(0, stackRound.initial - (dynCount + stackRound.removed));
      const gMid = (archGate[0] + archGate[1]) * .5;
      const gateSpan = Math.max(1, archGate[1] - archGate[0]);
      // Downward flow chevron below chute opening
      ctx.save();
      ctx.strokeStyle = dropped >= minDrops ? 'rgba(125, 229, 166, 0.85)' : 'rgba(182, 214, 196, 0.48)';
      ctx.lineWidth = Math.max(.028, 1.5 * css);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(gMid - .22, chamber.floor + .18);
      ctx.lineTo(gMid, chamber.floor + .34);
      ctx.lineTo(gMid + .22, chamber.floor + .18);
      ctx.stroke();
      const pitch = Math.min(.36, (gateSpan - .4) / minDrops);
      const sockR = Math.min(.115, pitch * .34);
      const startX = gMid - ((minDrops - 1) * pitch) * .5;
      const gaugeY = chamber.floor + .60;
      for (let i = 0; i < minDrops; i++) {
        const sx = startX + i * pitch;
        const lit = i < dropped;
        ctx.beginPath();
        ctx.arc(sx, gaugeY, sockR, 0, Math.PI * 2);
        if (lit) {
          ctx.fillStyle = '#7de5a6';
          ctx.shadowColor = '#7de5a6';
          ctx.shadowBlur = 7 * ratio;
          ctx.fill();
          ctx.shadowBlur = 0;
        } else {
          ctx.fillStyle = '#121714';
          ctx.fill();
          ctx.strokeStyle = 'rgba(146, 168, 154, 0.45)';
          ctx.lineWidth = Math.max(.018, 1 * css);
          ctx.stroke();
        }
      }
      ctx.restore();
    }

    // 6. Diegetic recessed calibration pips on the right jaw for Excavate, Rescue & Unclog.
    if (stackRound && currentPuzzle && (currentPuzzle.goal.type === 'excavate' || currentPuzzle.goal.type === 'rescue' || currentPuzzle.goal.type === 'unclog')) {
      const g = currentPuzzle.goal;
      const isExc = g.type === 'excavate';
      const isUnc = g.type === 'unclog';
      const totalPips = isExc ? g.gold : isUnc ? g.bronze : g.silver;
      const pipR = Math.min(.14, jawW * .34);
      const pitch = Math.min(.52, (chamber.floor - jawTop - 1.4) / Math.max(4, totalPips + 1));
      const baseY = chamber.floor - .85;
      const px = rightWall + jawW * .5;
      ctx.save();
      ctx.font = `600 ${Math.max(.16, 8.5 * css)}px "IBM Plex Mono", ui-monospace, monospace`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      ctx.fillStyle = 'rgba(176, 196, 184, 0.68)';
      ctx.fillText(isExc ? 'GOAL' : isUnc ? 'PULLS' : 'MOVES', px, baseY - (totalPips - 1) * pitch - pipR - .16);
      ctx.restore();
      for (let i = 0; i < totalPips; i++) {
        const py = baseY - i * pitch;
        let lit = false;
        let tierColor = '#d98a54';
        if (isExc) {
          const n = i + 1;
          lit = stackRound.removed >= n;
          tierColor = n > g.silver ? '#ffd264' : n > g.bronze ? '#d4dfe6' : '#d98a54';
        } else if (isUnc) {
          const rem = Math.max(0, totalPips - stackRound.removed);
          lit = i < rem;
          tierColor = i < g.gold ? '#ffd264' : i < g.silver ? '#d4dfe6' : '#d98a54';
        } else {
          // Rescue move budget pips: 2 gold + remaining silver, dimming as moves are spent
          const rem = totalPips - stackRound.removed;
          lit = i < rem;
          tierColor = i < g.gold ? '#ffd264' : '#d4dfe6';
        }
        ctx.beginPath();
        ctx.arc(px, py, pipR, 0, Math.PI * 2);
        if (lit) {
          ctx.fillStyle = tierColor;
          ctx.shadowColor = tierColor;
          ctx.shadowBlur = 8 * ratio;
          ctx.fill();
          ctx.shadowBlur = 0;
        } else {
          ctx.fillStyle = '#141916';
          ctx.fill();
          ctx.strokeStyle = 'rgba(146, 158, 146, 0.45)';
          ctx.lineWidth = Math.max(.018, 1 * css);
          ctx.stroke();
        }
      }
    }
    ctx.restore();
    return;
  }
  const x = position;
  const handle = plateHandle(x);
  // Subtle recessed dark press bay behind the piston.
  ctx.fillStyle = '#0e120f99';
  ctx.fillRect(x + pistonHalfWidth, trayTop, stanchionX - (x + pistonHalfWidth), chamber.floor - trayTop);
  drawActuator(x, handle, stanchionX);
  drawShutter(now, jawWidth);

  // Exterior anodized left vise jaw (flush to chamber.left, never overlapping discs).
  if (!leftJawPaint) {
    leftJawPaint = ctx.createLinearGradient(chamber.left - jawWidth, 0, chamber.left, 0);
    leftJawPaint.addColorStop(0, '#32372f');
    leftJawPaint.addColorStop(.72, '#5a6050');
    leftJawPaint.addColorStop(1, '#9d9d86');
  }
  roundedRect(chamber.left - jawWidth, trayTop, jawWidth, chamber.floor - trayTop, .04, leftJawPaint, '#7d816f');

  // Matching exterior right press stanchion anchoring the actuator spring.
  if (!rightPostPaint) {
    rightPostPaint = ctx.createLinearGradient(stanchionX, 0, housingRight, 0);
    rightPostPaint.addColorStop(0, '#7c806d');
    rightPostPaint.addColorStop(.35, '#4b5144');
    rightPostPaint.addColorStop(1, '#2a2f28');
  }
  roundedRect(stanchionX, trayTop, jawWidth, chamber.floor - trayTop, .04, rightPostPaint, '#757968');

  ctx.lineWidth = .028;
  ctx.save();
  ctx.translate(x, 0);
  if (!pistonPaint) {
    pistonPaint = ctx.createLinearGradient(-pistonHalfWidth, 0, pistonHalfWidth, 0);
    pistonPaint.addColorStop(0, '#9d997a');
    pistonPaint.addColorStop(.21, '#676b55');
    pistonPaint.addColorStop(1, '#373f34');
  }
  roundedRect(-pistonHalfWidth, trayTop, 2 * pistonHalfWidth, chamber.floor - trayTop, .09, pistonPaint, '#838671');
  if (gesture?.mode === 'pressure') {
    if (!pistonGlowPaint) {
      pistonGlowPaint = ctx.createLinearGradient(-pistonHalfWidth, 0, -pistonHalfWidth + .14, 0);
      pistonGlowPaint.addColorStop(0, 'rgba(255, 224, 150, 0.58)');
      pistonGlowPaint.addColorStop(1, 'rgba(255, 224, 150, 0)');
    }
    roundedRect(-pistonHalfWidth, trayTop, .14, chamber.floor - trayTop, .05, pistonGlowPaint);
  }
  ctx.restore();
  drawRubberSide(chamber.left, -1);
  drawRubberSide(x - pistonHalfWidth, 1);
  drawPlateHandle(handle);
}

function drawPlateHandle(handle) {
  const { x: gripX, y: gripY, size } = handle;
  const active = gesture?.mode === 'pressure';
  roundedRect(gripX - size / 2, gripY - size * .36, size, size * .72, size * .18,
    active ? '#6d5227' : '#3a3728', active ? '#ffdb91' : '#a69a6e');
  if (active) {
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '600 ' + size * .31 + 'px system-ui';
    const badgeX = pusherAxis === 'y'
      ? Math.min(trayRight - size * .6, gripX + size * 1.15)
      : Math.max(chamber.left + size * .58, gripX - size * 1.18);
    roundedRect(badgeX - size * .49, gripY - size * .31, size * .98, size * .62,
      size * .24, '#1b1812eb', '#d4a359');
    ctx.fillStyle = '#ffdf9b';
    ctx.fillText(pressure.value + '%', badgeX, gripY);
  }
  const barColor = active ? '#ffe9ba' : '#efd29a';
  for (const mark of [-.14, 0, .14]) {
    if (pusherAxis === 'y') {
      roundedRect(gripX - size * .22, gripY + mark * size - size * .024,
        size * .44, size * .048, size * .024, barColor);
    } else {
      roundedRect(gripX + mark * size - size * .024, gripY - size * .17,
        size * .048, size * .34, size * .024, barColor);
    }
  }
}

// A plane face with a narrow polished bevel under a long, off-axis light.
const glassSize = 128;
const glassOffsets = [-.10, -.05, 0, .05, .10];
function createGlassFace(g, lightOffset, band) {
  const size = glassSize;
  const image = g.createImageData(size, size);
  const faceBrightness = 22 + 166 * Math.exp(-((.48 + lightOffset) ** 2) / .021 - .55 ** 2 / .44)
    + 64 * Math.exp(-(.35 ** 2) / .20 - .67 ** 2 / .08) + 46 * .04;
  for (let row = 0; row < size; row++) {
    for (let col = 0; col < size; col++) {
      const x = (2 * col + 1) / size - 1;
      const y = (2 * row + 1) / size - 1;
      const radiusSquared = x*x + y*y;
      if (radiusSquared >= 1) continue;
      const i = 4 * (row * size + col);
      if (radiusSquared <= .855625) {
        image.data[i] = image.data[i+1] = image.data[i+2] = faceBrightness;
        image.data[i+3] = 14;
        continue;
      }
      const radius = Math.sqrt(radiusSquared);
      const bevel = Math.max(0, (radius - .925) / .075);
      const tilt = bevel * 1.42;
      const normalZ = Math.cos(tilt);
      const radialReflection = 2 * normalZ * Math.sin(tilt) / Math.max(.001, radius);
      const rx = x * radialReflection;
      const ry = y * radialReflection;
      const strip = Math.exp(-((rx + .32 * ry + .48 + lightOffset) ** 2) / .021
        - ((ry + .55) ** 2) / .44);
      const bounce = Math.exp(-((rx - .35) ** 2) / .20 - ((ry - .67) ** 2) / .08);
      const fresnel = .04 + .96 * (1 - normalZ) ** 5;
      const edge = bevel * (1 - bevel);
      const brightness = 22 + 166 * strip + 64 * bounce + 46 * fresnel;
      image.data[i] = brightness;
      image.data[i+1] = brightness + 37 * edge;
      image.data[i+2] = brightness + 25 * edge;
      const coverage = Math.min(1, (1-radius) * size / 2);
      image.data[i+3] = 255 * coverage * (.055 + .88 * Math.sqrt(bevel));
    }
  }
  g.putImageData(image, band * size, 0);
}

let glassSprites;
function getGlassSprites() {
  if (!glassSprites) {
    glassSprites = document.createElement('canvas');
    glassSprites.width = glassSize * glassOffsets.length;
    glassSprites.height = glassSize;
    const context = glassSprites.getContext('2d');
    glassOffsets.forEach((offset, band) => createGlassFace(context, offset, band));
  }
  return glassSprites;
}
function clipDiskContacts(disk, x, y) {
  const { diskLoads, loadCounts, maxLoads } = experiment;
  const start = disk.slot * maxLoads * 4;
  const end = start + loadCounts[disk.slot] * 4;
  const span = 2 * disk.radius;
  for (let k = start; k < end; k += 4) {
    const nx = diskLoads[k], ny = diskLoads[k + 1];
    const edge = Math.hypot(nx, ny);
    if (!(edge > 0 && edge < .999)) continue;
    const fx = x + nx * disk.radius, fy = y + ny * disk.radius;
    const alongX = nx / edge * span, alongY = ny / edge * span;
    ctx.beginPath();
    ctx.moveTo(fx - alongY, fy + alongX);
    ctx.lineTo(fx + alongY, fy - alongX);
    ctx.lineTo(fx + alongY - 2 * alongX, fy - alongX - 2 * alongY);
    ctx.lineTo(fx - alongY - 2 * alongX, fy + alongX - 2 * alongY);
    ctx.closePath();
    ctx.clip();
  }
}

// Horizontal guides are etched into the backdrop rather than printed on top of the
// heap: a dark cut, a lit lower lip and the tint sitting in the groove. They break at
// every disc silhouette, so a guide reads as part of the wall behind the pile.
// The tier he has actually earned on this level, not the one this attempt has reached:
// a fresh attempt after gold used to advertise BRONZE again.
function heldMedal(puzzle) {
  let stored = 0, best = 0;
  try {
    if (typeof localStorage !== 'undefined') {
      const medals = JSON.parse(localStorage.getItem('force-chains-puzzle-medals') || '{}');
      const records = JSON.parse(localStorage.getItem('force-chains-puzzle-records') || '{}');
      stored = Number(medals?.[puzzle.id]) || 0;
      best = Number(records?.[puzzle.id]) || 0;
    }
  } catch { stored = 0; best = 0; }
  // The medal store and the record store are written by different paths, and one can lag
  // or be wiped while the other survives. A saved best above a tier's threshold is proof
  // the tier was earned, so derive it and take whichever is higher.
  const derived = best > 0 && typeof puzzleCatalog?.medalFor === 'function'
    ? puzzleCatalog.medalFor(puzzle, best) : 0;
  return Math.max(stored, derived, stackRound?.medal || 0);
}

function guideSpans(y, x0, x1) {
  const spans = [];
  for (const d of experiment.disks) {
    if (d.hidden) continue;
    const p = d.body.getPosition();
    const dy = y - p.y;
    if (Math.abs(dy) >= d.radius) continue;
    const half = Math.sqrt(d.radius * d.radius - dy * dy);
    spans.push([p.x - half, p.x + half]);
  }
  if (!spans.length) return [[x0, x1]];
  spans.sort((a, b) => a[0] - b[0]);
  const out = [];
  let cursor = x0;
  for (const [a, b] of spans) {
    if (b <= cursor) continue;
    if (a > cursor) out.push([cursor, Math.min(a, x1)]);
    cursor = Math.max(cursor, b);
    if (cursor >= x1) return out;
  }
  if (cursor < x1) out.push([cursor, x1]);
  return out;
}

function etchGuideY(y, x0, x1, tint, grooveW = .03, tintW = .016) {
  const spans = guideSpans(y, x0, x1);
  ctx.save();
  ctx.lineCap = 'butt';
  for (const [a, b] of spans) {
    if (b - a < .01) continue;
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.55)';
    ctx.lineWidth = grooveW * 1.7;
    ctx.beginPath();
    ctx.moveTo(a, y + grooveW * .35);
    ctx.lineTo(b, y + grooveW * .35);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.10)';
    ctx.lineWidth = grooveW * .6;
    ctx.beginPath();
    ctx.moveTo(a, y - grooveW * .55);
    ctx.lineTo(b, y - grooveW * .55);
    ctx.stroke();
    ctx.strokeStyle = tint;
    ctx.lineWidth = tintW;
    ctx.beginPath();
    ctx.moveTo(a, y);
    ctx.lineTo(b, y);
    ctx.stroke();
  }
  ctx.restore();
}

function drawDisk(disk, x, y, raised = 0, opacity = 1) {
  const r = disk.radius * (1 + raised * .18);
  const clip = experiment?.realisticDisks && !raised && !disk.hidden && experiment.disks[disk.slot] === disk;
  const decorated = raised || opacity !== 1 || clip;
  if (decorated) {
    ctx.save();
    ctx.globalAlpha = opacity;
    if (clip) clipDiskContacts(disk, x, y);
  }
  const lightBand = Math.max(0, Math.min(glassOffsets.length - 1, Math.floor((x - chamber.left) / (trayRight - chamber.left) * glassOffsets.length)));
  if (stackGame && !raised && stackPrevLiftedIds.has(disk.id)) {
    const tint = ctx.createRadialGradient(x - r * .18, y - r * .18, r * .1, x, y, r * .98);
    tint.addColorStop(0, 'rgba(218, 138, 86, 0.16)');
    tint.addColorStop(.78, 'rgba(206, 122, 74, 0.22)');
    tint.addColorStop(1, 'rgba(232, 148, 92, 0.34)');
    ctx.fillStyle = tint;
    ctx.beginPath();
    ctx.arc(x, y, r * .97, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.drawImage(getGlassSprites(), lightBand * glassSize, 0, glassSize, glassSize, x - r, y - r, 2 * r, 2 * r);
  if (!raised && disk.angle) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(disk.angle);
    ctx.beginPath();
    ctx.arc(0, 0, r * .93, -.28, .28);
    ctx.lineWidth = r * .045;
    ctx.strokeStyle = '#ffffff19';
    ctx.stroke();
    ctx.restore();
  }
  if (raised) {
    ctx.beginPath();
    ctx.arc(x, y, r * .98, 0, 2 * Math.PI);
    ctx.strokeStyle = '#ffda89';
    ctx.lineWidth = .035;
    ctx.stroke();
  }
  if (decorated) ctx.restore();
}

function updateOpticalTiles(now) {
  const moving = simulationMoving();
  const started = performance.now();
  const tileImage = moving ? motionImages[motionLevel] : image;
  const size = tileImage.width;
  if (texture.width !== textureSize * atlasColumns) {
    texture.width = textureSize * atlasColumns;
    texture.height = textureSize * Math.ceil(trayCapacity / atlasColumns);
  }
  for (let index = refinementIndex; index < experiment.disks.length; index++) {
    const disk = experiment.disks[index];
    const count = experiment.loadCounts[index];
    if (disk.hidden || (!count && filters.baseline < .002)) {
      tileOwners[index] = null;
      continue;
    }
    let cached = cpuStress.get(disk);
    if (count && (cached?.revision !== stressRevision || cached.size !== size)) {
      const reuse = cached?.size === size ? cached.stress : undefined;
      cached = { revision: stressRevision, size, stress: forceOptics.computePackedStress(size, experiment.diskLoads, disk.slot * experiment.maxLoads * 4, count, reuse, experiment.realisticDisks) };
      cpuStress.set(disk, cached);
    }
    forceOptics.renderPolarized(tileImage.data, size, count ? cached.stress : null, filters);
    exposure.putImageData(tileImage, index % atlasColumns * textureSize, Math.floor(index / atlasColumns) * textureSize);
    tileOwners[index] = disk;
    tileSizes[index] = size;
    if (index + 1 < experiment.disks.length && performance.now() - started >= 3) {
      refinementIndex = index + 1;
      if (moving) lastOpticsAt = now - opticsInterval / 2;
      return;
    }
  }
  refinementIndex = 0;
  if (moving) {
    const cost = performance.now() - started;
    if ((cost > 5 || frameInterval > 24) && motionLevel > 0) motionLevel--;
    else if (cost < 2 && frameInterval < 19 && motionLevel < motionImages.length - 1) motionLevel++;
    opticsInterval = frameInterval > 24 ? 1000 / 18 : 1000 / 30;
  }
  opticsDirty = false;
  lastOpticsAt = now;
}

function drawForces(now) {
  if (renderGpuOptics) {
    if (!opticsDirty) return;
    const resolution = renderGpuOptics.hasStressAtlas ? 1 : Math.min(1, 1.5 / ratio);
    if (stackGame) {
      sceneOptions.left = -offsetX / scaleX;
      sceneOptions.right = (board.width - offsetX) / scaleX;
      sceneOptions.top = -offsetY / scale;
      sceneOptions.floor = (board.height - offsetY) / scale;
    } else {
      sceneOptions.left = chamber.left;
      sceneOptions.right = chamberInnerRight();
      sceneOptions.top = trayTop;
      sceneOptions.floor = chamber.floor;
    }
    sceneOptions.lens = lens;
    sceneOptions.moving = simulationMoving();
    refreshStructuralTension(now);
    sceneOptions.prevLifted = stackGame && stackPrevLiftedIds.size ? stackPrevLiftedIds : null;
    sceneOptions.strainedIds = stackGame && stackStrainedIds.size ? stackStrainedIds : null;
    sceneOptions.time = now * .001;
    let onboardingId = -1;
    if (stackGame && currentPuzzle?.id === 'vault' && stackRound &&
        stackRound.removed === 0 && stackRound.placed === 0 && !stackRound.medal && !stackRound.collapsed && !stackHand.length) {
      let bestScore = Infinity;
      for (const d of experiment.disks) {
        if (d.hidden || d.pinned) continue;
        const p = d.body.getPosition();
        const sc = (experiment.loadCounts[d.slot] || 0) * 10 + p.y;
        if (sc < bestScore) { bestScore = sc; onboardingId = d.id; }
      }
    }
    sceneOptions.onboardingId = onboardingId;
    if (renderGpuOptics(ctx, experiment, filters, scaleX, scale, offsetX, offsetY, resolution, gpuScene ? sceneOptions : null)) {
      opticsDirty = Boolean(renderGpuOptics.pending) || Boolean(sceneOptions.strainedIds?.size);
      return;
    }
    disableGpuOptics();
    // The fallback composites onto the board during its next redraw.
    requestFrame();
    return;
  }
  if (opticsDirty && now - lastOpticsAt >= opticsInterval - 1) updateOpticalTiles(now);

  ctx.save();
  ctx.globalCompositeOperation = 'screen';
  for (const disk of experiment.disks) {
    const slot = disk.slot;
    if (disk.hidden || tileOwners[slot] !== disk) continue;
    const size = tileSizes[slot];
    const { x, y } = disk.body.getPosition();
    const r = disk.radius;
    if (experiment.realisticDisks) {
      ctx.save();
      clipDiskContacts(disk, x, y);
    }
    ctx.drawImage(texture, slot % atlasColumns * textureSize, Math.floor(slot / atlasColumns) * textureSize, size, size,
      x - r, y - r, 2 * r, 2 * r);
    if (experiment.realisticDisks) ctx.restore();
  }
  ctx.restore();
}

function disableGpuOptics() {
  opticalLayer.hidden = true;
  renderGpuOptics = null;
  gpuScene = false;
  stage.classList?.remove('gpu-scene');
  refinementIndex = 0;
  opticsDirty = true;
}

function activeGhostOverlay() {
  const activeFriend = friendGhost && (!friendGhost.level || friendGhost.level === currentPuzzle?.id) ? friendGhost : null;
  const silhouette = activeFriend?.silhouette || (showWrGhost && currentPuzzle ? globalRecords[currentPuzzle.id]?.wrSilhouette : null);
  if (!silhouette?.length) return null;
  const scoreBadge = activeFriend && currentPuzzle ? `Friend ${formatGlobalScore(currentPuzzle, activeFriend.score)}` : '';
  return { silhouette, isFriend: Boolean(activeFriend), scoreBadge };
}

function drawGhostSilhouette(targetCtx, silhouette, isFriend, cssScale = 1, scoreBadge = '') {
  if (!targetCtx || !silhouette?.length) return;
  targetCtx.save();
  targetCtx.strokeStyle = isFriend ? 'rgba(255, 214, 122, 0.42)' : 'rgba(184, 228, 245, 0.34)';
  targetCtx.fillStyle = isFriend ? 'rgba(255, 214, 122, 0.06)' : 'rgba(184, 228, 245, 0.06)';
  targetCtx.lineWidth = Math.max(.022, 1.1 * cssScale);
  let topX = 0, topY = Infinity;
  for (const [gx, gy, gr] of silhouette) {
    targetCtx.beginPath();
    targetCtx.arc(gx, gy, gr, 0, Math.PI * 2);
    targetCtx.fill();
    targetCtx.stroke();
    if (gy - gr < topY) { topY = gy - gr; topX = gx; }
  }
  if (isFriend && scoreBadge && Number.isFinite(topY)) {
    targetCtx.font = `600 ${Math.max(.22, 10 * cssScale)}px "IBM Plex Mono", ui-monospace, monospace`;
    targetCtx.textAlign = 'center';
    targetCtx.textBaseline = 'bottom';
    targetCtx.fillStyle = 'rgba(255, 220, 138, 0.78)';
    targetCtx.fillText(scoreBadge, topX, topY - .12);
  }
  targetCtx.restore();
}

// Rescue affordance: what still rests on the amber keystone. Measured from live
// geometry every frame (never a stored flag), so the marker cannot claim the disc
// is free while a stone still presses on it. Null on every other goal type.
function rescueTargetState() {
  if (!stackGame || currentPuzzle?.goal?.type !== 'rescue') return null;
  const disks = experiment?.disks;
  if (!disks?.length) return null;
  const target = disks.find(d => d.isTarget && !d.hidden);
  if (!target) return null;
  const tp = target.body.getPosition();
  let resting = 0;
  for (const disk of disks) {
    if (disk === target || disk.hidden) continue;
    const p = disk.body.getPosition();
    const dy = p.y - tp.y;
    if (dy >= -0.02) continue; // +y is down: only stones above can rest on it
    const reach = (target.radius + disk.radius) * 1.06;
    if (Math.hypot(p.x - tp.x, dy) <= reach) resting++;
  }
  return { resting, x: tp.x, y: tp.y, r: target.radius };
}

function paintBoard(now, holdProgress) {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, board.width, board.height);
  ctx.setTransform(scaleX, 0, 0, scale, offsetX, offsetY);
  drawChamber(now);
  if (!gpuScene) for (const disk of experiment.disks) {
    if (disk.hidden) continue;
    const { x, y } = disk.body.getPosition();
    drawDisk(disk, x, y);
  }
  // A pull level asks for a tap, and a tap is not discoverable on a touch screen.
  // Ring the two discs that actually have nothing resting on them, for the first
  // seconds of the attempt, and stop the moment the player moves.
  stage.dataset.cue = '';
  if (stackGame && currentPuzzle && puzzleSession && puzzleSession.moveCount === 0 &&
      (currentPuzzle.goal.type === 'excavate' || currentPuzzle.goal.type === 'unclog' || currentPuzzle.goal.type === 'rescue') &&
      performance.now() - stackRoundStartedAt < 6000) {
    const free = [];
    const live = experiment.disks.filter(d => !d.hidden && !d.pinned);
    for (const disk of live) {
      if (disk.isTarget) continue;
      const p1 = disk.body.getPosition();
      let buried = false;
      for (const other of live) {
        if (other === disk) continue;
        const p2 = other.body.getPosition();
        if (p2.y >= p1.y) continue;                       // world y grows downward
        if (Math.abs(p2.x - p1.x) >= disk.radius + other.radius) continue;
        if (p1.y - p2.y >= disk.radius + other.radius) continue;
        buried = true;
        break;
      }
      if (!buried) free.push(disk);
      if (free.length >= 2) break;
    }
    const phase = (now % 1200) / 1200;
    const sway = 0.5 + 0.5 * Math.sin(phase * Math.PI * 2);
    ctx.save();
    for (const disk of free) {
      const { x, y } = disk.body.getPosition();
      ctx.strokeStyle = `rgba(255, 236, 176, ${(0.18 + 0.3 * sway).toFixed(3)})`;
      ctx.lineWidth = .045;
      ctx.beginPath();
      ctx.arc(x, y, disk.radius * (1.5 + 0.22 * sway), 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
    stage.dataset.cue = free.length ? 'pull' : '';
    if (free.length) requestFrame();
  }
  if (lens && !renderGpuOptics) drawForces(now);
  // Reactive optical-bench lighting: subtle caustic bloom behind high-stress stones & soft lamp focus under hand.
  if (stackGame && experiment?.disks?.length) {
    const rescue = rescueTargetState();
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (const disk of experiment.disks) {
      if (disk.hidden || disk.pinned) continue;
      const loads = experiment.loadCounts[disk.slot] || 0;
      if (loads < 3 && !disk.isTarget) continue;
      const { x, y } = disk.body.getPosition();
      const r = disk.radius;
      const haloR = r * (disk.isTarget ? 2.1 : 1.75);
      const glow = ctx.createRadialGradient(x, y, r * .25, x, y, haloR);
      if (disk.isTarget) {
        // The level prompt promises the glow fades once nothing rests on it.
        const buried = rescue ? rescue.resting > 0 : true;
        const alpha = buried ? 0.16 : 0.02;
        glow.addColorStop(0, `rgba(255, 206, 98, ${alpha})`);
        glow.addColorStop(1, 'rgba(255, 206, 98, 0)');
      } else {
        const intensity = Math.min(.11, (loads - 2) * .025);
        glow.addColorStop(0, `rgba(196, 224, 214, ${intensity.toFixed(3)})`);
        glow.addColorStop(1, 'rgba(196, 224, 214, 0)');
      }
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(x, y, haloR, 0, Math.PI * 2);
      ctx.fill();
    }
    if (rescue && rescue.resting > 0) {
      // Dashed "still buried" halo on the amber keystone: the picture for
      // "free it — nothing may rest on it". It disappears the moment the last
      // stone above lifts, so the goal is readable without reading the prompt.
      const css = ratio / scale;
      const still = reduceMotion.matches;
      const pulse = still ? 1 : .8 + .2 * Math.sin(now / 360);
      const alpha = Math.min(.85, .38 + .12 * rescue.resting) * pulse;
      const ring = rescue.r * (still ? 1.34 : 1.34 + .05 * Math.sin(now / 520));
      ctx.globalCompositeOperation = 'source-over';
      ctx.strokeStyle = `rgba(255, 214, 120, ${alpha.toFixed(3)})`;
      ctx.lineWidth = Math.max(.03, 2.2 * css);
      ctx.setLineDash([6.5 * css, 5.5 * css]);
      ctx.lineDashOffset = still ? 0 : -now / 46;
      ctx.beginPath();
      ctx.arc(rescue.x, rescue.y, ring, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.lineDashOffset = 0;
      ctx.globalCompositeOperation = 'lighter';
    }
    if (stackHoverPoint && canPlaceInPuzzle() && stackHand.length) {
      const lamp = ctx.createRadialGradient(stackHoverPoint.x, stackHoverPoint.y, .15, stackHoverPoint.x, stackHoverPoint.y, 2.4);
      lamp.addColorStop(0, 'rgba(168, 218, 202, 0.08)');
      lamp.addColorStop(1, 'rgba(168, 218, 202, 0)');
      ctx.fillStyle = lamp;
      ctx.beginPath();
      ctx.arc(stackHoverPoint.x, stackHoverPoint.y, 2.4, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }
  if (stackGame && !gpuScene) {
    // 2D-fallback material affordances (when WebGL2 shader materials are active, these are shaded inside the glass/metal!).
    const css = ratio / scale;
    ctx.save();
    for (const disk of experiment.disks) {
      if (disk.hidden) continue;
      if (!disk.pinned && !disk.heavy && !disk.isTarget && !disk.soft) continue;
      const { x, y } = disk.body.getPosition();
      const r = disk.radius;
      if (disk.pinned) {
        // Machined fixed steel bolt anchor (unmistakably immovable).
        const g = ctx.createRadialGradient(x - r * .28, y - r * .28, r * .08, x, y, r);
        g.addColorStop(0, '#6a726c');
        g.addColorStop(.6, '#363c38');
        g.addColorStop(1, '#1d211f');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#9aa39c';
        ctx.lineWidth = Math.max(.032, 1.8 * css);
        ctx.stroke();
        // Hex socket + cross bolt mark.
        ctx.strokeStyle = '#c5cdc6aa';
        ctx.lineWidth = Math.max(.026, 1.4 * css);
        ctx.beginPath();
        for (let k = 0; k < 6; k++) {
          const a = k * Math.PI / 3;
          const px = x + Math.cos(a) * r * .46, py = y + Math.sin(a) * r * .46;
          if (k === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
        }
        ctx.closePath();
        ctx.stroke();
      } else if (disk.heavy) {
        // Brushed-brass ballast rim & lathe ring (keeps photoelastic interior readable!).
        ctx.strokeStyle = 'rgba(242, 192, 92, 0.92)';
        ctx.lineWidth = Math.max(.058, 3.2 * css);
        ctx.beginPath();
        ctx.arc(x, y, r * .93, 0, Math.PI * 2);
        ctx.stroke();
        ctx.strokeStyle = 'rgba(255, 224, 150, 0.45)';
        ctx.lineWidth = Math.max(.022, 1.2 * css);
        ctx.beginPath();
        ctx.arc(x, y, r * .68, 0, Math.PI * 2);
        ctx.stroke();
        ctx.fillStyle = 'rgba(242, 192, 92, 0.78)';
        ctx.beginPath();
        ctx.arc(x, y, Math.max(.06, r * .13), 0, Math.PI * 2);
        ctx.fill();
      } else if (disk.soft) {
        // Pearlescent cyan-opal elastomer rim matching WebGL2 shader.
        ctx.strokeStyle = 'rgba(148, 236, 224, 0.88)';
        ctx.lineWidth = Math.max(.046, 2.5 * css);
        ctx.beginPath();
        ctx.arc(x, y, r * .93, 0, Math.PI * 2);
        ctx.stroke();
        ctx.strokeStyle = 'rgba(216, 250, 244, 0.42)';
        ctx.lineWidth = Math.max(.020, 1.1 * css);
        ctx.beginPath();
        ctx.arc(x, y, r * .68, 0, Math.PI * 2);
        ctx.stroke();
      }
      if (disk.isTarget) {
        // Golden target rescue reticle directly on the disc.
        ctx.strokeStyle = '#ffe07d';
        ctx.lineWidth = Math.max(.052, 2.6 * css);
        ctx.setLineDash([6 * css, 4 * css]);
        ctx.beginPath();
        ctx.arc(x, y, r + .08, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
        for (let k = 0; k < 4; k++) {
          const a = k * Math.PI / 2;
          ctx.beginPath();
          ctx.moveTo(x + Math.cos(a) * (r + .02), y + Math.sin(a) * (r + .02));
          ctx.lineTo(x + Math.cos(a) * (r + .20), y + Math.sin(a) * (r + .20));
          ctx.stroke();
        }
      }
    }
    ctx.restore();
  }
  if (stackGame && stackRound) {
    // Optional frosted-glass World Record OR Friend Challenge silhouette overlay!
    const ghost = activeGhostOverlay();
    if (ghost) drawGhostSilhouette(ctx, ghost.silhouette, ghost.isFriend, ratio / scale, ghost.scoreBadge);
    // Live hover contact caustics: illuminate exact contact points pressing on the hovered stone!
    if (stackHoverDisk && !stackHoverDisk.hidden && !stackHoverDisk.pinned && !gesture) {
      const hp = stackHoverDisk.body.getPosition();
      const hr = stackHoverDisk.radius;
      const cnt = experiment.loadCounts[stackHoverDisk.slot] || 0;
      if (cnt > 0) {
        const base = stackHoverDisk.slot * experiment.maxLoads * 4;
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        for (let k = 0; k < cnt; k++) {
          const nx = experiment.diskLoads[base + k * 4];
          const ny = experiment.diskLoads[base + k * 4 + 1];
          const fx = experiment.diskLoads[base + k * 4 + 2];
          const fy = experiment.diskLoads[base + k * 4 + 3];
          const mag = Math.hypot(fx, fy);
          if (mag < 2) continue;
          const cx = hp.x + nx * hr, cy = hp.y + ny * hr;
          const glowR = Math.min(.38, .14 + mag * .003);
          const alpha = Math.min(.72, .22 + mag * .005);
          const cg = ctx.createRadialGradient(cx, cy, .01, cx, cy, glowR);
          cg.addColorStop(0, `rgba(255, 224, 152, ${alpha.toFixed(3)})`);
          cg.addColorStop(1, 'rgba(255, 224, 152, 0)');
          ctx.fillStyle = cg;
          ctx.beginPath();
          ctx.arc(cx, cy, glowR, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }
    }
    const right = chamberInnerRight();
    const css = ratio / scale;
    ctx.save();
    ctx.lineWidth = Math.max(.018, 1.1 * css);
    ctx.font = `600 ${Math.max(.22, 10 * css)}px system-ui`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    let histBand = null;
    // Subtle 0-baseline mark at starting crown height so the ruler origin is immediately transparent.
    if (!currentPuzzle || currentPuzzle.goal.type === 'height') {
      const baseY = stackRound.start;
      ctx.strokeStyle = 'rgba(138, 174, 166, 0.28)';
      ctx.setLineDash([3 * css, 5 * css]);
      ctx.beginPath();
      ctx.moveTo(chamber.left, baseY);
      ctx.lineTo(right, baseY);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.strokeStyle = 'rgba(138, 174, 166, 0.48)';
      ctx.beginPath();
      ctx.moveTo(chamber.left, baseY);
      ctx.lineTo(chamber.left + 9 * css, baseY);
      ctx.stroke();
      // Diegetic World Record hairline + etched Zachtronics community density ticks on the glass (only once N >= 5).
      const gr = currentPuzzle ? globalRecords[currentPuzzle.id] : null;
      let wrY = null;
      if (gr && gr.clears >= forcePuzzles.WORLD_RECORD_MIN_CLEARS && gr.worldBest > 0) {
        wrY = stackRound.start - gr.worldBest * stackRound.diameter;
        if (wrY > trayTop + .35 && wrY < chamber.floor - .3) {
          ctx.strokeStyle = 'rgba(228, 234, 228, 0.38)';
          ctx.lineWidth = Math.max(.018, 1.1 * css);
          ctx.setLineDash([2.5 * css, 4.5 * css]);
          ctx.beginPath();
          ctx.moveTo(chamber.left, wrY);
          ctx.lineTo(right, wrY);
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.fillStyle = 'rgba(232, 238, 232, 0.72)';
          ctx.textAlign = 'left';
          ctx.textBaseline = 'bottom';
          ctx.fillText(`WR +${forcePuzzles.scoreText(gr.worldBest)}`, chamber.left + .16, wrY - .05);
          ctx.textBaseline = 'middle';
        }
        if (gr.histogram?.counts?.length) {
          const { min: hMin, max: hMax, counts } = gr.histogram;
          const maxC = Math.max(1, ...counts);
          const span = Math.max(.2, hMax - hMin);
          const hasBest = stackRound.best < stackRound.start - .02;
          const bestDelta = hasBest ? (stackRound.start - stackRound.best) / stackRound.diameter : null;
          const est = hasBest && typeof estimatePercentileTop === 'function'
            ? estimatePercentileTop(gr.histogram, bestDelta, false)
            : null;
          const myBucket = est ? est.myBucket : -1;
          let hMinY = Infinity, hMaxY = -Infinity, hMaxW = 0;
          for (let b = 0; b < counts.length; b++) {
            const isMe = b === myBucket;
            if (!counts[b] && !isMe) continue;
            const v0 = hMin + (b / counts.length) * span;
            const v1 = hMin + ((b + 1) / counts.length) * span;
            const y0 = stackRound.start - v1 * stackRound.diameter;
            const y1 = stackRound.start - v0 * stackRound.diameter;
            if (y1 < trayTop || y0 > chamber.floor) continue;
            const c = counts[b] || (isMe ? 1 : 0);
            const barW = (.12 + (c / maxC) * .52);
            const bx = right - barW - .03;
            const by = Math.max(trayTop, y0) + .02;
            const bh = Math.max(.05, Math.min(chamber.floor, y1) - Math.max(trayTop, y0) - .04);
            hMinY = Math.min(hMinY, by);
            hMaxY = Math.max(hMaxY, by + bh);
            hMaxW = Math.max(hMaxW, barW + .03);
            if (isMe) {
              ctx.save();
              ctx.fillStyle = 'rgba(255, 210, 100, 0.90)';
              ctx.shadowColor = 'rgba(255, 210, 100, 0.55)';
              ctx.shadowBlur = 8 * ratio;
              ctx.fillRect(bx, by, barW, bh);
              ctx.restore();
              if (est && est.pct <= 50) {
                const nextM = puzzleCatalog?.nextMedalTarget(currentPuzzle, heldMedal(currentPuzzle));
                const targetVal = nextM ? nextM.value : (currentPuzzle?.goal.gold ?? 99);
                const goalY = stackRound.start - targetVal * stackRound.diameter;
                let tagY = by + bh * .5;
                if (Math.abs(tagY - goalY) < .38) tagY = Math.max(tagY, goalY + .26);
                ctx.save();
                ctx.font = `600 ${Math.max(.20, 9.5 * css)}px "IBM Plex Mono", ui-monospace, monospace`;
                ctx.textAlign = 'right';
                ctx.textBaseline = 'middle';
                ctx.fillStyle = 'rgba(255, 224, 148, 0.92)';
                const tagText = bestDelta >= gr.worldBest - .03 ? '★ WR' : `Top ${est.pct}%`;
                ctx.fillText(tagText, bx - .10, tagY);
                ctx.restore();
              }
            } else {
              ctx.fillStyle = 'rgba(226, 232, 226, 0.22)';
              ctx.fillRect(bx, by, barW, bh);
            }
          }
          if (hMaxW > 0) histBand = { minY: hMinY, maxY: hMaxY, maxBarW: hMaxW };
        }
      }
      if (stackRound.best < stackRound.start - .02) {
        const bestY = stackRound.best;
        etchGuideY(bestY, chamber.left, right, 'rgba(255, 219, 145, 0.82)', Math.max(.022, 1.2 * css), Math.max(.014, .8 * css));
        ctx.fillStyle = '#f2ce80';
        ctx.beginPath();
        ctx.moveTo(chamber.left, bestY);
        ctx.lineTo(chamber.left - .26, bestY - .14);
        ctx.lineTo(chamber.left - .26, bestY + .14);
        ctx.closePath();
        ctx.fill();
        const bestDelta = (stackRound.start - bestY) / stackRound.diameter;
        const grBest = globalRecords[currentPuzzle?.id];
        const bestIsWr = Boolean(grBest && grBest.clears >= forcePuzzles.WORLD_RECORD_MIN_CLEARS && grBest.worldBest > 0
          && Math.abs(grBest.worldBest - bestDelta) <= .02);
        const nextM = currentPuzzle?.goal.type === 'height' ? puzzleCatalog?.nextMedalTarget(currentPuzzle, heldMedal(currentPuzzle)) : null;
        const goalVal = nextM ? nextM.value : (currentPuzzle?.goal.gold ?? 99);
        const goalY = stackRound.start - goalVal * stackRound.diameter;
        ctx.font = `600 ${Math.max(.24, 11 * css)}px system-ui`;
        ctx.fillStyle = '#ffdb91cc';
        const nearGoal = Math.abs(bestY - goalY) < Math.max(.58, .35 * stackRound.diameter);
        if (nearGoal || histBand) {
          ctx.textAlign = 'left';
          const bestLabel = `+${forcePuzzles.scoreText(bestDelta)}${bestIsWr ? ' · WR' : ''}`;
          if (nearGoal && bestY > goalY + .02) {
            ctx.textBaseline = 'top';
            ctx.fillText(bestLabel, chamber.left + .16, bestY + .08);
          } else {
            ctx.textBaseline = 'bottom';
            ctx.fillText(bestLabel, chamber.left + .16, bestY - .06);
          }
        } else {
          ctx.textAlign = 'right';
          ctx.textBaseline = 'bottom';
          ctx.fillText(`+${forcePuzzles.scoreText(bestDelta)}${bestIsWr ? ' · WR' : ''}`, right - .14, bestY - .06);
        }
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
      }
      ctx.fillStyle = 'rgba(148, 182, 174, 0.54)';
      ctx.fillText('0', chamber.left + 13 * css, baseY);
    }
    if (currentPuzzle?.goal.type === 'height') {
      const maxSteps = Math.floor((stackRound.start - (trayTop + .45)) / (stackRound.diameter * .5));
      const grTick = globalRecords[currentPuzzle.id];
      const wrTickY = grTick && grTick.clears >= forcePuzzles.WORLD_RECORD_MIN_CLEARS && grTick.worldBest > 0
        ? stackRound.start - grTick.worldBest * stackRound.diameter : null;
      const hasBestTick = stackRound.best < stackRound.start - .02;
      for (let s = 1; s <= maxSteps; s++) {
        const discsUp = s * .5;
        const yTick = stackRound.start - discsUp * stackRound.diameter;
        const major = (s & 1) === 0;
        const reached = stackRound.best <= yTick + .02;
        const tickW = (major ? 9 : 4.5) * css;
        ctx.strokeStyle = reached ? 'rgba(255, 219, 145, 0.56)' : 'rgba(138, 174, 166, 0.34)';
        ctx.beginPath();
        ctx.moveTo(chamber.left, yTick);
        ctx.lineTo(chamber.left + tickW, yTick);
        ctx.stroke();
        const collidesBest = hasBestTick && Math.abs(yTick - stackRound.best) < .35 * stackRound.diameter;
        const collidesWr = wrTickY !== null && Math.abs(yTick - wrTickY) < .35 * stackRound.diameter;
        if (major && !collidesBest && !collidesWr) {
          ctx.fillStyle = reached ? 'rgba(255, 219, 145, 0.76)' : 'rgba(148, 182, 174, 0.48)';
          ctx.fillText(`+${Math.round(discsUp)}`, chamber.left + tickW + 4 * css, yTick);
        }
      }
    }
    // One etched line at a time, always the next thing worth reaching: the next medal he
    // has not earned yet, then the world record, and nothing once he owns both.
    if (currentPuzzle?.goal.type === 'height') {
      const held = heldMedal(currentPuzzle);
      const nextM = puzzleCatalog?.nextMedalTarget(currentPuzzle, held);
      const grRec = globalRecords[currentPuzzle.id];
      const wrVal = grRec && grRec.clears >= forcePuzzles.WORLD_RECORD_MIN_CLEARS && grRec.worldBest > 0 ? grRec.worldBest : null;
      const myVal = stackRound.best < stackRound.start - .02
        ? (stackRound.start - stackRound.best) / stackRound.diameter : null;
      const beatsMyBest = wrVal !== null && (myVal === null || wrVal > myVal + .02);
      // Once gold is held the only thing left worth marking is a world record that is
      // genuinely above his own best; equal-to-PB is folded into the best line below.
      const targetVal = nextM ? nextM.value : (beatsMyBest ? wrVal : null);
      const goalY = targetVal === null ? null : stackRound.start - targetVal * stackRound.diameter;
      if (goalY !== null && goalY > trayTop + .1) {
        const lineCol = !nextM ? 'rgba(126, 240, 196, 0.78)'
          : nextM.tier === 1 ? 'rgba(232, 160, 104, 0.72)'
          : nextM.tier === 2 ? 'rgba(212, 223, 230, 0.72)'
          : 'rgba(255, 210, 100, 0.78)';
        const textCol = !nextM ? '#b9f5dd'
          : nextM.tier === 1 ? '#f6ba8a'
          : nextM.tier === 2 ? '#e4eef5'
          : '#ffe394';
        const etchTint = lineCol.replace(/,\s*([\d.]+)\)$/, (m, a) => `, ${Math.min(.95, Number(a) + .16)})`);
        etchGuideY(goalY, chamber.left, right, etchTint, Math.max(.026, 1.5 * css), Math.max(.016, .9 * css));
        ctx.font = `700 ${Math.max(.24, 11 * css)}px system-ui`;
        ctx.textAlign = 'right';
        ctx.textBaseline = 'bottom';
        ctx.fillStyle = textCol;
        const goalLabelX = histBand && goalY >= histBand.minY - .36 && goalY <= histBand.maxY + .36
          ? right - histBand.maxBarW - .14
          : right - .14;
        ctx.fillText(
          nextM ? `${nextM.name.toUpperCase()} +${forcePuzzles.scoreText(targetVal)}`
            : `★ WORLD RECORD +${forcePuzzles.scoreText(targetVal)}`,
          goalLabelX, goalY - .06
        );
      }
    }
    ctx.restore();
  }
  if (stackGame && stackRound && !stackRound.collapsed && !stackPlacing) {
    const right = chamberInnerRight();
    if (stackHoverDisk && !stackHoverDisk.hidden && !stackHoverDisk.pinned) {
      const { x, y } = stackHoverDisk.body.getPosition();
      ctx.save();
      ctx.strokeStyle = stackHoverDisk.isTarget ? '#fff1a8' : '#ffdb91cc';
      ctx.lineWidth = Math.max(.048, 2.2 * ratio / scale);
      ctx.beginPath();
      ctx.arc(x, y, stackHoverDisk.radius + .07, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    } else if (canPlaceInPuzzle() && stackHand.length && stackHoverPoint) {
      const item = stackHand[0];
      const r = item.radius;
      const clampedX = Math.max(chamber.left + r + .01, Math.min(right - r - .01, stackHoverPoint.x));
      const inZone = stackHoverPoint.x >= chamber.left - r && stackHoverPoint.x <= right + r &&
        stackHoverPoint.y >= trayTop - r * .45 && stackHoverPoint.y <= chamber.floor;
      // Free placement: the ghost follows the hand wherever a disc fits, and only
      // snaps onto the stack when the hand is over something it cannot occupy.
      // Same three zones the placement uses, so the ghost never promises a drop the
      // game will turn into a seat (or the reverse).
      const plan = typeof placementPlan === 'function'
        ? placementPlan(experiment.disks, clampedX, stackHoverPoint.y, r)
        : { mode: 'drop', reach: r * .35 };
      const seatAssist = (typeof SEAT_ASSIST !== 'undefined' && SEAT_ASSIST) || plan.mode === 'seat';
      const pointerFree = inZone && typeof experiment.canPlaceFree === 'function' && !seatAssist;
      // The ghost shows where the disc will really go: the exact spot when it fits,
      // the nearest fitting spot within a third of a radius when it does not.
      let freeSpot = false, freeX = clampedX, freeY = stackHoverPoint.y;
      if (pointerFree) {
        if (experiment.canPlaceFree(clampedX, stackHoverPoint.y, r)) freeSpot = true;
        else if (typeof experiment.resolvePlacement === 'function') {
          const spot = experiment.resolvePlacement(clampedX, stackHoverPoint.y, r, plan.reach,
            typeof GRACE_MODE === 'undefined' ? 'axis' : GRACE_MODE);
          if (spot) { freeSpot = true; freeX = spot.x; freeY = spot.y; }
        }
      }
      const previewX = freeSpot ? freeX : clampedX;
      const previewY = inZone
        ? (freeSpot ? Math.min(chamber.floor - r, Math.max(trayTop + r, freeY))
          : forceModel.stackPlacementY(experiment.disks, clampedX, stackHoverPoint.y, r, right, trayTop))
        : null;
      ctx.save();
      if (previewY !== null) {
        // Find where the stone will land below (clampedX, previewY) for the drop guide & saddle stability cue.
        let landingY = chamber.floor - r * 1.035;
        for (const d of experiment.disks) {
          if (d.hidden) continue;
          const dp = d.body.getPosition();
          if (dp.y <= previewY - r * .5) continue;
          const reach = r + d.radius + r * .035;
          const dx = previewX - dp.x;
          if (Math.abs(dx) < reach) {
            const sy = dp.y - Math.sqrt(reach * reach - dx * dx);
            if (sy >= previewY - .05) landingY = Math.min(landingY, sy);
          }
        }
        if (landingY > previewY + r * .35) {
          ctx.strokeStyle = item.heavy ? 'rgba(242, 192, 92, 0.42)' : 'rgba(255, 219, 145, 0.28)';
          ctx.lineWidth = Math.max(.022, 1.2 * ratio / scale);
          ctx.setLineDash([4 * ratio / scale, 4 * ratio / scale]);
          ctx.beginPath();
          ctx.moveTo(previewX, previewY + r);
          ctx.lineTo(clampedX, landingY);
          ctx.stroke();
        }
        const newTop = landingY - r;
        const isHeightGoal = !currentPuzzle || currentPuzzle.goal.type === 'height';
        const beatsBest = isHeightGoal && newTop < stackRound.best - .02;
        if (beatsBest) {
          // blue: your best, not a placement verdict
          etchGuideY(newTop, chamber.left, right, 'rgba(120, 178, 255, 0.90)', Math.max(.022, 1.3 * ratio / scale), Math.max(.014, .9 * ratio / scale));
          const delta = (stackRound.start - newTop) / stackRound.diameter;
          const fontPx = Math.max(.26, 12 * ratio / scale);
          ctx.font = `600 ${fontPx}px system-ui`;
          ctx.textBaseline = 'bottom';
          ctx.fillStyle = '#a9ccff';
          // Avoid colliding with the right-wall BRONZE/SILVER/GOLD label when near the target line.
          const nextM = puzzleCatalog?.nextMedalTarget(currentPuzzle, heldMedal(currentPuzzle));
          const targetVal = nextM ? nextM.value : (currentPuzzle?.goal.gold ?? 99);
          const goalY = stackRound.start - targetVal * stackRound.diameter;
          if (Math.abs(newTop - goalY) < .58) {
            ctx.textAlign = 'left';
            ctx.fillText(`+${forcePuzzles.scoreText(delta)}`, chamber.left + .92, newTop - .08);
          } else {
            ctx.textAlign = 'right';
            ctx.fillText(`+${forcePuzzles.scoreText(delta)}`, right - .14, newTop - .08);
          }
        }
        // Saddle stability cue: count supporting contacts at (clampedX, landingY)
        let supports = 0;
        const onFloor = landingY + r >= chamber.floor - .12;
        const inGate1 = archGate && clampedX > archGate[0] && clampedX < archGate[1];
        const inGate2 = archGate2 && clampedX > archGate2[0] && clampedX < archGate2[1];
        const noFloor = !archGate && currentPuzzle?.layout && (currentPuzzle.id === 'tripod' || currentPuzzle.id === 'squeeze');
        const overOpenChute = onFloor && (inGate1 || inGate2 || noFloor);
        if (onFloor && !overOpenChute) supports += 2;
        for (const d of experiment.disks) {
          if (d.hidden) continue;
          const dp = d.body.getPosition();
          if (dp.y <= landingY) continue;
          if (Math.hypot(dp.x - clampedX, dp.y - landingY) <= r + d.radius + .16) supports++;
        }
        const fallsThrough = overOpenChute && supports === 0;
        if (fallsThrough) {
          // A legal drop that will lose the disc: a warning (amber), not a refusal (red).
          ctx.strokeStyle = 'rgba(255, 190, 92, 0.62)';
          ctx.lineWidth = Math.max(.026, 1.4 * ratio / scale);
          ctx.setLineDash([4 * ratio / scale, 4 * ratio / scale]);
          ctx.beginPath();
          ctx.moveTo(clampedX, previewY + r);
          ctx.lineTo(clampedX, chamber.floor + .75);
          ctx.stroke();
          ctx.setLineDash([]);
        } else {
          // Soft cast shadow on the landing saddle beneath the held stone + subtle caustic stability glow.
          const shadowDist = Math.max(0, landingY - previewY);
          const shadowR = r * (0.95 + Math.min(0.45, shadowDist * 0.08));
          const shadowAlpha = Math.max(0.14, 0.36 - shadowDist * 0.03);
          const sg = ctx.createRadialGradient(clampedX, landingY + r * .18, r * .1, clampedX, landingY + r * .18, shadowR);
          sg.addColorStop(0, `rgba(4, 7, 6, ${shadowAlpha.toFixed(3)})`);
          sg.addColorStop(1, 'rgba(4, 7, 6, 0)');
          ctx.fillStyle = sg;
          ctx.beginPath();
          ctx.ellipse(clampedX, landingY + r * .18, shadowR, shadowR * .48, 0, 0, Math.PI * 2);
          ctx.fill();

          // A landing halo, not a verdict: it only says where the disc will settle.
          const causticRgb = '196, 220, 210';
          const cg = ctx.createRadialGradient(clampedX, landingY, r * .25, clampedX, landingY, r * 1.35);
          cg.addColorStop(0, `rgba(${causticRgb}, 0.18)`);
          cg.addColorStop(1, `rgba(${causticRgb}, 0)`);
          ctx.fillStyle = cg;
          ctx.beginPath();
          ctx.arc(clampedX, landingY, r * 1.35, 0, Math.PI * 2);
          ctx.fill();
        }
        // One channel, one meaning. The fill says what the disc is made of; the ring
        // says what will happen if you let go. Solid mint = placed exactly here,
        // dashed mint = it will slide a little to fit, red = nothing will happen.
        const materialRgb = item.heavy ? '245, 199, 107' : item.soft ? '148, 236, 224' : '176, 206, 196';
        const verdict = freeSpot
          ? (Math.hypot(freeX - clampedX, freeY - stackHoverPoint.y) > .01 ? 'slide' : 'place')
          : 'seat';

        const pg = ctx.createRadialGradient(clampedX - r * .3, previewY - r * .3, r * .08, clampedX, previewY, r);
        if (item.heavy) {
          pg.addColorStop(0, 'rgba(255, 234, 168, 0.62)');
          pg.addColorStop(.62, 'rgba(214, 162, 68, 0.42)');
          pg.addColorStop(1, 'rgba(138, 96, 26, 0.55)');
        } else {
          pg.addColorStop(0, `rgba(${materialRgb}, 0.34)`);
          pg.addColorStop(.68, 'rgba(146, 188, 180, 0.18)');
          pg.addColorStop(1, `rgba(${materialRgb}, 0.48)`);
        }
        ctx.fillStyle = pg;
        ctx.beginPath();
        ctx.arc(clampedX, previewY, r, 0, Math.PI * 2);
        ctx.fill();
        const verdictStroke = verdict === 'refuse' ? 'rgba(232, 140, 106, 0.62)'
          : verdict === 'slide' ? 'rgba(140, 238, 180, 0.60)'
          : 'rgba(140, 238, 180, 0.85)';
        if (verdict === 'slide') ctx.setLineDash([5 * ratio / scale, 4 * ratio / scale]);
        if (verdict === 'refuse') ctx.setLineDash([3 * ratio / scale, 5 * ratio / scale]);
        ctx.strokeStyle = verdictStroke;
        ctx.lineWidth = Math.max(.028, 1.4 * ratio / scale);
        ctx.stroke();
        ctx.setLineDash([]);
      } else if (stackHoverPoint.x >= chamber.left && stackHoverPoint.x <= right &&
          stackHoverPoint.y >= trayTop && stackHoverPoint.y <= chamber.floor) {
        ctx.setLineDash([4 * ratio / scale, 4 * ratio / scale]);
        ctx.strokeStyle = 'rgba(255, 118, 102, 0.45)';
        ctx.lineWidth = Math.max(.032, 1.6 * ratio / scale);
        ctx.beginPath();
        ctx.arc(stackHoverPoint.x, stackHoverPoint.y, r * .92, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.restore();
    }
  }
  if (stackGame && currentPuzzle?.id === 'vault' && stackRound &&
      stackRound.removed === 0 && stackRound.placed === 0 && !stackRound.medal && !stackRound.collapsed && !stackHand.length && !reduceMotion.matches) {
    // Wordless Level 1 onboarding cue (Show, Don't Tell):
    // Warm-brass ring on the safest dark disc + animated translucent ghost disc arcing into the target ring above Bronze.
    const pulse = .5 + .5 * Math.sin(now / 420);
    const css = ratio / scale;
    const goalY = stackRound.start - currentPuzzle.goal.bronze * stackRound.diameter;
    const midX = (chamber.left + chamberInnerRight()) * .5;
    let bestDisk = null, bestScore = Infinity;
    for (const d of experiment.disks) {
      if (d.hidden || d.pinned) continue;
      const p = d.body.getPosition();
      const load = experiment.loadCounts[d.slot] || 0;
      const sc = load * 10 + p.y;
      if (sc < bestScore) { bestScore = sc; bestDisk = d; }
    }
    if (bestDisk) {
      const p = bestDisk.body.getPosition();
      const r = bestDisk.radius;
      const right = chamberInnerRight();
      // Compute a REAL physically valid 2-disc saddle on the remaining pile after lifting bestDisk
      // so dragging straight to the cue always lands cleanly in guided placement.
      const remaining = experiment.disks.filter(d => !d.hidden && d !== bestDisk);
      let destX = null, destY = Infinity;
      for (let sx = chamber.left + r + .15; sx <= right - r - .15; sx += r * .25) {
        const sy = forceModel.stackPlacementY(remaining, sx, trayTop + r, r, right, trayTop);
        if (sy === null) continue;
        // Require a genuine 2-support saddle so the disc doesn't roll off.
        let sup = 0;
        for (const d of remaining) {
          const dp = d.body.getPosition();
          if (dp.y > sy && Math.hypot(dp.x - sx, dp.y - sy) <= (d.radius + r) * 1.18) sup++;
        }
        if (sup >= 2 && sy < destY) { destY = sy; destX = sx; }
      }
      if (destX === null) {
        destX = p.x + (midX - p.x) * .52;
        destY = Math.max(trayTop + r + .5, goalY - r * .35);
      }
      const ctrlX = p.x + (destX - p.x) * .25 + (destX >= p.x ? -.35 : .35);
      const ctrlY = Math.min(p.y, destY) - r * .48;
      // Smooth 2.2s cycle: lift at 0.08, arc to target by 0.74, settle & fade by 0.92.
      const cycle = (now % 2200) / 2200;
      const rawT = Math.max(0, Math.min(1, (cycle - .08) / .66));
      const t = rawT < .5 ? 4 * rawT * rawT * rawT : 1 - Math.pow(-2 * rawT + 2, 3) / 2;
      const inv = 1 - t;
      const gx = inv * inv * p.x + 2 * inv * t * ctrlX + t * t * destX;
      const gy = inv * inv * p.y + 2 * inv * t * ctrlY + t * t * destY;
      const ghostFade = cycle < .08 ? cycle / .08
        : cycle < .74 ? 1
        : cycle < .92 ? 1 - (cycle - .74) / .18
        : 0;
      const targetGlow = cycle >= .66 && cycle <= .92 ? Math.sin(((cycle - .66) / .26) * Math.PI) : 0;

      ctx.save();
      // Breathing warm-brass ring around the safest dark disc.
      ctx.strokeStyle = `rgba(240, 201, 117, ${(0.42 + 0.34 * pulse).toFixed(3)})`;
      ctx.lineWidth = Math.max(.04, 2.0 * css);
      ctx.beginPath();
      ctx.arc(p.x, p.y, r + .05 + pulse * .08, 0, Math.PI * 2);
      ctx.stroke();

      // Subtle curved dotted arc connecting origin disc center to target ring (never suppressed!).
      ctx.strokeStyle = `rgba(240, 201, 117, ${(0.22 + 0.14 * pulse).toFixed(3)})`;
      ctx.lineWidth = Math.max(.024, 1.3 * css);
      ctx.setLineDash([4 * css, 4.5 * css]);
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      ctx.quadraticCurveTo(ctrlX, ctrlY, destX, destY);
      ctx.stroke();
      ctx.setLineDash([]);

      // Target ring above the Bronze line (brightens gently as the ghost disc lands).
      ctx.strokeStyle = `rgba(240, 201, 117, ${(0.30 + 0.22 * pulse + 0.30 * targetGlow).toFixed(3)})`;
      ctx.fillStyle = `rgba(240, 201, 117, ${(0.04 + 0.04 * pulse + 0.09 * targetGlow).toFixed(3)})`;
      ctx.lineWidth = Math.max(.028, 1.5 * css);
      ctx.setLineDash([5 * css, 4 * css]);
      ctx.beginPath();
      ctx.arc(destX, destY, r * .92, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.setLineDash([]);

      // Translucent ghost disc arcing smoothly from the dark disc into the target ring.
      if (ghostFade > .02) {
        const grR = r * (.86 + .06 * Math.sin(t * Math.PI));
        const gg = ctx.createRadialGradient(gx - grR * .28, gy - grR * .28, grR * .08, gx, gy, grR);
        gg.addColorStop(0, `rgba(255, 236, 184, ${(0.34 * ghostFade).toFixed(3)})`);
        gg.addColorStop(.65, `rgba(176, 208, 198, ${(0.16 * ghostFade).toFixed(3)})`);
        gg.addColorStop(1, `rgba(240, 201, 117, ${(0.32 * ghostFade).toFixed(3)})`);
        ctx.fillStyle = gg;
        ctx.beginPath();
        ctx.arc(gx, gy, grR, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = `rgba(246, 212, 132, ${(0.62 * ghostFade).toFixed(3)})`;
        ctx.lineWidth = Math.max(.026, 1.4 * css);
        ctx.stroke();
      }
      ctx.restore();
    }
  }
  if (stackGame && stackPinnedFlash) {
    const p = (now - stackPinnedFlash.start) / 420;
    if (p >= 1) {
      stackPinnedFlash = null;
    } else {
      const alpha = (1 - p) * .9;
      ctx.save();
      ctx.strokeStyle = `rgba(255, 138, 112, ${alpha.toFixed(3)})`;
      ctx.lineWidth = Math.max(.05, 2.4 * ratio / scale);
      ctx.beginPath();
      ctx.arc(stackPinnedFlash.x, stackPinnedFlash.y, stackPinnedFlash.r + .06 + p * .24, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
  }
  if (stackGame && stackMedalSweep) {
    const p = (now - stackMedalSweep.start) / 700;
    if (p >= 1 || reduceMotion.matches) {
      stackMedalSweep = null;
    } else {
      const right = chamberInnerRight();
      const span = chamber.floor - trayTop;
      const bandY = chamber.floor - p * span;
      const bandH = Math.max(1.2, span * .22);
      const alpha = Math.sin(p * Math.PI) * .34;
      const rgb = stackMedalSweep.tier >= 4 ? '184, 228, 245' : stackMedalSweep.tier >= 3 ? '255, 210, 100' : stackMedalSweep.tier === 2 ? '212, 223, 230' : '217, 138, 84';
      ctx.save();
      ctx.beginPath();
      ctx.rect(chamber.left, trayTop, right - chamber.left, span);
      ctx.clip();
      const grad = ctx.createLinearGradient(0, bandY - bandH * .5, 0, bandY + bandH * .5);
      grad.addColorStop(0, `rgba(${rgb}, 0)`);
      grad.addColorStop(.5, `rgba(${rgb}, ${alpha.toFixed(3)})`);
      grad.addColorStop(1, `rgba(${rgb}, 0)`);
      ctx.fillStyle = grad;
      ctx.fillRect(chamber.left, bandY - bandH * .5, right - chamber.left, bandH);
      ctx.restore();
    }
  }
  if (stackGame && stackCollapseMark) {
    const { x, y, radius: r, wasKeystone, time } = stackCollapseMark;
    const elapsed = Math.max(0, (now - (time || 0)) / 700);
    const css = ratio / scale;
    const pulse = reduceMotion.matches ? .5 : .5 + .5 * Math.sin(now / 320);
    const ringRgb = wasKeystone ? '255, 108, 82' : '255, 184, 96';
    ctx.save();
    // Brief optical-bench lamp dip + expanding radial shockwave ripple.
    if (elapsed < 1 && !reduceMotion.matches) {
      const dip = Math.sin(elapsed * Math.PI) * .22;
      ctx.fillStyle = `rgba(4, 7, 6, ${dip.toFixed(3)})`;
      ctx.fillRect(-offsetX / scaleX, -offsetY / scale, board.width / scaleX, board.height / scale);
      const waveR = r * (1.2 + elapsed * 4.5);
      const waveA = (1 - elapsed) * .45;
      ctx.strokeStyle = `rgba(${ringRgb}, ${waveA.toFixed(3)})`;
      ctx.lineWidth = Math.max(.035, (2.2 - elapsed * 1.4) * css);
      ctx.beginPath();
      ctx.arc(x, y, waveR, 0, Math.PI * 2);
      ctx.stroke();
    }
    // Soft lingering thermal glow at the break point.
    const ember = ctx.createRadialGradient(x, y, r * .1, x, y, r * 1.4);
    ember.addColorStop(0, `rgba(${ringRgb}, ${(0.22 + 0.14 * pulse).toFixed(3)})`);
    ember.addColorStop(1, `rgba(${ringRgb}, 0)`);
    ctx.fillStyle = ember;
    ctx.beginPath();
    ctx.arc(x, y, r * 1.4, 0, Math.PI * 2);
    ctx.fill();
    // Crisp pulsing amber/crimson ring directly at the failure site in world space (zero prose).
    ctx.strokeStyle = `rgba(${ringRgb}, ${(0.58 + 0.36 * pulse).toFixed(3)})`;
    ctx.lineWidth = Math.max(.046, 2.4 * css);
    ctx.beginPath();
    ctx.arc(x, y, r * (.96 + .10 * pulse), 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([4 * css, 4 * css]);
    ctx.strokeStyle = `rgba(${ringRgb}, ${(0.34 + 0.24 * pulse).toFixed(3)})`;
    ctx.lineWidth = Math.max(.024, 1.3 * css);
    ctx.beginPath();
    ctx.arc(x, y, r * (1.22 + .14 * pulse), 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();
  }
  ctx.strokeStyle = '#ffdb91';
  ctx.lineWidth = Math.max(.046, 2 * ratio / scale);
  for (const disk of selectedDiscs) {
    const { x, y } = disk.body.getPosition();
    ctx.beginPath();
    ctx.arc(x, y, disk.radius + .08, 0, Math.PI * 2);
    ctx.stroke();
  }
  if (selected) {
    const { x, y } = selected.body.getPosition();
    const lift = gesture?.mode === 'lift' ? Math.min(1, Math.max(0, gesture.rise / gesture.threshold)) : 0;
    if (gesture?.mode !== 'push' && !selectedDiscs.has(selected)) {
      ctx.beginPath();
      ctx.arc(x, y, selected.radius + .08, 0, Math.PI * 2);
      ctx.strokeStyle = '#ffdb91';
      ctx.lineWidth = .046;
      ctx.stroke();
    }
    if (holdProgress > 0) {
      ctx.beginPath();
      ctx.arc(x, y, selected.radius + .08, -Math.PI / 2, (holdProgress * 2 - .5) * Math.PI);
      ctx.strokeStyle = '#ff9168';
      ctx.lineWidth = .105;
      ctx.stroke();
    }
    if (lift > 0 && !reduceMotion.matches) {
      drawDisk(selected, x, y - lift * .64, lift, .65 + lift * .25);
    }
  }
  floating = floating.filter(entry => {
    const progress = (now - entry.start) / 240;
    if (progress >= 1) return false;
    const ease = 1 - (1 - Math.max(0, progress)) ** 3;
    drawDisk(entry.disk, entry.x, entry.y - entry.lift - ease * .85, ease, 1 - ease);
    return true;
  });
}
