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
      goal: { type: 'height', target: 1.5 },
      prompt: 'Drag or tap dark unloaded discs onto the top to reach +1.5 discs.',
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
      goal: { type: 'excavate', target: 6 },
      prompt: 'Pure subtraction: tap to remove 6 discs without collapsing the arch.',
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
      num: 3,
      title: 'The Overhang',
      branch: 'spans',
      parents: ['vault'],
      next: 'bridges',
      goal: { type: 'height', target: 1.6 },
      prompt: 'Wide left buttress, tight right perch. Harvest carefully to reach +1.6 discs.',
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
      num: 4,
      title: 'Two Bridges',
      branch: 'spans',
      parents: ['overhang'],
      next: 'boulders',
      goal: { type: 'height', target: 1.5 },
      prompt: 'Two coupled arches share the central pier. Reach +1.5 discs without breaking either span.',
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
      num: 5,
      title: 'Boulders & Pebbles',
      branch: 'spans',
      parents: ['bridges'],
      next: 'cathedral',
      goal: { type: 'height', target: 1.6 },
      prompt: 'Small discs are safe but tiny; big stones build fast. Reach +1.6 big-disc heights.',
      layout: { top: -2.6, right: 11.33, radius: .7284, contactRadius: .40, fixedSide: true, scoreDiameter: 1.44 },
      setup(api, { left, floor, centeredOpening }) {
        const innerR = 11.33 - .46, smallR = .40;
        hexAdd(api, left, floor, 22, 6, .7284);
        api.step(225);
        api.releaseFloor(...centeredOpening(innerR, .56));
        api.settle(500);
        const inset = smallR + .1, span = innerR - left - 2 * inset;
        for (let k = 0; k < 10; k++) {
          api.placeOnTop(left + inset + span * ((k * .618033988749895 + .12) % 1), smallR, 1);
          api.step(25);
        }
      }
    },
    {
      id: 'ballast',
      num: 6,
      title: 'The Ballast',
      branch: 'forces',
      parents: ['vault'],
      next: 'tripod',
      goal: { type: 'height', target: 1.5 },
      prompt: 'Move the heavy brass disc off the crown onto an abutment to calm the arch, then build to +1.5.',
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
      num: 7,
      title: 'Free the Keystone',
      branch: 'carve',
      parents: ['hollow'],
      next: 'cathedral',
      goal: { type: 'rescue' },
      prompt: 'The golden disc carries heavy load. Unload discs above it until its fringes fade, then extract it!',
      layout: { top: -2.6, right: 11.33, radius: .78, fixedSide: true },
      setup(api, { left, floor, centeredOpening }) {
        const innerR = 11.33 - .46;
        hexAdd(api, left, floor, 27, 6, .78, { seed: 4 });
        api.step(240);
        api.releaseFloor(...centeredOpening(innerR, .50));
        api.settle(600);
        // Mark the upper-middle loaded disc (row 2 center-right) that starts bright & risky,
        // and becomes completely safe once overburden above it is peeled away.
        api.pickRescueTarget();
      }
    },
    {
      id: 'tripod',
      num: 8,
      title: 'The Pin Tripod',
      branch: 'forces',
      parents: ['ballast'],
      next: 'squeeze',
      goal: { type: 'height', target: 1.5 },
      prompt: 'Zero floor — just 3 fixed steel pins anchoring the whole arch. Reach +1.5 discs.',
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
      goal: { type: 'excavate', target: 5 },
      prompt: 'Zero floor — held purely by the locked side vise! Remove 5 discs without releasing the squeeze.',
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
      parents: ['rescue', 'boulders', 'squeeze'],
      next: null,
      goal: { type: 'height', target: 2.0 },
      prompt: 'Capstone: twin arches + heavy brass ballast. Steer the load and build to +2.0 discs.',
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

  const byId = Object.fromEntries(levels.map(l => [l.id, l]));
  function getLevel(id) { return byId[id] || levels[0]; }

  const api = { levels, byId, getLevel };
  if (typeof module === 'object') module.exports = api;
  else root.forcePuzzles = api;
})(globalThis);
