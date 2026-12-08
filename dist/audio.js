/* Zero-dependency physical acoustic synthesis: Kirchhoff modal polycarbonate clinks,
   stick-slip force-chain snaps, stereo micro-click granular cascade, and tabletop chamber. */
(function (root) {
  const DISC_MODES = [
    { ratio: 1.00, gain: .110, decay: 1.00 },
    { ratio: 1.59, gain: .062, decay: .68 },
    { ratio: 2.14, gain: .038, decay: .46 },
    { ratio: 2.65, gain: .022, decay: .32 }
  ];
  const WALL_MODES = [
    { ratio: .76, gain: .105, decay: 1.32 },
    { ratio: 1.44, gain: .066, decay: .86 },
    { ratio: 2.23, gain: .042, decay: .56 },
    { ratio: 3.12, gain: .024, decay: .38 }
  ];

  function createForceAudio(defaultEnabled = true) {
    let ctx = null, dryBus = null, wetSend = null;
    let clickBuffer = null, grainBuffer = null;
    let rushGain = null, rushBody = null, rushClatter = null, rushEdge = null;
    let enabled = Boolean(defaultEnabled), paused = false, gestureSeen = false;
    let openingSoundPlayed = false;
    let lastAutoClink = 0, lastSnap = 0, lastCreak = 0;

    function ensureContext() {
      if (ctx) return true;
      const AudioCtx = root.AudioContext || root.webkitAudioContext;
      if (!AudioCtx) return false;
      ctx = new AudioCtx();
      const limiter = ctx.createDynamicsCompressor();
      limiter.threshold.value = -13;
      limiter.knee.value = 16;
      limiter.ratio.value = 6;
      limiter.attack.value = .002;
      limiter.release.value = .07;

      const master = ctx.createGain();
      master.gain.value = .72;
      master.connect(limiter);
      limiter.connect(ctx.destination);

      dryBus = ctx.createGain();
      dryBus.gain.value = 1;
      dryBus.connect(master);

      // Subtle 11 ms / 19 ms stereo early-reflection tabletop chamber.
      wetSend = ctx.createGain();
      wetSend.gain.value = .16;
      if (typeof ctx.createDelay === 'function') {
        const dL = ctx.createDelay(.05), dR = ctx.createDelay(.05);
        dL.delayTime.value = .011;
        dR.delayTime.value = .019;
        const damp = ctx.createBiquadFilter();
        damp.type = 'lowpass';
        damp.frequency.value = 3100;
        wetSend.connect(damp);
        damp.connect(dL);
        damp.connect(dR);
        if (typeof ctx.createStereoPanner === 'function') {
          const pL = ctx.createStereoPanner(), pR = ctx.createStereoPanner();
          pL.pan.value = -.65; pR.pan.value = .65;
          dL.connect(pL); pL.connect(master);
          dR.connect(pR); pR.connect(master);
        } else {
          dL.connect(master); dR.connect(master);
        }
      }

      const sr = ctx.sampleRate;
      // Short broadband noise buffer for Hertzian contact transients & mechanical slide.
      clickBuffer = ctx.createBuffer(1, Math.floor(sr * .25), sr);
      const cData = clickBuffer.getChannelData(0);
      let prev = 0;
      for (let i = 0; i < cData.length; i++) {
        const w = Math.random() * 2 - 1;
        cData[i] = w - .42 * prev;
        prev = w;
      }

      // 3-second stereo acrylic-tile cascade buffer (only fades in when 25+ discs tumble together).
      const gLen = Math.floor(sr * 3);
      grainBuffer = ctx.createBuffer(2, gLen, sr);
      for (let ch = 0; ch < 2; ch++) {
        const gData = grainBuffer.getChannelData(ch);
        let lp = 0;
        for (let i = 0; i < gLen; i++) {
          const w = Math.random() * 2 - 1;
          lp = lp * .82 + w * .18;
          gData[i] = lp * .09;
        }
        // Scatter ~210 warm rounded acrylic-tile clacks (700-1950 Hz, 4-8 ms) rather than crispy high spikes.
        const hits = 210;
        for (let h = 0; h < hits; h++) {
          const pos = Math.floor(Math.random() * (gLen - 420));
          const amp = (.25 + .75 * Math.pow(Math.random(), 1.6)) * (Math.random() < .5 ? 1 : -1);
          const f = (720 + Math.random() * 1250) * 2 * Math.PI / sr;
          const dur = Math.floor((.004 + Math.random() * .0045) * sr);
          for (let k = 0; k < dur; k++) {
            const attack = Math.min(1, k / (sr * .0006));
            const env = attack * Math.exp(-k / (dur * .38));
            const pulse = Math.sin(k * f) * .72 + Math.sin(k * f * 1.59) * .28;
            gData[pos + k] += amp * env * pulse * .42;
          }
        }
      }

      const source = ctx.createBufferSource();
      source.buffer = grainBuffer;
      source.loop = true;

      rushBody = ctx.createBiquadFilter();
      rushBody.type = 'bandpass';
      rushBody.frequency.value = 420;
      rushBody.Q.value = 1.3;

      rushClatter = ctx.createBiquadFilter();
      rushClatter.type = 'bandpass';
      rushClatter.frequency.value = 1250;
      rushClatter.Q.value = 1.4;

      rushEdge = ctx.createBiquadFilter();
      rushEdge.type = 'lowpass';
      rushEdge.frequency.value = 2800;
      rushEdge.Q.value = .8;

      const gBody = ctx.createGain(); gBody.gain.value = .45;
      const gClatter = ctx.createGain(); gClatter.gain.value = .72;
      const gEdge = ctx.createGain(); gEdge.gain.value = .22;

      rushGain = ctx.createGain();
      rushGain.gain.value = 0;

      source.connect(rushBody); rushBody.connect(gBody); gBody.connect(rushGain);
      source.connect(rushClatter); rushClatter.connect(gClatter); gClatter.connect(rushGain);
      source.connect(rushEdge); rushEdge.connect(gEdge); gEdge.connect(rushGain);
      rushGain.connect(dryBus);
      rushGain.connect(wetSend);
      source.start();
      return true;
    }

    function active(allowPending = false) {
      if (!enabled || paused || !ctx) return false;
      if (ctx.state === 'running') return true;
      if (ctx.state === 'suspended') {
        ctx.resume().catch(() => {});
        return Boolean(allowPending && gestureSeen);
      }
      return false;
    }

    function route(node, pan = 0, sendWet = true) {
      if (typeof ctx.createStereoPanner === 'function') {
        const panner = ctx.createStereoPanner();
        panner.pan.value = Math.max(-.78, Math.min(.78, pan));
        node.connect(panner);
        panner.connect(dryBus);
        if (sendWet) panner.connect(wetSend);
      } else {
        node.connect(dryBus);
        if (sendWet) node.connect(wetSend);
      }
    }

    function clink(strength = .5, radiusRatio = .5, pan = 0, isWall = false, auto = false, delaySec = 0) {
      if (!active(!auto)) return;
      const nowMs = performance.now();
      if (auto && delaySec === 0 && nowMs - lastAutoClink < 28) return;
      if (auto && delaySec === 0) lastAutoClink = nowMs;

      const t = ctx.currentTime + delaySec;
      const s = Math.max(.04, Math.min(1, strength));
      const rNorm = Math.max(0, Math.min(1, radiusRatio));
      // Smaller discs ring higher; larger discs sound fuller/deeper (warm acrylic range).
      const base = (1960 - 520 * rNorm) * (.94 + Math.random() * .12);
      const baseDecay = .020 + .028 * s;
      const modes = isWall ? WALL_MODES : DISC_MODES;

      const voice = ctx.createGain();
      voice.gain.value = 1;
      route(voice, pan, true);

      // 4 damped inharmonic circular-plate modes with frequency-dependent damping.
      for (let m = 0; m < modes.length; m++) {
        const mode = modes[m];
        const freq = base * mode.ratio;
        if (freq > ctx.sampleRate * .44) continue;
        const dur = baseDecay * mode.decay;
        const env = ctx.createGain();
        env.gain.setValueAtTime(.0001, t);
        env.gain.linearRampToValueAtTime(mode.gain * s, t + .0014);
        env.gain.exponentialRampToValueAtTime(.0001, t + dur);
        const osc = ctx.createOscillator();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, t);
        osc.connect(env);
        env.connect(voice);
        osc.start(t);
        osc.stop(t + dur + .004);
      }

      // Short rounded Hertzian contact tap (dry acrylic touch, not harsh crispy hiss).
      const tap = ctx.createBufferSource();
      tap.buffer = clickBuffer;
      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.value = Math.min(4200, base * (isWall ? 1.8 : 1.45));
      filter.Q.value = isWall ? 2.4 : 1.8;
      const tapGain = ctx.createGain();
      tapGain.gain.setValueAtTime(.0001, t);
      tapGain.gain.linearRampToValueAtTime(.22 * s, t + .0009);
      tapGain.gain.exponentialRampToValueAtTime(.0001, t + .0055);
      tap.connect(filter); filter.connect(tapGain); tapGain.connect(voice);
      tap.start(t, Math.random() * .18, .01);
    }

    function snap(strength = .4, pan = 0) {
      if (!active()) return;
      const nowMs = performance.now();
      if (nowMs - lastSnap < 44) return;
      lastSnap = nowMs;

      const t = ctx.currentTime;
      const s = Math.max(.05, Math.min(1, strength));
      const src = ctx.createBufferSource();
      src.buffer = clickBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 2600 + Math.random() * 2100;
      bp.Q.value = 5.2;
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(.0001, t);
      gain.gain.linearRampToValueAtTime(.16 * s, t + .0008);
      gain.gain.exponentialRampToValueAtTime(.0001, t + .0085);
      src.connect(bp); bp.connect(gain); route(gain, pan, true);
      src.start(t, Math.random() * .18, .012);
    }

    function stressCreak(tension = .7, pan = 0) {
      if (!active()) return;
      const nowMs = performance.now();
      const minGap = 95 + (1 - Math.max(0, Math.min(1, tension))) * 140;
      if (nowMs - lastCreak < minGap) return;
      lastCreak = nowMs;

      const t = ctx.currentTime;
      const s = Math.max(.08, Math.min(1, tension));
      // Subtle crystalline polycarbonate micro-creak: high-Q resonant doublet + tiny grain tick.
      const baseF = 3400 + s * 1650 + Math.random() * 550;
      for (const [mult, amp, dur] of [[1, .048 * s, .019], [1.47, .026 * s, .012]]) {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(baseF * mult, t);
        osc.frequency.exponentialRampToValueAtTime(baseF * mult * .88, t + dur);
        gain.gain.setValueAtTime(.0001, t);
        gain.gain.linearRampToValueAtTime(amp, t + .0016);
        gain.gain.exponentialRampToValueAtTime(.0001, t + dur);
        osc.connect(gain); route(gain, pan, true);
        osc.start(t); osc.stop(t + dur + .004);
      }
      const grain = ctx.createBufferSource();
      grain.buffer = clickBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = baseF * 1.15;
      bp.Q.value = 9.5;
      const g = ctx.createGain();
      g.gain.setValueAtTime(.0001, t);
      g.gain.linearRampToValueAtTime(.065 * s, t + .001);
      g.gain.exponentialRampToValueAtTime(.0001, t + .009);
      grain.connect(bp); bp.connect(g); route(g, pan, false);
      grain.start(t, Math.random() * .18, .012);
    }

    function updateFlow(avgSpeed, movingCount, events = null, panAtFn = null) {
      if (!ctx || !rushGain) return;
      const t = ctx.currentTime;
      if (!enabled || paused || ctx.state !== 'running') {
        rushGain.gain.setTargetAtTime(0, t, .03);
        return;
      }
      const speedNorm = Math.min(1, avgSpeed / 5.2);
      // Only fade in the continuous cascade bed when a true crowd (25+ discs) is actually tumbling.
      const crowd = movingCount >= 25 ? Math.min(1, (movingCount - 24) / 220) : 0;
      const target = crowd > 0 && avgSpeed > .22
        ? Math.min(.28, .28 * Math.sqrt(crowd) * Math.pow(speedNorm, .9))
        : 0;

      rushBody.frequency.setTargetAtTime(340 + 220 * speedNorm, t, .06);
      rushClatter.frequency.setTargetAtTime(1050 + 950 * speedNorm, t, .05);
      rushEdge.frequency.setTargetAtTime(2200 + 1100 * speedNorm, t, .05);
      rushGain.gain.setTargetAtTime(target, t, target > rushGain.gain.value ? .035 : .06);

      const list = events?.impacts;
      let fired = false;
      // A crowded scene (a few hundred discs all moving at once) turns a 28 ms cooldown
      // into a machine gun. Spread the clinks out and demand a firmer hit as the crowd
      // grows, so a landing is still audible and a churning heap is not a rattle.
      const crowdGap = movingCount >= 150 ? 120 : movingCount >= 60 ? 60 : 28;
      const crowdFloor = movingCount >= 150 ? .95 : movingCount >= 60 ? .6 : .40;
      if (list && list.length) {
        const nowMs = performance.now();
        if (nowMs - lastAutoClink >= crowdGap) {
          lastAutoClink = nowMs;
          for (let s = 0; s < list.length; s++) {
            const item = list[s];
            if (item.strength <= crowdFloor) continue;
            const hitStrength = Math.min(1, (item.strength - .30) / 3.2);
            const pan = typeof panAtFn === 'function' ? panAtFn(item.x) : 0;
            clink(hitStrength, item.radius, pan, Boolean(item.wall), false, s * .007);
            fired = true;
          }
        }
      } else if (events && events.impactStrength > .40) {
        const hitStrength = Math.min(1, (events.impactStrength - .30) / 3.2);
        const pan = typeof panAtFn === 'function' ? panAtFn(events.impactX) : Number(panAtFn) || 0;
        clink(hitStrength, events.impactRadius, pan, Boolean(events.impactWall), true, 0);
        fired = true;
      }
      // Only add extra stochastic clinks during true multi-disc cascades (30+ moving discs).
      if (!fired && movingCount >= 30 && avgSpeed > .7 && Math.random() < Math.min(.38, crowd * speedNorm * .9)) {
        clink(.14 + .28 * speedNorm * Math.random(), Math.random(), (Math.random() - .5) * 1.3, Math.random() < .15, true, 0);
      }

      // Dry high-load stick-slip snap ticks when loaded chains creep under clamping or dragging.
      if (events && events.slipEnergy > .45 && movingCount >= 2 && Math.random() < Math.min(.40, events.slipEnergy * .12)) {
        snap(Math.min(.65, .12 + events.slipEnergy * .11), (Math.random() - .5) * 1.1);
      }
    }

    function shutter() {
      if (!active(true)) return;
      const t = ctx.currentTime;
      const thud = ctx.createOscillator();
      const thudGain = ctx.createGain();
      thud.type = 'triangle';
      thud.frequency.setValueAtTime(185, t);
      thud.frequency.exponentialRampToValueAtTime(58, t + .065);
      thudGain.gain.setValueAtTime(.0001, t);
      thudGain.gain.linearRampToValueAtTime(.26, t + .003);
      thudGain.gain.exponentialRampToValueAtTime(.0001, t + .078);
      thud.connect(thudGain); route(thudGain, 0, true);
      thud.start(t); thud.stop(t + .088);

      const slide = ctx.createBufferSource();
      slide.buffer = clickBuffer;
      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(2500, t);
      filter.frequency.exponentialRampToValueAtTime(840, t + .15);
      filter.Q.value = 3.2;
      const slideGain = ctx.createGain();
      slideGain.gain.setValueAtTime(.0001, t);
      slideGain.gain.linearRampToValueAtTime(.16, t + .007);
      slideGain.gain.exponentialRampToValueAtTime(.0001, t + .16);
      slide.connect(filter); filter.connect(slideGain); route(slideGain, 0, true);
      slide.start(t, 0, .18);
    }

    function lift(pan = 0, heavy = false) {
      if (!active(true)) return;
      const t = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = heavy ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(heavy ? 420 : 1620, t);
      osc.frequency.exponentialRampToValueAtTime(heavy ? 640 : 2280, t + (heavy ? .085 : .046));
      gain.gain.setValueAtTime(.0001, t);
      gain.gain.linearRampToValueAtTime(heavy ? .13 : .085, t + .004);
      gain.gain.exponentialRampToValueAtTime(.0001, t + (heavy ? .095 : .052));
      osc.connect(gain); route(gain, pan, true);
      osc.start(t); osc.stop(t + (heavy ? .11 : .06));
    }

    function boltTap(pan = 0) {
      if (!active(true)) return;
      const t = ctx.currentTime;
      for (const [f, amp, dur] of [[1840, .09, .055], [2910, .06, .035]]) {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(f, t);
        gain.gain.setValueAtTime(.0001, t);
        gain.gain.linearRampToValueAtTime(amp, t + .0015);
        gain.gain.exponentialRampToValueAtTime(.0001, t + dur);
        osc.connect(gain); route(gain, pan, false);
        osc.start(t); osc.stop(t + dur + .01);
      }
    }

    function detent(level = 50) {
      if (!active(true)) return;
      const t = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(920 + level * 6.2, t);
      gain.gain.setValueAtTime(.0001, t);
      gain.gain.linearRampToValueAtTime(.07, t + .0014);
      gain.gain.exponentialRampToValueAtTime(.0001, t + .016);
      osc.connect(gain); route(gain, .25, false);
      osc.start(t); osc.stop(t + .02);
    }

    function chime(level = false) {
      if (!active(true)) return;
      const t = ctx.currentTime;
      const tier = typeof level === 'number' ? level : (level ? 2 : 1);
      const notes = tier >= 4 ? [587.33, 739.99, 880, 1174.66, 1479.98, 1760]
        : tier >= 3 ? [587.33, 739.99, 880, 1174.66, 1318.51]
        : tier === 2 ? [659.25, 880, 1318.51]
        : [587.33, 880];
      for (let i = 0; i < notes.length; i++) {
        const start = t + i * (tier >= 3 ? .058 : .068);
        const dur = tier >= 3 ? .38 : tier === 2 ? .28 : .21;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(notes[i], start);
        gain.gain.setValueAtTime(.0001, start);
        gain.gain.linearRampToValueAtTime(tier >= 3 ? .068 : .072, start + .005);
        gain.gain.exponentialRampToValueAtTime(.0001, start + dur);
        osc.connect(gain); route(gain, (i - (notes.length - 1) * .5) * .16, true);
        osc.start(start); osc.stop(start + dur + .01);
      }
    }

    function glassCrack(pan = 0) {
      if (!active(true)) return;
      const t = ctx.currentTime;
      // Sharp brittle glass-fracture impulse + resonant crystalline splinter overtones.
      const burst = ctx.createBufferSource();
      burst.buffer = clickBuffer;
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 1900;
      const bg = ctx.createGain();
      bg.gain.setValueAtTime(.0001, t);
      bg.gain.linearRampToValueAtTime(.34, t + .0012);
      bg.gain.exponentialRampToValueAtTime(.0001, t + .042);
      burst.connect(hp); hp.connect(bg); route(bg, pan, true);
      burst.start(t, Math.random() * .1, .05);

      for (const [f, amp, dur, dly] of [[2480, .14, .09, 0], [3890, .11, .065, .004], [5320, .07, .048, .009], [142, .22, .16, .002]]) {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = f < 300 ? 'triangle' : 'sine';
        osc.frequency.setValueAtTime(f, t + dly);
        if (f < 300) osc.frequency.exponentialRampToValueAtTime(58, t + dly + dur);
        gain.gain.setValueAtTime(.0001, t + dly);
        gain.gain.linearRampToValueAtTime(amp, t + dly + .002);
        gain.gain.exponentialRampToValueAtTime(.0001, t + dly + dur);
        osc.connect(gain); route(gain, pan, true);
        osc.start(t + dly); osc.stop(t + dly + dur + .01);
      }
    }

    function collapse() {
      if (!active(true)) return;
      const t = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(160, t);
      osc.frequency.exponentialRampToValueAtTime(52, t + .22);
      gain.gain.setValueAtTime(.0001, t);
      gain.gain.linearRampToValueAtTime(.22, t + .006);
      gain.gain.exponentialRampToValueAtTime(.0001, t + .24);
      osc.connect(gain); route(gain, 0, true);
      osc.start(t); osc.stop(t + .26);
    }

    function playOpeningSound() {
      if (openingSoundPlayed || !enabled || paused || ctx.state !== 'running') return;
      openingSoundPlayed = true;
      clink(.42, .5);
    }

    return {
      unlock(fromGesture = true) {
        if (fromGesture) gestureSeen = true;
        if (!enabled) return false;
        if (!ensureContext()) return false;
        if (ctx.state === 'running') playOpeningSound();
        else if (ctx.state === 'suspended') ctx.resume().then(playOpeningSound, () => {});
        return ctx.state === 'running';
      },
      setEnabled(next) {
        enabled = Boolean(next);
        if (enabled) {
          gestureSeen = true;
          if (!ensureContext()) { enabled = false; return false; }
          if (ctx.state === 'suspended') ctx.resume().catch(() => {});
          detent(70);
        } else if (ctx && rushGain) {
          rushGain.gain.setTargetAtTime(0, ctx.currentTime, .025);
        }
        return enabled;
      },
      setPaused(value) {
        paused = Boolean(value);
        if (paused && ctx && rushGain) rushGain.gain.setTargetAtTime(0, ctx.currentTime, .02);
        else if (!paused && enabled && ctx) this.unlock(false);
      },
      clink, snap, stressCreak, glassCrack, updateFlow, shutter, lift, boltTap, detent, chime, collapse,
      get enabled() { return enabled; },
      get unlocked() { return Boolean(ctx && ctx.state === 'running'); }
    };
  }
  root.forceAudio = { createForceAudio };
})(globalThis);
