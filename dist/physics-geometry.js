(function (root) {
  function archOpening(right, discs) {
    const left = geometry.chamber.left;
    let maxRadius = .25;
    for (const disk of discs) maxRadius = Math.max(maxRadius, disk.radius);
    const halfGap = Math.min(Math.max(1, right - left) * .34, 5.5 * maxRadius);
    const mid = (left + right) * .5;
    return [mid - halfGap, mid + halfGap];
  }

  const geometry = {
    width: 12, height: 10.35, chamber: { left: .67, right: 11.33, floor: 9.55 },
    timeStep: 1 / 120, pistonHalfWidth: .23, defaultPressure: 45, defaultFriction: 0, maxDiscs: 1040, archOpening,
    stackLayout: { top: -2, right: 11.33, target: 22, opening: .56 }
  };
  if (typeof module === 'object') module.exports = geometry;
  else root.forceModel = geometry;
})(globalThis);
