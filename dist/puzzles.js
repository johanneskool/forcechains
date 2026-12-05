/* Deterministic 10-level branching puzzle tree for Force Chains. */
(function (root) {
  function hexAdd(api, left, floor, target, cols, r, opts = {}) {
    const heavy = new Set(opts.heavyIndices || []);
    const seed = opts.seed || 0;
    const added = [];
    for (let n = 0; n < target; n++) {
      const row = Math.floor(n / cols), col = n % cols;
      const v = ((Math.imul(n + 1 + seed * 31, 0x9e3779b1) >>> 0) / 4294967296);
      const px = left + r * (1.03 + 1.97 * col + .985 * (row % 2));
      const py = floor - r * (.985 + 1.707 * row);
      if (opts.skipFn && opts.skipFn(px, py)) continue;
      const isHeavy = heavy.has(n);
      const d = api.add(px, py, r * (.96 + .04 * v), isHeavy ? (opts.heavyDensity || 3.8) : 1, false);
      if (d) added.push({ n, disk: d });
    }
    return added;
  }

  const levels = [
    {
      id: 'vault',
      num: 1,
      title: 'The Vault',
      branch: 'root',
      parents: [],
      next: 'hollow',
      goal: { type: 'height', bronze: .6, silver: .95, gold: 1.4 },
      prompt: 'Drag or tap dark unloaded discs onto the top. +0.6 Bronze · +0.95 Silver · +1.4 Gold.',
      layout: { top: -2.2, right: 11.33, radius: .7284, fixedSide: true },
      setup(api, { left, floor, centeredOpening }) {
        const innerR = 11.33 - .46;
        hexAdd(api, left, floor, 22, 6, .7284);
        api.step(225);
        api.releaseFloor(...centeredOpening(innerR, .56));
      }
    },
    {
      id: 'hollow',
      num: 2,
      title: 'Hollow the Arch',
      branch: 'carve',
      parents: ['vault'],
      next: 'rescue',
      goal: { type: 'excavate', bronze: 4, silver: 6, gold: 8 },
      prompt: 'Carve out stones with zero drops while keeping a bridge over the gap. 4 Bronze · 6 Silver · 8 Gold.',
      layout: { top: -2.5, right: 11.33, radius: .78, fixedSide: true },
      setup(api, { left, floor, centeredOpening }) {
        const innerR = 11.33 - .46;
        hexAdd(api, left, floor, 28, 6, .78, { seed: 2 });
        api.step(240);
        api.releaseFloor(...centeredOpening(innerR, .50));
      }
    },
    {
      id: 'overhang',
      num: 4,
      title: 'The Overhang',
      branch: 'spans',
      parents: ['vault'],
      next: 'bridges',
      goal: { type: 'height', bronze: .6, silver: 1.3, gold: 1.8 },
      prompt: 'Wide left buttress, tight right perch. +0.6 Bronze · +1.3 Silver · +1.8 Gold.',
      layout: { top: -2.6, right: 13.8, radius: .75, fixedSide: true },
      setup(api, { left, floor }) {
        const innerR = 13.8 - .46, span = innerR - left;
        hexAdd(api, left, floor, 26, 8, .75);
        api.step(225);
        api.releaseFloor(left + span * .44, left + span * .82);
      }
    },
    {
      id: 'bridges',
      num: 5,
      title: 'Two Bridges',
      branch: 'spans',
      parents: ['overhang'],
      next: 'boulders',
      goal: { type: 'height', bronze: .6, silver: 1.1, gold: 1.5 },
      prompt: 'Two coupled arches share the central pier. +0.6 Bronze · +1.1 Silver · +1.5 Gold.',
      layout: { top: -2.6, right: 13.8, radius: .75, fixedSide: true },
      setup(api, { left, floor }) {
        const innerR = 13.8 - .46, span = innerR - left;
        hexAdd(api, left, floor, 32, 8, .75);
        api.step(225);
        const g1L = left + span * .13, g1R = g1L + span * .24;
        const g2R = innerR - span * .13, g2L = g2R - span * .24;
        api.releaseFloor2(g1L, g1R, g2L, g2R);
      }
    },
    {
      id: 'boulders',
      num: 6,
      title: 'Boulders & Pebbles',
      branch: 'spans',
      parents: ['bridges'],
      next: 'cathedral',
      goal: { type: 'height', bronze: .6, silver: 1.2, gold: 1.7 },
      prompt: 'Small discs are safe; big stones build fast. +0.6 Bronze · +1.2 Silver · +1.7 Gold.',
      layout: { top: -2.6, right: 11.33, radius: .7284, contactRadius: .40, fixedSide: true, scoreDiameter: 1.44 },
      setup(api, { left, floor, centeredOpening }) {
        const innerR = 11.33 - .46, smallR = .40;
        hexAdd(api, left, floor, 22, 6, .7284);
        api.step(225);
        api.releaseFloor(...centeredOpening(innerR, .56));
        api.settle(500);
        // Nestle pebbles cleanly into the saddles between top boulders & along the right haunch.
        for (const px of [1.15, 2.88, 4.42, 5.86, 7.35, 8.20, 9.05, 9.90]) {
          api.placeOnTop(px, smallR, 1);
          api.step(25);
        }
      }
    },
    {
      id: 'ballast',
      num: 7,
      title: 'The Ballast',
      branch: 'forces',
      parents: ['vault'],
      next: 'tripod',
      goal: { type: 'height', bronze: .6, silver: 1.4, gold: 2.2 },
      prompt: 'Move the heavy brass disc off the crown onto an abutment to calm the arch. +0.6 / +1.4 / +2.2.',
      layout: { top: -2.6, right: 11.33, radius: .78, fixedSide: true },
      setup(api, { left, floor, centeredOpening }) {
        const innerR = 11.33 - .46;
        hexAdd(api, left, floor, 24, 6, .78, { heavyIndices: [20], heavyDensity: 3.8 });
        api.step(240);
        api.releaseFloor(...centeredOpening(innerR, .52));
      }
    },
    {
      id: 'rescue',
      num: 3,
      title: 'Free the Keystone',
      branch: 'carve',
      parents: ['hollow'],
      next: 'cathedral',
      goal: { type: 'rescue', bronze: 99, silver: 4, gold: 2 },
      prompt: 'Unload discs above the golden disc until its stress fades, then extract it! ≤4 Silver · ≤2 Gold.',
      layout: { top: -2.6, right: 11.33, radius: .78, fixedSide: true },
      setup(api, { left, floor, centeredOpening }) {
        const innerR = 11.33 - .46;
        hexAdd(api, left, floor, 27, 6, .78, { seed: 4 });
        api.step(240);
        api.releaseFloor(...centeredOpening(innerR, .50));
        api.settle(600);
        api.pickRescueTarget();
      }
    },
    {
      id: 'silo',
      num: 11,
      title: 'The Jammed Silo',
      branch: 'carve',
      parents: ['rescue'],
      next: 'cathedral',
      goal: { type: 'unclog', bronze: 4, silver: 2, gold: 1, minDrops: 8 },
      prompt: 'The chute is jammed! Pull the single keystone to flush 8+ stones. ≤4 Bronze · ≤2 Silver · 1 Gold.',
      layout: { top: -2.6, right: 10.75, radius: .6916, fixedSide: true },
      setup(api, { left, floor, centeredOpening }) {
        const innerR = 10.75 - .46;
        hexAdd(api, left, floor, 24, 6, .6916, { seed: 1783 });
        api.step(240);
        api.releaseFloor(...centeredOpening(innerR, .375));
      }
    },
    {
      id: 'blindspot',
      num: 12,
      title: 'The Blindspot',
      branch: 'forces',
      parents: ['squeeze'],
      next: 'cathedral',
      goal: { type: 'excavate', bronze: 4, silver: 6, gold: 8 },
      prompt: 'Linear polarizers hide keystones at 0°/90°. Turn the brass dial to reveal them, then carve with zero drops!',
      layout: { top: -2.6, right: 11.29, radius: .7485, fixedSide: true, linearPolarizer: true, initialPolarizerDeg: 0 },
      setup(api, { left, floor, centeredOpening }) {
        const innerR = 11.29 - .46;
        hexAdd(api, left, floor, 26, 6, .7485, { seed: 7001 });
        api.step(240);
        api.releaseFloor(...centeredOpening(innerR, .513));
      }
    },
    {
      id: 'lintel',
      num: 13,
      title: 'The Cracked Lintel',
      branch: 'masonry',
      engine: 'continuum',
      parents: ['vault'],
      next: 'roman',
      goal: { type: 'span', bronze: 3.0, silver: 3.6, gold: 4.6 },
      prompt: 'Slide the brass supports wider without snapping the V-notch. Drop brass counterweights on the ends to rechannel tension!',
      layout: { top: -2.2, right: 11.33, radius: .7284, fixedSide: true, fractureLimit: 11.5 },
      setup(api, { left, floor, centeredOpening }) {
        const innerR = 11.33 - .46;
        hexAdd(api, left, floor, 20, 6, .7284);
        api.step(225);
        api.releaseFloor(...centeredOpening(innerR, .50));
      }
    },
    {
      id: 'roman',
      num: 14,
      title: 'The Roman Arch',
      branch: 'masonry',
      engine: 'continuum',
      parents: ['lintel'],
      next: 'wedge',
      goal: { type: 'excavate', bronze: 4, silver: 5, gold: 6 },
      prompt: 'Tap out all 4 brass centering blocks (Bronze), then load 1–2 heavy brass weights onto the Roman arch crown (Silver · Gold)!',
      layout: { top: -2.2, right: 11.33, radius: .7284, fixedSide: true },
      setup(api, { left, floor, centeredOpening }) {
        const innerR = 11.33 - .46;
        hexAdd(api, left, floor, 20, 6, .7284);
        api.step(225);
        api.releaseFloor(...centeredOpening(innerR, .50));
      }
    },
    {
      id: 'wedge',
      num: 15,
      title: 'The Soft Wedge',
      branch: 'masonry',
      engine: 'continuum',
      parents: ['roman'],
      next: 'cushion',
      goal: { type: 'span', bronze: 2.0, silver: 2.8, gold: 3.5 },
      prompt: 'Slide the stone slab over the abyss — counterweight the tail and squish the soft silicone wedge to stabilize it!',
      layout: { top: -2.2, right: 11.33, radius: .7284, fixedSide: true },
      setup(api, { left, floor, centeredOpening }) {
        const innerR = 11.33 - .46;
        hexAdd(api, left, floor, 20, 6, .7284);
        api.step(225);
        api.releaseFloor(...centeredOpening(innerR, .50));
      }
    },
    {
      id: 'cushion',
      num: 16,
      title: 'The Elastomer Cushion',
      branch: 'masonry',
      parents: ['wedge'],
      next: 'cathedral',
      goal: { type: 'height', bronze: .6, silver: 1.3, gold: 2.0 },
      prompt: 'Soft opal-silicone discs spread load gently (3× contact width) and cushion drops. +0.6 Bronze · +1.3 Silver · +2.0 Gold.',
      layout: { top: -2.6, right: 11.33, radius: .78, fixedSide: true },
      setup(api, { left, floor, centeredOpening }) {
        const innerR = 11.33 - .46;
        const soft = new Set([18, 19, 21, 22, 23]);
        const heavy = new Set([20]);
        for (let n = 0; n < 24; n++) {
          const row = Math.floor(n / 6), col = n % 6;
          const v = ((Math.imul(n + 1, 0x9e3779b1) >>> 0) / 4294967296);
          const px = left + .78 * (1.03 + 1.97 * col + .985 * (row % 2));
          const py = floor - .78 * (.985 + 1.707 * row);
          const d = soft.has(n) ? .55 : heavy.has(n) ? 3.8 : 1;
          api.add(px, py, .78 * (.96 + .04 * v), d, false);
        }
        api.step(240);
        api.releaseFloor(...centeredOpening(innerR, .52));
      }
    },
    {
      id: 'tripod',
      num: 8,
      title: 'The Pin Tripod',
      branch: 'forces',
      parents: ['ballast'],
      next: 'squeeze',
      goal: { type: 'height', bronze: .6, silver: 1.4, gold: 2.2 },
      prompt: 'Zero floor — 3 fixed steel bolts anchor the arch. +0.6 Bronze · +1.4 Silver · +2.2 Gold.',
      layout: { top: -3.0, right: 11.33, radius: .7284, fixedSide: true },
      setup(api, { left, floor }) {
        const innerR = 11.33 - .46, span = innerR - left, r = .7284, pinR = .42;
        const pinPts = [
          [left + span * .24, floor - .95],
          [left + span * .50, floor - 1.85],
          [left + span * .76, floor - .95]
        ];
        for (const [px, py] of pinPts) api.add(px, py, pinR, 1, true);
        hexAdd(api, left, floor, 28, 6, r, {
          skipFn: (px, py) => pinPts.some(([ax, ay]) => Math.hypot(px - ax, py - ay) < r + pinR + .05)
        });
        api.step(240);
        api.releaseFloor();
      }
    },
    {
      id: 'squeeze',
      num: 9,
      title: 'The Squeeze',
      branch: 'forces',
      parents: ['tripod'],
      next: 'cathedral',
      goal: { type: 'excavate', bronze: 3, silver: 5, gold: 7 },
      prompt: 'Zero floor — carve with zero drops while keeping a wall-to-wall force chain. 3 Bronze · 5 Silver · 7 Gold.',
      layout: { top: -3.0, right: 8.4, radius: .62, fixedSide: false, lockedVise: true },
      setup(api, { left, floor }) {
        hexAdd(api, left, floor, 26, 5, .62);
        api.setPressure(100);
        api.step(360);
        api.releaseFloor();
        api.step(600);
        api.lockAtPreload(.45);
        api.step(240);
      }
    },
    {
      id: 'cathedral',
      num: 10,
      title: 'The Cathedral',
      branch: 'capstone',
      parents: ['silo', 'boulders', 'blindspot'],
      next: null,
      goal: { type: 'height', bronze: .7, silver: 1.5, gold: 2.2 },
      prompt: 'Capstone: twin arches + heavy brass ballast. +0.7 Bronze · +1.5 Silver · +2.2 Gold.',
      layout: { top: -3.0, right: 13.8, radius: .75, fixedSide: true },
      setup(api, { left, floor }) {
        const innerR = 13.8 - .46, span = innerR - left;
        hexAdd(api, left, floor, 32, 8, .75, { heavyIndices: [27], heavyDensity: 3.8 });
        api.step(225);
        const g1L = left + span * .13, g1R = g1L + span * .24;
        const g2R = innerR - span * .13, g2L = g2R - span * .24;
        api.releaseFloor2(g1L, g1R, g2L, g2R);
      }
    }
  ];

  const MEDAL_NAMES = ['', 'Bronze', 'Silver', 'Gold'];
  const MEDAL_KEYS = ['', 'bronze', 'silver', 'gold'];

  function medalFor(level, value) {
    if (!level?.goal) return 0;
    const g = level.goal;
    if (g.type === 'rescue' || g.type === 'unclog') {
      if (!(value > 0)) return 0;
      if (value <= g.gold) return 3;
      if (value <= g.silver) return 2;
      if (g.type === 'unclog' && value > g.bronze) return 0;
      return 1;
    }
    const eps = g.type === 'height' ? .02 : 0;
    if (value >= g.gold - eps) return 3;
    if (value >= g.silver - eps) return 2;
    if (value >= g.bronze - eps) return 1;
    return 0;
  }

  function nextMedalTarget(level, currentTier) {
    if (!level?.goal || currentTier >= 3) return null;
    const nextTier = currentTier + 1;
    const key = MEDAL_KEYS[nextTier];
    return { tier: nextTier, name: MEDAL_NAMES[nextTier], key, value: level.goal[key] };
  }

  const byId = Object.fromEntries(levels.map(l => [l.id, l]));
  function getLevel(id) {
    if ((id === 'daily' || /^daily-\d{4}-\d{2}-\d{2}$/.test(id || '')) && root.forceDailyPuzzles) {
      return root.forceDailyPuzzles.getDailyPuzzle(id === 'daily' ? undefined : id);
    }
    return byId[id] || levels[0];
  }

  const api = { levels, byId, getLevel, medalFor, nextMedalTarget, MEDAL_NAMES, MEDAL_KEYS };
  if (typeof module === 'object') module.exports = api;
  else root.forcePuzzles = api;
})(globalThis);
